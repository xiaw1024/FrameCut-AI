import test from 'node:test'
import assert from 'node:assert/strict'
import {blank,createClip,insertTrack} from '../src/editor.ts'
import {buildEdits,validateActions} from '../src/ai-edits.ts'
import {fastTextActions,localActions,makePrompt,decodeReply,context} from '../src/ai-intent.ts'
import {pose} from '../src/keyframes.ts'
import {packDraft} from '../src/storage.ts'

function sample(){
 const d=blank()
 const text=(id,start,fontSize,extra={})=>{
  const {project,track}=insertTrack(d.project,'text')
  d.project=project
  project.clips.push(createClip(project,undefined,{trackId:track.id,id,start,duration:2,fontSize,bold:false,shadow:false,
   text:'未授权文案'+id,name:'未授权名称'+id,...extra}))
 }
 text('second-line',0,30)
 text('main',0,120,{typography:{gradient:true,animation:'shine',letterSpacing:12}})
 text('next',4,64)
 text('last',6,52)
 text('caption1',0,150,{isCaption:true})
 text('caption2',4,45,{isCaption:true})
 return d
}
const clip=(d,id)=>d.project.clips.find(c=>c.id===id)
const run=(d,request,time=0,selected)=>buildEdits(d,localActions(request,time),{time,selected}).draft
const changed=(before,after)=>after.project.clips.filter(c=>clip(before,c.id)!==c).map(c=>c.id)

test('换个颜色 edits the active main title in place and keeps cycling, without touching a secondary title or large captions',async()=>{
 const d=sample(),before=JSON.stringify(d),colors=new Set()
 let next=d
 for(const q of ['标题换个颜色','给标题换一个更醒目的颜色','把主标题的颜色换一下','换一下标题颜色']){
  assert.deepEqual(fastTextActions(q),[{op:'textStyle',target:'title',color:'next'}])
  const out=run(next,q)
  assert.deepEqual(changed(next,out),['main'])
  const main=clip(out,'main')
  assert.equal(main.typography.gradient,false)
  assert.equal(main.typography.animation,'shine')
  assert.equal(main.typography.letterSpacing,12)
  assert.notEqual(main.color,clip(next,'main').color)
  colors.add(main.color)
  next=out
 }
 assert.equal(colors.size,4)
 assert.equal(JSON.stringify(d),before)
 await packDraft(next)
 assert.throws(()=>run(blank(),'标题换个颜色'),/没有找到/)
 const onLight=run(d,'标题换个颜色，加一个白色背景')
 assert.notEqual(clip(onLight,'main').color,clip(run(d,'标题换个颜色'),'main').color)
})
test('Explicit scope, caption vs title, timeline boundaries, fallback and selection are deterministic',()=>{
 const d=sample()
 for(const [q,time,expected,selected] of [
  ['标题改红色',4,'next'],['标题改红色',6,'last'],['标题改红色',12,'main'],
  ['当前的标题改为蓝色',3.98,'next'],['当前标题换个颜色',8,'last'],
  ['片头标题改成橙色',4,'main'],['第二个标题改成天蓝色',4,'second-line'],
  ['所有的字幕加粗',0,'caption1,caption2'],['第三个标题改成黄色',0,'next'],
  ['字幕改成金色',4,'caption2'],['文字改为紫色',0,'main'],
  ['标题换个颜色',4,'second-line','second-line'],['选中的文字加粗',4,'caption1','caption1'],
 ]){
  assert.equal(changed(d,run(d,q,time,selected)).join(','),expected,q)
 }
 assert.throws(()=>run(d,'当前标题加粗',3),/播放头/)
 assert.throws(()=>run(d,'选中的标题加粗'),/选中/)
 assert.throws(()=>run(d,'标题加粗',0,'caption2'),/选中/)
 assert.throws(()=>run(d,'第三个标题加粗',0,'main'),/选区/)
 assert.throws(()=>run(d,'所有文字加粗',0,'main'),/选区/)
 assert.throws(()=>run(d,'新增标题「限选区」',0,'main'),/工程级/)
 assert.throws(()=>run(d,'标题换个颜色',NaN),/播放头/)
 const tiny=run(d,'标题字号改为12，标题改为红色')
 assert.deepEqual(changed(d,tiny),['main'])
 assert.equal(clip(tiny,'main').color,'#ff0000')
})
test('Locked or hidden clips cannot be targeted and explicit ordinal numbers never shift past them',()=>{
 const d=sample()
 for(const [id,key] of [['main','locked'],['next','hidden']])d.project.tracks.find(t=>t.id===clip(d,id).trackId)[key]=true
 assert.throws(()=>run(d,'标题换个颜色'),/锁定/)
 assert.throws(()=>run(d,'第3个标题换个颜色'),/隐藏/)
 assert.throws(()=>run(d,'标题加粗',0,'next'),/隐藏/)
 const result=buildEdits(d,localActions('所有标题加粗'),{time:0})
 assert.deepEqual(changed(d,result.draft),['second-line','last'])
 assert.match(result.details[0],/跳过 2/)
})
test('Compound styles support absolute and relative sizes, effects with colors, placement, and disabled effects',async()=>{
 const d=sample()
 const q='请把当前标题改成 #F27，字号设为七十二，黑色描边，加粗，加上阴影，打开背景，移动到左上角'
 const out=run(d,q),c=clip(out,'main')
 assert.deepEqual([c.color,c.fontSize,c.bold,c.shadow,c.background],['#ff2277',72,true,true,true])
 assert.equal(c.typography.strokeColor,'#000000')
 assert.ok(c.typography.strokeWidth>0&&c.x<0&&c.y<0)
 const reset=run(out,'标题缩小10像素，取消加粗，关闭阴影，去掉描边，去掉背景，居中')
 const t=clip(reset,'main')
 assert.deepEqual([t.fontSize,t.bold,t.shadow,t.background,t.typography.strokeWidth,t.x,t.y],[62,false,false,false,0,0,0])
 const cap=clip(run(d,'把第2条字幕改为白字黑底并加红色阴影，放到底部居中'),'caption2')
 assert.equal(cap.typography.backgroundColor,'#000000')
 assert.equal(cap.typography.shadowColor,'#ff0000')
 assert.ok(cap.y>0&&cap.x===0)
 assert.equal(clip(run(d,'把标题再调大一点'),'main').fontSize,126)
 assert.equal(clip(run(d,'标题字体颜色改为#12A4FF'),'main').color,'#12a4ff')
 assert.equal(clip(run(d,'标题字体更大一点'),'main').fontSize,126)
 assert.equal(clip(run(d,'标题字号改为６４'),'main').fontSize,64)
 assert.deepEqual(changed(d,run(d,'字幕文字统一设为白字黑边')),['caption1','caption2'])
 await packDraft(out)
})
test('Moving keyframed titles translates the existing motion path and keeps the requested anchor',()=>{
 const d=sample(),before=clip(d,'main')
 const key={curve:'linear',scale:1,rotation:0,opacity:1}
 before.keyframes=[{...key,time:0,x:-.2,y:.1},{...key,time:2,x:0,y:.1}]
 const after=clip(run(d,'标题居中',1),'main')
 assert.equal(pose(after,1).x,0)
 assert.equal(pose(after,1).y,0)
 assert.equal(after.keyframes[1].x-after.keyframes[0].x,.2)
 assert.equal(before.keyframes[0].x,-.2)
})
test('Rename changes only the requested clip, retains timing and leaves explicit creation, correction and presets available',()=>{
 const d=sample()
 const out=run(d,'把第二条字幕改为「春日，郑州」并加粗')
 const c=clip(out,'caption2')
 assert.equal(c.text,'春日，郑州')
 assert.equal(c.name,c.text)
 assert.equal(c.start,4)
 assert.ok(c.bold&&c.isCaption)
 assert.deepEqual(changed(d,out),['caption2'])
 assert.equal(clip(run(d,'标题改名为春日中国'),'main').text,'春日中国')
 assert.deepEqual(localActions('加标题「换个颜色」'),[{op:'title',text:'换个颜色',time:0}])
 assert.deepEqual(localActions('把字幕「春天」改成「夏天」'),[{op:'correct',from:'春天',to:'夏天'}])
 assert.deepEqual(localActions('字幕改为新闻白字'),[{op:'captions',style:'news'}])
 assert.deepEqual(localActions('标题换个颜色，然后改为竖屏').map(a=>a.op),['textStyle','ratio'])
})
test('Fast local execution declines negation, questions, creation, unsupported edits, mixed instructions and ambiguous scope',()=>{
 for(const q of ['不要改标题颜色','标题不要换颜色','标题改成蓝色？','标题颜色好不好看','标题换个颜色并发给我','标题调成赛博朋克风格',
  '标题换色或加粗','标题变好看些','修改标题','把画面放大','标题换个颜色，视频旋转90度','字幕改黄字并且保留白字','标题改为蓝色再改成红色',
  '添加标题「换个颜色」','加个标题','标题内容改为「」','第零个标题变红','标题字号999','标题调大0','标题改为#fff9999','换个颜色','标题红色还是蓝色']){
  assert.equal(fastTextActions(q),undefined,q)
 }
 assert.throws(()=>localActions('标题换个不确定的颜色'))
 assert.throws(()=>localActions('设置标题颜色为神秘色'))
 assert.throws(()=>localActions('字幕颜色改成未知色'))
 assert.throws(()=>localActions('字幕换个颜色加转场'))
 assert.throws(()=>localActions('标题改成蓝色然后上传'))
})
test('The model receives style metadata only. Structured edits are validated before being applied',()=>{
 const d=sample()
 const prompt=makePrompt('标题换个颜色',d,0,undefined,[])
 assert.doesNotMatch(prompt,/未授权|second-line/)
 assert.match(prompt,/textStyle/)
 assert.match(prompt,/sizeDelta/)
 const selected=context(d,0,'main')
 assert.equal(selected.clips.length,1)
 assert.equal(selected.clips[0].textStyle.fontSize,120)
 assert.equal(selected.clips[0].textStyle.gradient,true)
 const action={op:'textStyle',target:'title',color:'#12ab34',strokeColor:'#ff0000'}
 const parsed=decodeReply(JSON.stringify({actions:[action]}),[])
 assert.deepEqual(parsed.actions,[action])
 const result=buildEdits(d,parsed.actions,{time:0,selected:'main'})
 assert.deepEqual(changed(d,result.draft),['main'])
 assert.ok(clip(result.draft,'main').typography.strokeWidth>0)
 assert.throws(()=>validateActions([Object.assign(Object.create({scope:'all'}),action)]))
 for(const fields of [{},{fontSize:0},{fontSize:481},{fontSize:40,sizeDelta:4},{sizeDelta:-241},{sizeDelta:0},{color:'red'},
  {color:'url(secret)'},{scope:'index',bold:true},{scope:'all',index:2,bold:true},{index:1.5,bold:true},
  {index:0,bold:true},{target:'video',shadow:true},{scope:'full',bold:true},{position:'__proto__'},{bold:'false'},
  {background:false,backgroundColor:'#ffffff'},{text:' '},{text:'x'.repeat(4001)},{scope:'all',text:'x'.repeat(161)},{text:'x',file:'secret'}]){
  assert.throws(()=>validateActions([{op:'textStyle',...fields}]),JSON.stringify(fields))
 }
})
