import { createClip, insertTrack } from './editor.ts'
import { shiftKeys } from './keyframes.ts'
import { cutEffects } from './look-state.ts'
import { reconcileTransitions } from './junctions.ts'
import { snapFrame, uid, type Draft, type Clip, type Transition } from './model.ts'
import { captionStyle } from './subtitles.ts'
import { interviewIndex } from './interview-store.ts'
import type { Word } from './speech-timing.ts'

export type InterviewSpan = {
  id:string; text:string; start:number; end:number; clipId:string; assetId?:string
  sourceStart:number; sourceEnd:number; kind:'words'|'caption'
  words?:Word[]; locked:boolean
}
export type Trim = {first:number;last:number}
export type InterviewOptions = {trims?:Map<string,Trim>;preservePauses?:boolean}
export function uncertainWords(span:InterviewSpan) {
  return span.words?.filter(w=>typeof w.conf==='number' && w.conf>=0 && w.conf<.75)??[]
}

// A weak transcript may itself produce a false filler or a false duplicate.
// Keep such utterances in the review list but out of bulk exclusion.
export function reviewFlags(spans:InterviewSpan[],risks:ReadonlyMap<string,string>) {
  const review=new Set(risks.keys()), exclude=new Set(review)
  for (const span of spans) if (uncertainWords(span).length) {
    review.add(span.id)
    exclude.delete(span.id)
  }
  return {review,exclude}
}
const eps = 1e-6
const fillers = /^(嗯+|呃+|啊+|唔+|额+|那个那个|就是就是|这个这个|然后然后)$/u

export function normalized(s:string) {
  return s.normalize('NFKC').toLowerCase().replace(/[\s\p{P}\p{S}]/gu,'')
}
function phrase(words:Word[]) {
  return words.reduce((s,w)=>s+(/[a-z0-9]$/i.test(s)&&/^[a-z0-9]/i.test(w.word)?' ':'')+w.word,'')
}

// Keep the raw source boundaries for listening. Only timeline boundaries are
// quantized. Caption reading tails must never become part of an ASR cut.
function timing(clip:Clip,words:Word[],fps:number) {
  const sourceStart=words[0].start, sourceEnd=words[words.length-1].end
  const at=(source:number)=>Math.max(clip.start,Math.min(clip.start+clip.duration,
    snapFrame(clip.start+(source-clip.offset)/clip.speed,fps)))
  const start=at(sourceStart), end=at(sourceEnd)
  return {sourceStart,sourceEnd,start,end,text:phrase(words),words}
}

export function wordSpans(clip:Clip, source:Word[], fps:number, revision:string, locked=false) {
  const spans:InterviewSpan[]=[]
  const end=clip.offset+clip.duration*clip.speed
  let group:Word[]=[]
  const flush=()=>{
    if (!group.length) return
    const bounds=timing(clip,group,fps)
    const id='w-'+revision+'-'+clip.id+'-'+Math.round(bounds.start*fps)
    if (bounds.end>bounds.start+eps) spans.push({id,kind:'words',...bounds,clipId:clip.id,assetId:clip.assetId,locked})
    group=[]
  }
  for(const w of source) {
    if(w.start>=end-eps) break
    if(w.end<=clip.offset+eps) continue
    const token={...w,start:Math.max(w.start,clip.offset),end:Math.min(end,w.end)}
    const prev=group.at(-1)
    const filler=fillers.test(token.word)
    if(prev && (filler || token.start-prev.end>=.38*clip.speed ||
       token.end-group[0].start>7*clip.speed || phrase(group).length+token.word.length>26)) flush()
    group.push(token)
    if(filler || /[。！？!?]$/u.test(token.word)) flush()
  }
  flush()
  return spans
}

export function listEvidence(draft:Draft):InterviewSpan[] {
  const p=draft.project
  const tracks=new Map(p.tracks.filter(t=>!t.hidden).map(t=>[t.id,t]))
  const media=new Map(draft.assets.map(a=>[a.id,a]))
  const words:InterviewSpan[]=[],captions:InterviewSpan[]=[]
  for (const clip of p.clips) {
    const track=tracks.get(clip.trackId)
    if (!track) continue
    if (clip.kind==='text' && clip.isCaption && clip.text.trim()) {
      const start=snapFrame(clip.start,p.fps),end=snapFrame(clip.start+clip.duration,p.fps)
      if(end<=start) continue
      captions.push({kind:'caption',id:'s-'+clip.id,clipId:clip.id,text:clip.text.trim(),start,end,
        sourceStart:start,sourceEnd:end,locked:track.locked})
      continue
    }
    if (track.muted || !clip.volume || clip.audioDetached || !clip.assetId ||
       (clip.kind!=='audio' && clip.kind!=='video')) continue
    const asset=media.get(clip.assetId)
    if(!asset || asset.hasAudio===false) continue
    const index=interviewIndex(draft,asset)
    if(index) words.push(...wordSpans(clip,index.words,p.fps,index.revision,track.locked))
  }
  // Caption-only sources remain clearly labelled: manual caption text is
  // not a verified quote. Where recognition exists, prefer its real timing.
  const byTime=(a:InterviewSpan,b:InterviewSpan)=>a.start-b.start || a.end-b.end
  words.sort(byTime)
  let cursor=0
  const fallback=captions.sort(byTime).filter(c=>{
    while(cursor<words.length && words[cursor].end<=c.start+eps) cursor++
    return cursor===words.length || words[cursor].start>=c.end-eps
  })
  return [...words,...fallback].sort(byTime)
}

export function trimEvidence(span:InterviewSpan,clip:Clip,fps:number,trim?:Trim):InterviewSpan {
  if (!trim) return span
  const w=span.words
  if (!w || span.clipId!==clip.id || !Number.isInteger(trim.first) || !Number.isInteger(trim.last) ||
      trim.first<0 || trim.last<trim.first || trim.last>=w.length) throw new Error('请重新选择连续的原词范围。')
  const result=timing(clip,w.slice(trim.first,trim.last+1),fps)
  if(result.end<=result.start+eps) throw new Error('所选原词不足一帧，请扩大范围。')
  return {...span,...result}
}

function sliceClip(c:Clip,lo:number,hi:number,position:number,fps:number):Clip {
  const shift=Math.max(0,lo-c.start),duration=snapFrame(hi-lo,fps)
  const reachesEnd=hi>=c.start+c.duration-eps
  return {...c,id:uid(),...cutEffects(c,shift,duration),...shiftKeys(c,shift),
    start:snapFrame(position,fps), duration,
    offset:c.kind==='video'||c.kind==='audio' ? c.offset+shift*c.speed : c.offset,
    textOffset:c.kind==='text' && c.typography?.animation ? (c.textOffset??0)+shift : c.textOffset,
    fadeIn:shift>eps?0:Math.min(duration,c.fadeIn),fadeOut:reachesEnd?Math.min(duration,c.fadeOut):0}
}

export type Run={start:number;end:number;position:number;spans:InterviewSpan[]}
export function interviewRuns(evidence:InterviewSpan[],selected:InterviewSpan[],fps:number,preservePauses=false) {
  if(!selected.length) throw new Error('请先选择要保留的语句。')
  const chronological=[...selected].sort((a,b)=>a.start-b.start)
  if(chronological.some((span,i)=>i && chronological[i-1].end>span.start+eps))
    throw new Error('所选语句的时间重叠，请保留其中一个来源，确认同期声。')
  const rank=new Map(evidence.map((span,i)=>[span.id,i]))
  const runs:Run[]=[]
  let position=0
  function append(start:number,end:number,span?:InterviewSpan) {
    if (end<=start+eps) return
    const prev=runs.at(-1)
    const run:Run=prev && Math.abs(prev.end-start)<eps ? prev : {start,end,position,spans:[]}
    if (run!==prev) runs.push(run)
    run.end=end
    if (span) run.spans.push(span)
    position=snapFrame(run.position+end-run.start,fps)
  }
  for(const [i,span] of selected.entries()) {
    const prior=selected[i-1]
    if (preservePauses && prior && prior.clipId===span.clipId) {
      // Only the gap between the original utterances is a pause. Either
      // selected boundary may now exclude words that must stay cut.
      const index=rank.get(prior.id)
      if (index!==undefined && evidence[index+1]?.id===span.id)
        append(evidence[index].end,evidence[index+1].start)
    }
    append(span.start,span.end,span)
  }
  return {runs,duration:position}
}

// Build a new candidate from local evidence. No model-supplied filenames,
// clip boundaries, transcript text or user-supplied project objects are used.
export function assembleInterview(draft:Draft,ids:string[], options:InterviewOptions={}) {
  const p=draft.project,{fps}=p
  const evidence=listEvidence(draft)
  const byId=new Map(evidence.map(s=>[s.id,s]))
  const clipsById=new Map(p.clips.map(c=>[c.id,c]))
  if(!Array.isArray(ids) || new Set(ids).size!==ids.length) throw new Error('请勿重复使用同一段原话。')
  const selected=ids.map(id=>{
    const span=byId.get(id)
    if (!span) throw new Error('部分原话已失效，请在当前工程重新匹配。')
    return trimEvidence(span,clipsById.get(span.clipId)!,fps,options.trims?.get(id))
  })
  const {runs,duration}=interviewRuns(evidence,selected,fps,options.preservePauses)
  const visible=p.tracks.filter(t=>!t.hidden)
  const lanes=new Map(visible.map(t=>[t.id,t]))
  if(p.clips.some(c=>lanes.get(c.trackId)?.locked)) throw new Error('工程含锁定轨道，组接会移动或舍弃其中的内容。请先核对并解锁。')
  const clips:Clip[]=[], transitions:Transition[]=[], markers:number[]=[]
  const wordLane=insertTrack({...p,tracks:visible},'text')
  const needsLane=selected.some(s=>s.kind==='words')
  const active=p.clips.filter(c=>lanes.has(c.trackId) && !(c.kind==='text' && c.isCaption))
  const media=new Set(draft.assets.map(a=>a.id))
  // The whole visible stack moves as one. This also carries detached audio,
  // picture-in-picture, overlays, effect timing and marker positions.
  for (const run of runs) {
    const at=(t:number)=>snapFrame(run.position+t-run.start,fps)
    const links=new Map<string,string>()
    for (const clip of active) {
      if(clip.start>=run.end-eps || clip.start+clip.duration<=run.start+eps) continue
      const lo=Math.max(run.start,snapFrame(clip.start,fps))
      const hi=Math.min(run.end,snapFrame(clip.start+clip.duration,fps))
      if (hi<=lo+eps) continue
      if (clip.assetId && !media.has(clip.assetId)) throw new Error('区间内缺少源素材，请重新导入。')
      const copy=sliceClip(clip,lo,hi,at(lo),fps)
      clips.push(copy)
      links.set(clip.id,copy.id)
    }
    for (const t of p.transitions??[]) {
      const from=links.get(t.from),to=links.get(t.to)
      if(from && to) transitions.push({...t,from,to})
    }
    for(const t of p.markers) if (t>=run.start-eps && t<run.end-eps) markers.push(at(t))
    for (const s of run.spans) {
      if(s.kind==='caption') {
        const c=clipsById.get(s.clipId)!
        clips.push(sliceClip(c,s.start,s.end,at(s.start),fps))
      } else {
        clips.push(createClip(p,undefined,{...captionStyle(p),trackId:wordLane.track.id,
          start:at(s.start),duration:snapFrame(s.end-s.start,fps),text:s.text,name:s.text.slice(0,32)}))
      }
    }
  }
  const project=reconcileTransitions({...p,tracks:needsLane?wordLane.project.tracks:visible,
    clips,markers:[...new Set(markers)].sort((a,b)=>a-b),transitions,range:undefined})
  const details=[
    '保留 '+ids.length+' 段，共 '+duration.toFixed(2)+' 秒。按所选顺序同步组接全部显示轨道。',
    '仅保留所选文稿的字幕。其他字幕和隐藏轨道不进入成片，素材库仍含完整原片。',
  ]
  if (needsLane) details.push('逐词识别结果已生成新字幕，请回听原声，核对断句、专名和数字。')
  const uncertain=selected.filter(s=>uncertainWords(s).length).length
  if (uncertain) details.push(uncertain+' 段含低置信度识别词，请逐句回听复核。')
  if (selected.some(s=>s.kind==='caption')) details.push('部分切点取自已有字幕，字幕时码可能与原声有出入。')
  if (clips.some(c=>c.picture) || new Set(clips.filter(c=>c.kind==='video'||c.kind==='image').map(c=>c.trackId)).size>1)
    details.push('画中画和叠加画面随所有切点同步裁切，注意检查构图和每段首尾。')
  if(clips.some(c=>c.audioDetached) || clips.some(c=>c.kind==='audio'))
    details.push('分离音频和其他音轨同步裁切，原有静音状态保留。请试听重叠人声和背景声。')
  if (p.transitions?.length) details.push('保留连续原段内部的相邻转场，新拼接处采用硬切。')
  return {draft:{project,assets:draft.assets},details}
}
