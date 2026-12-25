import assert from 'node:assert/strict'
import {test} from 'node:test'
import {exportOtio} from '../src/otio.ts'
import {blank,createClip,newTrack} from '../src/editor.ts'

function sample() {
  const d=blank(),p=d.project
  p.fps=25
  const [video,audio]=p.tracks
  const upper=newTrack('video')
  p.tracks.unshift(upper)
  function material(kind,id,name) {
    const a={kind,id,name,file:new File([],name),duration:8,width:1920,height:1080}
    d.assets.push(a)
    return a
  }
  const a=material('video','a','D:\\private\\片 #1.mp4')
  const b=material('audio','b','interview.wav')
  const c=material('image','c','overlay.png')
  p.clips=[
    createClip(p,a,{trackId:video.id,start:1,duration:2,offset:.4,speed:2}),
    createClip(p,a,{trackId:video.id,start:3,duration:2,offset:5,audioDetached:true}),
    createClip(p,b,{trackId:audio.id,start:3,duration:2}),
    createClip(p,c,{trackId:upper.id,start:.04,duration:.8})
  ]
  p.markers=[1,4]
  return d
}
test('OTIO round trip input uses frame boundaries, layered cuts and audible tracks without local paths',()=>{
  const d=sample(), original=JSON.stringify(d)
  const text=exportOtio(d)
  assert.ok(!text.includes('private'))
  const timeline=JSON.parse(text)
  assert.equal(timeline.OTIO_SCHEMA,'Timeline.1')
  const {children:tracks,markers}=timeline.tracks
  assert.deepEqual(tracks.map(t=>t.kind),['Video','Video','Audio','Audio'])
  assert.deepEqual(markers.map(m=>m.marked_range.start_time.value),[25,100])
  const frames=t=>t.children.map(c=>c.source_range.duration.value)
  assert.deepEqual(tracks.map(frames),[[25,50,50],[1,20,104],[75,50],[25,50,50]])
  const cut=tracks[0].children[1]
  assert.equal(cut.source_range.start_time.value,10)
  assert.equal(cut.effects[0].time_scalar,2)
  assert.equal(decodeURIComponent(cut.media_references.DEFAULT_MEDIA.target_url),'片 #1.mp4')
  assert.equal(tracks[3].children[2].OTIO_SCHEMA,'Gap.1')
  assert.equal(JSON.stringify(d),original)
})
test('OTIO excludes hidden and muted sources and rejects ambiguous relinks or cut points',()=>{
  const d=sample()
  d.project.tracks[0].hidden=true
  d.project.tracks[1].muted=true
  const data=JSON.parse(exportOtio(d))
  assert.deepEqual(data.tracks.children.map(t=>t.kind),['Video','Audio'])
  assert.ok(!JSON.stringify(data).includes('overlay'))
  d.assets[1].file=new File([],'片 #1.MP4')
  assert.throws(()=>exportOtio(d),/同名/)
  d.project.clips[1].start=2
  assert.throws(()=>exportOtio(d),/重叠/)
  assert.throws(()=>exportOtio(blank()),/请先/)
})
