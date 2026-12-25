import test from 'node:test'
import assert from 'node:assert/strict'
import { deviceItems } from '../src/device-check-results.ts'
import { probeDevice } from '../src/device-check-probes.ts'

const detected = {
  secure:true, canvas:true, pixels:true, webgl2:true, wasm:true, simd:true,
  worker:true, workerWasm:true, workerBlob:true, storage:true, audioBuffer:true, offlineAudio:true,
  aac:true, opus:true, h264:{encoder:true,decoder:true}, vp9:{encoder:true,decoder:true},
  quota:8*2**30, usage:2*2**30, memory:8, threads:4,
}
const byId = (patch={}) => Object.fromEntries(deviceItems({...detected,...patch}).map(item=>[item.id,item]))

test('incomplete probes do not become reported failures', () => {
  const initial = deviceItems({})
  assert.equal(new Set(initial.map(item => item.id)).size,14)
  assert.ok(initial.every(i=>i.status==='unknown'))
  const result = byId({quota:undefined,memory:undefined,h264:{decoder:true}})
  assert.equal(result.disk.status,'unknown')
  assert.equal(result.memory.status,'unknown')
  assert.equal(result.h264.status,'unknown')
  assert.equal(result.h264.encoder,undefined)
  assert.equal(result.captions.status,'ok')
})

test('codec diagnosis distinguishes decoding, encoding and the available alternative',()=>{
  const result = byId({h264:{decoder:true,encoder:false}})
  assert.equal(result.h264.status,'limited')
  assert.equal(result.h264.decoder,true)
  assert.equal(result.h264.encoder,false)
  assert.match(result.h264.advice,/WebM/)
  const none = byId({h264:{encoder:false,decoder:false},vp9:{encoder:false,decoder:false}})
  assert.equal(none.h264.status,'unsupported')
  assert.doesNotMatch(none.vp9.advice,/MP4/)
})

test('portraits, transcription and audio processing use different dependencies',()=>{
  const reduced = byId({webgl2:false,aac:false,opus:false})
  assert.equal(reduced.portrait.status,'limited')
  assert.equal(reduced.audio.status,'limited')
  assert.equal(reduced.captions.status,'limited')
  assert.match(reduced.captions.detail,/Web Audio/)
  assert.equal(byId({simd:false}).portrait.status,'unsupported')
  assert.equal(byId({storage:false}).captions.status,'unsupported')
  assert.equal(byId({storage:false}).audio.status,'ok')
  assert.equal(byId({worker:false}).audio.status,'unsupported')
  assert.equal(byId({worker:false}).captions.status,'unsupported')
  assert.equal(byId({worker:false}).portrait.status,'ok')
  assert.equal(byId({workerWasm:false}).captions.status,'unsupported')
})

test('site quota and approximate memory remain separate and respect withheld estimates',()=>{
  const normal=byId()
  assert.match(normal.disk.detail,/6 GiB/)
  assert.match(normal.memory.detail,/8 GiB/)
  assert.equal(byId({quota:0,usage:0}).disk.status,'limited')
  assert.equal(byId({quota:NaN}).disk.status,'unknown')
  assert.equal(byId({memory:0}).memory.status,'unknown')
})

test('WASM and SIMD probes run without a document or media dependencies',async()=>{
  const results=await probeDevice()
  assert.equal(results.wasm,true)
  assert.equal(results.simd,true)
  assert.equal(results.canvas,undefined)
})
