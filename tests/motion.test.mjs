import {test} from 'node:test'
import assert from 'node:assert/strict'
import {blank,changeLength,createClip,cut,place} from '../src/editor.ts'
import {clearFrames,pose,recordTransform,toggleFrame,validFrames,motions,motionKeys} from '../src/keyframes.ts'
import {addPicture,dock,pictureSize,validPicture} from '../src/picture.ts'
import {trimClip} from '../src/timeline-tools.ts'
import {exportWindow} from '../src/export-window.ts'
import {packDraft} from '../src/storage.ts'
const image={id:'lake',kind:'image',name:'lake.png',width:1000,height:800,duration:6,file:new File(['x'],'lake.png')}
const video={...image,id:'vid',kind:'video',duration:3}
function scene(){
  const p=blank().project
  let c=createClip(p,image)
  c={...c,...toggleFrame(c,0,p.fps)}
  c={...c,...recordTransform(c,{x:.4,scale:2,rotation:180,opacity:.2,brightness:.9},4,p.fps)}
  return place(p,c,2)
}
const eq=(x,y)=>assert.ok(Math.abs(x-y)<1e-6,x+' ≠ '+y)
test('keys interpolate all five channels, keep colour static and allow undoable clearing',()=>{
  const {placed:c}=scene()
  const halfway=pose(c,2)
  eq(halfway.x,.2)
  eq(halfway.scale,1.5)
  eq(halfway.rotation,90)
  eq(halfway.opacity,.6)
  eq(halfway.brightness,.9)
  const edited={...c,...recordTransform(c,{y:.3},4,30)}
  assert.equal(edited.keyframes.length,3)
  eq(pose(edited,2).y,.3)
  eq(pose(edited,2).x,.2)
  assert.equal(toggleFrame(edited,2,30).keyframes.length,2)
  const still={...edited,...clearFrames(edited,2)}
  assert.equal(still.keyframes,undefined)
  eq(still.y,.3)
  for(const preset of motions) assert.equal(validFrames(motionKeys(c,preset,30)),true)
})
test('splits, handle trims and range exports preserve nonlinear animation exactly',()=>{
  const {project,placed:c}=scene()
  for(const curve of ['linear','smooth','in','out','hold']){
    c.keyframes[0].curve=curve
    const split=cut(project,c,3.5,'split').project.clips
    const trimmed=trimClip(c,'start',3.5,{project,assets:[image]})
    const exported=exportWindow({project,assets:[image]},{start:3.5,end:6.5}).project.clips[0]
    eq(pose(split[0],1).x,pose(c,1).x)
    for(const item of [split[1],trimmed,exported]){
      for(let t=0;t<3;t+=.2) eq(pose(item,t+(item===exported?1.5:0)).x,pose(c,t+1.5).x)
    }
    const resized=changeLength(project,c,3).clips[0]
    eq(pose(resized,1).x,pose(c,2).x)
  }
})
test('a PiP uses an upper lane and cannot silently extend, mute or overwrite its background',()=>{
  const {project,placed:bg}=scene()
  const {placed:c,project:p}=addPicture(project,video,7,4)
  assert.equal(c.start,7)
  assert.equal(c.duration,1)
  assert.equal(c.volume,0)
  assert.equal(bg.volume,1)
  assert.equal(p.tracks[0].id,c.trackId)
  assert.notEqual(bg.trackId,c.trackId)
  assert.equal(addPicture(p,{...image,kind:'audio'},0,3),undefined)
  for(const shape of ['natural','circle','square','wide','portrait']){
    const setting={...c.picture,shape}
    const {width:w,height:h}=pictureSize(p,image,setting)
    const {x,y}=dock(p,image,setting,c.scale,3)
    eq(x+c.scale*w/p.width/2,.46)
    eq(y+c.scale*h/p.height/2,.46)
    if(shape==='circle') eq(w,h)
    assert.equal(validPicture(setting),true)
  }
})
test('archive validation rejects invalid keys, inset settings and masks',async()=>{
  const {project,placed:c}=scene()
  const pack=patch=>packDraft({project:{...project,clips:[{...c,...patch}]},assets:[image]})
  await pack({})
  for(const keyframes of [[null],c.keyframes.slice().reverse(),[{...c.keyframes[0],curve:'unknown'}],[{...c.keyframes[0],opacity:NaN}]]){
    await assert.rejects(()=>pack({keyframes}))
  }
  await assert.rejects(()=>pack({picture:{shape:'unknown'}}))
  await assert.rejects(()=>pack({cutout:{mode:'user'}}))
})
