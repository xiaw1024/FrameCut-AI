import {test} from 'node:test'
import assert from 'node:assert/strict'
import {blank, createClip, place, newTrack} from '../src/editor.ts'
import {durationOf} from '../src/model.ts'
import {junctions, setTransitions} from '../src/junctions.ts'
import {renderPackage} from '../src/render-package.ts'
import {renderIssue, isRenderLimits} from '../src/render-policy.ts'
import {limits} from '../server/contract.mjs'
import {exportWindow} from '../src/export-window.ts'

function source(id, kind = 'image') {
  const name = 'private-' + id + (kind === 'image' ? '.png' : '.wav')
  const type = kind === 'image' ? 'image/png' : 'audio/wav'
  return {id, kind, name, file:new File(['bytes-' + id], name, {type, lastModified:123456789}),
    width:100, height:100, duration:3, url:'blob:private', thumbnail:'private-thumbnail'}
}
function fixture() {
  const assets = [source('one'), source('two'), source('three'), source('hidden'), source('voice','audio'), source('unused')]
  let {project:p} = blank()
  for (const a of assets.slice(0,3)) p = place(p, createClip(p,a)).project
  p = setTransitions(p, junctions(p).pairs, {id:'dissolve', duration:.8, easing:'smooth', smoothAudio:true})
  p.name = 'private-project'
  p.markers = [.5,1]
  p.tracks[1].muted = true
  const hidden = {...newTrack('video'), hidden:true}
  p.tracks.push(hidden)
  p.clips.push(createClip(p,assets[3],{trackId:hidden.id}),createClip(p,assets[4],{trackId:p.tracks[1].id}))
  return {project:p,assets}
}
async function parseUpload(upload) {
  const bytes = Buffer.from(await upload.body.arrayBuffer())
  const end = 12 + bytes.readUInt32LE(8)
  assert.equal(bytes.subarray(0,8).toString(),'VEDIT001')
  const json = bytes.subarray(12,end).toString()
  assert.doesNotMatch(json,/private|123456789/)
  return {...JSON.parse(json),payload:bytes.subarray(end).toString()}
}
test('Upload inventory matches the transmitted bytes and omits unrelated media, markers and file metadata',async()=>{
  const draft=fixture(), range={start:1,end:2}
  const pkg=await renderPackage(draft,range)
  const {assets,project,payload}=await parseUpload(pkg)
  assert.deepEqual(pkg.originals,[draft.assets[0]])
  assert.equal(payload,'bytes-one')
  assert.deepEqual(assets.map(a=>[a.name,a.lastModified]),[['a0.png',0]])
  assert.deepEqual(project.markers,[])
  assert.equal(project.clips.length,2)
  assert.equal(exportWindow({project,assets},range).project.clips.length,1)
  assert.equal(draft.project.name,'private-project')
  assert.equal(draft.assets[0].file.lastModified,123456789)
})
test('A selection inside a dissolve includes both visible sources, respecting exact edge boundaries',async()=>{
  const draft=fixture()
  for(const [start,end,expected] of [[2,2.6,'bytes-one'],[2.7,2.9,'bytes-onebytes-two'],[3.1,3.2,'bytes-onebytes-two'],[3.4,4,'bytes-two']]){
    const pkg=await renderPackage(draft,{start,end})
    const {payload}=await parseUpload(pkg)
    assert.equal(payload,expected)
    assert.equal(junctions(pkg.project).leaving.size,pkg.project.transitions.length)
  }
})
test('Timing-only neighbours retain both fade overrides without uploading or decoding extra media',async()=>{
  const draft=fixture(), range={start:3.4,end:5.6}
  const parsed=await parseUpload(await renderPackage(draft,range))
  assert.equal(parsed.payload,'bytes-two')
  const plan=exportWindow(parsed,range)
  assert.equal(plan.project.clips.length,1)
  const [middle]=plan.project.clips
  assert.equal(plan.fadeEdges.incoming.has(middle.id),true)
  assert.equal(plan.fadeEdges.leaving.has(middle.id),true)
})
test('Reused files are sent once, and only audible standalone audio and in-range titles are retained',async()=>{
  const draft=fixture(), p=draft.project
  p.clips[1].assetId=draft.assets[0].id
  p.tracks[1].muted=false
  const lane=newTrack('text')
  p.tracks.push(lane)
  p.clips.push(createClip(p,undefined,{trackId:lane.id,text:'include'}),createClip(p,undefined,{trackId:lane.id,start:4,text:'private-note'}))
  const range={start:2,end:3.8}
  let parsed=await parseUpload(await renderPackage(draft,range))
  assert.equal(parsed.payload,'bytes-onebytes-voice')
  assert.deepEqual(parsed.project.clips.filter(c=>c.kind==='text').map(c=>c.text),['include'])
  p.clips.find(c=>c.kind==='audio').volume=0
  parsed=await parseUpload(await renderPackage(draft,range))
  assert.equal(parsed.payload,'bytes-one')
})
test('A blank window preserves its length without forwarding hidden sources',async()=>{
  const draft=fixture()
  draft.project.tracks[0].hidden=true
  const range={start:2,end:5}
  const parsed=await parseUpload(await renderPackage(draft,range))
  assert.equal(parsed.payload,'')
  assert.equal(durationOf(parsed.project),5)
  assert.equal(exportWindow(parsed,range).duration,3)
  assert.deepEqual(exportWindow(parsed,range).project.clips,[])
})
test('Client preflight rejects unsupported contracts, sizes, durations and estimated output before sending',()=>{
  const caps={...limits,available:true,busy:false}
  const p=fixture().project
  const settings={width:1920,height:1080,format:'mp4',bitrate:8000000}
  assert.ok(isRenderLimits(caps))
  assert.ok(!isRenderLimits({...caps,version:2}))
  assert.ok(!isRenderLimits({...caps,maxUploadBytes:0}))
  assert.ok(!isRenderLimits({...caps,formats:['raw']}))
  const issue=(change={},bytes=80)=>renderIssue(p,{...settings,...change},caps,bytes)
  assert.equal(issue({},caps.maxUploadBytes),'')
  assert.match(issue({},caps.maxUploadBytes+1),/上传/)
  assert.match(issue({width:1919}),/分辨率/)
  assert.match(issue({width:2560,height:1600}),/分辨率/)
  assert.match(issue({range:{start:4,end:10}}),/区间无效/)
  // H.265 needs MP4 and a server that advertises a working hardware encoder.
  assert.match(issue({codec:'hevc'}),/H\.265/)
  assert.match(renderIssue(p,{...settings,codec:'hevc'},{...caps,codecs:['avc']},80),/H\.265/)
  assert.equal(renderIssue(p,{...settings,codec:'hevc'},{...caps,codecs:['avc','hevc']},80),'')
  assert.match(renderIssue(p,{...settings,format:'webm',codec:'hevc'},{...caps,codecs:['avc','hevc']},80),/H\.265/)
  assert.equal(issue({width:2560,height:1440}),'')
  assert.ok(isRenderLimits({...caps,codecs:['avc','hevc']}))
  assert.ok(!isRenderLimits({...caps,codecs:['av1']}))
  assert.ok(!isRenderLimits({...caps,codecs:'hevc'}))
  p.clips[0].duration=3601
  assert.match(issue(),/3600/)
  assert.match(issue({bitrate:32e6,range:{start:0,end:3600}}),/成片/)
  assert.equal(issue({range:{start:0,end:3600}}),'')
  assert.equal(issue({range:{start:3570,end:3601}}),'')
  p.width=3840
  assert.match(issue(),/画布/)
})
