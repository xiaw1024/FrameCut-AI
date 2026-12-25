import test from 'node:test'
import assert from 'node:assert/strict'
import {blank,createClip,insertTrack} from '../src/editor.ts'
import {editText} from '../src/ai-text.ts'
import {validateActions} from '../src/ai-edits.ts'
import {applyVisual} from '../src/ai-visual-tools.ts'
import {packDraft} from '../src/storage.ts'

function sample(){
 const d=blank()
 for(const [id,fontSize,gradient] of [['sub',36,false],['main',110,true],['caption',52,true],['locked',72,true],['hidden',64,true]]){
  const {project,track}=insertTrack(d.project,'text')
  d.project=project
  track.locked=id==='locked'
  track.hidden=id==='hidden'
  project.clips.push(createClip(project,undefined,{trackId:track.id,id,text:id,isCaption:id==='caption',
   fontSize,color:'#aa0011',start:0,duration:4,x:.1,y:.2,
   typography:{letterSpacing:5,...(gradient?{gradient:true,gradientColor:'#ffcc00',gradientAngle:90}:{})}}))
 }
 return d
}
const get=(p,id)=>p.clips.find(c=>c.id===id)
const run=(d,a,focus={time:1},base=d)=>{
 validateActions([a])
 if(a.op==='textStyle')return editText(d.project,a,focus,base.project)
 const {draft,detail}=applyVisual(d,a,focus,base)
 return {project:draft.project,detail}
}

for(const op of ['textStyle','typography']){
 const action={op,target:'title',gradientAngle:0}
 const all={...action,...(op==='textStyle'?{scope:'all'}:{all:true})}
 test(op+' 仅把现有标题渐变改为水平，保留纯色副标题、字幕和受保护轨道',()=>{
  const d=sample(),before=d.project
  for(const a of [all,action,{...action,clip:2}]){
   const {project,detail}=run(d,a)
   for(const c of before.clips)if(c.id!=='main')assert.equal(get(project,c.id),c)
   const main=get(before,'main')
   assert.deepEqual(get(project,'main'),{...main,typography:{...main.typography,gradientAngle:0}})
   assert.match(detail,/渐变.*水平.*0°/)
   if(a===all)assert.match(detail,/跳过 1 处纯色/)
  }
  assert.throws(()=>run(d,{...action,clip:1}),/未开启渐变/)
  assert.throws(()=>run(d,action,{time:1,selected:'sub'}),/未开启渐变/)
  for(const clip of [3,4,5,6])assert.throws(()=>run(d,{...action,clip}))
  for(const a of [all,{...action,clip:2}])assert.throws(()=>run(d,a,{time:1,selected:'sub'}))
  get(before,'main').typography.gradient=false
  assert.throws(()=>run(d,all),/未开启渐变/)
 })
 test(op+' 同时出现多个标题时优先现有渐变，不能跳到其他时间',()=>{
  const d=sample(),p=d.project
  p.clips=p.clips.filter(c=>c.id==='sub'||c.id==='main')
  get(p,'sub').fontSize=170
  const {project}=run(d,action)
  assert.equal(get(project,'main').typography.gradientAngle,0)
  assert.equal(get(project,'sub'),get(p,'sub'))
  get(p,'main').start=8
  assert.throws(()=>run(d,action),/未开启渐变/)
 })
 test(op+' 片段编号绑定原始工程，重排或删除后不会改到其他片段',()=>{
  const base=sample(),p=base.project,a={...action,clip:2}
  const moved={...base,project:{...p,clips:p.clips.slice().reverse()}}
  assert.equal(get(run(moved,a,{time:1},base).project,'main').typography.gradientAngle,0)
  moved.project.clips=moved.project.clips.filter(c=>c.id!=='main')
  assert.throws(()=>run(moved,a,{time:1},base))
 })
 test(op+' 可以显式开启渐变，不能混用互斥参数或越过选区',()=>{
  const d=sample()
  for(const fields of [{gradient:true},{gradientColor:'#0000ff'}]){
   const changed=get(run(d,{...action,...fields,clip:1}).project,'sub')
   assert.equal(changed.typography.gradient,true)
   assert.equal(changed.typography.gradientAngle,0)
  }
  for(const fields of [{clip:2,index:1},{gradient:false},{gradientAngle:Infinity},{gradientAngle:'0'},
    {gradientColor:'#000'},{template:'__proto__'},{letterSpacing:-201},{animationDuration:0},{clip:0},
    {clip:2,...(op==='textStyle'?{scope:'all'}:{all:true})}]){
   assert.throws(()=>validateActions([{...action,...fields}]),JSON.stringify(fields))
  }
  if(op==='typography'){
   assert.throws(()=>run(d,{...action,selectedOnly:true}))
   assert.throws(()=>run(d,{...action,index:1}))
  }
 })
}

test('textStyle 同时编辑两端颜色、角度、字号和高级排版，保留位置和文案',async()=>{
 const d=sample()
 const {project}=run(d,{op:'textStyle',target:'title',index:1,template:'鎏金电影',animation:'打字机',font:'楷体',
  color:'#00aabb',gradientColor:'#cc1122',gradientAngle:0,letterSpacing:10,shadow:true,shadowOpacity:50,fontSize:92})
 const c=get(project,'main'),t=c.typography
 assert.deepEqual([c.text,c.x,c.y,c.fontFamily,c.fontSize,c.shadow],['main',.1,.2,'KaiTi',92,true])
 assert.deepEqual([c.color,t.gradient,t.gradientColor,t.gradientAngle,t.letterSpacing,t.shadowOpacity,t.animation],
  ['#00aabb',true,'#cc1122',0,10,.5,'typewriter'])
 assert.equal(get(project,'sub'),get(d.project,'sub'))
 await packDraft({...d,project})
})

test('a single-target text edit carries a full corrected caption, replacing every layer stays short',()=>{
 const d=sample()
 const clip=d.project.clips.findIndex(c=>c.id==='caption')+1
 const long='这是一条较长的字幕原文，'.repeat(20)
 assert.ok(long.length>160)
 const {project}=run(d,{op:'textStyle',clip,text:long})
 assert.equal(get(project,'caption').text,long.trim())
 assert.equal(get(project,'caption').fontSize,get(d.project,'caption').fontSize)
 assert.throws(()=>run(d,{op:'textStyle',clip,text:'长'.repeat(4001)}),/4000/)
 assert.throws(()=>run(d,{op:'textStyle',target:'text',scope:'all',text:long}),/160/)
})
