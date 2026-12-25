import {test} from 'node:test'
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {mkdtemp,readFile,rm} from 'node:fs/promises'
import {tmpdir,endianness} from 'node:os'
import {resolve,join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {randomUUID} from 'node:crypto'
import {createServer} from 'node:http'
import {runInNewContext} from 'node:vm'
import {allowed,caps,generate,models,needsReview,bridgeRoot as root} from '../server/native-policy.mjs'
import {prepare,bind} from '../scripts/native-setup.mjs'
import {connectorFetch, pairNative, disconnectNative, getNativeState} from '../src/native-connector.ts'

const extensionId='abcdefghijklmnopabcdefghijklmnop'
const site='https://video.example.com:8443'
const ext='chrome-extension://'+extensionId+'/'
const call=(path,body)=>({type:'call',id:randomUUID(),path,method:body?'POST':'GET',body})
const action=()=>call(generate,{source:'codex',prompt:'仅返回测试结果',approved:true})
const catalogBody={source:'personal',protocol:'chat',approved:true,apiKey:'fake-unusable-test-key',
  endpoint:'https://gateway.example.com/'}
const catalog=(edits={})=>call(models,{...catalogBody,...edits})
const personal=(edits={})=>call(generate,{...catalogBody,prompt:'仅返回测试结果',model:'example-model',...edits})
async function setup(t,port=5191) {
  const base=await mkdtemp(join(tmpdir(),'framecut-native-test-'))
  t.after(async()=>{await rm(base,{recursive:true,force:true})})
  const extension=await prepare(site,base)
  const manifest=await bind(extensionId,port,base)
  return {base,extension,manifest}
}

test('Installed native manifest pins one extension and one HTTPS host, rejects wildcard and credentials',async t=>{
  const {base,extension,manifest}=await setup(t)
  for (const value of ['http://video.example.com','https://user@video.example.com',
    'https://*.example.com','https://video.example.com/prefix','https://video.example.com/#test']) {
    await assert.rejects(prepare(value,base))
  }
  await assert.rejects(bind('*',5191,base))
  await assert.rejects(bind(extensionId,-1,base))
  const app=JSON.parse(await readFile(join(extension,'manifest.json'),'utf8'))
  assert.deepEqual(app.externally_connectable,{matches:['https://video.example.com/*']})
  assert.deepEqual(app.permissions,['nativeMessaging'])
  assert.deepEqual(JSON.parse(await readFile(manifest,'utf8')).allowed_origins,[ext])
  assert.equal(JSON.parse(await readFile(join(base,'native-settings.json'),'utf8')).site,site)
})
test('Native forwarding is an allowlist, never a terminal, arbitrary fetch, upload or enterprise API',()=>{
  assert.ok(allowed(action()))
  assert.ok(allowed(call(caps)))
  assert.ok(allowed(call(root+'pair',{projectId:'aaa',code:'12345678',transcript:false})))
  for (const path of [root+'invoke',root+'invite',root+'release','/api/render/v1/export','/api/editor/v1/review',
    'http://localhost/','/api/bridge/v1/../invoke',caps+'?test=true']) assert.ok(!allowed(call(path)))
  for (const fields of [{approved:false},{source:'enterprise'},{cmd:'test'},{source:'ollama',endpoint:'https://example.com'},
    {source:'personal',model:'model',protocol:'chat',apiKey:'fake',endpoint:'file:///project'}]) {
    assert.ok(!allowed(call(generate,{...action().body,...fields})))
  }
  assert.ok(!allowed({...action(),headers:{Authorization:'anything'}}))
  assert.ok(allowed({...personal(),stream:true}))
  for(const invalid of [{...catalog(),stream:true},{...call(caps),stream:true},{...action(),stream:'true'},
    {...action(),stream:true,confirmed:true},personal({stream:true})])assert.equal(allowed(invalid),false)
})
test('Fetching models requires a separate personal OpenAI-compatible approval with no generation payload',()=>{
  assert.equal(models,'/api/ai/v1/models')
  assert.ok(needsReview(models))
  assert.ok(allowed(catalog()))
  assert.ok(allowed(catalog({protocol:'responses',endpoint:'https://gateway.example.com/v1'})))
  const defaultProvider=catalog()
  delete defaultProvider.body.endpoint
  assert.ok(allowed(defaultProvider))
  assert.ok(!allowed(call(models)))
  assert.ok(!allowed({...catalog(),path:models+'?debug=1'}))
  assert.ok(!allowed({...catalog(),headers:{Authorization:'private'}}))
  for (const invalid of [
    {source:'enterprise'}, {source:'ollama'}, {source:'codex'}, {protocol:'anthropic'}, {protocol:'gemini'},
    {protocol:'ollama'}, {approved:false}, {approved:'true'}, {apiKey:''}, {apiKey:'abc\r\ndef'},
    {prompt:'restricted'}, {model:'example'}, {projectId:'private'}, {attachments:[]}, {cmd:'ignored'},
  ]) assert.ok(!allowed(catalog(invalid)))
})
test('Both personal operations accept custom HTTPS bases only, without secrets, operation names or extra fields',()=>{
  const base='https://custom.example.net:8443/tenant/Alpha/api/v2'
  for (const request of [catalog,personal]) {
    for (const endpoint of ['',base,base+'/', 'https://custom.example.net','https://custom.example.org/tenant']) {
      assert.ok(allowed(request({endpoint})))
    }
    for (const endpoint of ['http://custom.example.org','http://localhost:8080/v1','https:///custom.example.org',
      'https://secret@example.org/v1','https://key:secret@example.org','file:///secret',
      base+'?apiKey=x',base+'#token',base+'/../data',base+'/%2Fmodels',base+'/./',base+'\\messages',
      base+'/'+catalogBody.apiKey,base+'/models/',base+'/Chat/Completions',base+'/RESPONSES//',
      base+'/messages',base+'/api/chat',base+'/models/example:generateContent']) {
      assert.ok(!allowed(request({endpoint})),endpoint)
    }
    for (const fields of [{token:'abc'},{apiKey:'key\nabc'},{headers:{}},{auth:'abc'},{approved:false}]) {
      assert.ok(!allowed(request(fields)))
    }
  }
  assert.ok(!allowed(personal({prompt:'key='+catalogBody.apiKey})))
  assert.ok(!allowed(personal({model:catalogBody.apiKey})))
  assert.ok(!allowed(call(generate,{...action().body,source:'ollama',model:'test\ntrust'})))
})
test('Hosted tab forwards catalog requests only after pairing and tracks the specific approval until cancellation',async t=>{
  const before={window:globalThis.window,location:globalThis.location}
  const sent=[]
  const listen=()=>({addListener(fn){this.receive=fn}})
  const port={onMessage:listen(),onDisconnect:listen(),disconnect(){},postMessage(message){sent.push(message)}}
  globalThis.location={protocol:'https:'}
  globalThis.window={chrome:{runtime:{connect:()=>port}},setTimeout,clearTimeout,setInterval,clearInterval,
    addEventListener(){},removeEventListener(){}}
  t.after(()=>{
    disconnectNative()
    for(const [k,v] of Object.entries(before)) {
      if (v===undefined) delete globalThis[k]
      else globalThis[k]=v
    }
  })
  const list=signal=>connectorFetch(models,{signal,method:'POST',body:JSON.stringify(catalogBody)})
  await assert.rejects(list(),/未连接/)
  pairNative(extensionId)
  port.onMessage.receive({type:'connected'})
  assert.equal(getNativeState().trusted,false)
  port.onMessage.receive({type:'trust',active:true})
  assert.equal(getNativeState().trusted,true)
  const stop=new AbortController()
  const first=list(stop.signal)
  const request=sent.at(-1)
  assert.deepEqual(request.body,catalogBody)
  assert.equal(request.path,models)
  assert.ok(allowed(request))
  port.onMessage.receive({id:request.id,type:'review'})
  assert.ok(getNativeState().review)
  const second=list()
  port.onMessage.receive({id:sent.at(-1).id,type:'error',error:'等待前一请求'})
  await assert.rejects(second,/等待前一请求/)
  assert.ok(getNativeState().review)
  stop.abort()
  await assert.rejects(first,{name:'AbortError'})
  assert.deepEqual(sent.at(-1),{id:request.id,type:'cancel'})
  assert.ok(!getNativeState().review)
  const third=list()
  const id=sent.at(-1).id
  port.onMessage.receive({id,type:'review'})
  port.onMessage.receive({id,type:'approved'})
  assert.ok(!getNativeState().review)
  port.onMessage.receive({id,type:'result',status:200,data:{models:['one','two']}})
  assert.deepEqual(await (await third).json(),{models:['one','two']})
  const run=signal=>connectorFetch(generate,{method:'POST',headers:{Accept:'application/x-ndjson'},signal,
    body:JSON.stringify(personal().body)})
  const legacy=run()
  assert.equal(sent.at(-1).stream,undefined)
  port.onMessage.receive({id:sent.at(-1).id,type:'result',status:200,data:{text:'一次返回'}})
  assert.deepEqual(await (await legacy).json(),{text:'一次返回'})
  disconnectNative()
  assert.equal(getNativeState().trusted,false)
  pairNative(extensionId)
  port.onMessage.receive({type:'connected',stream:true})
  const streamed=run()
  const streamId=sent.at(-1).id
  assert.equal(sent.at(-1).stream,true)
  port.onMessage.receive({id:streamId,type:'review'})
  assert.equal(getNativeState().review,true)
  port.onMessage.receive({id:streamId,type:'approved'})
  port.onMessage.receive({id:streamId,type:'delta',text:'你好'})
  assert.equal(getNativeState().review,false)
  const response=await streamed
  assert.match(response.headers.get('content-type'),/^application\/x-ndjson/)
  const reader=response.body.pipeThrough(new TextDecoderStream()).getReader()
  assert.deepEqual(JSON.parse((await reader.read()).value),{type:'delta',text:'你好'})
  port.onMessage.receive({id:streamId,type:'result',status:200,data:{text:'你好',usage:{input:5,output:2}}})
  assert.deepEqual(JSON.parse((await reader.read()).value),{type:'done',text:'你好',usage:{input:5,output:2}})
  assert.equal((await reader.read()).done,true)
  const oneShot=run()
  port.onMessage.receive({id:sent.at(-1).id,type:'result',status:200,data:{text:'兼容'}})
  assert.deepEqual(await (await oneShot).json(),{text:'兼容'})
  for(const cancel of ['signal','reader','disconnect']){
    const stop=new AbortController()
    const pending=run(stop.signal),id=sent.at(-1).id
    port.onMessage.receive({id,type:'delta',text:'收到'})
    const bytes=(await pending).body.getReader()
    await bytes.read()
    if(cancel==='disconnect'){
      disconnectNative()
      assert.equal(JSON.parse(new TextDecoder().decode((await bytes.read()).value)).type,'error')
      assert.equal((await bytes.read()).done,true)
      continue
    }
    if(cancel==='reader')await bytes.cancel()
    else {stop.abort();await assert.rejects(bytes.read(),{name:'AbortError'})}
    assert.deepEqual(sent.at(-1),{type:'cancel',id})
    port.onMessage.receive({id,type:'delta',text:'stale'})
  }
})
test('Native messaging subprocess keeps session and bridge capabilities out of the hosted page',{timeout:15_000},async t=>{
  const secret=randomUUID()
  const agentToken=randomUUID()
  let generated=0, closed=false, listed=0,finishStream
  const service=createServer(async(req,res)=>{
    const reply=b=>{res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify(b))}
    if (req.url==='/') {
      res.setHeader('Content-Type','text/html')
      return res.end('<meta name="framecut-session" data-local="yes" content="'+secret+'">')
    }
    assert.equal(req.headers.origin,'http://127.0.0.1:'+service.address().port)
    assert.equal(req.headers['x-framecut-session'],secret)
    const bytes=[]
    for await (const chunk of req) bytes.push(chunk)
    const b=bytes.length ? JSON.parse(Buffer.concat(bytes).toString('utf8')) : {}
    if (req.url===caps) return reply({version:1,enterprise:{model:'private'},personal:true,agents:[],ollama:false,maxChars:32000,busy:false})
    if (req.url===models) {
      listed++
      assert.equal(req.method,'POST')
      assert.deepEqual(b,catalogBody)
      if (listed===1) return reply({models:['model-x','model-y'],credential:b.apiKey,debug:secret})
      if (listed===2) return reply({models:[{id:'model-x',credential:b.apiKey}]})
      if (listed===3) return reply({models:['id-'+b.apiKey]})
      res.writeHead(listed===4?401:403,{'Content-Type':'application/json'})
      return res.end(JSON.stringify({error:'Bearer '+b.apiKey+' '+secret}))
    }
    if (req.url===generate) {
      generated++
      if(req.headers.accept==='application/x-ndjson'){
        assert.equal(b.apiKey,catalogBody.apiKey)
        if(b.prompt==='fallback')return reply({text:'兼容',debug:secret})
        res.writeHead(200,{'content-type':'application/x-ndjson; charset=utf-8'})
        const send=event=>res.write(JSON.stringify(event)+'\n')
        if(b.prompt==='split'){
          send({type:'delta',text:'文字'+secret.slice(0,8)})
          finishStream=()=>{send({type:'delta',text:secret.slice(8)});res.end()}
        }else if(b.prompt==='broken'){
          send({type:'delta',text:'文字'})
          finishStream=()=>res.end()
        }else{
          send({type:'delta',text:'你好',diagnostic:secret})
          finishStream=()=>{
            send({type:'done',text:'你好',usage:{input:3,output:4,diagnostic:b.apiKey},diagnostic:secret})
            res.end()
          }
        }
        return
      }
      assert.deepEqual(b,action().body)
      return reply({text:'accepted',private:secret})
    }
    if (req.url===root+'pair') return reply({token:agentToken,client:'Desktop test',expiresAt:Date.now()+10000})
    if (req.url===root+'poll' || req.url===root+'close') {
      assert.equal(b.token,agentToken)
      if (req.url===root+'close') closed=true
      return reply({request:null})
    }
    assert.fail('Unexpected request')
  })
  service.listen(0,'127.0.0.1')
  await once(service,'listening')
  t.after(async()=>{service.closeAllConnections();await new Promise(done=>service.close(done))})
  const {base}=await setup(t,service.address().port)
  const start=id=>spawn(process.execPath,[resolve('server/native-host.mjs'),join(base,'native-settings.json'),id],
    {windowsHide:true,stdio:['pipe','pipe','inherit']})
  const bad=start('chrome-extension://invalid/')
  assert.equal((await once(bad,'exit'))[0],1)
  const host=start(ext)
  t.after(()=>{if(host.exitCode===null)host.kill()})
  const waiting=[]
  let buffer=Buffer.alloc(0)
  const le=endianness()==='LE'
  host.stdout.on('data',chunk=>{
    buffer=Buffer.concat([buffer,chunk])
    while (buffer.length>=4) {
      const length=le?buffer.readUInt32LE():buffer.readUInt32BE()
      if (length+4>buffer.length) return
      const text=buffer.subarray(4,length+4).toString('utf8')
      buffer=buffer.subarray(length+4)
      assert.ok(!text.includes(secret) && !text.includes(agentToken) && !text.includes(catalogBody.apiKey))
      waiting.shift()(JSON.parse(text))
    }
  })
  const post=message=>new Promise(done=>{
    waiting.push(done)
    const body=Buffer.from(JSON.stringify({...message,site}))
    const header=Buffer.alloc(4)
    if(le)header.writeUInt32LE(body.length);else header.writeUInt32BE(body.length)
    host.stdin.write(header)
    host.stdin.write(body)
  })
  const request=(request,confirmed=false)=>post({type:'request',request,confirmed})
  assert.deepEqual(await post({type:'start'}),{type:'ready',stream:true})
  assert.equal((await request(call(caps))).data.enterprise,null)
  assert.equal((await request(catalog())).type,'error')
  assert.equal((await request(catalog({prompt:'blocked'}),true)).type,'error')
  assert.equal((await request(catalog({endpoint:'https://api.example.net/v1/models'}),true)).type,'error')
  assert.equal((await request(personal({endpoint:'https://api.example.net/v1/responses'}),true)).type,'error')
  assert.equal(listed,0)
  assert.deepEqual((await request(catalog(),true)).data,{models:['model-x','model-y']})
  for (const status of [502,502,401,403]) {
    const failure=await request(catalog(),true)
    assert.equal(failure.status,status)
    assert.deepEqual(Object.keys(failure.data),['error'])
    assert.doesNotMatch(failure.data.error,/Bearer|白名单|本机未允许|管理员/)
  }
  assert.equal(listed,5)
  assert.equal((await request(action())).type,'error')
  assert.equal(generated,0)
  assert.deepEqual((await request(action(),true)).data,{text:'accepted'})
  assert.equal(generated,1)
  const stream=prompt=>({...personal({prompt}),stream:true})
  assert.equal((await request(stream('test'))).type,'error')
  assert.equal(generated,1)
  for(const prompt of ['test','split','broken']){
    const item=stream(prompt)
    const delta=await request(item,true)
    assert.deepEqual(delta,{id:item.id,type:'delta',text:prompt==='test'?'你好':'文字'})
    const last=new Promise(resolve=>waiting.push(resolve))
    finishStream()
    const result=await last
    if(prompt==='test')assert.deepEqual(result,{id:item.id,type:'result',status:200,data:{text:'你好',usage:{input:3,output:4}}})
    else assert.equal(result.type,'error')
  }
  assert.deepEqual((await request(stream('fallback'),true)).data,{text:'兼容'})
  const projectId='tab'
  const pair=call(root+'pair',{projectId,code:'76543210',transcript:true})
  assert.equal((await request(pair)).type,'error')
  const {data}=await request(pair,true)
  assert.notEqual(data.token,agentToken)
  assert.equal((await request(call(root+'poll',{token:'fake',projectId}))).type,'error')
  assert.equal((await request(call(root+'poll',{token:data.token,projectId}))).data.request,null)
  const ended=once(host,'exit')
  host.stdin.end()
  assert.equal((await ended)[0],0)
  assert.ok(closed)
})
async function simulatedExtension(t) {
  const {extension}=await setup(t)
  const listen=()=>({addListener(fn){this.send=fn}})
  const external=listen(), internal=listen()
  const hosts=new Map()
  let active
  const runtime={id:extensionId,onConnectExternal:external,onMessage:internal,connectNative:()=>hosts.get(active),getURL:path=>ext+path}
  const original=globalThis.chrome
  const ports=[]
  globalThis.chrome={runtime,tabs:{query:async()=>[{id:active}]},action:{setBadgeText:async()=>{}}}
  t.after(()=>{
    for (const port of ports) port.onDisconnect.send?.()
    globalThis.chrome=original
  })
  await import(pathToFileURL(join(extension,'worker.mjs')).href)
  return function tab(id) {
    const forwarded=[], page=[]
    const fakeHost={postMessage:m=>forwarded.push(m),onMessage:listen(),onDisconnect:listen(),disconnect(){}}
    hosts.set(id,fakeHost)
    const receiver={tab:{id},frameId:0,origin:site,url:site+'/editor'}
    const web={sender:receiver,name:'framecut-editor-v1',onMessage:listen(),onDisconnect:listen(),
      postMessage:m=>page.push(m),disconnect(){}}
    ports.push(web)
    const popup=msg=>new Promise(resolve=>{
      active=id
      internal.send(msg,{id:extensionId,url:ext+'popup.html'},resolve)
    })
    const read=()=>popup({type:'read'})
    const decide=async(approved,remember=false)=>popup({type:'decide',nonce:(await read()).nonce,approved,remember})
    async function pair(stream=false) {
      external.send(web)
      assert.ok((await popup({type:'pair',nonce:(await read()).nonce,code:page[0].code})).ok)
      fakeHost.onMessage.send({type:'ready',stream})
    }
    return {receiver,external,internal,web,fakeHost,forwarded,page,popup,pair,read,decide,extension}
  }
}
test('Approved streaming is negotiated, stays bound to the request, and cancellation drops late packets',async t=>{
  const tab=await simulatedExtension(t)
  const current=tab(5),legacy=tab(6)
  await current.pair(true)
  await legacy.pair(false)
  const stream=(extra={})=>({...personal(extra),stream:true})
  assert.deepEqual(current.page.at(-1),{type:'connected',stream:true})
  assert.deepEqual(legacy.page.at(-1),{type:'connected',stream:false})
  legacy.web.onMessage.send(stream())
  assert.equal(legacy.page.at(-1).type,'error')
  const {page,forwarded,fakeHost,web,read,decide}=current
  const request=stream({protocol:'gemini'})
  const {id}=request
  web.onMessage.send(request)
  assert.equal((await read()).destination,'https://gateway.example.com/models/example-model:streamGenerateContent?alt=sse')
  assert.equal(forwarded.length,1)
  fakeHost.onMessage.send({type:'delta',id,text:'before approval'})
  assert.equal(page.at(-1).type,'review')
  await decide(true,true)
  assert.deepEqual(forwarded.at(-1),{site,type:'request',request,confirmed:true})
  for(const text of ['你','好']){
    fakeHost.onMessage.send({type:'delta',id,text,diagnostic:catalogBody.apiKey})
    assert.deepEqual(page.at(-1),{type:'delta',id,text})
  }
  fakeHost.onMessage.send({type:'result',id,status:200,data:{text:'你好'}})
  assert.equal(page.at(-1).type,'result')
  fakeHost.onMessage.send({type:'delta',id,text:'stale'})
  assert.equal(page.at(-1).type,'result')
  const next=stream({protocol:'gemini'})
  web.onMessage.send(next)
  assert.equal(forwarded.at(-1).confirmed,true)
  fakeHost.onMessage.send({type:'delta',id:next.id,text:'a'})
  web.onMessage.send({type:'cancel',id:next.id})
  assert.deepEqual(forwarded.at(-1),{site,type:'cancel',id:next.id})
  fakeHost.onMessage.send({type:'delta',id:next.id,text:'stale'})
  assert.equal(page.at(-1).text,'a')
  assert.ok(!JSON.stringify(page).includes(catalogBody.apiKey))
  web.onMessage.send(personal({protocol:'gemini'}))
  assert.equal((await read()).mode,'generate')
})

test('Extension popup must authorize the active tab and each model call with a fresh challenge',{timeout:8500},async t=>{
  const tab=await simulatedExtension(t)
  const {receiver,external,internal,web,fakeHost,forwarded,page,popup}=tab(1)
  let rejected=false
  external.send({...web,sender:{...receiver,frameId:1},disconnect:()=>{rejected=true}})
  assert.ok(rejected)
  rejected=false
  external.send({...web,sender:{...receiver,origin:'https://video.example.com'},disconnect:()=>{rejected=true}})
  assert.ok(rejected)
  external.send(web)
  const pair=await popup({type:'read'})
  assert.equal(pair.mode,'pair')
  assert.equal(internal.send({type:'pair'},receiver,()=>{}),false)
  assert.ok((await popup({type:'pair',nonce:pair.nonce,code:'wrong'})).error)
  assert.equal(forwarded.length,0)
  assert.ok((await popup({type:'pair',nonce:pair.nonce,code:page[0].code})).ok)
  assert.equal(forwarded[0].type,'start')
  fakeHost.onMessage.send({type:'ready'})
  const first=action()
  web.onMessage.send(first)
  const review=await popup({type:'read'})
  assert.equal(review.mode,'generate')
  assert.equal(forwarded.length,1)
  assert.ok((await popup({type:'decide',nonce:review.nonce,approved:true})).ok)
  assert.equal(forwarded[1].request.id,first.id)
  web.onMessage.send(action())
  assert.ok((await popup({type:'decide',nonce:review.nonce,approved:true})).error)
  assert.equal(forwarded.length,2)
  assert.ok((await popup({type:'decide',nonce:(await popup({type:'read'})).nonce,approved:false})).ok)
  assert.equal(forwarded.length,2)
  const listing=catalog()
  web.onMessage.send(listing)
  const modelReview=await popup({type:'read'})
  assert.deepEqual(modelReview,{mode:'models',site,nonce:modelReview.nonce,protocol:'chat',
    destination:'https://gateway.example.com/v1/models'})
  assert.ok((await popup({type:'decide',nonce:review.nonce,approved:true})).error)
  assert.equal(forwarded.length,2)
  assert.ok((await popup({type:'decide',nonce:modelReview.nonce,approved:true})).ok)
  assert.deepEqual(forwarded[2],{site,type:'request',confirmed:true,request:listing})
  const next=catalog({protocol:'responses',endpoint:'https://gateway.example.com/v1/'})
  web.onMessage.send(next)
  const second=await popup({type:'read'})
  assert.notEqual(second.nonce,modelReview.nonce)
  assert.equal(second.destination,modelReview.destination)
  assert.equal(second.protocol,'responses')
  assert.ok((await popup({type:'decide',nonce:modelReview.nonce,approved:true})).error)
  assert.ok((await popup({type:'decide',nonce:second.nonce,approved:false})).ok)
  assert.equal(forwarded.length,3)
  const withoutEndpoint=catalog()
  delete withoutEndpoint.body.endpoint
  web.onMessage.send(withoutEndpoint)
  assert.equal((await popup({type:'read'})).destination,'https://api.openai.com/v1/models')
  web.onMessage.send({type:'cancel',id:withoutEndpoint.id})
  assert.equal((await popup({type:'read'})).mode,'connected')
  const custom='https://tenant.example.net:9443'
  const nested=custom+'/workspaces/UserA/compatible/v2'
  for (const [request,target] of [
    [catalog({protocol:'responses',endpoint:custom}),custom+'/v1/models'],
    [catalog({endpoint:nested+'/'}),nested+'/models'],
    [personal({endpoint:''}),'https://api.openai.com/v1/chat/completions'],
    [personal({endpoint:custom+'/'}),custom+'/v1/chat/completions'],
    [personal({protocol:'responses',endpoint:custom}),custom+'/v1/responses'],
    [personal({protocol:'responses',endpoint:nested+'/'}),nested+'/responses'],
    [personal({endpoint:custom+'/teamA'}),custom+'/teamA/chat/completions'],
    [personal({protocol:'anthropic',endpoint:custom+'/'}),custom+'/messages'],
    [personal({protocol:'gemini',endpoint:nested}),nested+'/models/example-model:generateContent'],
  ]) {
    web.onMessage.send(request)
    const display=await popup({type:'read'})
    assert.equal(display.destination,target)
    assert.equal(display.mode,request.path===models?'models':'generate')
    assert.equal(display.prompt,request.body.prompt)
    assert.ok(!JSON.stringify(display).includes(catalogBody.apiKey))
    assert.ok((await popup({type:'decide',nonce:modelReview.nonce,approved:true})).error)
    assert.ok((await popup({type:'decide',nonce:display.nonce,approved:false})).ok)
  }
  web.onMessage.send(personal({endpoint:nested+'/chat/completions'}))
  assert.equal(page.at(-1).type,'error')
  assert.match(page.at(-1).error,/HTTPS 基础地址/)
  assert.equal((await popup({type:'read'})).mode,'connected')
  assert.equal(forwarded.length,3)
  assert.ok(!JSON.stringify(page).includes(catalogBody.apiKey))
  web.onMessage.send(call(root+'pair',{code:'12345678',projectId:'A',transcript:true}))
  const notice=await popup({type:'read'})
  assert.equal(notice.mode,'mcp')
  assert.ok(notice.transcript)
  assert.ok((await popup({type:'revoke',nonce:notice.nonce})).ok)
})

test('Trust belongs to one paired tab, one model and one canonical destination; list and MCP pairing always prompt',async t=>{
  const tab=await simulatedExtension(t)
  const a=tab(1), b=tab(2)
  await a.pair()
  await b.pair()
  const send=a.web.onMessage.send
  for (const forged of [personal({remember:true}),{...personal(),trust:true},{...personal(),confirmed:true}]) {
    send(forged)
    assert.equal(a.page.at(-1).type,'error')
  }
  send(personal())
  const challenge=await a.read()
  const grant={type:'decide',nonce:challenge.nonce,approved:true,remember:true}
  assert.equal(a.internal.send(grant,a.receiver,()=>{}),false)
  assert.ok((await b.popup(grant)).error)
  assert.equal(a.forwarded.length,1)
  assert.ok((await a.popup(grant)).ok)
  assert.equal(a.forwarded.at(-1).confirmed,true)
  const connected=await a.read()
  assert.deepEqual(connected.trust,{source:'personal',model:'example-model',protocol:'chat',
    destination:'https://gateway.example.com/v1/chat/completions'})
  assert.ok(!JSON.stringify(connected).includes(catalogBody.apiKey))
  assert.ok(!JSON.stringify(connected).includes(challenge.prompt))
  assert.ok(a.page.some(event=>event.type==='trust'&&event.active))
  assert.ok((await a.popup(grant)).error)
  const repeat=personal({prompt:'新的请求',endpoint:'https://gateway.example.com/v1/'})
  send(repeat)
  assert.deepEqual(a.forwarded.at(-1),{site,type:'request',request:repeat,confirmed:true})
  assert.deepEqual(a.page.at(-1),{type:'approved',id:repeat.id})
  assert.equal((await a.read()).mode,'connected')
  b.web.onMessage.send(personal())
  assert.equal((await b.read()).mode,'generate')
  assert.equal(b.forwarded.length,1)
  assert.ok((await b.decide(false)).ok)
  for (const different of [personal({model:'other'}),personal({protocol:'responses'}),
    personal({endpoint:'https://other.example.net'}),personal({endpoint:'https://gateway.example.com/team'}),
    call(generate,{...action().body,source:'ollama',model:'example-model'}),action()]) {
    send(different)
    assert.equal((await a.read()).mode,'generate')
    assert.ok((await a.decide(false,true)).ok)
    assert.deepEqual((await a.read()).trust,connected.trust)
  }
  assert.equal(a.forwarded.length,3)
  for (const other of [catalog(),call(root+'pair',{code:'12345678',projectId:'test',transcript:true})]) {
    send(other)
    assert.equal((await a.read()).mode,other.path===models?'models':'mcp')
    assert.ok((await a.decide(true,true)).ok)
    assert.deepEqual((await a.read()).trust,connected.trust)
    send({...other,id:randomUUID()})
    assert.equal(a.page.at(-1).type,'review')
    await a.decide(false)
  }
  const ollama=call(generate,{...action().body,source:'ollama',model:'llama:latest'})
  send(ollama)
  assert.ok((await a.decide(true,true)).ok)
  assert.deepEqual((await a.read()).trust,{source:'ollama',model:'llama:latest'})
  send({...ollama,id:randomUUID()})
  assert.equal(a.page.at(-1).type,'approved')
  send(personal())
  assert.equal(a.page.at(-1).type,'review')
  await a.decide(false)
  assert.ok(!JSON.stringify(a.page).includes(catalogBody.apiKey))
})

test('Agent trust expires with the pair and is not shared by other agents or a reconnected tab',async t=>{
  const tab=await simulatedExtension(t)
  const a=tab(3)
  await a.pair()
  a.web.onMessage.send(action())
  await a.decide(true,true)
  assert.deepEqual((await a.read()).trust,{source:'codex'})
  a.web.onMessage.send(action())
  assert.equal(a.page.at(-1).type,'approved')
  for (const source of ['claude','agy']) {
    a.web.onMessage.send(call(generate,{...action().body,source}))
    assert.equal(a.page.at(-1).type,'review')
    await a.decide(false)
  }
  a.web.onDisconnect.send()
  a.web.onMessage.send(action())
  assert.equal(a.forwarded.length,3)
  const b=tab(3)
  await b.pair()
  b.web.onMessage.send(action())
  assert.equal(b.page.at(-1).type,'review')
  await b.decide(true,true)
  const {expiresAt}=await b.read()
  assert.ok(expiresAt>Date.now() && expiresAt<=Date.now()+30*60_000)
  t.mock.method(Date,'now',()=>expiresAt+1)
  b.web.onMessage.send(action())
  assert.equal(b.page.at(-1).type,'closed')
  assert.equal(b.forwarded.length,2)
  assert.equal((await b.read()).mode,'idle')
})

test('A tab lost during the approval acknowledgement cannot submit the trusted request',async t=>{
  const tab=await simulatedExtension(t)
  const a=tab(6)
  await a.pair()
  a.web.onMessage.send(action())
  await a.decide(true,true)
  const before=a.forwarded.length
  a.web.postMessage=()=>{throw Error('disconnected')}
  a.web.onMessage.send(action())
  assert.equal(a.forwarded.length,before)
  assert.equal((await a.read()).mode,'idle')
})

test('The popup defaults to one request, describes Agent scope and lets the user revoke without disconnecting',async t=>{
  const tab=await simulatedExtension(t)
  const a=tab(4)
  await a.pair()
  const html=await readFile(join(a.extension,'popup.html'),'utf8')
  const script=await readFile(join(a.extension,'popup.js'),'utf8')
  async function openPopup() {
    const dom=Object.fromEntries([...html.matchAll(/<[^>]+\bid="([^"]+)"[^>]*>/g)]
      .map(([tag,id])=>[id,{hidden:tag.includes(' hidden'),checked:tag.includes(' checked')}]))
    await runInNewContext(script,{document:{getElementById:id=>dom[id]},window:{close(){}},
      chrome:{runtime:{sendMessage:a.popup}}})
    return dom
  }
  const submit=async ui=>{
    ui.form.onsubmit({preventDefault(){}})
    await new Promise(resolve=>setImmediate(resolve))
  }
  a.web.onMessage.send(action())
  const once=await openPopup()
  assert.equal(once.trust.hidden,false)
  assert.equal(once.remember.checked,false)
  assert.match(once.note.textContent,/Codex.*\n.*实际模型和云端服务/)
  await submit(once)
  assert.equal((await a.read()).trust,undefined)
  a.web.onMessage.send(action())
  const optIn=await openPopup()
  optIn.remember.checked=true
  optIn.remember.onchange()
  assert.equal(optIn.ok.textContent,'允许并信任')
  await submit(optIn)
  const connected=await openPopup()
  assert.equal(connected.trusted.hidden,false)
  assert.match(connected.current.textContent,/Codex/)
  assert.equal(connected.trust.hidden,true)
  await connected.forget.onclick()
  assert.equal((await a.read()).mode,'connected')
  assert.equal((await a.read()).trust,undefined)
  assert.deepEqual(a.page.at(-1),{type:'trust',active:false})
  a.web.onMessage.send(action())
  assert.equal(a.page.at(-1).type,'review')
  await a.decide(false)
  a.web.onMessage.send(catalog())
  assert.equal((await openPopup()).trust.hidden,true)
})

test('Raw generation errors and usage diagnostics never reach the hosted page, including trusted requests',async t=>{
  const tab=await simulatedExtension(t)
  const a=tab(5)
  await a.pair()
  const secret='Bearer '+catalogBody.apiKey+' private stderr'
  for (const reply of [
    {type:'result',status:403,data:{error:secret}},
    {type:'result',status:502,data:{error:secret},debug:secret},
    {type:'error',error:secret},
    {type:'result',status:200,data:{error:secret}},
    {type:'result',status:200,data:{error:secret,text:secret}},
    {type:'result',status:200,data:{text:'ok',usage:{input:3,output:5,debug:secret},debug:secret}},
  ]) {
    const request=personal()
    a.web.onMessage.send(request)
    if (a.page.at(-1).type==='review') assert.ok((await a.decide(true,true)).ok)
    a.fakeHost.onMessage.send({...reply,id:request.id})
    const result=a.page.at(-1)
    assert.equal(result.id,request.id)
    if (reply.data?.text==='ok') assert.deepEqual(result.data,{text:'ok',usage:{input:3,output:5}})
    else assert.ok(result.error||result.data.error)
  }
  assert.ok(!JSON.stringify(a.page).includes(catalogBody.apiKey))
  assert.equal(a.page.filter(reply=>reply.type==='review').length,1)
})
