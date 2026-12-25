import { test } from 'node:test'
import assert from 'node:assert/strict'
import { blank, createClip, newTrack } from '../src/editor.ts'
import { otherAudibleClips } from '../src/audio-enhance-edit.ts'
import { commitEnhancedAudio } from '../src/audio-enhance-batch.ts'
import { rate, wavHeader } from '../src/audio-enhance-dsp.ts'

const silent = seconds => {
  const frames = Math.round(seconds*rate)
  return {wav:new Blob([wavHeader(frames),new Uint8Array(4*frames)],{type:'audio/wav'}),peaks:[0]}
}
function fixture(kind='audio') {
  const snapshot = blank(), p = snapshot.project
  const track = p.tracks.find(t => t.kind===kind)
  const file = new File([silent(5).wav],'source.wav')
  const original = {id:'source',kind,name:file.name,file,duration:5,hasAudio:true}
  const other = newTrack(kind)
  p.tracks.push(other)
  snapshot.assets.push(original,{...original,id:'silent',hasAudio:false})
  const cut = (start,props={}) => createClip(p,original,{trackId:track.id,duration:1,start,...props})
  const selected = cut(2,{volume:.8,fadeIn:.2,offset:.25})
  const earlier = cut(0,{volume:.25,speed:2,offset:1.5,fadeOut:.3})
  const later = cut(4,{volume:.95,speed:.5,duration:2})
  const skipped = [cut(1,{volume:0}),cut(0,{trackId:other.id}),cut(3,{assetId:'silent'})]
  if (kind==='video') skipped.push(cut(6,{audioDetached:true}),cut(7,{kind:'image'}))
  p.clips.push(selected,later,earlier,...skipped)
  const controller = new AbortController()
  const request = {
    snapshot,clips:[selected,...otherAudibleClips(snapshot,selected)],
    preview:silent(selected.duration),options:{target:-18,strength:34},signal:controller.signal,
    progress:()=>{},render:async (_file,c)=>silent(c.duration),
    commit:()=>assert.fail('Unexpected commit'),
  }
  return {request,controller,selected,earlier,later,track,skipped}
}

test('batch reuses the selected render, normalizes each sibling once and commits all audio edits together', async () => {
  const {request,selected,earlier,later,skipped}=fixture()
  const renders=[],edits=[],progress=[]
  const original = request.snapshot
  assert.deepEqual(request.clips,[selected,earlier,later])
  let processing=false
  await commitEnhancedAudio({...request,
    progress:step=>progress.push(step.fraction),
    render:async (file,c,settings,offset,signal,report)=>{
      assert.equal(file,original.assets[0].file)
      assert.equal(settings,request.options)
      assert.equal(offset,0)
      assert.equal(signal,request.signal)
      assert.ok(!processing)
      processing=true
      renders.push(c)
      report(.5)
      await Promise.resolve()
      processing=false
      report(1)
      return silent(c.duration)
    },
    commit:(expected,next,id)=>{edits.push({expected,next,id});return true},
  })
  assert.deepEqual(renders,[earlier,later])
  assert.equal(progress.at(-1),1)
  assert.deepEqual(progress,[...progress].sort((a,b)=>a-b))
  assert.equal(edits.length,1)
  const [{expected,next,id}]=edits
  try {
    assert.equal(expected,original)
    assert.equal(id,selected.id)
    assert.equal(next.assets.length,original.assets.length+3)
    assert.equal(new Set(next.assets.slice(-3).map(a=>a.name)).size,3)
    for(const c of request.clips) {
      const n=next.project.clips.find(x=>x.id===c.id)
      const a=next.assets.find(item=>item.id===n.assetId)
      assert.notEqual(a.id,c.assetId)
      assert.equal(a.duration,c.duration)
      assert.deepEqual(n,{...c,assetId:a.id,name:a.name,speed:1,offset:0})
    }
    assert.ok(skipped.every(c=>next.project.clips.includes(c)))
    assert.equal(original.assets.length,2)
    assert.equal(earlier.speed,2)
  } finally { next.assets.slice(-3).forEach(a=>URL.revokeObjectURL(a.url)) }
})

test('video batches keep the mute state, skip detached cuts and share a new free lane',async()=>{
  const {request,selected,earlier,later,skipped,track}=fixture('video')
  track.muted=true
  let result
  await commitEnhancedAudio({...request,commit:(_,next,id)=>{result={next,id};return true}})
  const {next,id}=result
  try {
    const newAudio=next.project.clips.filter(c=>c.kind==='audio')
    assert.equal(newAudio.length,3)
    assert.equal(newAudio[0].id,id)
    assert.equal(new Set(newAudio.map(c=>c.trackId)).size,1)
    assert.ok(next.project.tracks.find(t=>t.id===newAudio[0].trackId).muted)
    for(const c of [selected,earlier,later]) {
      const video=next.project.clips.find(x=>x.id===c.id)
      assert.deepEqual(video,{...c,volume:0,audioDetached:true})
      const audio=newAudio.find(x=>x.start===c.start)
      for(const key of ['duration','volume','fadeIn','fadeOut'])assert.equal(audio[key],c[key])
    }
    assert.ok(skipped.every(c=>next.project.clips.includes(c)))
    assert.equal(selected.audioDetached,undefined)
  } finally { next.assets.slice(-3).forEach(a=>URL.revokeObjectURL(a.url)) }
})

test('a hidden source is rejected before decoding siblings or committing a batch',async()=>{
  for(const kind of ['audio','video']){
    const {request,track,selected}=fixture(kind)
    track.hidden=true
    assert.deepEqual(otherAudibleClips(request.snapshot,selected),[])
    await assert.rejects(commitEnhancedAudio({...request,render:()=>assert.fail('Unexpected render')}),/请先显示轨道/)
    assert.equal(request.snapshot.assets.length,2)
    assert.equal(selected.audioDetached,undefined)
  }
})

test('cancellation and decoder failure expose no partial edits or temporary URLs',async()=>{
  for(const outcome of ['abort','error']) {
    const {request,controller,later}=fixture()
    const before=request.snapshot.project.clips.slice()
    let calls=0
    await assert.rejects(commitEnhancedAudio({...request,render:async(_,c)=>{
      calls++
      if(c===later && outcome==='error')throw new Error('解码失败')
      if(outcome==='abort')controller.abort()
      return silent(c.duration)
    }}),outcome==='abort'?{name:'AbortError'}:/解码失败.*未应用/)
    assert.equal(calls,outcome==='abort'?1:2)
    assert.deepEqual(request.snapshot.project.clips,before)
    assert.equal(request.snapshot.assets.length,2)
  }
})

test('a stale history snapshot rejects the whole commit and releases each staged URL',async()=>{
  const {request}=fixture()
  const urls=[]
  await assert.rejects(commitEnhancedAudio({...request,commit:(_,next)=>{
    urls.push(...next.assets.slice(-3).map(a=>a.url))
    return false
  }}),/项目已变化/)
  assert.equal(urls.length,3)
  for(const url of urls) await assert.rejects(fetch(url))
})
