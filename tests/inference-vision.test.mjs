import test from 'node:test'
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {once} from 'node:events'
import {setTimeout as wait} from 'node:timers/promises'
import {visionEnabled,searchVision} from '../server/inference-vision.mjs'

// Tiny baseline JPEG fixture, one 8x8 grayscale block and one metadata segment.
const prefix='data:image/jpeg;base64,'
function frame(id='f1',width=8,height=8) {
  const table=kind=>Buffer.from([255,196,0,20,kind,1,...Array(15).fill(0),0])
  const jpeg=Buffer.concat([
    Buffer.from([255,216,255,225,0,9]),Buffer.from('private'),
    Buffer.from([255,219,0,67,0,...Array(64).fill(1)]),
    Buffer.from([255,192,0,11,8,height>>>8,height&255,width>>>8,width&255,1,1,17,0]),
    table(0),table(16),
    Buffer.from([255,218,0,8,1,1,0,0,63,0,63,255,217]),
  ])
  return {id,data:prefix+jpeg.toString('base64')}
}
async function serve(t,handler) {
  const server=createServer(handler)
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>new Promise(ok=>{server.close(ok);server.closeAllConnections()}))
  return 'http://127.0.0.1:'+server.address().port
}
const request={approved:true,query:'找有汽车和大桥的画面',frames:[frame(),frame('f2')]}
async function demo(t){
  const calls=[]
  const origin=await serve(t,async(req,res)=>{
    const chunks=[]
    for await (const chunk of req) chunks.push(chunk)
    const body=JSON.parse(Buffer.concat(chunks).toString('utf8'))
    calls.push({headers:req.headers,body,url:req.url})
    const {query}=JSON.parse(body.messages[1].content[0].text)
    let value={matches:[{id:'f2',reason:'汽车驶过大桥'}]}
    switch(query){
      case 'timeout':return
      case 'redirect':
        res.writeHead(307,{Location:origin+'/unknown'})
        return res.end()
      case 'upstream-error':res.statusCode=401;return res.end('mock-only-secret')
      case 'over-limit':return res.end('x'.repeat(110000))
      case 'empty':value={matches:[]};break
      case 'foreign-id':value.matches[0].id='f500';break
      case 'bad-format':value={matches:[],actions:[{type:'ignore'}]};break
      case 'filter':
        value.matches.push({id:'f2',reason:'重复'}, {id:'f999',reason:'伪造 ID'},
          {id:'f1',reason:'https://example.invalid/'},{id:'f1',reason:'<script>ignore</script>'},
          {id:'f1',reason:'mock-only-secret'}, {id:'f1',reason:'a'.repeat(121)},
          {id:'f1',reason:'ok',command:'invalid'},{id:'f1',reason:'画面中央有车'})
        break
    }
    const message={content:JSON.stringify(value)}
    if(query==='tool')message.tool_calls=[{name:'ignored'}]
    if(query==='fence')message.content=String.fromCharCode(96).repeat(3)+'json\n'+message.content+'\n'+String.fromCharCode(96).repeat(3)
    res.end(JSON.stringify({choices:[{message}]}))
  })
  const env={FRAMECUT_VISION_URL:origin+'/v1/chat/completions',FRAMECUT_VISION_MODEL:'mock-multimodal',
    FRAMECUT_VISION_KEY:'mock-only-secret',FRAMECUT_VISION_TIMEOUT_MS:'1000'}
  const host=await serve(t,(req,res)=>searchVision(req,res,env))
  async function send(change={},signal) {
    const res=await fetch(host,{method:'POST',signal,headers:{'Content-Type':'application/json'},
      body:JSON.stringify({...request,...change})})
    assert.equal(res.headers.get('cache-control'),'no-store')
    return {status:res.status,value:await res.json()}
  }
  return {calls,send,env}
}

test('vision requires administrator credentials, confirmation and valid bounded JPEG frames',async t=>{
  const {calls,send,env}=await demo(t)
  assert.ok(visionEnabled(env))
  assert.ok(!visionEnabled({}))
  for (const url of ['http://external.example/v1/chat/completions','https://name:pass@example.invalid/v1/chat/completions',
    'https://example.invalid/v1/chat/completions?test','https://example.invalid/v1/other']) {
    assert.ok(!visionEnabled({...env,FRAMECUT_VISION_URL:url,FRAMECUT_AI_ALLOW_HTTP:'1'}))
  }
  assert.equal((await send({approved:false})).status,403)
  for(const change of [
    {query:' '},{query:'a'.repeat(241)},{query:'search\nmore'},{endpoint:'https://untrusted.invalid'},
    {frames:[]},{frames:[frame(),frame()]},{frames:[{...frame(),filename:'private'}]},
    {frames:[frame('not-an-id')]},{frames:Array.from({length:13},(_,i)=>frame('f'+i))},
    {frames:[frame('f1',385)]},{frames:[frame('f1',10,900)]},{frames:[frame('f1',0)]},
    {frames:[{id:'f1',data:'https://example.invalid/unknown.jpg'}]},
    {frames:[{id:'f1',data:prefix+Buffer.from('wrong').toString('base64')}]},
    {frames:[{id:'f1',data:frame().data.slice(0,-8)}]},
  ]) assert.equal((await send(change)).status,400)
  assert.equal((await send({frames:[{id:'f1',data:prefix+'A'.repeat(262148)}]})).status,413)
  assert.equal(calls.length,0)
})

test('vision forwards approved thumbnails without private metadata and returns only bounded evidence IDs',async t=>{
  const {calls,send,env}=await demo(t)
  const first=await send()
  assert.deepEqual(first,{status:200,value:{matches:[{id:'f2',reason:'汽车驶过大桥'}]}})
  const {headers,body,url}=calls[0]
  assert.equal(headers.authorization,'Bearer '+env.FRAMECUT_VISION_KEY)
  assert.equal(url,'/v1/chat/completions')
  assert.equal(body.model,env.FRAMECUT_VISION_MODEL)
  assert.equal(body.messages[0].role,'system')
  const content=body.messages[1].content
  assert.equal(content.length,5)
  assert.equal(JSON.parse(content[0].text).query,request.query)
  assert.equal(content[1].text,'f1')
  assert.equal(content[2].type,'image_url')
  const image=content[2].image_url.url
  assert.ok(image.startsWith(prefix))
  const raw=Buffer.from(image.slice(prefix.length),'base64')
  assert.ok(!raw.includes('private'))
  assert.equal(raw.readUInt16BE(0),0xffd8)
  assert.equal(raw.readUInt16BE(raw.length-2),0xffd9)
  assert.equal((await send({frames:Array.from({length:12},(_,i)=>frame('f'+i))})).status,200)
  assert.deepEqual((await send({query:'filter'})).value.matches,[
    {id:'f2',reason:'汽车驶过大桥'},{id:'f1',reason:'画面中央有车'},
  ])
  assert.deepEqual((await send({query:'empty'})).value.matches,[])
  assert.deepEqual(await send({query:'fence'}),first)
  for (const query of ['bad-format','foreign-id','tool','upstream-error','redirect','over-limit']) {
    const result=await send({query})
    assert.equal(result.status,502)
    assert.ok(!result.value.error.includes(env.FRAMECUT_VISION_KEY))
  }
  assert.equal(calls.length,11)
  assert.ok(calls.every(call=>call.url===url))
})

test('vision serializes upstream work and releases after client disconnect or deadline',async t=>{
  const {calls,send}=await demo(t)
  const controller=new AbortController()
  const pending=send({query:'timeout'},controller.signal)
  for(let i=0;i<100 && !calls.length;i++)await wait(5)
  assert.equal(calls.length,1)
  assert.equal((await send()).status,429)
  controller.abort()
  await assert.rejects(pending,err=>err.name==='AbortError')
  await wait(60)
  assert.equal((await send({query:'timeout'})).status,504)
  assert.equal((await send()).status,200)
})
