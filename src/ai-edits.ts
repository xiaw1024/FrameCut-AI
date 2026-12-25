import { createClip, cut, insertTrack, clamp } from './editor.ts'
import { junctions, reconcileTransitions, setTransitions } from './junctions.ts'
import { durationOf, snapFrame, type Project, type Clip, type Draft } from './model.ts'
import { motionKeys } from './keyframes.ts'
import { reflowText } from './typography-types.ts'
import { adjustClip,clipFields,validateClip } from './ai-clip.ts'
import { editText, textFields, validateText } from './ai-text.ts'
import {visualFields,validateVisual,applyVisual} from './ai-visual-tools.ts'
import {timelineFields,validateTimeline,applyTimeline} from './ai-timeline-tools.ts'

export type Command={op:string;[key:string]:unknown}
export type PlanData={draft:Draft;details:string[]}
export type Assemble=(draft:Draft,ids:string[])=>PlanData
export type Focus={selected?:string;time:number;assemble?:Assemble}
export const ratios={'9:16':[1080,1920],'16:9':[1920,1080],'1:1':[1080,1080],'4:5':[1080,1350]}
const grades={warm:['desert','沙丘黄昏'],cool:['steel','冷峻钢蓝'],natural:['clear','清透'],mono:['mono','黑白'],film:['teal-orange','青橙电影']}
const transitions={dissolve:'交叉溶解','fade-black':'淡入黑场','push-left':'向左推移'}
const captions={news:'新闻白字',cinema:'电影字幕',yellow:'醒目黄字'}
const schema={
 ...visualFields,...timelineFields,
 adjustClip:clipFields,
 textStyle:textFields,
 mark:'time',title:'text time duration',captions:'style',correct:'from to',trim:'start end',ratio:'ratio',transition:'style duration',grade:'style',swap:'first second',volume:'percent',assemble:'ids',motion:'style',split:'time',fade:'duration',
}
function check(ok:unknown,message='提案参数不正确，请重新生成'):asserts ok{if(!ok) throw new Error(message)}
const num=(n:unknown,min:number,max:number)=>{
 check(typeof n==='number'&&Number.isFinite(n)&&n>=min&&n<=max,'数值超出允许范围 '+min+' 至 '+max)
 return n
}
const str=(s:unknown,n=160)=>{
 check(typeof s==='string' && s.trim() && s.length<=n && !s.includes('\u0000'),'文字为空或过长，请缩短至 '+n+' 字以内')
 return s.trim()
}
const key=<T extends object>(map:T,value:unknown):keyof T=>{
 check(typeof value==='string'&&Object.hasOwn(map,value),'不支持该样式或操作')
 return value as keyof T
}
export function actionFields(op:string){
 return schema[key(schema,op)].split(' ')
}
export function validateActions(raw:unknown):Command[]{
 check(Array.isArray(raw)&&raw.length>0&&raw.length<=60,'每轮需要 1 至 60 项操作')
 for(const a of raw){
  check(a&&typeof a==='object'&&!Array.isArray(a))
  const fields=actionFields(a.op)
  check(Object.keys(a).every(k=>k==='op'||fields.includes(k)),'含有无法识别的指令字段')
  if(a.op==='textStyle')validateText(a)
  if(a.op==='adjustClip')validateClip(a)
  if(Object.hasOwn(visualFields,a.op))validateVisual(a)
  if(Object.hasOwn(timelineFields,a.op))validateTimeline(a)
 }
 return raw
}
export function mainLane(p:Project) {
 const lane=p.tracks.findLast(t=>t.kind==='video'&&!t.hidden&&p.clips.some(c=>c.trackId===t.id))
 return p.clips.filter(c=>c.trackId===lane?.id).sort((a,b)=>a.start-b.start)
}
const frame=(p:Project,t:number)=>snapFrame(t,p.fps)
const sec=(n:number)=>Number(n.toFixed(3))+' 秒'
export const visual=(c:Clip)=>c.kind==='video'||c.kind==='image'
const active=(p:Project,c:Clip)=>p.tracks.some(t=>t.id===c.trackId&&!t.locked&&!t.hidden)
function requireMovable(p:Project){
 check(!p.clips.some(c=>!active(p,c)),'涉及隐藏或锁定轨道。请确认轨道可见且未锁定后再整体调整')
}
function trim(p:Project,from:number,to:number){
 requireMovable(p)
 check(to-from>=1/p.fps-1e-7,'保留范围不能短于一帧')
 let out:Project={...p,range:undefined,clips:p.clips.filter(c=>c.start<to-1e-7&&c.start+c.duration>from+1e-7)}
 for(const orig of out.clips){
  if(orig.start<from-1e-7){
   const piece=cut(out,orig,from,'trimStart')
   check(piece,'入点无法对齐视频帧')
   out=piece.project
  }
  const c=out.clips.find(c=>c.id===orig.id)!
  if(c.start+c.duration>to+1e-7){
   const piece=cut(out,c,to,'trimEnd')
   check(piece,'出点无法对齐视频帧')
   out=piece.project
  }
 }
 check(out.clips.length,'此区间没有可以保留的片段')
 return reconcileTransitions({...out,clips:out.clips.map(c=>({...c,start:Math.max(0,c.start-from)})),markers:p.markers.filter(t=>t>=from&&t<to).map(t=>t-from)})
}
function swap(p:Project,first:number,second:number){
 const list=mainLane(p)
 const l=list[Math.min(first,second)-1],r=list[Math.max(first,second)-1]
 check(l&&r&&l!==r,'请指定主视频轨上两个不同的镜头')
 requireMovable(p)
 const end=r.start+r.duration,delta=r.duration-l.duration
 const move=(t:number,stop=t)=>{
  if(stop<=l.start+1e-7&&t<l.start-1e-7||t>=end-1e-7)return 0
  check(t>=l.start-1e-7,'其他片段跨越切点，请先分割或重新选择')
  if(t<l.start+l.duration-1e-7){check(stop<=l.start+l.duration+1e-7,'关联音轨或图层跨越切点，请先分割');return end-l.duration-l.start}
  if(t<r.start-1e-7){check(stop<=r.start+1e-7,'关联音轨或图层跨越切点，请先分割');return delta}
  check(stop<=end+1e-7,'关联音轨或图层跨越切点，请先分割')
  return l.start-r.start
 }
 return reconcileTransitions({...p,range:undefined,clips:p.clips.map(c=>({...c,start:frame(p,c.start+move(c.start,c.start+c.duration))})),
   markers:p.markers.map(t=>frame(p,t+move(t))).sort((a,b)=>a-b)})
}
export function fitCanvas(draft:Draft,ratio:keyof typeof ratios):Project{
 const p=draft.project
 requireMovable(p)
 const [width,height]=ratios[ratio]
 const lane=mainLane(p)[0]?.trackId
 const clips=p.clips.map(c=>{
  if(c.kind==='text'){
   const next=reflowText({...c,typography:c.typography??{}},p,{width,height})
   return {...c,...next,typography:{...next.typography,wrapWidth:Math.min(Math.round(width*.86), next.typography.wrapWidth||width)}}
  }
  const a=draft.assets.find(m=>m.id===c.assetId)
  if(!a?.width||!a.height||c.trackId!==lane||c.picture||c.keyframes?.length)return c
  const scale=Math.max(width/a.width,height/a.height)/Math.min(width/a.width,height/a.height)
  return {...c,scale:clamp(scale,1,5),x:0,y:0}
 })
 return {...p,width,height,clips}
}
export function buildEdits(draft:Draft,raw:unknown,focus:Focus):PlanData {
 let p=draft.project
 const details:string[]=[]
 const actions=validateActions(raw)
 if(focus.selected)check(p.clips.some(c=>c.id===focus.selected&&active(p,c)),'选中片段已失效、隐藏或锁定')
 const matches=(c:Clip)=>active(p,c)&&(!focus.selected||focus.selected===c.id)
 function map(test:(c:Clip)=>boolean,update:(c:Clip)=>Clip){
  let total=0
  const clips=p.clips.map(c=>{
   if(!matches(c)||!test(c))return c
   total++
   return update(c)
  })
  check(total,'没有可处理的匹配片段，请检查目标、轨道锁定和可见状态')
  p={...p,clips}
  return total
 }
 for(const a of actions){
  const advanced=Object.hasOwn(visualFields,a.op)?applyVisual:Object.hasOwn(timelineFields,a.op)?applyTimeline:null
  if(advanced){
   const next=advanced({...draft,project:p},a,focus,draft)
   p=next.draft.project
   details.push(next.detail)
   continue
  }
  if(focus.selected)check(['grade','volume','captions','correct','split','fade','motion','textStyle','adjustClip'].includes(a.op),'包含工程级操作，请取消仅限选中片段后重新预览')
  const duration=durationOf(p)
  switch(a.op){
   case 'assemble': {
    check(focus.assemble && a===actions[0] && Array.isArray(a.ids) && a.ids.length>0 && a.ids.length<=200,'请先授权文稿，且把文稿组接作为第一项操作')
    const ids=a.ids.map(id=>str(id,512))
    check(new Set(ids).size===ids.length,'文稿引用重复')
    const result=focus.assemble(draft,ids)
    p=result.draft.project
    draft=result.draft
    details.push(...result.details);break
   }
   case 'trim':{
    const from=frame(p,num(a.start,0,duration)),to=frame(p,num(a.end,0,duration+1e-7))
    p=trim(p,from,to)
    details.push('保留全部轨道 '+sec(from)+' 至 '+sec(to)+'，重新对齐入点')
    break
   }
   case 'swap':{
    const first=num(a.first,1,10000),second=num(a.second,1,10000)
    p=swap(p,first,second);details.push('交换主轨镜头 '+first+' 与 '+second+'，同步移动区间内图层');break
   }
   case 'mark': {
    const t=frame(p,num(a.time,0,duration))
    if(!p.markers.some(m=>Math.abs(m-t)<.5/p.fps))p={...p,markers:[...p.markers,t].sort((a,b)=>a-b)}
    details.push('在 '+sec(t)+' 保留标记');break
   }
   case 'ratio': {
    const r=key(ratios,a.ratio)
    p=fitCanvas({...draft,project:p},r)
    details.push('画幅改为 '+r+'，重排文字并对普通主轨镜头居中填充，保留关键帧。请核对裁切')
    break
   }
   case 'title':{
    const text=str(a.text)
    const time=frame(p,num(a.time??0,0,duration))
    const length=frame(p,num(a.duration??Math.min(3,duration-time||3),1/p.fps,120))
    const {project,track}=insertTrack(p,'text')
    const title=createClip(p,undefined,{name:text.slice(0,26),text,start:time,duration:length,trackId:track.id,
      fontSize:Math.round(Math.min(p.width,p.height)*.073),y:-.16,typography:{animation:'rise',animationDuration:Math.min(.6,length),wrapWidth:Math.round(p.width*.84)}})
    p={...project,clips:[...p.clips,title]}
    details.push('新建标题「'+text+'」 · '+sec(time)+' 起，持续 '+sec(length));break
   }
   case 'adjustClip': {
    const result=adjustClip(p,a,focus)
    p=result.project;details.push(result.detail);break
   }
   case 'textStyle': {
    const {project,detail}=editText(p,a,focus,draft.project)
    p=project;details.push(detail);break
   }
   case 'captions': {
    const style=key(captions,a.style)
    const n=map(c=>!!c.isCaption,c=>({...c,fontSize:Math.round(Math.min(p.width,p.height)*(style==='cinema'?.041:.05)),bold:style!=='cinema',
      x:0,y:style==='news'?.33:.37,background:style==='news',color:style==='yellow'?'#ffdd4e':'#ffffff',shadow:true,
      typography:{wrapWidth:Math.round(p.width*.85),strokeWidth:style==='news'?0:2,strokeColor:'#101114'}}))
    details.push(n+' 条字幕改为'+captions[style]);break
   }
   case 'correct': {
    const from=str(a.from),to=str(a.to)
    check(from!==to,'校对前后文字相同')
    const n=map(c=>!!c.isCaption&&c.text.includes(from),c=>{
     const text=c.text.split(from).join(to)
     check(text.length<=100000,'修订后的字幕过长')
     return {...c,text,name:text.slice(0,36)}
    })
    details.push(n+' 条字幕「'+from+'」改为「'+to+'」，原声保持不变');break
   }
   case 'transition':{
    const style=key(transitions,a.style),length=num(a.duration??.5,.1,3)
    const pairs=junctions(p).pairs.filter(j=>!j.locked&&!j.hidden)
    check(pairs.length,'没有相邻可用镜头，请先在同一轨道对齐素材')
    p=setTransitions(p,pairs,{id:style,duration:length,easing:'smooth',smoothAudio:true})
    details.push(pairs.length+' 处'+transitions[style]+' · 最长 '+sec(length));break
   }
   case 'grade':{
    const [id,label]=grades[key(grades,a.style)]
    const n=map(visual,c=>({...c,grade:{id,strength:id==='mono'?1:.65}}))
    details.push(n+' 个镜头应用「'+label+'」');break
   }
   case 'motion':{
    const name=key({'轻推':1,'拉远':1,'渐显':1,'向右滑入':1},a.style)
    const n=map(c=>visual(c)&&!c.keyframes?.length,c=>({...c,keyframes:motionKeys(c,name,p.fps)}))
    details.push(n+' 个无关键帧镜头加入「'+name+'」');break
   }
   case 'fade':{
    const len=num(a.duration??.4,.05,10)
    const n=map(()=>true,c=>({...c,fadeIn:Math.min(len,c.duration/2),fadeOut:Math.min(len,c.duration/2)}))
    details.push(n+' 个片段设置首尾淡化 '+sec(len));break
   }
   case 'split':{
    const time=frame(p,num(a.time,0,duration))
    const c=(focus.selected?p.clips:mainLane(p)).find(c=>matches(c)&&c.start<time&&c.start+c.duration>time)
    const out=c&&cut(p,c,time,'split')
    check(out,'分割点必须位于所选片段或主轨镜头内部')
    p=out.project;details.push('在 '+sec(time)+' 分割一个片段');break
   }
   case 'volume':{
    const volume=num(a.percent,0,200)/100
    const n=map(c=>(c.kind==='audio'||(c.kind==='video'&&!c.audioDetached))&&draft.assets.find(m=>m.id===c.assetId)?.hasAudio!==false,c=>({...c,volume}))
    details.push(n+' 个片段音量设为 '+a.percent+'%');break
   }
  }
 }
 check(p!==draft.project||actions.some(a=>a.op==='assemble'),'提案与当前工程相同')
 const lost=(draft.project.transitions?.length??0)-(p.transitions?.length??0)
 if(lost>0)details.push('有 '+lost+' 处原转场因切点变化被移除')
 return {draft:{...draft,project:reconcileTransitions(p)},details}
}
