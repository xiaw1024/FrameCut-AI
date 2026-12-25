import { test } from 'node:test'
import assert from 'node:assert/strict'
import { blank, createClip, place } from '../src/editor.ts'
import { intervals, moveClip, parseClock, snapTarget, trimClip } from '../src/timeline-tools.ts'

test('time entry accepts decimals, full-width punctuation and frame timecodes',()=>{
  assert.equal(parseClock('1.5', 30),1.5)
  assert.equal(parseClock('01：02：03：12',24),3723.5)
  assert.equal(parseClock('01:02.2',25),62.2)
  assert.equal(parseClock('00:00:00:30',30),null)
  assert.equal(parseClock('00:60',30),null)
  assert.equal(parseClock('-1.5',24),null)
})

test('ruler ticks stay on frame boundaries at normal and extreme zoom',()=>{
  for (const fps of [24,25,30,50,60]) {
    for (const pps of [.005,1.2,46,224,1500]) {
      const {major,minor}=intervals(fps,pps)
      assert.equal(major%minor,0)
      assert.ok(Number.isInteger(minor) && minor>=1)
      assert.ok(major * pps/fps >= 80)
    }
  }
})

test('snapping considers the near edge, far edge, and the current zoom',()=>{
  assert.deepEqual(snapTarget(1.95,30,100,[2]),{candidate:2,line:2})
  assert.deepEqual(snapTarget(1.95,30,100,[5],3),{candidate:2,line:5})
  assert.equal(snapTarget(1.95,30,200,[2]).line,null)
})

test('move chooses the nearest nonoverlapping gap, trim respects source speed and its neighbors',()=>{
  const {project:p}=blank()
  const file={id:'v',kind:'video',name:'sample.mp4',duration:12}
  const a=place(p, createClip(p,file,{duration:2}),0)
  const b=place(a.project, createClip(p,file,{duration:2, offset:2,speed:2}),4)
  const c=place(b.project, createClip(p,file,{duration:2}),7)
  const draft={project:c.project,assets:[file]}
  assert.equal(moveClip(b.placed,1,b.placed.trackId,c.project).start,2)
  assert.equal(moveClip(b.placed,6,b.placed.trackId,c.project).start,5)
  assert.equal(trimClip(b.placed,'start',0,draft).start,3)
  assert.equal(trimClip(b.placed,'start',0,draft).offset,0)
  assert.equal(trimClip(b.placed,'end',10,draft).duration,3)
})
