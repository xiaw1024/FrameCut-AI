import {type Draft,type Project,durationOf,formatTime} from './model.ts'
import {type Command,mainLane,visual} from './ai-edits.ts'
import {junctions} from './junctions.ts'
import {textLayout} from './typography-layout.ts'
export type Issue={time:number;detail:string;kind:'字幕'|'声音'|'画面'|'核对';severity:'warn'|'info';clipId?:string}
export function captions(p:Project){
 const shown=new Set(p.tracks.filter(t=>!t.hidden).map(t=>t.id))
 return p.clips.filter(c=>shown.has(c.trackId)&&c.isCaption).sort((a,b)=>a.start-b.start)
}
export function checks({project:p,assets}:Draft,terms:string,ctx?:CanvasRenderingContext2D,range?:{start:number;end:number}|null){
 const issues:Issue[]=[]
 const total=durationOf(p)
 const from=range?Math.max(0,range.start):0
 const until=range?Math.min(total,range.end):total
 const eps=1e-5
 if(until-from<1/p.fps-1e-7)return issues
 const tracks=new Map(p.tracks.map(t=>[t.id,t]))
 const clips=p.clips.filter(c=>!tracks.get(c.trackId)?.hidden)
 const overlaps=(c:{start:number;duration:number})=>c.start<until-eps&&c.start+c.duration>from+eps
 const add=(time:number,kind:Issue['kind'],detail:string,severity:Issue['severity']='warn',clipId?:string)=>
  issues.push({time,detail,kind,severity,...(clipId?{clipId}:{})})
 let end=from
 const visuals=clips.filter(c=>visual(c)&&overlaps(c)).sort((a,b)=>Math.max(from,a.start)-Math.max(from,b.start))
 for(const c of visuals){
  const start=Math.max(from,c.start)
  const stop=Math.min(until,c.start+c.duration)
  if(start-end>=1/p.fps-.00001)add(end,'画面','缺少可见视频或图片 '+(start-end).toFixed(2)+' 秒','warn')
  end=Math.max(end,stop)
 }
 if(until-end>=1/p.fps-.00001)add(end,'画面','末尾没有视频或图片，请核对是否为有意留黑','warn')
 if(!clips.some(c=>(c.kind==='audio'||c.kind==='video')&&overlaps(c)&&!c.audioDetached&&c.volume>0&&!tracks.get(c.trackId)?.muted&&assets.find(a=>a.id===c.assetId)?.hasAudio!==false))
  add(from,'声音','没有可用的声音片段，请确认是否按无声片交付','info')
 const glossary=terms.split(/[\n，,]/).map(s=>s.split(/=>|→/).map(t=>t.trim())).filter(([a,b])=>a&&b&&a!==b)
 const list=captions(p).filter(overlaps)
 let last=from
 for(const c of list){
  const visStart=Math.max(from,c.start)
  const visEnd=Math.min(until,c.start+c.duration)
  const visDur=visEnd-visStart
  if(visStart<last-eps)add(visStart,'字幕','多条字幕重叠，请核对声画','warn',c.id)
  last=Math.max(last,visEnd)
  // A caption cut by the export range is a range problem, not a timing problem:
  // say so, and judge reading speed by the caption's own duration.
  const cut=visStart>c.start+eps||visEnd<c.start+c.duration-eps
  if(visDur<0.5-eps)add(visStart,'字幕',cut?'字幕被导出区间截断，区间内仅显示 '+visDur.toFixed(2)+' 秒，可调整导出区间':
   '字幕停留仅 '+visDur.toFixed(2)+' 秒，建议延长停留时间','warn',c.id)
  if(c.duration>0&&c.text.length/c.duration>10)add(visStart,'字幕','每秒超过 10 个字符，建议延长停留时间','warn',c.id)
  if(ctx){
   const box=textLayout(ctx,c)
   if(Math.abs(c.x)+c.scale*box.width/2/p.width>.45||Math.abs(c.y)+c.scale*box.height/2/p.height>.45)
     add(visStart,'字幕','字幕在基准位置接近或超出 5% 安全区','warn',c.id)
  }
  const nums=c.text.match(/[〇零一二三四五六七八九十百千万亿两\d.]+(?:年|月|日|时|点|分|万|亿|元|人|[%％])|\d+(?:\.\d+)?|仅限|不得|不超过|不低于|禁止|除外/g)
  if(nums?.length)add(visStart,'核对','请回听数字或限定词 · '+nums.slice(0,12).join('、'),'info',c.id)
  for(const [fromWord,toWord] of glossary)if(c.text.includes(fromWord))add(visStart,'核对','术语表建议「'+fromWord+'」→「'+toWord+'」','info',c.id)
 }
 return issues.sort((a,b)=>a.time-b.time)
}
export function packaging(p:Project,mode:'news'|'travel'|'brief',title:string,format:string):Command[]{
 const result:Command[]=[]
 if(format!=='original')result.push({op:'ratio',ratio:format})
 if(title.trim())result.push({op:'title',text:title.trim(),duration:Math.min(3,durationOf(p)||3)})
 if(captions(p).length)result.push({op:'captions',style:mode==='news'?'news':mode==='travel'?'cinema':'yellow'})
 if(junctions(p).pairs.some(t=>!t.hidden&&!t.locked))
  result.push({op:'transition',style:mode==='brief'?'push-left':'dissolve',duration:mode==='news'?.24:.55})
 if(mainLane(p).length&&mode!=='news')result.push({op:'grade',style:mode==='travel'?'film':'natural'})
 return result
}
// Spreadsheet-safe, frame-based cut list. It contains no filesystem paths.
export function cutList(draft:Draft){
 const {project:p,assets}=draft
 const csv=(value:unknown)=>{
  const text=String(value)
  return '"'+(/^[\s]*[=+@-]/.test(text)?"'":'')+text.replaceAll('"','""')+'"'
 }
 const visibility=new Set(p.tracks.filter(t=>!t.hidden).map(t=>t.id))
 return [['片段类型','时间线入点','时间线出点','素材或字幕','源入点秒','源出点秒','速度','项目帧率'],
 ...p.clips.filter(c=>visibility.has(c.trackId)).sort((a,b)=>a.start-b.start).map(c=>[
  c.isCaption?'字幕':c.kind,formatTime(c.start,p.fps),formatTime(c.start+c.duration,p.fps),
  c.kind==='text'?c.text:assets.find(a=>a.id===c.assetId)?.name??'',
  c.offset.toFixed(3),(c.offset+c.duration*c.speed).toFixed(3),c.speed,p.fps
 ])].map(row=>row.map(csv).join(',')).join('\r\n')
}
