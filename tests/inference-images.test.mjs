import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { setTimeout as wait } from 'node:timers/promises'
import { imageEnabled, generateImage } from '../server/inference-images.mjs'

// Static 1x1 PNG test fixture. No real image model, user material or public endpoints.
const png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR3sAAAAASUVORK5CYII='
async function serve(t,handle) {
  const server=createServer(handle)
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>new Promise(ok=>{server.close(ok);server.closeAllConnections()}))
  return 'http://127.0.0.1:'+server.address().port
}
async function fixture(t) {
  const requests=[]
  const origin=await serve(t,async(req,res)=>{
    const parts=[]
    for await (const chunk of req) parts.push(chunk)
    const body=JSON.parse(Buffer.concat(parts).toString())
    requests.push({path:req.url,headers:req.headers,body})
    if (body.prompt==='timeout') return
    if (body.prompt==='redirect') {
      res.writeHead(307,{location:origin+'/other'})
      res.end()
      return
    }
    if (body.prompt==='authentication') {
      res.writeHead(401)
      res.end(JSON.stringify({error:req.headers.authorization}))
      return
    }
    const invalidImage=Buffer.from(png,'base64')
    invalidImage.writeUInt32BE(9000,16)
    const values={
      'url':{url:origin+'/external'},'invalid':{b64_json:'test=='},
      'large':{b64_json:invalidImage.toString('base64')},
      'svg':{b64_json:Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>').toString('base64')},
    }
    res.end(JSON.stringify({data:[values[body.prompt] ?? {b64_json:png}]}))
  })
  const env={FRAMECUT_IMAGE_URL:origin+'/v1/images/generations',FRAMECUT_IMAGE_MODEL:'gpt-image-1',
    FRAMECUT_IMAGE_KEY:'fixture-only-secret',FRAMECUT_IMAGE_TIMEOUT_MS:'1000'}
  const site=await serve(t,(req,res)=>generateImage(req,res,env))
  const submit=(prompt,extra={},signal)=>fetch(site,{
    method:'POST',body:JSON.stringify({prompt,approved:true,...extra}),headers:{'Content-Type':'application/json'},signal,
  })
  return {requests,env,submit}
}
test('image gateway forwards only text after approval, returns binary and never fetches supplied URLs',async t=>{
  const {requests,env,submit}=await fixture(t)
  assert.ok(!imageEnabled({}))
  assert.ok(imageEnabled(env))
  assert.ok(!imageEnabled({...env,FRAMECUT_IMAGE_URL:'http://untrusted.example'}))
  assert.equal((await submit('test',{approved:false})).status,403)
  assert.equal((await submit('test',{url:'file:///not-valid'})).status,400)
  assert.equal((await submit('x'.repeat(2001))).status,400)
  assert.equal(requests.length,0)
  const response=await submit('text-only-fixture')
  assert.equal(response.status,200)
  assert.equal(response.headers.get('Content-Type'),'image/png')
  assert.equal(response.headers.get('cache-control'),'no-store')
  assert.equal(Buffer.from(await response.arrayBuffer()).toString('base64'),png)
  assert.equal(requests[0].path,'/v1/images/generations')
  assert.equal(requests[0].headers.authorization,'Bearer '+env.FRAMECUT_IMAGE_KEY)
  assert.deepEqual(requests[0].body,{model:env.FRAMECUT_IMAGE_MODEL,prompt:'text-only-fixture',n:1})
  env.FRAMECUT_IMAGE_MODEL='other'
  for(const value of ['url','invalid','svg','redirect','authentication','large']) {
    const bad=await submit(value)
    assert.equal(bad.status,502)
    assert.ok(!(await bad.json()).error.includes(env.FRAMECUT_IMAGE_KEY))
  }
  assert.equal(requests[1].body.response_format,'b64_json')
  assert.equal(requests.length,7)
})
test('image connector rejects parallel usage, releases on timeout and client cancellation',async t=>{
  const {submit,requests}=await fixture(t)
  const controller=new AbortController()
  const pending=submit('timeout',{},controller.signal)
  for(let i=0;i<100 && !requests.length;i++) await wait(5)
  assert.equal(requests.length,1)
  assert.equal((await submit('busy')).status,429)
  controller.abort()
  await assert.rejects(pending,err=>err.name==='AbortError')
  await wait(50)
  assert.equal((await submit('timeout')).status,504)
  assert.equal((await submit('after-release')).status,200)
})
