import {fastTextActions} from './ai-intent.ts'
import {parseClipAdjustment} from './ai-clip.ts'
import {parseVisual,visualFields} from './ai-visual-tools.ts'
import {parseTimeline} from './ai-timeline-tools.ts'
import type {Command} from './ai-edits.ts'
import type {Plan} from './ai-plan.ts'
import type {Clip} from './model.ts'

// Local shortcuts must cover the complete request. Keep statements with
// additional constraints on the normal model or rule path.
export function directActions(input:string,clip?:Clip) {
 const actions=fastTextActions(input)
 if(actions?.length)return actions
 if(clip?.kind==='text'){
  const target=clip.isCaption?'字幕':'标题'
  const phrase=input.trim().replace(/[。！!]$/,'')
  if(/^(?:再)?(?:换一个|换个|换一种|换一换|换下|换一下)(?:颜色|色)?$/.test(phrase))
   return [{op:'textStyle',target:clip.isCaption?'caption':'title',scope:'selected',color:'next'}]
  if(/^(?:再)?(?:大|小)(?:一?点|一些)$/.test(phrase))
   return [{op:'textStyle',target:clip.isCaption?'caption':'title',scope:'selected',sizeDelta:phrase.includes('大')?4:-4}]
  if(/^(?:再)?(?:换成|改成|换为|改为|调成|调为|加|取消|去掉|居中|移到|放在|放到|字号|换个颜色|换一种颜色)/.test(phrase)){
   const matched=fastTextActions(target+phrase.replace(/^再/,''))
   if(matched?.length && matched.every(a=>a.text===undefined&&!a.scope&&!a.index))return matched.map(a=>({...a,scope:'selected'}))
  }
 }
 const adjustment=parseClipAdjustment(input)??parseTimeline(input)??parseVisual(input)
 return adjustment?[adjustment]:undefined
}

// Only infer a focus for single-object edits. Explicit range and ordinal
// targets must not inherit the current selection.
export function actionFocus(actions:Command[],selected:string|undefined,clip?:Clip) {
 if(selected||!clip)return selected
 const implicit=actions.length&&actions.every(a=>
  a.op==='textStyle' && clip.kind==='text' && !a.index && !a.clip &&
    (!a.scope||a.scope==='auto'||a.scope==='selected') &&
    (!a.target||a.target==='text'||a.target===(clip.isCaption?'caption':'title')) ||
  a.op==='adjustClip' && !a.index && (clip.kind==='video'||clip.kind==='image') ||
  !a.index&&!a.clip&&!a.all&&(
   a.op==='timelineClip'||a.op==='mix'&&['video','audio'].includes(clip.kind)||
   a.op==='typography'&&clip.kind==='text'&&(!a.target||a.target==='text'||a.target===(clip.isCaption?'caption':'title'))||
   Object.hasOwn(visualFields,a.op)&&!['typography','junction','mix'].includes(a.op)&&['video','image'].includes(clip.kind)
  ))
 return implicit?clip.id:undefined
}

// Reveal the edited layer even when a title was offscreen or at the first
// transparent frame of its entrance animation.
export function revealEdit(plan:Plan,time:number) {
 if(!plan.actions?.every(a=>['title','textStyle','adjustClip','timelineClip','timelineAdd'].includes(a.op)||Object.hasOwn(visualFields,a.op)))return
 const before=new Map(plan.before.project.clips.map(c=>[c.id,c]))
 const updated=plan.draft.project.clips.filter(c=>before.get(c.id)!==c)
 const clip=updated.find(c=>c.start<=time&&time<c.start+c.duration)??updated[0]
 if(!clip)return
 const margin=Math.min(clip.duration/2,Math.max(.12,clip.fadeIn,clip.typography?.animationDuration??0))
 const visible=time>=clip.start+margin&&time<clip.start+clip.duration-Math.max(.04,clip.fadeOut)
 return {clip,time:visible?time:clip.start+clip.duration/2,single:updated.length===1}
}
