import type {Command,Focus} from './ai-edits.ts'
import type {Draft,Clip,Project,Track,TrackKind} from './model.ts'
import {snapFrame,durationOf,uid} from './model.ts'
import {changeLength,createClip,cut,extractAudio,insertTrack,patchClip,place,playbackRange,removeClip,setRange,trackFor} from './editor.ts'
import {closeGaps,reconcileTransitions} from './junctions.ts'
import {moveClip,end} from './timeline-tools.ts'
import {reflowText} from './typography-types.ts'
import {addPicture,backgroundLayer} from './picture.ts'
import {readTimeline} from './ai-timeline-parse.ts'

export function parseTimeline(input:string):Command|undefined{
 const action=readTimeline(input)
 if(!action)return
 try{validateTimeline(action);return action}catch{return}
}

const S='string',N='number',B='boolean'
export const timelineMcpFields:Record<string,Record<string,string>>={
 timelineClip:{action:S,index:N,clip:N,selectedOnly:B,time:N,track:N,duration:N,speed:N,offset:N,asset:N},
 timelineAdd:{asset:N,time:N,offset:N,duration:N,track:N,picture:B},
 timelineTrack:{action:S,track:N,kind:S,index:N},
 timelineRange:{action:S,time:N,start:N,end:N},
 timelineMarker:{action:S,time:N},
 timelineProject:{name:S,width:N,height:N,fps:N,background:S},
}
export const timelineFields:Record<string,string>=Object.fromEntries(
 Object.entries(timelineMcpFields).map(([op,fields])=>[op,Object.keys(fields).join(' ')]))
export const timelineContract=[
 '每步写 op，action 为下列英文操作，时间是时间轴绝对秒数。clip(任意片段)、track(轨道)、asset(素材)、index(主轨镜头)用本轮初始编号，从1开始。',
 'timelineClip 目标可指定 clip 或 index 或 selectedOnly:true，省略用选中片段或播放头主轨。action=split/trimStart/trimEnd(可给time，默认播放头。裁掉开头或末尾若干秒可改传duration)、delete、rippleDelete(同轨后续前移)、move/duplicate(可给time、track)、duration(给duration秒)、speed(给speed倍数0.25至4)、slip(给源offset秒)、extractAudio、restoreAudio、mute、unmute、background(给图片asset)。',
 'timelineAdd(asset,time?,duration?,offset?,track?)添加素材，默认追加，画中画用asset、picture:true和可选time。timelineTrack 可给track或kind=video/audio/text加同类轨道index，action=mute/unmute/hide/show/lock/up/down/removeEmpty/closeGaps，新增轨道用action=add和kind。',
 'timelineRange 的action=set(给start和end)，in/out(可给time)，clear。timelineMarker 的action=add/remove(可给time)或clear。timelineProject 可改name、width和height、fps(24/25/30/50/60)、background(#RRGGBB)。仅选中模式限timelineClip，不能波及其他片段。'
].join('')

const epsilon=1e-7
const limit=86400*7
const round=(n:number)=>Number(n.toFixed(4))
const sec=(n:number)=>round(n)+' 秒'
function check(ok:unknown,why='时间线指令参数错误'):asserts ok {
 if(!ok)throw Error(why)
}
const which=(p:Project,kind:TrackKind)=>{
 const all=p.tracks.filter(t=>t.kind===kind)
 return kind==='audio'?all:all.reverse()
}
function primary(p:Project){
 const nonempty=new Set(p.clips.map(c=>c.trackId))
 const main=p.tracks.findLast(t=>t.kind==='video'&&nonempty.has(t.id))
 return p.clips.filter(c=>c.trackId===main?.id).sort((a,b)=>a.start-b.start)
}

// Numeric references are local to a single prompt. Do not serialize project
// or asset names, internal ids, file objects, URLs, or clip/caption contents.
export function timelineContext(draft:Draft,selected?:string){
 const p=draft.project
 const selection=selected?p.clips.find(c=>c.id===selected):undefined
 const tracks=p.tracks.filter(t=>!selected||selection?.trackId===t.id).slice(0,48).map(t=>({
  track:p.tracks.indexOf(t)+1,kind:t.kind,index:which(p,t.kind).indexOf(t)+1,
  locked:t.locked,hidden:t.hidden,muted:t.muted,
 }))
 const assets=draft.assets.filter(a=>!selected||selection?.assetId===a.id).slice(0,48).map(a=>({
  asset:draft.assets.indexOf(a)+1,kind:a.kind,duration:round(a.duration),width:a.width,height:a.height,hasAudio:a.hasAudio,
 }))
 return selected?{tracks,assets}:{tracks,assets,trackCount:p.tracks.length,assetCount:draft.assets.length,
  markers:p.markers.slice(0,60).map(round),range:playbackRange(p),background:p.background}
}

type Input=Command & {
 action?:string;index?:number;clip?:number;time?:number;track?:number;asset?:number;kind?:TrackKind
 speed?:number;offset?:number;duration?:number;start?:number;end?:number;selectedOnly?:boolean;picture?:boolean
 name?:string;fps?:number;width?:number;height?:number;background?:string
}
const clipOptions:Record<string,string[]>={
 split:['time'],trimStart:['time','duration'],trimEnd:['time','duration'],move:['time','track'],duplicate:['time','track'],
 duration:['duration'],speed:['speed'],slip:['offset'],background:['asset'],
 extractAudio:[],restoreAudio:[],delete:[],rippleDelete:[],mute:[],unmute:[],
}
const required:Record<string,string>={duration:'duration',speed:'speed',slip:'offset',background:'asset'}
const trackActions=['add','mute','unmute','hide','show','lock','up','down','removeEmpty','closeGaps']
export function validateTimeline(a:Command):void{
 check(a&&typeof a==='object'&&!Array.isArray(a)&&(Object.getPrototypeOf(a)===Object.prototype||Object.getPrototypeOf(a)===null))
 check(Object.hasOwn(a,'op')&&typeof a.op==='string'&&Object.hasOwn(timelineFields,a.op))
 const fields=timelineMcpFields[a.op]
 for(const key of Reflect.ownKeys(a)){
  if(key==='op')continue
  check(typeof key==='string'&&Object.hasOwn(fields,key)&&typeof a[key]===fields[key],'时间线操作包含不支持的字段或类型')
  const val=a[key]
  if(typeof val==='number'){
   check(Number.isFinite(val)&&val>=0&&val<=limit,'无效的时间或数值')
   if(['index','clip','track','asset'].includes(key))check(Number.isSafeInteger(val)&&val>0,'编号是从 1 开始的整数')
  }
 }
 const only=(...names:string[])=>check(Object.keys(a).every(k=>k==='op'||names.includes(k)),'指令包含与操作无关的参数')
 const {action,index,clip,selectedOnly,speed,offset,duration,asset,track,kind,start,end,name,fps,width,height,background}=a as Input
 if(duration!==undefined)check(duration>0,'时长须大于零')
 if(kind!==undefined)check(['video','audio','text'].includes(kind))
 switch(a.op){
  case 'timelineClip':
   check(action&&Object.hasOwn(clipOptions,action),'不支持的片段操作')
   only('action','index','clip','selectedOnly',...clipOptions[action])
   check([index,clip,selectedOnly].filter(v=>v!==undefined).length<=1&&selectedOnly!==false,'请指定唯一的片段目标')
   check(duration===undefined||a.time===undefined,'请在裁剪时长和时间码中选择一个')
   if(Object.hasOwn(required,action))check(Object.hasOwn(a,required[action]),'缺少操作参数')
   if(speed!==undefined)check(speed>=.25&&speed<=4,'支持 0.25 至 4 倍速')
   break
  case 'timelineAdd':
   check(asset,'请指定素材编号')
   if(a.picture!==undefined)check(a.picture===true&&track===undefined&&duration===undefined&&offset===undefined,'画中画只需指定素材和开始时间')
   break
  case 'timelineTrack':
   check(action&&trackActions.includes(action),'不支持的轨道操作，解锁需在时间线上手动完成')
   if(action==='add')check(kind&&track===undefined&&index===undefined,'新增轨道需指定轨道类型')
   else check(track?kind===undefined&&index===undefined:kind&&index,'请指定轨道编号，或轨道类型和同类序号')
   break
  case 'timelineMarker':
   check(action&&['add','remove','clear'].includes(action))
   if(action==='clear')only('action')
   break
  case 'timelineRange':
   check(action&&['set','in','out','clear'].includes(action))
   if(action==='set'){
    only('action','start','end')
    check(start!==undefined&&end!==undefined&&start<end,'请指定先后有序的起止时间')
   }else if(action==='clear')only('action')
   else only('action','time')
   break
  case 'timelineProject':
   check(Object.keys(a).length>1,'没有要修改的工程属性')
   if(name!==undefined)check(name.trim()&&name.length<=100&&!/[\x00-\x1f\x7f]/.test(name),'项目名应为 1 至 100 字')
   if(fps!==undefined)check([24,25,30,50,60].includes(fps),'不支持的帧率')
   if(width!==undefined||height!==undefined)check([width,height].every(n=>n!==undefined&&Number.isInteger(n)&&n>=16&&n<=8192),'请同时指定 16 至 8192 的整数宽高')
   if(background!==undefined)check(/^#[a-f\d]{6}$/i.test(background),'背景色请使用 #RRGGBB')
 }
}

function editable(t:Track|undefined):asserts t is Track{
 check(t&&!t.locked&&!t.hidden,'目标轨道不存在、已锁定或已隐藏')
}
function byTrack(p:Project,base:Project,track:number){
 const t=p.tracks.find(item=>item.id===base.tracks[track-1]?.id)
 editable(t)
 return t
}
function byAsset(d:Draft,base:Draft,n:number){
 const asset=d.assets.find(item=>item.id===base.assets[n-1]?.id)
 check(asset,'素材不存在或已被移除')
 return asset
}
function frame(p:Project,t:number){
 check(Number.isFinite(t)&&t>=0&&t<=limit,'时间超出允许范围')
 return snapFrame(t,p.fps)
}
function target(p:Project,base:Project,a:Input,f:Focus){
 if(a.selectedOnly)check(f.selected,'请先选中需要调整的片段')
 const lane=primary(base)
 let id:string|undefined
 if(a.index)id=lane[a.index-1]?.id
 else if(a.clip)id=base.clips[a.clip-1]?.id
 else if(f.selected)id=f.selected
 else {
  const time=frame(p,f.time)
  const here=primary(p).filter(c=>c.start<=time+epsilon&&end(c)>time+epsilon)
  check(here.length===1,'播放头下没有唯一的主轨片段，请指定片段编号')
  id=here[0].id
 }
 const c=p.clips.find(c=>c.id===id)
 check(c,'找不到指定的片段，可能已经移除')
 check(!f.selected||f.selected===c.id,'目标片段不在当前选区')
 editable(p.tracks.find(t=>t.id===c.trackId))
 return c
}
function placement(result:{project:Project;placed:Clip},track?:Track){
 const {project,placed}=result
 editable(project.tracks.find(t=>t.id===placed.trackId))
 check(!track||track.id===placed.trackId,'指定轨道已有片段占用该时段，请换一个时间或轨道')
 return project
}

type Change={project:Project;detail:string}
function clipEdit(d:Draft,base:Draft,a:Input,f:Focus):Change{
 const p=d.project,c=target(p,base.project,a,f),source=d.assets.find(x=>x.id===c.assetId)
 const tag=a.index?'主轨镜头 '+a.index:'片段 '+(base.project.clips.findIndex(item=>item.id===c.id)+1||p.clips.indexOf(c)+1)
 const result=(project:Project,detail:string)=>({project,detail:tag+' · '+detail})
 const timed=c.kind==='audio'||c.kind==='video'
 const action=a.action
 switch(action){
  case 'split':case 'trimStart':case 'trimEnd':{
   const t=frame(p,a.duration===undefined?a.time??f.time:action==='trimStart'?c.start+a.duration:end(c)-a.duration)
   const out=cut(p,c,t,action)
   check(out,'切点须在目标片段内部，两侧至少保留一帧')
   return result(out.project,({split:'分割于 ',trimStart:'裁剪后起点为 ',trimEnd:'裁剪后终点为 '})[action]+sec(t))
  }
  case 'delete':case 'rippleDelete':{
   if(action==='rippleDelete'&&f.selected)check(!p.clips.some(x=>x.trackId===c.trackId&&x.start>=end(c)-epsilon),'波纹删除会移动选区外的片段')
   return result(removeClip(p,c,action==='rippleDelete'),action==='delete'?'移除，素材保留':'波纹删除，同轨后续片段前移')
  }
  case 'move':case 'duplicate':{
   const t=a.time===undefined&&action==='move'&&a.track?c.start:frame(p,a.time??(action==='duplicate'?end(c):f.time))
   const to=a.track?byTrack(p,base.project,a.track):undefined
   check(!to||to.kind===trackFor(c.kind),'目标轨道类型不匹配')
   if(action==='duplicate'){
    const copy=place(p,{...c,id:uid()},t,to?.id??c.trackId)
    return result(placement(copy,to),'复制到 '+sec(copy.placed.start))
   }
   const moved=moveClip(c,t,to?.id??c.trackId,p)
   check(Math.abs(moved.start-t)<epsilon,'目标时段已被占用，未移动任何片段')
   check(moved.trackId!==c.trackId||Math.abs(moved.start-c.start)>epsilon,'目标位置与原位置相同')
   return result(patchClip(p,c.id,moved),'移动到 '+sec(moved.start)+(a.track?'，轨道 '+a.track:''))
  }
  case 'extractAudio':{
   const out=extractAudio(p,c,source)
   check(out,'需要尚未分离且有声音的视频片段')
   return result(placement(out),'分离音频至独立音轨')
  }
  case 'restoreAudio':case 'mute':case 'unmute':{
   check(timed&&source&&source.hasAudio!==false,'该片段没有可用的音轨')
   if(action==='restoreAudio'){
    check(c.audioDetached,'该视频没有分离过音频')
    return result(patchClip(p,c.id,{audioDetached:false,volume:1}),'恢复视频原声，已分离的音轨保留，请检查是否重音')
   }
   check(!c.audioDetached,'音频已分离，请指定分离后的音频片段')
   const mute=action==='mute'
   check((c.volume===0)!==mute,'片段已处于该声音状态')
   return result(patchClip(p,c.id,{volume:mute?0:1}),mute?'静音':'恢复到 100% 音量')
  }
  case 'speed':case 'duration':case 'slip':{
   check(timed?source:action==='duration','请指定视频或音频素材片段')
   const speed=a.speed??c.speed,offset=a.offset??c.offset
   const seconds=a.duration??(action==='speed'?c.duration*c.speed/speed:c.duration)
   const len=action==='slip'?c.duration:frame(p,seconds)
   check(len>=1/p.fps-epsilon,'调整后的片段短于一帧')
   if(timed)check(offset+len*speed<=source!.duration+speed*.5/p.fps+epsilon,'目标片段超出原始素材时长')
   else check(len<=3600,'图片和文字片段最长 3600 秒')
   if(action==='slip'){
    check(offset!==c.offset,'源素材起点未变化')
    return result(patchClip(p,c.id,{offset}),'源素材起点改为 '+sec(offset))
   }
   check(Math.abs(c.duration-len)>epsilon||speed!==c.speed,'时长及播放速度均未改变')
   const project=changeLength(p,c,len,speed)
   const shifts=project.clips.filter((item,i)=>item.id!==c.id&&item!==p.clips[i]).length
   check(!shifts||!f.selected,'延长会移动选区外的片段，请缩短时长或取消仅选中限制')
   return result(project,(action==='speed'?speed+' 倍速，':'')+'时长 '+sec(len)+(shifts?'，同轨后移 '+shifts+' 个片段':''))
  }
  case 'background':{
   const image=byAsset(d,base,a.asset!)
   check((c.kind==='image'||c.kind==='video')&&image.kind==='image'&&image.width>0&&image.height>0,'请选择画面片段和一张有效图片')
   return result(backgroundLayer(p,c,image),'素材 '+a.asset+' 作为独立背景图层')
  }
  default:throw Error('未知片段操作')
 }
}

function addAsset(d:Draft,base:Draft,a:Input,f:Focus):Change{
 const p=d.project,asset=byAsset(d,base,a.asset!)
 if(a.picture){
  const at=frame(p,a.time??f.time)
  check(!durationOf(p)||at<durationOf(p)-epsilon,'请把画中画放在主画面的时长内')
  const out=addPicture(p,asset,at,5)
  check(out,'画中画需要视频或图片素材')
  return {project:placement(out),detail:'素材 '+a.asset+' 作为画中画，从 '+sec(out.placed.start)+' 开始'}
 }
 const track=a.track?byTrack(p,base.project,a.track):undefined
 check(!track||trackFor(asset.kind)===track.kind,'目标轨道类型不匹配')
 const offset=a.offset??0
 const duration=frame(p,a.duration??(asset.kind==='image'?5:asset.duration-offset))
 check(duration>=1/p.fps-epsilon,'素材至少需保留一帧')
 if(asset.kind==='image')check(!offset&&duration<=3600,'图片不支持源偏移，最长 3600 秒')
 else check(offset+duration<=asset.duration+.5/p.fps+epsilon,'插入片段超出素材时长')
 const out=place(p,createClip(p,asset,{offset,duration}),a.time===undefined?undefined:frame(p,a.time),track?.id)
 return {project:placement(out,track),detail:'插入素材 '+a.asset+' · '+sec(out.placed.start)+' 起，时长 '+sec(duration)}
}

const trackName={video:'视频',text:'文字',audio:'音频'}
function trackEdit(p:Project,base:Project,a:Input):Change{
 const action=a.action!
 if(action==='add'){
  const {project}=insertTrack(p,a.kind!)
  return {project,detail:'新增'+trackName[a.kind!]+'轨道'}
 }
 const ref=a.track?base.tracks[a.track-1]:which(base,a.kind!)[a.index!-1]
 const i=p.tracks.findIndex(t=>t.id===ref?.id),t=p.tracks[i]
 check(t&&!t.locked,'目标轨道不存在或已锁定')
 check(!t.hidden||action==='show','轨道已隐藏，请先在时间轴显示')
 const result=(project:Project,label:string)=>({project,detail:label+trackName[t.kind]+'轨道 '+(which(base,t.kind).indexOf(ref)+1)})
 const patch=(values:Partial<Track>,label:string)=>result({...p,tracks:p.tracks.map(track=>track===t?{...t,...values}:track)},label)
 switch(action){
  case 'removeEmpty':
   check(p.tracks.length>1&&!p.clips.some(c=>c.trackId===t.id),'只能删除空轨道且必须保留一条轨道')
   return result({...p,tracks:p.tracks.filter(item=>item!==t)},'删除空')
  case 'up':case 'down':{
   const swap=i+(action==='up'?-1:1),other=p.tracks[swap]
   editable(other)
   const tracks=[...p.tracks]
   tracks[i]=other
   tracks[swap]=t
   return result({...p,tracks},action==='up'?'上移':'下移')
  }
  case 'closeGaps':{
   const project=closeGaps(p,t.id)
   check(project!==p,'该视频轨没有可闭合的间隙')
   return result(project,'闭合片段间隙 · ')
  }
  case 'lock':return patch({locked:true},'锁定')
  case 'hide':case 'show':
   check(t.kind!=='audio'&&t.hidden!==(action==='hide'),'请检查轨道类型及可见状态')
   return patch({hidden:action==='hide'},action==='hide'?'隐藏':'显示')
  case 'mute':case 'unmute':
   check(t.kind!=='text'&&t.muted!==(action==='mute'),'请检查轨道类型及静音状态')
   return patch({muted:action==='mute'},action==='mute'?'静音':'取消静音')
  default:throw Error('未知轨道操作')
 }
}

function region(p:Project,a:Input,f:Focus):Change{
 const action=a.action,d=durationOf(p)
 const time=(n:number)=>{
  const t=frame(p,n)
  check(t<=d+epsilon,'时间超出工程时长')
  return t
 }
 if(a.op==='timelineMarker'){
  if(action==='clear'){
   check(p.markers.length,'时间轴上没有标记')
   return {project:{...p,markers:[]},detail:'清除全部标记'}
  }
  const t=time(a.time??f.time)
  const index=p.markers.findIndex(n=>Math.abs(n-t)<=.5/p.fps)
  const adding=action==='add'
  check((index===-1)===adding,adding?'该时间已有标记':'该时间没有标记')
  const markers=adding?[...p.markers,t].sort((m,n)=>m-n):p.markers.filter((_,i)=>i!==index)
  return {project:{...p,markers},detail:(adding?'添加':'移除')+sec(t)+' 的标记'}
 }
 if(action==='clear'){
  check(p.range,'当前没有设置播放区间')
  return {project:setRange(p,'clear',0),detail:'清除播放区间'}
 }
 let project:Project
 if(action==='set'){
  const start=time(a.start!),end=time(a.end!)
  check(end-start>=1/p.fps-epsilon,'区间不能短于一帧')
  project={...p,range:{start,end}}
 }else{
  const t=time(a.time??f.time)
  check((action==='in'?d-t:t)>=1/p.fps-epsilon,'该时间无法作为区间边界')
  project=setRange(p,action==='in'?'in':'out',t)
 }
 const r=project.range!
 check(r.start!==p.range?.start||r.end!==p.range?.end,'播放区间没有变化')
 return {project,detail:'播放区间 '+sec(r.start)+' 至 '+sec(r.end)}
}

function projectEdit(p:Project,a:Input):Change{
 const out={...p},parts:string[]=[]
 if(a.name&&a.name.trim()!==p.name){out.name=a.name.trim();parts.push('修改项目名')}
 if(a.background&&a.background!==p.background){out.background=a.background;parts.push('背景色 '+a.background)}
 const resize=a.width&&a.height&&(a.width!==p.width||a.height!==p.height)
 if(resize||(a.fps&&a.fps!==p.fps)){
  const protectedTracks=new Set(p.tracks.filter(t=>t.hidden||t.locked).map(t=>t.id))
  check(p.clips.every(c=>!protectedTracks.has(c.trackId)),'更改尺寸或帧率涉及锁定或隐藏的片段')
 }
 if(resize){
  out.width=a.width!
  out.height=a.height!
  out.clips=p.clips.map(c=>c.kind==='text'?{...c,...reflowText({...c,typography:c.typography??{}},p,out)}:c)
  parts.push('分辨率 '+out.width+' × '+out.height)
 }
 if(a.fps&&a.fps!==p.fps){out.fps=a.fps;parts.push('帧率 '+out.fps+' fps')}
 check(parts.length,'工程属性没有变化')
 return {project:out,detail:parts.join('，')}
}

// Resolve references against the same numbered snapshot across a multi-step
// plan. Removing or inserting a clip never retargets the next numbered action.
export function applyTimeline(draft:Draft,command:Command,focus:Focus,base:Draft=draft):{draft:Draft;detail:string}{
 validateTimeline(command)
 const a=command as Input
 if(focus.selected!==undefined)check(focus.selected&&a.op==='timelineClip'&&a.action!=='background','该操作超出仅选中片段的范围')
 let change:Change
 switch(a.op){
  case 'timelineClip':change=clipEdit(draft,base,a,focus);break
  case 'timelineTrack':change=trackEdit(draft.project,base.project,a);break
  case 'timelineAdd':change=addAsset(draft,base,a,focus);break
  case 'timelineRange':case 'timelineMarker':change=region(draft.project,a,focus);break
  case 'timelineProject':change=projectEdit(draft.project,a);break
  default:throw Error('未知时间线操作')
 }
 check(durationOf(change.project)<=limit+epsilon,'时间线超出允许时长')
 return {draft:{...draft,project:reconcileTransitions(change.project)},detail:change.detail}
}
