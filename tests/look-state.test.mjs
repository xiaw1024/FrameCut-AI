import {test} from 'node:test'
import assert from 'node:assert/strict'
import {blank, changeLength, createClip, cut, place} from '../src/editor.ts'
import {trimClip} from '../src/timeline-tools.ts'
import {effectTime} from '../src/look-state.ts'
import {exportWindow} from '../src/export-window.ts'
import {packDraft} from '../src/storage.ts'

const asset = {id:'pic', name:'photo.jpg', kind:'image', duration:5, file:new File(['test'],'photo.jpg')}
function draft() {
  const {project:p} = blank()
  const clip = createClip(p, asset, {grade:{id:'clear',strength:.6}, effects:[
    {id:'rev-pop',speed:1,strength:1,end:.75},
    {id:'atm-snow',speed:1.5,strength:.8,start:1,end:4},
    {id:'op-push',speed:1,strength:.5},
    {id:'rev-white-out',speed:1,strength:1,start:4.5},
  ]})
  return {project:place(p,clip,2).project,assets:[asset]}
}
function frame(c, time) {
  return c.effects.flatMap(fx => {
    const state = effectTime(fx,time-c.start,c.duration)
    return state ? [[fx.id, +state.time.toFixed(6), +state.progress.toFixed(6)]] : []
  })
}

test('Effect ranges are half-open, deterministic and independent of clip playback speed',()=>{
  const fx = draft().project.clips[0].effects[1]
  assert.equal(effectTime(fx,.999,5),null)
  assert.deepEqual(effectTime(fx,1,5),{time:0,progress:0})
  assert.deepEqual(effectTime(fx,2.5,5),{time:2.25,progress:.5})
  assert.equal(effectTime(fx,4,5),null)
  assert.equal(effectTime({...fx,disabled:true},2,5),null)
  assert.equal(effectTime({...fx,strength:0},2,5),null)
})

test('Split, trim, range export and nested cuts preserve phases and remove non-overlapping effects',()=>{
  const d = draft(), p = d.project, c = p.clips[0]
  const split = cut(p,c,4,'split').project
  const [a,b] = split.clips
  assert.deepEqual(a.effects.map(f=>f.id),['rev-pop','atm-snow','op-push'])
  assert.deepEqual(b.effects.map(f=>f.id),['atm-snow','op-push','rev-white-out'])
  assert.deepEqual(a.grade,b.grade)
  for(const t of [2,2.5,3.5,4,4.5,5.75,6.75]) assert.deepEqual(frame(c,t),frame(t<4?a:b,t))
  const newClip = trimClip(b,'start',5,{...d,project:split})
  assert.deepEqual(frame(newClip,5.5),frame(c,5.5))
  assert.deepEqual(frame(trimClip(c,'end',5.5,d),4.5),frame(c,4.5))
  const plan = exportWindow(d,{start:4.5,end:6.5})
  assert.deepEqual(frame(plan.project.clips[0],.5),frame(c,5))
  const resized = changeLength(p,c,10).clips[0]
  assert.equal(resized.effects[1].start,2)
  assert.equal(resized.effects[1].end,8)
})

test('Project archive accepts valid and legacy clips, rejects malformed stack, range and mask',async()=>{
  const d = draft(), c=d.project.clips[0]
  await packDraft(d)
  const area={shape:'rect',x:.5,y:.5,width:.2,height:.3,invert:false}
  c.effects = [{id:'op-mosaic',speed:1,strength:.9,area}]
  await packDraft(d)
  for (const patch of [{speed:0},{strength:1.2},{start:3,end:2},{end:Infinity},{area:{...area,x:5}},{disabled:1}]){
    const bad=structuredClone(d.project)
    Object.assign(bad.clips[0].effects[0],patch)
    await assert.rejects(()=>packDraft({...d,project:bad}),/损坏/)
  }
  c.effects.push({...c.effects[0]})
  await assert.rejects(()=>packDraft(d),/损坏/)
  delete c.grade
  delete c.effects
  await packDraft(d)
})
