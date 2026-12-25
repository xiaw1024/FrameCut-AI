import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { setTimeout as wait } from 'node:timers/promises'
import { createInference } from '../server/inference.mjs'
import { providers } from '../server/inference-provider.mjs'

const task = {source:'enterprise',approved:true,prompt:'合成测试，只生成剪辑提案 JSON'}
const proposal = '{"actions":[]}'
const personal = {source:'personal',model:'local-fixture',apiKey:'synthetic-byok-key',approved:true,prompt:'public test'}
const token='test-session-NOT-a-credential'
async function serve(t,handle) {
  const server=createServer(handle)
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>new Promise(ok=>{server.close(ok);server.closeAllConnections()}))
  return 'http://127.0.0.1:'+server.address().port
}
async function model(t, callback) {
  const calls=[]
  const origin=await serve(t,async (req,res)=>{
    const parts=[]
    for await (const part of req) parts.push(part)
    const body=parts.length ? JSON.parse(Buffer.concat(parts).toString()) : undefined
    calls.push({url:req.url,method:req.method,headers:req.headers,body})
    const result=callback(req,res,body)
    if(result) res.end(JSON.stringify(result))
  })
  return {origin,calls}
}
async function site(t, env={},extra={}) {
  const connector=createInference({token,env,...extra})
  const origin=await serve(t,(req,res)=>connector.handle(req,res))
  t.after(()=>connector.close())
  async function request(body,opts={}) {
    const post=body!==undefined
    const response=await fetch(origin+'/api/ai/v1/'+(opts.path ?? (post?'generate':'capabilities')),{
      method:post?'POST':'GET',body:post?JSON.stringify(body):undefined,signal:opts.signal,
      headers:{'Content-Type':'application/json','X-FrameCut-Session':token,...opts.headers},
    })
    const value=await response.json()
    assert.equal(response.headers.get('cache-control'),'no-store')
    return {status:response.status,value}
  }
  return {request,stop:()=>connector.close()}
}

test('AI is disabled by default and a public origin can never start local clients',async t=>{
  for(const options of [{},{local:true,publicOrigin:'https://example.invalid'}]) {
    const {request}=await site(t,{},options)
    const {value}=await request()
    assert.equal(value.personal,false)
    assert.equal(value.ollama,false)
    assert.equal(value.enterprise,null)
    assert.ok(value.agents.every(a=>!a.available))
    for(const source of ['codex','claude','agy','personal','ollama','enterprise']) {
      assert.equal((await request({...task,source})).status,403)
    }
  }
})
test('gateway owns its model and base URL, requires per-request approval and enforces rate and size budgets',async t=>{
  const {origin,calls}=await model(t,()=>({choices:[{message:{content:proposal}}],usage:{prompt_tokens:60,completion_tokens:4}}))
  const key='only-the-mock-should-see-this'
  const {request}=await site(t,{
    FRAMECUT_AI_GATEWAY:origin+'/v1/', FRAMECUT_AI_KEY:key,FRAMECUT_AI_MODEL:'fixture-v1',
    FRAMECUT_AI_RPM:'1',FRAMECUT_AI_MAX_TOKENS:'512',FRAMECUT_AI_MAX_CHARS:'1000',
  })
  const caps=await request()
  assert.deepEqual(caps.value.enterprise,{model:'fixture-v1',protocol:'chat'})
  assert.ok(!JSON.stringify(caps).includes(key))
  assert.equal((await request(undefined,{headers:{'X-FrameCut-Session':'incorrect'}})).status,403)
  assert.equal((await request(task,{headers:{'X-FrameCut-Session':''}})).status,403)
  assert.equal((await request(task,{headers:{'Content-Type':'text/plain'}})).status,415)
  assert.equal((await request({...task,approved:false})).status,403)
  assert.equal((await request({...task,prompt:'字'.repeat(1001)})).status,413)
  assert.equal((await request({...task,endpoint:origin})).status,400)
  assert.equal((await request({...task,source:'__proto__'})).status,400)
  assert.equal((await request({...task,command:'irrelevant'})).status,400)
  assert.equal(calls.length,0)
  assert.deepEqual(await request(task),{status:200,value:{text:proposal,usage:{input:60,output:4}}})
  assert.equal(calls.length,1)
  assert.equal(calls[0].url,'/v1/chat/completions')
  assert.equal(calls[0].headers.authorization,'Bearer '+key)
  assert.equal(calls[0].body.model,'fixture-v1')
  assert.equal(calls[0].body.max_tokens,512)
  assert.equal(calls[0].body.messages[1].content,task.prompt)
  assert.equal((await request(task)).status,429)
  assert.equal(calls.length,1)
})
test('BYOK uses protocol-specific authorization, response content, model and usage without forwarding keys',async t=>{
  const {origin,calls}=await model(t,req=>{
    if(req.url.endsWith('/responses')) return {output:[
      {type:'reasoning',content:[{text:'do not expose'}]},
      {type:'message',content:[{type:'output_text',text:proposal}]},
    ],usage:{input_tokens:40,output_tokens:6}}
    if(req.url.endsWith('/messages')) return {content:[{type:'thinking',text:'omit'},{type:'text',text:proposal}],usage:{input_tokens:40,output_tokens:6}}
    if(req.url.endsWith(':generateContent')) return {
      candidates:[{content:{parts:[{thought:true,text:'omit'},{text:proposal}]}}],
      usageMetadata:{promptTokenCount:40,candidatesTokenCount:6},
    }
    return {choices:[{message:{content:proposal}}],usage:{prompt_tokens:40,completion_tokens:6}}
  })
  const endpoint=origin+'/api'
  const {request}=await site(t,{FRAMECUT_AI_LOCAL:'1',FRAMECUT_AI_AGENTS:'0'})
  const cases=[
    ['chat','/api/chat/completions','authorization'],
    ['responses','/api/responses','authorization'],
    ['anthropic','/api/messages','x-api-key'],
    ['gemini','/api/models/local-fixture:generateContent','x-goog-api-key'],
  ]
  for(const [protocol,url,header] of cases) {
    const result=await request({...personal,endpoint,protocol})
    assert.deepEqual(result,{status:200,value:{text:proposal,usage:{input:40,output:6}}})
    const call=calls.at(-1)
    assert.equal(call.url,url)
    assert.ok(!JSON.stringify(call.body).includes(personal.apiKey))
    assert.ok(!JSON.stringify(call.url).includes(personal.apiKey))
    assert.equal(call.headers[header],(header==='authorization'?'Bearer ':'')+personal.apiKey)
  }
  assert.equal(calls.length,4)
})
test('Personal API accepts custom bases, refuses malformed targets and redirects, and redacts upstream diagnostics',async t=>{
  const {origin,calls}=await model(t,(req,res)=>{
    if(req.url.startsWith('/redirect/')) {
      res.writeHead(302,{location:origin+'/elsewhere'})
      res.end()
      return
    }
    if(req.url.startsWith('/echo/')) return {choices:[{message:{content:'secret '+personal.apiKey}}]}
    res.statusCode=401
    return {error:'leak '+personal.apiKey}
  })
  const {request}=await site(t,{FRAMECUT_AI_LOCAL:'1'})
  for(const endpoint of [origin+'/v1/models/',origin+'?key=private',origin+'#hash',origin+'/../secret',
    'http://host.invalid','https://user:pass@example.invalid','http://169.254.169.254',origin+'/chat/completions//']) {
    const result=await request({...personal,endpoint,protocol:'chat'})
    assert.ok([400,403].includes(result.status))
  }
  assert.equal(calls.length,0)
  for(const prefix of ['/redirect','/echo','']) {
    const result=await request({...personal,endpoint:origin+prefix,protocol:'chat'})
    assert.equal(result.status,502)
    assert.ok(!JSON.stringify(result.value).includes(personal.apiKey))
  }
  assert.equal(calls.length,3)
  assert.equal((await request(undefined,{headers:{'X-Forwarded-For':'127.0.0.1'}})).status,403)
})
test('OpenAI discovery and generation share arbitrary HTTPS bases even when an older endpoint list is set',()=>{
  const gateway='https://gateway.example.com'
  const connector=providers({FRAMECUT_AI_ENDPOINTS:'https://legacy.example/v1'},true)
  for(const protocol of ['chat','responses']){
    for(const [endpoint,base] of [[undefined,'https://api.openai.com/v1'],['https://api.openai.com/','https://api.openai.com/v1'],
      [gateway,gateway+'/v1'],[gateway+'/',gateway+'/v1'],[gateway+'/v1/',gateway+'/v1'],
      ['https://new-model.example','https://new-model.example/v1'],['https://legacy.example/','https://legacy.example/v1'],
      ['https://new.example:8443','https://new.example:8443/v1'],['http://localhost:4000/api','http://localhost:4000/api'],
      ['https://custom.example/base/v2/','https://custom.example/base/v2']]){
      const data={...personal,protocol,endpoint}
      assert.equal(connector.catalog(data).endpoint,base)
      assert.equal(connector.select(data).endpoint,base)
    }
    for(const endpoint of [gateway+'/v1/responses',gateway+'/v1/models',gateway+'?key=bad','http://new-model.example',
      gateway+'/v1/embeddings',gateway+'/api/'+personal.apiKey,'https:///invalid.example',gateway+'/v1/./oops']){
      assert.throws(()=>connector.catalog({...personal,protocol,endpoint}))
      assert.throws(()=>connector.select({...personal,protocol,endpoint}))
    }
  }
  assert.equal(connector.select({...personal,protocol:'anthropic',endpoint:gateway+'/v1'}).endpoint,gateway+'/v1')
  assert.equal(connector.select({...personal,protocol:'gemini',endpoint:'https://other.example/v1beta/'}).endpoint,'https://other.example/v1beta')
  assert.throws(()=>connector.select({...personal,protocol:'gemini',endpoint:'http://api.example'}))
  assert.throws(()=>connector.select({...personal,protocol:'chat',model:personal.apiKey}))
})
test('BYOK catalog uses authenticated GET, returns unique usable IDs only, and accepts no project or prompt fields',async t=>{
  const {origin,calls}=await model(t,()=>({object:'list',data:[
    {id:'team/example-v1',owned_by:'not-for-the-editor'},{id:'gpt-test'},{id:'gpt-test'},null,
    {id:personal.apiKey},{id:'reflected-'+personal.apiKey},{id:'../../illegal'},{id:'bad id'}]}))
  const env={FRAMECUT_AI_LOCAL:'1',FRAMECUT_AI_AGENTS:'0'}
  const {request}=await site(t,env)
  const body={source:'personal',protocol:'chat',apiKey:personal.apiKey,endpoint:origin+'/',approved:true}
  const options={path:'models'}
  for(const override of [{approved:false},{source:'enterprise'},{source:'ollama'},{apiKey:''},{endpoint:origin+'/models'},
      {prompt:'sensitive'},{model:'custom'},{protocol:'gemini'},{protocol:'anthropic'},{media:'file'}]){
    assert.ok([400,403].includes((await request({...body,...override},options)).status))
  }
  for(const headers of [{'X-FrameCut-Session':'wrong'},{'X-Forwarded-For':'127.0.0.1'}])
    assert.equal((await request(body,{...options,headers})).status,403)
  assert.equal((await request(undefined,options)).status,405)
  assert.equal((await (await site(t,env,{publicOrigin:'https://example.invalid'})).request(body,options)).status,403)
  assert.equal((await (await site(t,{...env,FRAMECUT_AI_PERSONAL:'0'})).request(body,options)).status,403)
  assert.equal(calls.length,0)
  for(const protocol of ['chat','responses']){
    assert.deepEqual(await request({...body,protocol},options),{status:200,value:{models:['team/example-v1','gpt-test']}})
    const call=calls.at(-1)
    assert.equal(call.method,'GET')
    assert.equal(call.url,'/v1/models')
    assert.equal(call.body,undefined)
    assert.equal(call.headers.authorization,'Bearer '+personal.apiKey)
    assert.equal(call.headers['x-framecut-session'],undefined)
  }
})
test('Model catalog distinguishes empty lists from upstream failure, blocks redirects and never returns diagnostics',async t=>{
  const {origin,calls}=await model(t,(req,res)=>{
    if(req.url==='/empty/models')return {data:[]}
    if(req.url==='/bad/models')return {message:personal.apiKey}
    if(req.url==='/redirect/models')res.setHeader('location',origin+'/empty/models')
    res.statusCode=req.url==='/redirect/models'?302:req.url==='/missing/models'?404:401
    return {error:personal.apiKey}
  })
  const paths=['empty','redirect','bad','missing','denied']
  const {request}=await site(t,{FRAMECUT_AI_LOCAL:'1'})
  for(const path of paths) {
    const result=await request({source:'personal',protocol:'chat',endpoint:origin+'/'+path,apiKey:personal.apiKey,approved:true},{path:'models'})
    if(path==='empty')assert.deepEqual(result,{status:200,value:{models:[]}})
    else assert.equal(result.status,502)
    if(path==='denied')assert.match(result.value.error,/认证失败/)
    if(path==='missing')assert.match(result.value.error,/手动填写/)
    assert.ok(!JSON.stringify(result).includes(personal.apiKey))
  }
  assert.equal(calls.length,paths.length)
})

test('Ollama checks for remote aliases before any prompt, and uses the native non-streaming API',async t=>{
  const {origin,calls}=await model(t,(req,_res,body)=>{
    if(req.url==='/api/show') return body.model==='alias'?{remote_model:'hosted'}:{details:{family:'local'}}
    return {message:{content:proposal},prompt_eval_count:5,eval_count:4}
  })
  const {request}=await site(t,{FRAMECUT_AI_LOCAL:'1',FRAMECUT_AI_OLLAMA:origin,FRAMECUT_AI_PERSONAL:'0'})
  const caps=(await request()).value
  assert.ok(!caps.personal && caps.ollama)
  const run=model=>request({...task,source:'ollama',model})
  assert.equal((await run('name:cloud')).status,400)
  assert.equal((await run('alias')).status,403)
  assert.equal(calls.length,1)
  assert.deepEqual(calls[0].body,{model:'alias'})
  assert.deepEqual((await run('local:7b')).value,{text:proposal,usage:{input:5,output:4}})
  assert.equal(calls.at(-1).url,'/api/chat')
  assert.equal(calls.at(-1).body.stream,false)
  assert.equal(calls.at(-1).body.messages[1].content,task.prompt)
  assert.equal((await request({...personal,protocol:'chat',endpoint:origin})).status,403)
  assert.throws(()=>createInference({env:{FRAMECUT_AI_LOCAL:'1',FRAMECUT_AI_OLLAMA:'https://example.invalid'}}))
})
test('single flight, cancellation, timeout and shutdown release requests without automatic retries',async t=>{
  const {origin,calls}=await model(t,()=>undefined)
  const {request,stop}=await site(t,{FRAMECUT_AI_MODEL:'mock',FRAMECUT_AI_GATEWAY:origin,FRAMECUT_AI_TIMEOUT_MS:'1000'})
  const controller=new AbortController()
  const pending=request(task,{signal:controller.signal})
  const busy=async desired=>{
    for(let i=0;i<60;i++){
      if((await request()).value.busy===desired)return
      await wait(10)
    }
    assert.fail('Unexpected busy state')
  }
  await busy(true)
  assert.equal((await request(task)).status,429)
  for(let i=0;i<70 && !calls.length;i++) await wait(10)
  assert.equal(calls.length,1)
  controller.abort()
  await assert.rejects(pending,e=>e.name==='AbortError')
  await busy(false)
  assert.equal((await request(task)).status,504)
  const last=request(task)
  await busy(true)
  await stop()
  assert.equal((await last).status,503)
  assert.ok(calls.length===2 || calls.length===3)
})
