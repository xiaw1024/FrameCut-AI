import test from 'node:test'
import assert from 'node:assert/strict'
import {blank,createClip,newTrack} from '../src/editor.ts'
import {packDraft} from '../src/storage.ts'
import {applyVisual,parseVisual,visualCatalog,validateVisual,visualFields,visualMcpFields} from '../src/ai-visual-tools.ts'
import {filterCards,effectCards} from '../src/look-library.ts'
import {transitions} from '../src/transitions.ts'

function setup() {
  const d=blank(),p=d.project
  const [main,audio]=p.tracks
  const text=newTrack('text'),overlay=newTrack('video')
  p.tracks=[text,overlay,main,audio]
  function create(id,kind,track,start=0,fields={}) {
    const media={id,kind,width:1080,height:1920,duration:3,name:id+'.jpg',file:new File(['hidden'],id+'.jpg'),url:'blob:test',hasAudio:kind!=='image'}
    if(kind!=='text')d.assets.push(media)
    return createClip(p,kind==='text'?undefined:media,{trackId:track.id,id,start,...fields})
  }
  p.clips=[
    create('pip','image',overlay,0,{scale:.32}),
    create('b','image',main,3),
    create('a','video',main),
    create('c','image',main,6),
    create('title','text',text,0,{text:'保留文案',x:.2}),
    create('caption','text',text,3,{isCaption:true}),
    create('voice','audio',audio,2),
  ]
  return d
}
const run=(d,a,focus={time:1},base=d)=>applyVisual(d,typeof a==='string'?parseVisual(a):a,focus,base).draft
const get=(d,id='a')=>d.project.clips.find(c=>c.id===id)
test('The exact visual catalog resolves IDs, names, entrance and exit variants, recipes, templates and animations',()=>{
  const d=setup(),before=JSON.stringify(d)
  for(const [key,items] of [['effect',effectCards],['filter',filterCards],['junction',transitions]]){
    const listed=visualCatalog[key]
    assert.equal(listed.length,items.length)
    for(const [i,name] of listed.entries()){
      const item=items[i]
      const byName=run(d,{op:key,index:1,name}),byId=run(d,{op:key,index:1,name:item.id})
      assert.deepEqual(byName,byId)
      if(key==='junction')assert.equal(byName.project.transitions[0].id,item.id)
      if(key==='filter')assert.equal(get(byName).grade.id,item.id)
      if(key==='effect')assert.equal(get(byName).effects[0].id,item.recipe?.effects[0].id??item.id)
    }
  }
  for(const k of ['template','animation'])for(const name of visualCatalog[k]){
    const c=get(run(d,{op:'typography',target:'title',[k]:name}),'title')
    assert.equal(c.text,'保留文案')
    assert.equal(c.x,.2)
    assert.ok(c.typography)
  }
  for(const s of visualCatalog.motion)assert.ok(get(run(d,{op:'keyframe',motion:s})).keyframes.length)
  for(const [op,list] of Object.entries(visualFields))
    assert.equal(list,Object.keys(visualMcpFields[op]).join(' '))
  assert.equal(JSON.stringify(d),before)
})
test('A typed composition with area, timings, layer order, chroma, motion, sound and titles survives packing',async()=>{
  let d=setup()
  for(const action of [
    '第一个镜头加青橙电影滤镜，强度60%',
    {op:'effect',name:'像素马赛克',strength:88,area:'rect',x:32,y:24,width:15,height:22,invert:true,start:1,end:2},
    {op:'effect',name:'飘雪',speed:2,order:1},
    {op:'effect',name:'飘雪',strength:18},
    '给第一个镜头加绿幕抠像',
    {op:'cutout',softness:25,tolerance:30,spill:75,invert:true},
    {op:'compose',clip:1,shape:'circle',scale:40,dock:'右上',radius:12,stroke:2,color:'#ff00ff',panY:50,shadow:false},
    {op:'keyframe',clip:1,time:0,scale:10,curve:'smooth'},
    {op:'keyframe',clip:1,time:2,scale:40,x:25,y:-10,rotation:180,opacity:80},
    {op:'mix',clip:7,volume:60,fadeIn:1,fadeOut:.5},
    '所有字幕换成打字机动画',
    {op:'typography',target:'title',template:'鎏金电影',animation:'逐字弹跳',animationDuration:.75,
     font:'楷体',align:'left',italic:true,letterSpacing:10,lineHeight:1.5,strokeWidth:7,gradientColor:'#af3044',shadowOpacity:50},
    '给第一个镜头和第二个镜头之间加翻页转场',
  ])d=run(d,action)
  const a=get(d),pip=get(d,'pip')
  assert.equal(a.grade.strength,.6)
  assert.equal(a.effects.length,2)
  assert.equal(a.effects[0].strength,.18)
  assert.equal(a.effects[0].speed,2)
  assert.equal(a.effects[1].end,2)
  assert.deepEqual(a.effects[1].area,{shape:'rect',x:.32,y:.24,width:.15,height:.22,invert:true})
  assert.equal(a.cutout.color,'#00ff00')
  assert.equal(a.cutout.softness,.25)
  assert.equal(a.cutout.invert,true)
  assert.equal(pip.picture.shape,'circle')
  assert.equal(pip.picture.panY,.5)
  assert.equal(pip.keyframes[0].scale,.1)
  assert.equal(pip.keyframes[1].x,.25)
  assert.equal(pip.keyframes[1].opacity,.8)
  assert.equal(get(d,'voice').volume,.6)
  assert.equal(get(d,'title').fontFamily,'KaiTi')
  assert.equal(get(d,'title').typography.shadowOpacity,.5)
  assert.equal(get(d,'title').typography.gradient,true)
  assert.equal(get(d,'caption').typography.animation,'typewriter')
  assert.equal(d.project.transitions[0].id,'page')
  await packDraft(d)
  d=run(d,{op:'effect',name:'像素马赛克',area:'full'})
  assert.equal(get(d).effects[1].area,undefined)
  d=run(d,{op:'keyframe',time:2,clip:1,remove:true})
  assert.equal(get(d,'pip').keyframes.length,1)
  d=run(d,{op:'keyframe',clip:1,clear:true})
  assert.equal(get(d,'pip').keyframes,undefined)
  d=run(d,'删除全部特效')
  assert.deepEqual(get(d).effects,[])
  d=run(d,'去掉滤镜')
  assert.equal(get(d).grade,undefined)
  d=run(d,'关闭抠图')
  assert.equal(get(d).cutout,undefined)
})
test('Junction edits preserve other transitions and settings, and do not jump across gaps',()=>{
  const d=setup()
  const all=run(d,{op:'junction',name:'卡点变焦',all:true,duration:.6,smoothAudio:false,easing:'out'})
  assert.equal(all.project.transitions.length,2)
  const mixed=run(all,{op:'junction',index:2,name:'百叶窗'})
  const edited=run(mixed,{op:'junction',duration:1,all:true})
  assert.deepEqual(edited.project.transitions.map(t=>[t.id,t.duration,t.easing,t.smoothAudio]),[['beat',1,'out',false],['blinds',1,'out',false]])
  const left=run(edited,{op:'junction',remove:true,clip:2})
  assert.equal(left.project.transitions.length,1)
  assert.equal(left.project.transitions[0].id,'beat')
  assert.throws(()=>run(d,{op:'junction',name:'数字故障',index:1,duration:4}))
  const gap=setup()
  get(gap,'a').duration=2
  assert.throws(()=>run(gap,{op:'junction',index:1,name:'百叶窗'}))
})
test('Targets remain bound across reorder, hidden or locked tracks, and explicit selection cannot be escaped',()=>{
  const d=setup(),reordered=setup()
  reordered.project.clips.reverse()
  get(reordered,'b').start=0;get(reordered,'a').start=3
  for(const where of [{index:1},{clip:3}]) {
    const out=run(reordered,{op:'filter',name:'日系樱花',...where},{time:1},d)
    assert.ok(get(out).grade)
    assert.equal(get(out,'b').grade,undefined)
  }
  reordered.project.clips=reordered.project.clips.filter(c=>c.id!=='a')
  assert.throws(()=>run(reordered,{op:'filter',name:'黑白',index:1},{time:1},d))
  const selection={time:1,selected:'pip'}
  const focused=run(d,{op:'effect',name:'高斯模糊'},selection)
  assert.ok(get(focused,'pip').effects)
  assert.equal(get(focused).effects,undefined)
  for(const action of [{op:'effect',name:'雨幕',index:1},{op:'filter',name:'黑白',all:true},{op:'junction',name:'书页翻转'}])
    assert.throws(()=>run(d,action,selection))
  for(const property of ['locked','hidden']){
    const protectedDraft=setup()
    const track=protectedDraft.project.tracks.find(t=>t.id===get(protectedDraft).trackId)
    track[property]=true
    for(const action of [{op:'cutout',mode:'person'},{op:'effect',name:'飘雪',index:1},{op:'junction',name:'波浪上涌'}])
      assert.throws(()=>run(protectedDraft,action))
  }
})
test('No arbitrary patch, unresolved references, unsupported filters, ambiguous statements or unbounded inputs',()=>{
  for(const action of [
    {op:'filter',name:'黑白',assetId:'evil'},{op:'effect',name:'未知特效'},{op:'effect',name:'飘雪',area:'rect',width:0},
    {op:'mix',volume:Infinity},{op:'mix',volume:20,all:true,index:1},{op:'mix',volume:'22'},{op:'keyframe',clear:true,scale:22},
    {op:'compose',shape:'none',stroke:2},{op:'cutout',mode:'chroma',color:'#www'},{op:'typography',template:'__proto__'},
    {op:'typography',font:'url(test)'},{op:'typography',animation:'打字机',text:'覆盖文案'},{op:'junction',name:'翻页',duration:NaN},
    JSON.parse('{"op":"mix","volume":50,"__proto__":{"evil":true}}'),
  ])assert.throws(()=>validateVisual(action),JSON.stringify(action))
  for(const text of ['不要加雨幕特效','加个青橙电影滤镜怎么样','标题换成打字机动画？','加滤镜并删除所有片段','加波浪转场，然后点导出','给第1和第3个镜头之间加溶解转场'])
    assert.equal(parseVisual(text),undefined,text)
  for(const a of [{op:'mix',clip:2,volume:20},{op:'effect',name:'飘雪',end:12},{op:'keyframe',clip:1,time:10},{op:'typography',clip:3,italic:true}])
    assert.throws(()=>run(setup(),a))
})
