import { test } from 'node:test'
import assert from 'node:assert/strict'
import { blank, changeLength, createClip, cut, marker, newTrack, place, previewTime, removeClip, extractAudio, playbackRange, setRange } from '../src/editor.ts'
import { exportWindow } from '../src/export-window.ts'
import { selectedInputs } from '../src/export-check-input.ts'
import { durationOf, formatTime } from '../src/model.ts'
import { importSrt, exportSrt } from '../src/subtitles.ts'

test('place appends on the main track, inserts overlays, avoids locked lanes', () => {
  const {project:p} = blank()
  const video = { id:'video',name:'demo',kind:'video',duration:4 }
  let a = place(p,createClip(p,video))
  const b = place(a.project,createClip(p,video))
  assert.equal(b.placed.start,4)
  assert.equal(b.placed.trackId,a.placed.trackId)
  const c = place(b.project,createClip(p,video),1)
  assert.notEqual(c.placed.trackId,b.placed.trackId)
  assert.equal(c.project.tracks[0].id,c.placed.trackId)
  assert.equal(durationOf(c.project),8)
  a.project.tracks[0].locked=true
  const d=place(a.project,createClip(p,video),6)
  assert.notEqual(d.placed.trackId,a.placed.trackId)
})
test('split and trim stay frame aligned, retaining source offsets at 2x speed', () => {
  const {project:p} = blank()
  const a=place(p,createClip(p,undefined,{ offset:1.25,speed:2,duration:3,fadeIn:.4,fadeOut:.5 }), 2)
  const {project,selected}=cut(a.project,a.placed,3.009,'split')
  const [left,right]=project.clips
  assert.equal(right.id,selected)
  assert.equal(right.offset,3.25)
  assert.equal(left.duration,1)
  assert.equal(right.duration,2)
  assert.equal(left.fadeOut+right.fadeIn,0)
  assert.equal(cut(a.project,a.placed,2,'split'),null)
  assert.equal(cut(a.project,a.placed,5,'split'),null)
  assert.equal(cut(a.project,a.placed,3,'trimStart').project.clips[0].offset,3.25)
  assert.equal(cut(a.project,a.placed,3,'trimEnd').project.clips[0].duration,1)
})
test('extending a clip ripples its own track; preview end holds the last frame', () => {
  const {project:p}=blank()
  const a=place(p,createClip(p))
  const b=place(a.project,createClip(p))
  const c=place(b.project,createClip(p),1)
  const result=changeLength(c.project,a.placed,6,.5)
  assert.deepEqual(result.clips.map(c=>c.start),[0,6,1])
  assert.equal(durationOf(result),9)
  assert.ok(previewTime(result,9)<9)
  assert.equal(previewTime(result,10),10)
})
test('marker toggling and clock handle frame boundaries', () => {
  const {project:p}=blank()
  const m=marker(p,1.001)
  assert.deepEqual(m.markers,[1])
  assert.equal(marker(m,.999).markers.length,0)
  assert.equal(formatTime(3661+1/30,30),'01:01:01:01')
})
test('SRT roundtrip keeps multiline text, omits hidden tracks, rejects corrupt input', () => {
  const srt='1\n00:00:00,000 --> 00:00:01,500\n第一行\n第二行\n\n2\n00:00:02,000 --> 00:00:03,000\n结尾'
  const p=importSrt(blank().project,srt.replaceAll('\n','\r\n'))
  assert.equal(exportSrt(p),srt)
  p.tracks[0].hidden=true
  assert.equal(exportSrt(p),'')
  assert.throws(()=>importSrt(p,'broken'))
})
test('Ripple only shifts following clips on the same lane; locks prevent edits',()=>{
  const {project:p}=blank()
  const a=place(p,createClip(p))
  const b=place(a.project,createClip(p),4)
  const overlay=place(b.project,createClip(p),1)
  const result=removeClip(overlay.project,a.placed,true)
  assert.deepEqual(result.clips.map(c=>c.start),[1,1])
  assert.deepEqual(removeClip(overlay.project,a.placed,false).clips.map(c=>c.start),[4,1])
  overlay.project.tracks.find(t=>t.id===a.placed.trackId).locked=true
  assert.equal(removeClip(overlay.project,a.placed,true),overlay.project)
})
test('Detached audio retains the trim, speed, gain and fades and cannot be detached twice',()=>{
  const {project:p}=blank()
  const asset={kind:'video',id:'a',duration:12,hasAudio:true}
  const v=place(p,createClip(p,asset,{offset:2,speed:2,duration:4,fadeIn:.3,fadeOut:.5,volume:.7}),1)
  const result=extractAudio(v.project,v.placed,asset)
  const [video,audio]=result.project.clips
  assert.equal(video.volume,0)
  assert.equal(audio.kind,'audio')
  for(const k of ['assetId','offset','speed','duration','start','fadeIn','fadeOut','volume']) assert.equal(audio[k],v.placed[k])
  assert.equal(extractAudio(result.project,video,asset),undefined)
})
test('Detaching preserves the source mute state and never changes an existing audio track',()=>{
  const asset={kind:'video',id:'v',name:'movie',duration:3,hasAudio:true}
  for(const muted of [false,true]){
    const {project:p}=blank()
    const [video,existing]=p.tracks
    video.muted=muted
    existing.muted=!muted
    const v=place(p,createClip(p,asset))
    const sound=project=>selectedInputs(exportWindow({project,assets:[asset]}))[0].sound
    const {project,placed}=extractAudio(v.project,v.placed,asset)
    assert.equal(project.tracks.length,3)
    assert.equal(existing.muted,!muted)
    assert.equal(project.tracks[1],existing)
    assert.equal(project.tracks[2].id,placed.trackId)
    assert.equal(project.tracks[2].muted,muted)
    assert.equal(placed.volume,1)
    assert.equal(!!sound(project),!muted)
    assert.deepEqual(sound(project),sound(v.project))
    const added=place(project,createClip(p,{...asset,kind:'audio'}))
    assert.equal(added.placed.trackId,muted?existing.id:placed.trackId)
  }
})
test('Detaching skips hidden, locked and occupied tracks and preserves transition fades',()=>{
  const {project:p}=blank()
  const [video,hidden]=p.tracks
  hidden.hidden=true
  const locked={...newTrack('audio'),locked:true}, busy=newTrack('audio'), free=newTrack('audio')
  p.tracks.push(locked,busy,free)
  const asset={kind:'video',id:'v',name:'movie',duration:2,hasAudio:true}
  const left=createClip(p,asset,{trackId:video.id})
  const right=createClip(p,asset,{trackId:video.id,start:2})
  p.transitions=[{from:left.id,to:right.id,id:'dissolve',duration:1,smoothAudio:true}]
  p.clips=[left,right,createClip(p,asset,{kind:'audio',trackId:busy.id,start:1}),
    createClip(p,asset,{kind:'audio',trackId:free.id,start:2})]
  const {project,placed}=extractAudio(p,left,asset)
  assert.equal(project.tracks.length,p.tracks.length)
  assert.equal(placed.trackId,free.id)
  assert.equal(placed.fadeOut,.5)
  assert.equal(left.fadeOut,0)
  const sound=createClip(p,{...asset,kind:'audio'})
  free.muted=true
  assert.equal(place(p,sound,0,free.id).placed.trackId,free.id)
  assert.notEqual(place(p,sound,0,hidden.id).placed.trackId,hidden.id)
})
test('A hidden or locked video cannot be detached',()=>{
  const {project:p}=blank()
  const asset={kind:'video',id:'v',name:'movie',duration:3,hasAudio:true}
  const v=place(p,createClip(p,asset))
  for(const flag of ['hidden','locked']){
    const track=p.tracks[0]
    track[flag]=true
    assert.equal(extractAudio(v.project,v.placed,asset),undefined)
    assert.equal(v.placed.volume,1)
    assert.equal(v.placed.audioDetached,undefined)
    track[flag]=false
  }
})
test('In and Out follow frame boundaries, reset inverted intervals and clamp trimmed ends',()=>{
  const {project:p}=blank()
  const video=place(p,createClip(p))
  const range=setRange(setRange(video.project,'in',.499),'out',2.001)
  assert.deepEqual(playbackRange(range),{start:.5,end:2})
  assert.deepEqual(playbackRange(setRange(range,'in',2.5)),{start:2.5,end:3})
  assert.deepEqual(playbackRange(changeLength(range,video.placed,1)),{start:.5,end:1})
  assert.equal(playbackRange(setRange(range,'clear',0)),null)
})
