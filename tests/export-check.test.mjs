import { test } from 'node:test'
import assert from 'node:assert/strict'
import { blank, createClip, newTrack } from '../src/editor.ts'
import { exportWindow } from '../src/export-window.ts'
import { selectedInputs } from '../src/export-check-input.ts'
import { checkExport } from '../src/export-check.ts'
import { wavHeader, rate } from '../src/audio-enhance-dsp.ts'

const options = patch => ({
  width:1920,height:1080,format:'mp4',bitrate:8_000_000,direct:false,
  signal:new AbortController().signal,...patch,
})
const asset = (id,kind='video') => ({id,kind,duration:10,name:id,hasAudio:true})
function title(duration=2) {
  const draft = blank(), p = draft.project
  p.clips.push(createClip(p,undefined,{duration,trackId:p.tracks[0].id}))
  return draft
}

test('the selected interval deduplicates inputs and excludes hidden, silent and out-of-range media',()=>{
  const draft=blank(), p=draft.project
  const [v,a]=p.tracks
  const hidden={...newTrack('video'),hidden:true}
  p.tracks.push(hidden)
  const movie=asset('movie'), sound=asset('music','audio')
  draft.assets=[movie,sound]
  p.clips=[
    createClip(p,movie,{trackId:v.id,offset:1.25,speed:2,duration:3,audioDetached:true}),
    createClip(p,movie,{trackId:v.id,start:3,duration:2,volume:0}),
    createClip(p,sound,{trackId:a.id,volume:0}),
    createClip(p,asset('missing'),{trackId:hidden.id}),
    createClip(p,asset('after'),{trackId:v.id,start:5}),
  ]
  const needs=selectedInputs(exportWindow(draft,{start:1.25,end:5}))
  assert.deepEqual(needs,[{asset:movie,video:3.75}])
})

test('a detached audio cut references only the source audio decoder at the trimmed speed',()=>{
  const draft=blank(), p=draft.project
  const movie=asset('movie')
  draft.assets=[movie]
  p.clips=[createClip(p,movie,{kind:'audio',trackId:p.tracks[1].id,offset:1,speed:1.5,duration:4})]
  const needs=selectedInputs(exportWindow(draft,{start:1,end:3}))
  assert.deepEqual(needs,[{asset:movie,sound:{start:2.5,end:5.5,required:true}}])
  p.tracks[1].muted=true
  assert.deepEqual(selectedInputs(exportWindow(draft)),[])
})

test('a transition handle before the next cut requires video but not its future soundtrack',()=>{
  const draft=blank(),p=draft.project,trackId=p.tracks[0].id
  const first=asset('a'),second=asset('b')
  draft.assets=[first,second]
  const left=createClip(p,first,{duration:3,trackId})
  const right=createClip(p,second,{start:3,duration:4,trackId,offset:1})
  p.clips=[left,right]
  p.transitions=[{from:left.id,to:right.id,duration:1,id:'dissolve'}]
  const needs=selectedInputs(exportWindow(draft,{start:2.75,end:3}))
  assert.deepEqual(needs[0].sound,{start:2.75,end:3,required:true})
  assert.deepEqual(needs[1],{asset:second,video:.75})
})

test('missing active sources, invalid ranges and parameters are distinct from aborted checks',async()=>{
  const draft=title()
  assert.match((await checkExport(blank(),options())).blocker,/时间轴/)
  assert.match((await checkExport(draft,options({range:{start:1,end:1}}))).blocker,/导出区间/)
  assert.match((await checkExport(draft,options({bitrate:0}))).blocker,/码率/)
  assert.match((await checkExport(draft,options({height:-1}))).blocker,/宽高/)
  draft.project.clips=[createClip(draft.project,asset('unknown'),{trackId:draft.project.tracks[0].id})]
  assert.match((await checkExport(draft,options())).blocker,/缺失的素材/)
  await assert.rejects(checkExport(draft,options({signal:AbortSignal.abort()})),{name:'AbortError'})
})

// Keep Mediabunny's real configuration construction and codec ordering. Stub
// only the browser's final capability answers, with unique configs per test.
function browser(t,accept) {
  const requests=[]
  const patch=(name,value)=>{
    const previous=Object.getOwnPropertyDescriptor(globalThis,name)
    Object.defineProperty(globalThis,name,{value,configurable:true})
    t.after(()=>previous?Object.defineProperty(globalThis,name,previous):Reflect.deleteProperty(globalThis,name))
  }
  patch('window',{isSecureContext:true,showSaveFilePicker(){assert.fail('must never open a file picker')}})
  patch('document',{createElement(){return {getContext:()=>({})}}})
  patch('Worker',undefined)
  patch('VideoEncoder',{isConfigSupported:async config=>{
    requests.push(config)
    return {supported:await accept(config)}
  }})
  patch('AudioEncoder',{isConfigSupported:async config=>({supported:config.codec==='opus'})})
  return requests
}

test('fallback checks actual dimensions, project fps, selected bitrate and the lower resolution setting',async t=>{
  const requests=browser(t,c=>c.height===720 && c.codec.startsWith('avc'))
  const draft=title()
  draft.project.fps=50
  const result=await checkExport(draft,options({bitrate:9_000_000}))
  assert.match(result.blocker,/MP4/)
  assert.deepEqual(result.suggestion,{size:720})
  assert.ok(requests.some(c=>c.width===1920 && c.height===1080 && c.bitrate===9_000_000 && c.framerate===50))
  assert.ok(requests.some(c=>c.width===1280 && c.height===720 && c.bitrate===6_000_000 && c.framerate===50))
})

test('AAC without native or worker support can only suggest a verified audio/video combination',async t=>{
  browser(t,()=>true)
  const draft=blank(),p=draft.project
  const file=new File([wavHeader(rate),new Uint8Array(4*rate)],'silence.wav',{type:'audio/wav'})
  const source={...asset('silence','audio'),file,duration:1}
  draft.assets=[source]
  p.clips=[createClip(p,source,{trackId:p.tracks[1].id})]
  const check=()=>checkExport(draft,options({bitrate:7_000_000}))
  const unavailable=await check()
  assert.match(unavailable.blocker,/AAC/)
  assert.deepEqual(unavailable.suggestion,{format:'webm'})
  p.tracks[1].muted=true
  assert.equal((await check()).blocker,undefined)
})

test('no decoder or encoder fallback is invented when all candidates fail',async t=>{
  browser(t,()=>false)
  const result=await checkExport(title(),options({bitrate:13_000_000}))
  assert.ok(result.blocker)
  assert.equal(result.suggestion,undefined)
})

test('memory estimates use the selected duration and never open a disk picker',async t=>{
  browser(t,()=>true)
  const draft=title(1000)
  const result=await checkExport(draft,options())
  assert.equal(result.blocker,undefined)
  assert.equal(result.suggestion.direct,true)
  assert.ok(result.warnings.some(s=>s.includes('磁盘')))
  const short=await checkExport(draft,options({range:{start:30,end:32}}))
  assert.equal(short.suggestion,undefined)
  assert.deepEqual(short.warnings,[])
})

test('cancelling a pending capability query does not wait for the platform',async t=>{
  const abort=new AbortController()
  browser(t,()=>{abort.abort();return new Promise(()=>{})})
  await assert.rejects(checkExport(title(),options({bitrate:9_520_000,signal:abort.signal})),{name:'AbortError'})
})
