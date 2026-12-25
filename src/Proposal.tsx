import {useEffect,useRef,useState} from 'react'
import {Check,Copy,Pause,Play,Download} from 'lucide-react'
import {Dialog} from './ui'
import {durationOf,formatTime} from './model'
import {download,errorText,type Editor} from './useEditor'
import {packDraft} from './storage'
import {usePreview} from './viewer-media'
import {activePlan,changes,type Plan} from './ai-plan'
export function Proposal({editor:e,plan,close,accept}:{editor:Editor;plan:Plan;close:()=>void;accept:(copy:boolean)=>Promise<void>}) {
 const [original,toggle]=useState(false)
 const [time,seek]=useState(0)
 const [playing,play]=useState(false)
 const [processing,setBusy]=useState(false)
 const [error,warn]=useState('')
 const canvas=useRef<HTMLCanvasElement>(null)
 const {project:p,assets}=original?plan.before:plan.draft
 const duration=durationOf(p)
 const diff=changes(plan)
 const valid=activePlan(plan,e.draft,e.currentRevision(),e.selected)
 const {pending,failed}=usePreview(canvas,p,assets,time,playing,false,warn)
 useEffect(()=>{
   if(!playing)return
   const from=performance.now()
   let id=0
   const tick=(now:number)=>{
    const next=time+(now-from)/1000
    if(next>=duration){play(false);seek(0);return}
    seek(next);id=requestAnimationFrame(tick)
   }
   id=requestAnimationFrame(tick)
   return ()=>cancelAnimationFrame(id)
 },[playing,duration])
 async function confirm(copy:boolean){
   if(!valid||processing||original)return
   setBusy(true);play(false)
   try{
    if(copy&&e.sessionOnly){
      const blob=await packDraft(plan.draft)
      download(blob,plan.draft.project.name+' · 副本.vedit')
    }else await accept(copy)
   }catch(err){warn(errorText(err))}
   finally{setBusy(false)}
 }
 return <Dialog title="审阅剪辑提案" close={close} busy={processing}>
  <div className="ai-preview">
   <div className="ai-row"><strong>{plan.title}</strong><small>{plan.origin}</small></div>
   <div className="ai-screen">
    <canvas ref={canvas} width={Math.round(p.width*Math.min(1,960/p.width))} height={Math.round(p.height*Math.min(1,960/p.width))}/>
    {pending&&<span>准备画面…</span>}
   </div>
   <div className="ai-row">
    <button className="ai-icon" aria-label={playing?'暂停试播':'播放提案'} onClick={()=>play(!playing)}>{playing?<Pause/>:<Play/>}</button>
    <input aria-label="提案预览进度" type="range" min={0} max={Math.max(0,duration-1/p.fps)} step={1/p.fps} value={time} onChange={ev=>{play(false);seek(+ev.target.value)}}/>
    <small>{formatTime(time)} / {formatTime(duration)}</small>
    <button className="btn" aria-pressed={original} onClick={()=>{play(false);toggle(!original);seek(Math.min(time,Math.max(0,durationOf(original?plan.draft.project:plan.before.project)-.04)))}}>{original?'看提案':'对比原稿'}</button>
   </div>
   <p className="ai-sub">{original?'原稿':'提案'} · {p.width} × {p.height}　新增 {diff.added}　修改 {diff.modified}　移除 {diff.removed} 个片段</p>
   <ol>{plan.details.map((d,i)=><li key={i}>{d}</li>)}</ol>
   {!valid&&<p className="ai-warn">工程已变化，提案失效。请重新生成。</p>}
   {(error||failed)&&<p className="ai-warn">{error||'部分预览不可用，请检查素材。'}</p>}
   <div className="ai-row end">
    {original&&<small>切回提案后可确认</small>}
    <button className="btn" onClick={close}>返回</button>
    <button className={'btn'+(plan.copyOnly?' primary':'')} disabled={!valid||processing||original} onClick={()=>confirm(true)}>{e.sessionOnly?<Download/>:<Copy/>}{e.sessionOnly?'下载工程副本':'另存为副本'}</button>
    {!plan.copyOnly&&<button className="btn primary" disabled={!valid||processing||original} onClick={()=>confirm(false)}><Check/>应用到当前工程</button>}
   </div>
  </div>
 </Dialog>
}
