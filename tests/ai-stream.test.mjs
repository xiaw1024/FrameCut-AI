import test from 'node:test'
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {once} from 'node:events'
import {setTimeout as wait} from 'node:timers/promises'
import {createInference} from '../server/inference.mjs'
import {agentCommand,agentResult} from '../server/inference-agent.mjs'
import {streamCompletion} from '../server/inference-stream.mjs'
import {latestThrottle} from '../src/ai-stream.ts'

const mime='application/x-ndjson',secret='mock-secret-not-a-real-credential'
const sse=x=>'data: '+(typeof x==='string'?x:JSON.stringify(x))+'\r\n\r\n'
const chunk=content=>sse({choices:[{index:0,delta:{content}}]})
const task={source:'enterprise',approved:true,prompt:'你好啊'}
const parse=text=>text.trim().split('\n').map(line=>JSON.parse(line))
async function serve(t,handler){
  const server=createServer(handler)
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>new Promise(resolve=>{server.close(resolve);server.closeAllConnections()}))
  return 'http://127.0.0.1:'+server.address().port
}
async function setup(t,answer,extra={}){
  const calls=[]
  const api=await serve(t,async(req,res)=>{
    const parts=[]
    for await(const part of req)parts.push(part)
    const body=JSON.parse(Buffer.concat(parts))
    calls.push({body,path:req.url})
    answer(req,res,body)
  })
  const inference=createInference({local:true,token:'mock-session',env:{
    FRAMECUT_AI_AGENTS:'0',FRAMECUT_AI_GATEWAY:api,FRAMECUT_AI_MODEL:'mock',FRAMECUT_AI_KEY:secret,FRAMECUT_AI_OLLAMA:api,...extra,
  }})
  const root=await serve(t,(req,res)=>inference.handle(req,res))
  t.after(()=>inference.close())
  const request=(override={},stream=true,signal=AbortSignal.timeout(5000))=>fetch(root+'/api/ai/v1/generate',{
    method:'POST',headers:{'content-type':'application/json',accept:stream?mime:'application/json','x-framecut-session':'mock-session'},
    body:JSON.stringify({...task,...override}),signal,
  })
  return {request,calls,personal:protocol=>({source:'personal',apiKey:secret,endpoint:api,model:'mock',protocol})}
}

test('first gateway delta reaches the client before the model finishes, preserving UTF-8 and usage',async t=>{
  let finish
  const {request,calls}=await setup(t,(_req,res)=>{
    res.writeHead(200,{'content-type':'text/event-stream'})
    res.write(':keepalive\r\n\r\n'+sse({choices:[{delta:{reasoning_content:'private'}}]}))
    res.write(chunk('你'))
    finish=()=>res.end(chunk('好！')+sse({choices:[],usage:{prompt_tokens:20,completion_tokens:5}})+sse('[DONE]'))
  })
  const response=await request()
  assert.match(response.headers.get('content-type'),/^application\/x-ndjson/)
  assert.equal(response.headers.get('x-accel-buffering'),'no')
  const reader=response.body.pipeThrough(new TextDecoderStream()).getReader()
  let result=''
  while(!result.includes('\n'))result+=(await reader.read()).value
  assert.deepEqual(parse(result),[{type:'delta',text:'你'}])
  finish()
  while(true){
    const {done,value}=await reader.read()
    if(done)break
    result+=value
  }
  assert.deepEqual(parse(result),[{type:'delta',text:'你'},{type:'delta',text:'好！'},
    {type:'done',text:'你好！',usage:{input:20,output:5}}])
  assert.equal(calls.length,1)
  assert.equal(calls[0].body.stream,true)
  assert.equal(calls[0].body.messages[1].content,task.prompt)
  assert.doesNotMatch(calls[0].body.messages[0].content,/只可|只返回|提案 JSON/)
})

test('individual protocol adapters only relay assistant text, never hidden, tool or diagnostic events',async t=>{
  const {request,personal,calls}=await setup(t,(req,res)=>{
    if(req.url==='/api/show'){
      res.end(JSON.stringify({details:{family:'offline'}}))
      return
    }
    if(req.url==='/api/chat'){
      res.writeHead(200,{'content-type':mime})
      for(const packet of [{message:{thinking:'private',content:'你'},done:false},
        {message:{content:'好'},done:false},{done:true,prompt_eval_count:5,eval_count:2}])res.write(JSON.stringify(packet)+'\n')
      return res.end()
    }
    res.writeHead(200,{'content-type':'text/event-stream'})
    if(req.url==='/v1/chat/completions'){
      res.end(sse({choices:[{delta:{reasoning_content:'private',content:'你'}}]})+chunk('好')+
        sse({choices:[{finish_reason:'stop'}],usage:{prompt_tokens:5,completion_tokens:2}})+sse('[DONE]'))
    }else if(req.url==='/v1/responses'){
      res.end(sse({type:'response.reasoning_summary_text.delta',delta:'private'})+
        sse({type:'response.output_text.delta',delta:'你'})+sse({type:'response.output_text.delta',delta:'好'})+
        sse({type:'response.completed',response:{status:'completed',usage:{input_tokens:5,output_tokens:2}}}))
    }else if(req.url==='/messages'){
      res.end(sse({type:'message_start',message:{usage:{input_tokens:5}}})+
        sse({type:'content_block_delta',delta:{type:'thinking_delta',thinking:'private'}})+
        sse({type:'content_block_delta',delta:{type:'input_json_delta',partial_json:'private'}})+
        sse({type:'content_block_delta',delta:{type:'text_delta',text:'你'}})+
        sse({type:'content_block_delta',delta:{type:'text_delta',text:'好'}})+
        sse({type:'message_delta',usage:{output_tokens:2}})+sse({type:'message_stop'}))
    }else if(req.url==='/models/mock:streamGenerateContent?alt=sse'){
      res.end(sse({candidates:[{content:{parts:[{thought:true,text:'private'},{text:'你'}]}}]})+
        sse({candidates:[{finishReason:'STOP',content:{parts:[{text:'好'}]}}],usageMetadata:{promptTokenCount:5,candidatesTokenCount:2}}))
    }else {res.end(sse({error:'unexpected path'}))}
  })
  for(const name of ['chat','responses','anthropic','gemini','ollama']){
    const target=name==='ollama'?{source:'ollama',model:'mock'}:personal(name)
    const result=await request(target)
    assert.deepEqual(parse(await result.text()),[
      {type:'delta',text:'你'},{type:'delta',text:'好'},{type:'done',text:'你好',usage:{input:5,output:2}},
    ],name)
    if(name!=='gemini')assert.equal(calls.at(-1).body.stream,true)
    assert.doesNotMatch(JSON.stringify(calls.at(-1).body),/json_object|responseMimeType|"format":"json"/)
  }
  assert.equal(calls.length,6)
  assert.deepEqual(calls[4],{path:'/api/show',body:{model:'mock'}})
})

test('one-byte network fragments and hidden inline tags never escape the text filter',async()=>{
  const payload=': ping\r\n\r\n'+['<thi','nk class=','"a">private','</thi','nk>你','好📹','<analysis>private</analysis>'].map(chunk).join('')+sse('[DONE]')
  const bytes=new TextEncoder().encode(payload)
  const body=new ReadableStream({start(c){for(const b of bytes)c.enqueue(new Uint8Array([b]));c.close()}})
  const log=[]
  const result=await streamCompletion(new Response(body),'chat',secret,text=>log.push(text))
  assert.equal(result.text,'你好📹')
  assert.equal(log.join(''),result.text)
  for(const agent of ['codex','claude','agy'])assert.doesNotMatch(agentCommand(agent,'你好').input,/仅生成|提案 JSON/)
  const agent=agentResult('claude',JSON.stringify({subtype:'success',result:'<think>private</think>普通回答'}))
  assert.equal(agent.text,'普通回答')
})

test('ignored stream:true returns a single done without retry, normal JSON requests remain compatible',async t=>{
  const {request,calls}=await setup(t,(_req,res)=>{
    res.end(JSON.stringify({choices:[{message:{content:'<think>private</think>你好',reasoning_content:'private'}}]},null,2))
  })
  assert.deepEqual(parse(await (await request()).text()),[{type:'done',text:'你好'}])
  assert.deepEqual(await (await request({},false)).json(),{text:'你好'})
  assert.deepEqual(calls.map(c=>c.body.stream),[true,false])
})

test('truncated, rejected and overlong streams never send a final document, including split credential echoes',async t=>{
  const {request,calls}=await setup(t,(_req,res,body)=>{
    const prompt=body.messages[1].content
    if(prompt==='unauthorized'){res.writeHead(401);res.end(secret);return}
    res.writeHead(200,{'content-type':'text/event-stream'})
    res.write(chunk('已收到'))
    if(prompt==='partial')return res.end()
    if(prompt==='split')return res.end(chunk(secret.slice(0,7))+chunk(secret.slice(7))+sse('[DONE]'))
    if(prompt==='overflow')return res.end(chunk('a'.repeat(128001))+sse('[DONE]'))
    if(prompt==='malformed')return res.end('data: '+secret+'\n\n')
    res.end(sse({error:{message:secret}}))
  })
  for(const prompt of ['partial','split','malformed','error','overflow']){
    const response=await request({prompt})
    const raw=await response.text()
    assert.ok(!raw.includes(secret.slice(0,7)))
    assert.deepEqual(parse(raw).map(p=>p.type),['delta','error'],prompt)
  }
  const denied=await request({prompt:'unauthorized'})
  assert.equal(denied.status,502)
  assert.match((await denied.json()).error,/认证失败/)
  assert.equal((await request({approved:false})).status,403)
  assert.equal(calls.length,6)
})

test('aborting a stream after first text closes upstream and releases the model slot',async t=>{
  let closed=false
  const {request,calls}=await setup(t,(_req,res,body)=>{
    res.writeHead(200,{'content-type':'text/event-stream'})
    res.once('close',()=>{closed=true})
    res.write(chunk('你好'))
    if(body.messages[1].content==='next')res.end(sse('[DONE]'))
  })
  const ctl=new AbortController()
  const response=await request({},true,AbortSignal.any([ctl.signal,AbortSignal.timeout(5000)]))
  const reader=response.body.getReader()
  assert.ok((await reader.read()).value.length)
  ctl.abort()
  await assert.rejects(reader.read(),e=>e.name==='AbortError')
  for(let i=0;i<100&&!closed;i++)await wait(10)
  assert.equal(closed,true)
  const next=await request({prompt:'next'})
  assert.equal(parse(await next.text()).at(-1).type,'done')
  assert.equal(calls.length,2)
})

test('a mid-stream timeout emits an error rather than a partial candidate',async t=>{
  const {request,calls}=await setup(t,(_req,res)=>{
    res.writeHead(200,{'content-type':'text/event-stream'})
    res.write(chunk('待完成'))
  },{FRAMECUT_AI_TIMEOUT_MS:'1000'})
  const events=parse(await (await request()).text())
  assert.deepEqual(events.map(x=>x.type),['delta','error'])
  assert.match(events[1].error,/超时/)
  assert.equal(calls.length,1)
})

test('opt-in thought streaming relays reasoning safely, accepts uppercase STOP, and reports length truncation clearly',async t=>{
  const {request}=await setup(t,(_req,res,body)=>{
    const prompt=body.messages[1].content
    res.writeHead(200,{'content-type':'text/event-stream'})
    if(prompt==='length'){
      res.write(chunk('截断一半'))
      return res.end(sse({choices:[{index:0,finish_reason:'length'}]})+sse('[DONE]'))
    }
    if(prompt==='leak-thought'){
      res.write(sse({choices:[{index:0,delta:{reasoning_content:'oops '+secret}}]}))
      return res.end(chunk('ok')+sse({choices:[{index:0,finish_reason:'stop'}]})+sse('[DONE]'))
    }
    res.write(sse({choices:[{index:0,delta:{reasoning_content:'先核对'}}]}))
    res.write(chunk('<think>再确认</think>最终答案'))
    res.end(sse({choices:[{index:0,finish_reason:'STOP'}]})+sse('[DONE]'))
  })
  // Default request without X-FrameCut-Stream-Thought hides reasoning, accepts uppercase STOP.
  const quiet=parse(await (await request({prompt:'ok'})).text())
  assert.deepEqual(quiet,[{type:'delta',text:'最终答案'},{type:'done',text:'最终答案'}])

  // Opt-in X-FrameCut-Stream-Thought emits thought events from both reasoning_content and <think> tags.
  const res=await fetch((await request({prompt:'ok'})).url,{
    method:'POST',
    headers:{'content-type':'application/json',accept:mime,'x-framecut-session':'mock-session','x-framecut-stream-thought':'1'},
    body:JSON.stringify({...task,prompt:'ok'}),
  })
  const events=parse(await res.text())
  assert.deepEqual(events,[
    {type:'thought',text:'先核对'},
    {type:'thought',text:'再确认'},
    {type:'delta',text:'最终答案'},
    {type:'done',text:'最终答案'},
  ])

  // Echoed API key in thought stream is still blocked before anything leaves the server!
  const leaked=await fetch(res.url,{
    method:'POST',
    headers:{'content-type':'application/json',accept:mime,'x-framecut-session':'mock-session','x-framecut-stream-thought':'1'},
    body:JSON.stringify({...task,prompt:'leak-thought'}),
  })
  const leakRaw=await leaked.text()
  assert.ok(!leakRaw.includes(secret))
  assert.equal(leaked.status,502)
  assert.match(JSON.parse(leakRaw).error,/敏感信息/)

  // finish_reason: length surfaces explicit truncation guidance.
  const trunc=parse(await (await request({prompt:'length'})).text())
  assert.equal(trunc.at(-1).type,'error')
  assert.match(trunc.at(-1).error,/长度上限被截断/)
})

test('verbose SSE reasoning envelopes over 2 MiB wire size still succeed when decoded text is within budget',async t=>{
  const pad='x'.repeat(420)
  const {request}=await setup(t,(_req,res)=>{
    res.writeHead(200,{'content-type':'text/event-stream'})
    // ~5500 frames * ~500 bytes = ~2.75 MiB raw SSE wire bytes, only ~5.5 KB decoded thought.
    for(let i=0;i<5500;i++){
      res.write('data: '+JSON.stringify({id:'chatcmpl-'+pad,choices:[{index:0,delta:{reasoning_content:'想'}}]})+'\n\n')
    }
    res.write(chunk('{"items":[]}'))
    res.end(sse({choices:[{index:0,finish_reason:'stop'}]})+sse('[DONE]'))
  })
  const res=await fetch((await request({prompt:'ok'})).url,{
    method:'POST',
    headers:{'content-type':'application/json',accept:mime,'x-framecut-session':'mock-session','x-framecut-stream-thought':'1'},
    body:JSON.stringify({...task,prompt:'ok'}),
  })
  const events=parse(await res.text())
  assert.equal(events.at(-1).type,'done')
  assert.equal(events.at(-1).text,'{"items":[]}')
})

test('an overlong thought stream stops relaying thoughts instead of failing the reply',async()=>{
  const big='想'.repeat(130000)
  const payload=sse({choices:[{index:0,delta:{reasoning_content:big}}]})+sse({choices:[{index:0,delta:{reasoning_content:big}}]})+
    sse({choices:[{index:0,delta:{reasoning_content:'不应出现'}}]})+chunk('最终答案')+sse({choices:[{index:0,finish_reason:'stop'}]})+sse('[DONE]')
  const thoughts=[],text=[]
  const result=await streamCompletion(new Response(payload),'chat',secret,t=>text.push(t),t=>thoughts.push(t))
  assert.equal(result.text,'最终答案')
  assert.equal(text.join(''),'最终答案')
  const shown=thoughts.join('')
  assert.equal(shown.length,130000+'\n…（思考内容过长，后续不再显示）'.length)
  assert.match(shown,/思考内容过长/)
  assert.doesNotMatch(shown,/不应出现/)
  // The same stream succeeds when thoughts are not requested.
  assert.equal((await streamCompletion(new Response(payload),'chat',secret,()=>{})).text,'最终答案')
})

test('latestThrottle coalesces rapid updates and always delivers the latest value',async()=>{
  const seen=[]
  const thoughts=latestThrottle(v=>seen.push(v),30)
  thoughts.push('a');thoughts.push('b');thoughts.push('c')
  assert.deepEqual(seen,['a'])
  await wait(70)
  assert.deepEqual(seen,['a','c'])
  thoughts.push('d');thoughts.push('e')
  assert.deepEqual(seen,['a','c','d'])
  thoughts.flush()
  assert.deepEqual(seen,['a','c','d','e'])
  await wait(70)
  thoughts.flush()
  assert.deepEqual(seen,['a','c','d','e'])
})
