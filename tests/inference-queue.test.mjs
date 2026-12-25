import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {once} from 'node:events'
import {setTimeout as wait} from 'node:timers/promises'
import {createInferenceQueue} from '../server/inference-queue.mjs'
import {createInference} from '../server/inference.mjs'

async function listen(t,fn){
  const server=createServer(fn)
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>new Promise(ok=>{server.close(ok);server.closeAllConnections()}))
  return 'http://127.0.0.1:'+server.address().port
}

async function setup(t,extra={}) {
  const upstream=[]
  const gateway=await listen(t,async(req,res)=>{
    const data=[]
    for await (const chunk of req) data.push(chunk)
    const body=JSON.parse(Buffer.concat(data).toString('utf8'))
    upstream.push({name:body.messages[1].content,finish:()=>res.end(JSON.stringify({choices:[{message:{content:'{}'}}]}))})
  })
  const service=createInference({publicOrigin:'https://test.invalid',
    env:{FRAMECUT_AI_MODEL:'fixture',FRAMECUT_AI_GATEWAY:gateway,FRAMECUT_AI_QUEUE:'2',...extra}})
  const origin=await listen(t,(req,res)=>service.handle(req,res))
  t.after(()=>service.close())
  const send=async(prompt,user,signal)=>{
    const body={prompt,source:'enterprise',approved:true}
    const res=await fetch(origin+'/api/ai/v1/generate',{method:'POST',signal,
      headers:{'Content-Type':'application/json',...(user?{'X-FrameCut-User':user}:{})},
      body:JSON.stringify(body)})
    return {status:res.status,...await res.json()}
  }
  async function check(busy,queued,count) {
    for (let n=0;n<120;n++) {
      const caps=await (await fetch(origin+'/api/ai/v1/capabilities')).json()
      assert.equal(caps.queueLimit,2)
      if (caps.busy===busy && caps.queued===queued && upstream.length===count) return
      await wait(10)
    }
    assert.fail('Expected '+queued+' queued and '+count+' calls')
  }
  return {upstream,send,check,stop:()=>service.close()}
}

test('one active model request, fair waiting limit, FIFO dispatch and queue saturation',async t=>{
  const {upstream,send,check}=await setup(t)
  const first=send('first','one')
  await check(true,0,1)
  const second=send('second','one')
  await check(true,1,1)
  const limited=await send('duplicate','one')
  assert.equal(limited.status,429)
  assert.match(limited.error,/账号/)
  const third=send('third','two')
  await check(true,2,1)
  const saturated=await send('last','three')
  assert.equal(saturated.status,429)
  assert.match(saturated.error,/已满/)
  upstream[0].finish()
  await check(true,1,2)
  upstream[1].finish()
  await check(true,0,3)
  upstream[2].finish()
  const completed=await Promise.all([first,second,third])
  assert.deepEqual(completed.map(c=>c.status),[200,200,200])
  assert.deepEqual(upstream.map(u=>u.name),['first','second','third'])
  await check(false,0,3)
})

test('cancelled and expired waiters release seats without calling a model or using a rate slot',async t=>{
  const {upstream,send,check}=await setup(t,{FRAMECUT_AI_QUEUE_TIMEOUT_MS:'550',FRAMECUT_AI_RPM:'2'})
  const active=send('active')
  await check(true,0,1)
  const controller=new AbortController()
  const cancelled=send('cancelled',undefined,controller.signal)
  await check(true,1,1)
  controller.abort()
  await assert.rejects(cancelled,e=>e.name==='AbortError')
  await check(true,0,1)
  const expired=await send('expired')
  assert.equal(expired.status,504)
  assert.match(expired.error,/排队/)
  await check(true,0,1)
  const candidate=send('new')
  await check(true,1,1)
  upstream[0].finish()
  await check(true,0,2)
  upstream[1].finish()
  assert.deepEqual((await Promise.all([active,candidate])).map(r=>r.status),[200,200])
  assert.deepEqual(upstream.map(u=>u.name),['active','new'])
})

test('shutdown rejects queued requests and cancels the active upstream',async t=>{
  const {send,check,stop,upstream}=await setup(t)
  const running=send('active','one')
  await check(true,0,1)
  const waiting=send('queued','two')
  await check(true,1,1)
  await stop()
  assert.equal((await waiting).status,503)
  assert.equal((await running).status,503)
  assert.equal(upstream.length,1)
})

test('local sites ignore forged user headers, malformed or missing proxy IDs share anonymous capacity',async()=>{
  for (const [publicOrigin,first,next] of [[undefined,'foo','bar'],['https://test.invalid',undefined,'user,name']]) {
    const queue=createInferenceQueue({publicOrigin,env:{FRAMECUT_AI_QUEUE:'3',FRAMECUT_AI_QUEUE_PER_USER:'1'}})
    const signal=new AbortController().signal
    const release=await queue.acquire({},signal)
    const waiting=queue.acquire({'x-framecut-user':first},signal)
    assert.throws(()=>queue.acquire({'x-framecut-user':next},signal),error=>error.status===429)
    release()
    release()
    assert.equal(queue.stats.busy,true)
    const done=await waiting
    done()
    assert.deepEqual(queue.stats,{busy:false,queued:0,queueLimit:3})
    queue.close()
    assert.throws(()=>queue.acquire({},signal),error=>error.status===503)
  }
  assert.throws(()=>createInferenceQueue({env:{FRAMECUT_AI_QUEUE:'-1'}}))
  assert.throws(()=>createInferenceQueue({env:{FRAMECUT_AI_QUEUE:'2',FRAMECUT_AI_QUEUE_PER_USER:'3'}}))
})
