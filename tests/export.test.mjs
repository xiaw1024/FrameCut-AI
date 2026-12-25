import {test} from 'node:test'
import assert from 'node:assert/strict'
import { blank, createClip, newTrack, place } from '../src/editor.ts'
import { exportWindow, outputSize } from '../src/export-window.ts'
import { audioEnvelope, junctions, setTransitions } from '../src/junctions.ts'

test('Range export preserves the original source clock, speed and overlapping fade phase', () => {
  const draft = blank()
  const p = draft.project
  const trackId = p.tracks[0].id
  p.clips = [
    createClip(p, undefined, {trackId, start:0, duration:2}),
    createClip(p, undefined, {trackId, start:2, duration:5, offset:1, speed:2, fadeIn:2, fadeOut:2}),
    createClip(p, undefined, {trackId, start:7, duration:3}),
  ]
  const original = structuredClone(draft)
  const cropped = exportWindow(draft, {start:3, end:6})
  assert.equal(cropped.duration,3)
  assert.equal(cropped.project.clips.length,1)
  const [clip] = cropped.project.clips
  assert.equal(clip.offset - clip.start * clip.speed, 3)
  assert.equal(-clip.start / clip.fadeIn, .5)
  assert.equal((clip.start + clip.duration - cropped.duration) / clip.fadeOut, .5)
  assert.deepEqual(draft, original)
})

test('Filtering out a transition partner preserves visual fade ownership and the original audio fades', () => {
  let {project} = blank()
  const asset = {id:'video', name:'source.mp4', kind:'video', duration:3}
  for (let i=0; i<3; i++) project = place(project,createClip(project,asset,{fadeIn:2,fadeOut:1.5})).project
  project = setTransitions(project,junctions(project).pairs,{id:'dissolve',duration:.8,smoothAudio:true})
  const [first,middle,last] = project.clips
  for (const [start,end,left,right] of [[3.4,5.6,false,false],[3.3,5.6,true,false],[3.4,5.7,false,true]]) {
    const plan = exportWindow({project,assets:[asset]},{start,end})
    const active = junctions(plan.project)
    assert.equal(active.incoming.has(middle.id),left)
    assert.equal(active.leaving.has(middle.id),right)
    assert.equal(plan.project.clips.length,1 + Number(left) + Number(right))
    assert.equal(plan.fadeEdges.incoming.has(middle.id),true)
    assert.equal(plan.fadeEdges.leaving.has(middle.id),true)
    assert.equal(plan.fadeEdges.incoming.has(first.id),false)
    assert.equal(plan.fadeEdges.leaving.has(last.id),false)
    const audio = audioEnvelope(plan.project,plan.project.clips.find(c => c.id === middle.id))
    assert.deepEqual([audio.fadeIn,audio.fadeOut],[2,1.5])
  }
})

test('Only intersecting visible clips are decoded, preserving gaps and clamping at project end', () => {
  const draft = blank()
  const p = draft.project
  const hidden = {...newTrack('text'), hidden:true}
  p.tracks.push(hidden)
  const trackId = p.tracks[0].id
  p.clips = [
    createClip(p, undefined, {trackId, start:0, duration:2}),
    createClip(p, undefined, {trackId, start:6, duration:1}),
    createClip(p, undefined, {trackId:hidden.id, start:2, duration:2}),
  ]
  const gap = exportWindow(draft, {start:2, end:6})
  assert.equal(gap.duration,4)
  assert.equal(gap.project.clips.length,0)
  assert.equal(exportWindow(draft, {start:6, end:12}).duration,1)
  assert.throws(() => exportWindow(draft, {start:6, end:4}))
})

test('Output dimensions stay even for horizontal, square and vertical projects', () => {
  assert.deepEqual(outputSize(1920,1080,540),{width:960,height:540})
  assert.deepEqual(outputSize(1080,1920,720),{width:720,height:1280})
  assert.deepEqual(outputSize(1080,1080,1080),{width:1080,height:1080})
})
