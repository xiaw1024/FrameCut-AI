import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {once} from 'node:events'
import {editorServices} from '../server/editor-services.mjs'
import {RenderError} from '../server/contract.mjs'

// All endpoints are bound to this test process on random loopback ports.
// No real service credentials, enterprise addresses or user media are used.
const dummyOrigin='https://workspace.example.invalid'
const draft={approved:true,title:'Review fixture',content:'Synthetic transcript'}
const text={approved:true,source:'enterprise',prompt:'JSON test'}
const image={approved:true,prompt:'Fixture'}
const png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR3sAAAAASUVORK5CYII='
const review='/api/editor/v1/review'
const images='/api/editor/v1/images'
const policy='/api/editor/v1/policy'
const generate='/api/ai/v1/generate'
const caps='/api/ai/v1/capabilities'

async function serve(t,handler){
  const server=createServer(handler)
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>new Promise(ok=>{server.close(ok);server.closeAllConnections()}))
  return 'http://127.0.0.1:'+server.address().port
}
function environment(t,values){
  const previous=process.env
  process.env=values
  t.after(()=>{process.env=previous})
}
async function mockUpstream(t){
  const calls=[]
  const origin=await serve(t,async(req,res)=>{
    const chunks=[]
    for await(const chunk of req)chunks.push(chunk)
    const body=JSON.parse(Buffer.concat(chunks).toString('utf8'))
    calls.push({url:req.url,method:req.method,headers:req.headers,body})
    const json=data=>res.end(JSON.stringify(data))
    if(req.url==='/api/materials'){
      if(body.title==='redirect'){
        res.writeHead(307,{location:origin+'/unapproved'})
        return res.end()
      }
      if(body.title==='expired'){
        res.statusCode=401
        return json({error:'secret-fixture-token'})
      }
      if(body.title==='invalid-version')return json({id:5,version:'2'})
      return json({id:42,version:3,status:'draft',notes:'this must stay on the review host'})
    }
    if(req.url==='/v1/chat/completions')return json({choices:[{message:{content:'{"actions":[]}'}}]})
    if(req.url==='/v1/images/generations')return json({data:[{b64_json:png}]})
    res.writeHead(404);res.end()
  })
  return {origin,calls,values:{
    FRAMECUT_REVIEW_URL:origin+'/api/',FRAMECUT_REVIEW_TOKEN:'secret-fixture-token',
    FRAMECUT_AI_GATEWAY:origin+'/v1',FRAMECUT_AI_KEY:'secret-model-key',FRAMECUT_AI_MODEL:'approved-model',
    FRAMECUT_IMAGE_URL:origin+'/v1/images/generations',FRAMECUT_IMAGE_KEY:'secret-image-key',FRAMECUT_IMAGE_MODEL:'gpt-image-1',
  }}
}

async function workspace(t,options={publicOrigin:dummyOrigin}){
  const services=editorServices(options)
  t.after(()=>services.close())
  const base=await serve(t,async(req,res)=>{
    try{await services.handle(req,res)}
    catch(error){
      res.statusCode=error instanceof RenderError?error.status:500
      res.setHeader('content-type','application/json')
      res.end(JSON.stringify({error:error.message}))
    }
  })
  async function send(path,role,body,headers={}){
    const res=await fetch(base+path,{
      method:body?'POST':'GET',body:body?JSON.stringify(body):undefined,
      headers:{Origin:dummyOrigin,'Content-Type':'application/json',
        ...(services.token?{'X-FrameCut-Session':services.token}:{}),
        ...(role?{'X-FrameCut-Role':role}:{}),...headers},
    })
    const type=res.headers.get('content-type')
    const value=type?.startsWith('image/')?Buffer.from(await res.arrayBuffer()):await res.json()
    return {status:res.status,value,type}
  }
  return {send,services}
}

test('no configuration leaves host abilities disabled, a fixed image-only deployment still receives a page session',async t=>{
  environment(t,{})
  const offline=await workspace(t,{})
  assert.equal(offline.services.token,undefined)
  assert.equal((await offline.send(policy,'admin')).status,403)
  const {values,calls}=await mockUpstream(t)
  for(const k of ['FRAMECUT_IMAGE_URL','FRAMECUT_IMAGE_MODEL','FRAMECUT_IMAGE_KEY'])process.env[k]=values[k]
  const {send,services}=await workspace(t)
  assert.ok(services.token)
  assert.equal((await send(policy,'editor')).value.images,true)
  assert.equal((await send(images,'editor',image)).status,200)
  assert.equal((await send(generate,'admin',text)).status,403)
  assert.equal((await send(review,'admin',draft)).status,403)
  assert.deepEqual(calls.map(c=>c.url),['/v1/images/generations'])
})

test('trusted proxy role policy, per-page session and public/local isolation gate each endpoint',async t=>{
  const {values,calls,origin}=await mockUpstream(t)
  environment(t,{...values,FRAMECUT_AI_LOCAL:'1'})
  const {send}=await workspace(t,{publicOrigin:dummyOrigin,local:true})
  for(const role of [undefined,'unknown','Admin','reader','reviewer,admin']) {
    const r=await send(policy,role)
    assert.equal(r.status,200)
    assert.equal(r.value.role,'reader')
    assert.equal(r.value.local,false)
    assert.equal(r.value.model,false)
    assert.equal(r.value.images,false)
    assert.equal(r.value.review,false)
    assert.equal(r.value.reviewHost,undefined)
    for(const [path,body] of [[review,draft],[images,image],[generate,text],[caps,undefined]]) {
      assert.equal((await send(path,role,body)).status,403)
    }
  }
  for(const role of ['editor','reviewer','admin']){
    const r=await send(policy,role)
    assert.equal(r.value.role,role)
    assert.equal(r.value.images,true)
    assert.equal(r.value.model,true)
    assert.equal(r.value.review,role!=='editor')
    assert.equal(r.value.reviewHost,role==='editor'?undefined:new URL(origin).host)
    assert.ok(!JSON.stringify(r.value).includes('secret-'))
    const cap=(await send(caps,role)).value
    assert.equal(cap.personal,false)
    assert.equal(cap.ollama,false)
    assert.ok(cap.agents.every(a=>!a.available))
  }
  for(const [path,body] of [[policy,undefined],[review,draft],[images,image],[generate,text],[caps,undefined]]){
    assert.equal((await send(path,'admin',body,{'X-FrameCut-Session':'wrong'})).status,403)
  }
  for(const source of ['codex','claude','agy','personal','ollama']) {
    assert.equal((await send(generate,'admin',{...text,source})).status,403)
  }
  assert.equal((await send(review,'editor',draft)).status,403)
  assert.equal(calls.length,0)
})

test('a reviewer or administrator creates only a draft at the fixed target, never forwards extra fields or follows redirects',async t=>{
  const {values,calls,origin}=await mockUpstream(t)
  environment(t,values)
  const {send}=await workspace(t)
  for(const change of [{approved:false},{title:' '},{title:'x'.repeat(121)},{content:''},{content:'x'.repeat(100001)}]){
    assert.equal((await send(review,'reviewer',{...draft,...change})).status,400)
  }
  assert.equal((await send(review,'admin',draft,{'Content-Type':'text/plain'})).status,400)
  assert.equal(calls.length,0)
  for(const role of ['reviewer','admin']) {
    const response=await send(review,role,{
      ...draft,url:origin+'/unapproved',token:'never-forward',submit:true,approvedBy:'editor',files:['ignore'],
    })
    assert.deepEqual(response.value,{id:'42',version:3})
    const request=calls.at(-1)
    assert.equal(request.method,'POST')
    assert.equal(request.url,'/api/materials')
    assert.equal(request.headers.authorization,'Bearer '+values.FRAMECUT_REVIEW_TOKEN)
    assert.equal(request.headers['x-framecut-session'],undefined)
    assert.equal(request.headers['x-framecut-role'],undefined)
    assert.deepEqual(request.body,{title:draft.title,content:draft.content})
  }
  for(const title of ['redirect','expired','invalid-version']){
    const response=await send(review,'admin',{...draft,title})
    assert.equal(response.status,502)
    assert.ok(!JSON.stringify(response.value).includes('secret-'))
  }
  assert.equal(calls.length,5)
  assert.ok(calls.every(c=>c.url==='/api/materials'))
})

test('model and image permissions are separate from review approval and use distinct credentials',async t=>{
  const {values,calls,origin}=await mockUpstream(t)
  environment(t,values)
  const {send}=await workspace(t)
  for(const [path,body] of [[images,image],[generate,text]]){
    assert.equal((await send(path,'admin',{...body,approved:false})).status,403)
    assert.equal((await send(path,'admin',{...body,endpoint:origin+'/unapproved'})).status,400)
  }
  assert.equal(calls.length,0)
  const result=await send(generate,'editor',text)
  assert.equal(result.status,200)
  assert.deepEqual(result.value,{text:'{"actions":[]}'})
  const file=await send(images,'reviewer',image)
  assert.equal(file.status,200)
  assert.equal(file.type,'image/png')
  assert.equal(file.value.toString('base64'),png)
  assert.equal(calls[0].headers.authorization,'Bearer '+values.FRAMECUT_AI_KEY)
  assert.equal(calls[1].headers.authorization,'Bearer '+values.FRAMECUT_IMAGE_KEY)
  assert.deepEqual(calls.map(c=>c.url),['/v1/chat/completions','/v1/images/generations'])
})

test('review base configuration rejects embedded credentials, arbitrary plain HTTP and query strings',t=>{
  environment(t,{FRAMECUT_REVIEW_TOKEN:'fixture-only'})
  for(const url of ['http://example.invalid','https://name:pass@example.invalid','https://example.invalid/api?token=fake','https://example.invalid/api#id']){
    process.env.FRAMECUT_REVIEW_URL=url
    assert.throws(()=>editorServices({publicOrigin:dummyOrigin}),/审核地址/)
  }
})
