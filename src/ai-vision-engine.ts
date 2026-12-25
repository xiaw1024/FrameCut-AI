import { mainLane, fitCanvas, visual } from './ai-edits.ts'
import { clamp } from './editor.ts'
import { snapFrame, type Clip, type Draft } from './model.ts'
import type { PersonMask } from './cutout-person.ts'
import type { Keyframe } from './keyframes.ts'

export type Subject={x:number; coverage:number; multiple:boolean}
export type PictureStats={luma:number; deviation:number; black:boolean; tint:number; blue:number}
export type Sample=PictureStats & {subject?:Subject; time:number; local:number; original:number; image:string}
export type Shot={clipId:string;label:string; samples:Sample[]}
export type VisionReport={draft:Draft; shots:Shot[]; skipped:string[]; portrait:boolean; warning?:string}
export const labels=['人像','偏暖','偏冷','夜色','明亮','黑帧','高反差'] as const

export function pixels(bytes:Uint8ClampedArray):PictureStats {
  let s=0,sq=0,dark=0,red=0,blue=0,visible=0
  for (let i=0;i+3<bytes.length;i+=4) {
    if(bytes[i+3]<128)continue
    const y=.2126*bytes[i]+.7152*bytes[i+1]+.0722*bytes[i+2]
    s+=y;sq+=y*y;red+=bytes[i];blue+=bytes[i+2];visible++
    if(y<=17) dark++
  }
  const n=visible||1,luma=s/n
  return {luma,deviation:Math.sqrt(Math.max(0,sq/n-luma*luma)),black:!!visible && dark/n>.982 && luma<13,
    tint:(red-blue)/n,blue:blue/n}
}

// The off-frame letterboxing in MediaPipe's square input must not move the
// estimated centre. Multiple separated silhouettes trigger a review warning.
export function locateSubject(mask:PersonMask):Subject|undefined {
  const size=Math.sqrt(mask.data.length)
  if(!Number.isInteger(size) || mask.width<=0 || mask.height<=0) return
  const cols=new Float32Array(mask.width)
  let total=0,weighted=0
  for(let j=0;j<mask.height;j++){
    for(let i=0;i<mask.width;i++){
      const p=mask.data[(j+mask.y)*size+i+mask.x]
      if(!(p>.65)) continue
      const w=(p-.65)/.35
      cols[i]+=w
      total+=w
      weighted+=w*(i+.5)
    }
  }
  const coverage=total/(mask.width*mask.height)
  if(coverage<.04||coverage>.955) return
  const min=mask.height*.08
  let groups=0,prev=-1,count=0
  for(let i=0;i<cols.length;i++) if(cols[i]>min){
    if(prev>=0 && i-prev>mask.width*.07) {
      if(count>mask.width*.045)groups++
      count=0
    }
    prev=i;count++
  }
  if(count>mask.width*.045)groups++
  if (!groups) return
  return {x:weighted/total/mask.width,coverage,multiple:groups>1}
}

// The selfie model may mistake isolated high-contrast scenery for a small
// silhouette. On uncertain samples require a consistent mirrored prediction.
export function stableSubject(original:PersonMask,mirror:PersonMask) {
  if(original.width!==mirror.width || original.height!==mirror.height) return false
  const size=Math.sqrt(original.data.length)
  let common=0,union=0
  for(let y=0;y<original.height;y++) for(let x=0;x<original.width;x++){
    const a=original.data[(original.y+y)*size+original.x+x]>.65
    const b=mirror.data[(mirror.y+y)*size+mirror.x+mirror.width-1-x]>.65
    if(a||b)union++
    if(a&&b)common++
  }
  return union>0 && common/union>.58
}

export function tags(s:Sample):string[] {
  const list:string[]=[]
  if(s.black) return ['黑帧']
  if(s.subject)list.push('人像')
  if(s.luma<76)list.push('夜色')
  if(s.luma>=156)list.push('明亮')
  if(s.tint>=13)list.push('偏暖')
  if(s.tint<=-13)list.push('偏冷')
  if(s.deviation>=67)list.push('高反差')
  if(s.blue>130 && s.tint< -20)list.push('蓝调')
  return list.length?list:['中性']
}

export function findPictures(report:VisionReport,query:string,selected:string) {
  const keywords=query.trim().toLowerCase().split(/\s+/u).filter(Boolean)
  const aliases:Record<string,string>={
    '人像':'人物 人脸 有人 出镜 采访','夜色':'夜晚 夜景 暗 暗部 低光 暗调','黑帧':'黑屏 全黑 黑场',
    '偏暖':'暖色 暖调 黄色 红色','偏冷':'冷调 冷色','明亮':'亮部 高亮 亮调','蓝调':'蓝色',
  }
  return report.shots.flatMap(shot=>shot.samples.flatMap(sample=>{
    const list=tags(sample)
    if(selected && !list.includes(selected))return []
    const text=shot.label.toLowerCase()+' '+list.map(tag=>tag+' '+(aliases[tag]??'')).join(' ')
    return keywords.every(term=>text.includes(term))?[{shot,sample,tags:list}]:[]
  }))
}

export function sampleTimes(clip:Clip,fps:number,spacing:number,budget=72) {
  if(clip.kind==='image')return [0]
  const frames=Math.max(1,Math.round(clip.duration*fps))
  const n=Math.min(Math.max(2,budget),frames,Math.ceil(clip.duration/spacing)+1)
  return Array.from({length:n},(_,i)=>n===1?0:Math.round(i*(frames-1)/(n-1))/fps)
}

// A smooth, bounded horizontal pan. Ignore one-frame mask jitter, hold the
// nearest reliable target briefly across dropouts, then return to centre.
export function trackKeys(clip:Clip,analysis:Sample[],widthRatio:number):Keyframe[] {
  const good=analysis.filter(s=>s.subject && !s.subject.multiple && !s.black)
  if(!good.length || widthRatio<=1.00001) return []
  const bound=(widthRatio-1)/2
  const anchors=analysis.map((s,i)=>{
    const close=good.filter(g=>Math.abs(g.local-s.local)<=1.5)
    let centre=.5
    if(close.length){
      let weight=0,total=0
      for(const g of close){
        const w=1/(.2+Math.abs(g.local-s.local))
        weight+=w
        total+=w*g.subject!.x
      }
      centre=total/weight
    }
    const sign=clip.flip?-1:1
    const x=clamp((.5-centre)*widthRatio*sign,-bound,bound)
    const {scale,rotation,opacity,y}=clip
    return {time:s.local,x,y,scale,rotation,opacity,curve:i===analysis.length-1?'hold':'smooth'} satisfies Keyframe
  })
  const result:Keyframe[]=[]
  for(const point of anchors){
    const prev=result.at(-1)
    if(prev && Math.abs(point.x-prev.x)<.022)point.x=prev.x
    const prior=result.at(-2)
    if(prev && prior && prior.x===prev.x && prev.x===point.x) result.pop()
    result.push(point)
  }
  return result.length>1?result:[]
}

const round=(v:number)=>Math.round(v*100)/100
function median(list:number[]) {
  const sorted=list.slice().sort((a,b)=>a-b)
  const mid=Math.floor(sorted.length/2)
  return sorted.length%2?sorted[mid]:(sorted[mid-1]+sorted[mid])/2
}

export function correction(samples:Sample[],strength:number) {
  const good=samples.filter(s=>!s.black && s.luma>8 && s.luma<247 && s.deviation>3)
  if(!good.length)return
  const amount=clamp(strength,0,1)
  const mean=median(good.map(s=>s.luma))
  const deviation=median(good.map(s=>s.deviation))
  const target=clamp(mean,101,154)
  const exposure=clamp(target/mean,.83,1.32)
  const contrast=clamp(clamp(deviation,41,70)/deviation,.90,1.16)
  return {brightness:round(1+(exposure-1)*amount),contrast:round(1+(contrast-1)*amount)}
}

function assertCurrent(draft:Draft,report:VisionReport) {
  if(draft!==report.draft)throw new Error('工程已变化，请重新分析画面。')
}

export function adjustPictures(draft:Draft,report:VisionReport,strength:number) {
  assertCurrent(draft,report)
  if(!Number.isFinite(strength)||strength<=0||strength>1)throw new Error('请选择调整强度。')
  const p=draft.project
  const editable=new Set(p.tracks.filter(t=>!t.locked && !t.hidden).map(t=>t.id))
  const byId=new Map(report.shots.map(s=>[s.clipId,s.samples]))
  let total=0
  const clips=p.clips.map(c=>{
    const samples=byId.get(c.id)
    if(!samples||!editable.has(c.trackId)||!visual(c))return c
    const values=correction(samples,strength)
    if(!values)return c
    const brightness=round(clamp(c.brightness*values.brightness,0,2))
    const contrast=round(clamp(c.contrast*values.contrast,0,2))
    if(brightness===c.brightness && contrast===c.contrast)return c
    total++
    return {...c,brightness,contrast}
  })
  if(!total)throw new Error('当前样本无需校正，或镜头已锁定。可增加强度或检查轨道。')
  return {draft:{...draft,project:{...p,clips}},details:[
    '按源画面亮度和反差校正 '+total+' 个镜头，强度 '+Math.round(strength*100)+'%。',
    '在现有亮度和对比度基础上微调。跳过锁定轨、近黑或无有效样本的镜头，保留滤镜和关键帧。',
  ]}
}

export function makePortrait(draft:Draft,report:VisionReport) {
  assertCurrent(draft,report)
  const main=mainLane(draft.project)
  if(!main.length)throw new Error('请先添加主轨画面。')
  const base=fitCanvas(draft,'9:16')
  const lane=main[0].trackId
  const byId=new Map(report.shots.map(s=>[s.clipId,s]))
  const sources=new Map(draft.assets.map(a=>[a.id,a]))
  let tracked=0,centred=0,uncertain=0,kept=0
  const clips=base.clips.map((clip,i)=>{
    if(clip.trackId!==lane||!visual(clip))return clip
    const raw=draft.project.clips[i],s=byId.get(clip.id),asset=sources.get(clip.assetId!)
    if(clip.picture||clip.keyframes?.length||clip.rotation!==0||!asset?.width||!asset.height) {
      kept++
      return raw
    }
    const widthRatio=Math.min(1,(asset.width/asset.height)/(base.width/base.height))*clip.scale
    if(widthRatio<=1.00001){centred++;return clip}
    if(!s?.samples.some(f=>f.subject) || !report.portrait) {centred++;return clip}
    if(s.samples.some(f=>f.subject?.multiple))uncertain++
    const keys=trackKeys(clip,s.samples,widthRatio)
    const point=s.samples.find(f=>f.subject && !f.subject.multiple)
    if(!keys.length&&!point){centred++;return clip}
    tracked++
    const x=keys[0]?.x ?? clamp((.5-point!.subject!.x)*widthRatio*(clip.flip?-1:1),-(widthRatio-1)/2,(widthRatio-1)/2)
    return {...clip,x,...(keys.length && {keyframes:keys})}
  })
  const details=[
    '副本画幅 1080 × 1920，主轨按人物取景 '+tracked+' 段，居中适配 '+centred+' 段。',
    '根据原片抽样，不跟踪身份。字幕已重排，请核对主体裁切、画中画与字幕安全区。',
  ]
  if(kept)details.push(kept+' 段含自定义关键帧、蒙版或旋转，保留原变换。')
  if(uncertain)details.push(uncertain+' 段可能有多人同框，已忽略多目标样本，请重点复核。')
  if(!report.portrait)details.push('未使用人像模型，普通主轨按中心取景。')
  return {draft:{...draft,project:{...base,clips}},details}
}

export function blackMarkers(draft:Draft,report:VisionReport) {
  assertCurrent(draft,report)
  const p=draft.project
  const original=new Set(p.markers.map(m=>snapFrame(m,p.fps)))
  const markers=new Set(original)
  for(const shot of report.shots) {
    let inside=false
    for(const sample of shot.samples) {
      if(sample.black&&!inside)markers.add(snapFrame(sample.time,p.fps))
      inside=sample.black
    }
  }
  if(markers.size===original.size)throw new Error('未发现新的近黑样本。')
  return {draft:{...draft,project:{...p,markers:[...markers].sort((a,b)=>a-b)}},
    details:['在 '+(markers.size-original.size)+' 处疑似黑场的首个采样点添加标记，未删除画面。','抽样无法排除短黑帧，也可能包含有意淡入淡出，请逐处回看。']}
}
