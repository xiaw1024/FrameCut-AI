import {test} from 'node:test'
import assert from 'node:assert/strict'
import {blank,createClip} from '../src/editor.ts'
import {pose} from '../src/keyframes.ts'
import {packDraft} from '../src/storage.ts'
import {pixels,locateSubject,stableSubject,findPictures,adjustPictures,sampleTimes,trackKeys,
  makePortrait,blackMarkers,correction} from '../src/ai-vision-engine.ts'
import {scanVision} from '../src/ai-vision-sample.ts'

function scene() {
  const {project}=blank()
  const asset={id:'asset',kind:'video',duration:5,file:new File(['data'],'shot.mp4'),name:'海边.mp4',width:1920,height:1080,url:'blob:demo'}
  const clip=createClip(project,asset,{trackId:project.tracks[0].id})
  project.clips.push(clip)
  const draft={project,assets:[asset]}
  const samples=[0,1,2,3,4].map((local,i)=>({time:local,local,original:local,
    luma:62,tint:-25,blue:112,deviation:21,black:false,subject:{x:[.1,.34,.5,.61,.94][i],coverage:.21,multiple:false}}))
  const report={draft,shots:[{clipId:clip.id,label:asset.name,samples}],skipped:[],portrait:true}
  return {asset,clip,draft,samples,report}
}
test('Mask coordinates exclude model letterboxing and diagnose multiple silhouettes',()=>{
  const mask={x:0,y:64,width:256,height:128,data:new Float32Array(256*256)}
  assert.equal(locateSubject(mask),undefined)
  mask.data.fill(1,0,256*64)
  assert.equal(locateSubject(mask),undefined)
  for(let y=80;y<140;y++)mask.data.fill(1,256*y+48,256*y+80)
  const subject=locateSubject(mask)
  assert.equal(subject.x,.25)
  assert.equal(subject.multiple,false)
  const flip={...mask,data:new Float32Array(256*256)}
  assert.equal(stableSubject(mask,flip),false)
  for(let y=80;y<140;y++)flip.data.fill(1,256*y+176,256*y+208)
  assert.equal(stableSubject(mask,flip),true)
  for(let y=80;y<140;y++)mask.data.fill(1,256*y+180,256*y+208)
  assert.equal(locateSubject(mask).multiple,true)
})
test('Picture search combines local tags, Chinese synonyms and filename. Transparent frames are not black',()=>{
  const {report,samples}=scene()
  const black=pixels(Uint8ClampedArray.from([0,0,0,255,8,8,8,255,255,255,255,0]))
  assert.equal(black.black,true)
  assert.equal(black.luma,4)
  assert.equal(pixels(new Uint8ClampedArray(48)).black,false)
  Object.assign(samples[2],black)
  assert.equal(findPictures(report,'海边 夜景 人物','偏冷').length,4)
  assert.equal(findPictures(report,'黑屏','').length,1)
  assert.equal(findPictures(report,'不存在','人像').length,0)
})
test('Samples are frame-aligned inside the clip, bounded per shot, and correct after trimming and speed changes',()=>{
  const {clip}=scene()
  const times=sampleTimes({...clip,duration:1000},30,.25)
  assert.equal(times.length,72)
  assert.equal(times[0],0)
  assert.equal(times.at(-1),29999/30)
  assert.equal(new Set(times).size,times.length)
  assert.deepEqual(sampleTimes({...clip,kind:'image'},30,.25),[0])
  assert.deepEqual(sampleTimes({...clip,duration:1/30},30,1),[0])
})
test('Reframing produces reversible smooth keys, respects horizontal flip, and clamps both edges to the crop',async()=>{
  const {draft,clip,samples,report}=scene()
  const portrait=makePortrait(draft,report).draft
  const c=portrait.project.clips[0]
  const w=1920/1080*1920/1080
  assert.equal(portrait.project.width,1080)
  assert.equal(c.keyframes.length,5)
  assert.ok(c.keyframes[0].x>0)
  assert.ok(pose(c,3).x<0)
  assert.ok(c.keyframes.every(k=>Math.abs(k.x)<=(w-1)/2+1e-7))
  assert.ok(trackKeys({...c,flip:true},samples,w)[0].x<0)
  assert.equal(clip.keyframes,undefined)
  assert.equal(draft.project.width,1920)
  await packDraft(portrait)
})
test('Portrait protects existing keys, non-person shots remain centred, and multi-subject masks warn',()=>{
  const {draft,report,clip,samples}=scene()
  samples.forEach(s=>s.subject.multiple=true)
  const many=makePortrait(draft,report)
  assert.equal(many.draft.project.clips[0].x,0)
  assert.ok(many.details.some(t=>t.includes('多人')))
  clip.keyframes=[{time:0,x:.12,y:0,opacity:.8,scale:1,rotation:0,curve:'linear'}]
  assert.equal(makePortrait(draft,report).draft.project.clips[0],clip)
  delete clip.keyframes
  report.portrait=false
  assert.equal(makePortrait(draft,report).draft.project.clips[0].keyframes,undefined)
})
test('Light correction is bounded, ignores black frames and refuses stale or locked proposals',()=>{
  const {draft,report,samples}=scene()
  assert.equal(correction(samples.map(s=>({...s,black:true})),1),undefined)
  const next=adjustPictures(draft,report,1).draft
  assert.equal(next.project.clips[0].brightness,1.32)
  assert.equal(next.project.clips[0].contrast,1.16)
  assert.throws(()=>adjustPictures(next,report,1),/工程已变化/)
  assert.throws(()=>makePortrait(next,report),/工程已变化/)
  draft.project.tracks[0].locked=true
  assert.throws(()=>makePortrait(draft,report),/锁定/)
  assert.throws(()=>adjustPictures(draft,report,1),/锁定/)
})
test('Consecutive black samples add one review marker, existing markers survive, aborted jobs do not decode',async()=>{
  const {draft,report,samples}=scene()
  samples[0].black=samples[1].black=samples[3].black=true
  draft.project.markers=[.5,3]
  assert.deepEqual(blackMarkers(draft,report).draft.project.markers,[0,.5,3])
  assert.deepEqual(draft.project.markers,[.5,3])
  const cancel=new AbortController()
  cancel.abort()
  await assert.rejects(scanVision(draft,{scope:'main',portrait:true,spacing:1},cancel.signal,()=>{}),{name:'AbortError'})
})
