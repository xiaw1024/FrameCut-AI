import {useState,useEffect,useMemo,useRef} from 'react'
import {formatTime} from './model'
import {service,reply,type Policy} from './ai-connect'
import {type Editor,errorText} from './useEditor'
import type {VisionReport} from './ai-vision-engine'

type Props={editor:Editor;report?:VisionReport;policy:Policy}
type Match={id:string;reason:string}
export function SearchShots({editor:e,report,policy}:Props){
 const [q,type]=useState('')
 const [checked,pick]=useState<string[]>([])
 const [matches,show]=useState<Match[]>([])
 const [busy,setBusy]=useState(false)
 const [note,tell]=useState('')
 const [page,go]=useState(0)
 const controller=useRef<AbortController|null>(null)
 const revision=e.currentRevision()
 const frames=useMemo(()=>{
  const rows:{data:string;label:string;time?:number;asset?:string}[]=[]
  if(report)for(const s of report.shots)for(const sample of s.samples)
   rows.push({data:sample.image,label:formatTime(sample.time,e.project.fps),time:sample.time})
  if(!rows.length)for(const asset of e.assets){
   if(asset.thumbnail?.startsWith('data:image/jpeg;base64,'))rows.push({data:asset.thumbnail,label:asset.name,asset:asset.id})
  }
  return rows.map((r,i)=>({...r,id:'f'+(i+1)}))
 },[report,e.assets,e.project.fps])
 useEffect(()=>{
  pick([]);show([]);go(0);tell('')
  return ()=>controller.current?.abort()
 },[frames,revision])
 if(!policy.vision)return null
 const selected=frames.filter(f=>checked.includes(f.id))
 const shown=frames.slice(page*12,page*12+12)
 async function submit(){
  if(!q.trim()||!selected.length||busy)return
  setBusy(true);show([]);tell('')
  const ctl=new AbortController();controller.current=ctl
  try{
   const payload={approved:true,query:q.trim(),frames:selected.map(({id,data})=>({id,data}))}
   const result=await reply<{matches:Match[]}>(await service('/api/editor/v1/vision',ctl.signal,payload))
   ctl.signal.throwIfAborted()
   if(e.currentRevision()!==revision)return
   const items=result.matches.filter(m=>checked.includes(m.id))
   show(items);tell(items.length?'匹配 '+items.length+' 张，请人工核实。点击结果查看。':'本次所选缩略图中没有匹配结果。')
  }catch(error){if(!ctl.signal.aborted)tell(errorText(error))}
  finally{setBusy(false);controller.current=null}
 }
 return <details className="ai-box ai-picture-search">
  <summary>按画面内容找素材 · 企业模型</summary>
  <p className="ai-sub">{report?'从当前抽帧选择，点击结果跳转。':'从素材库封面选择。也可以先在本机抽帧，再按时码选取。'}</p>
  <fieldset disabled={busy}>
   <label className="ai-field">画面描述<input placeholder="比如，有大桥和行驶车辆的远景" value={q} maxLength={240} onChange={ev=>{type(ev.target.value);show([]);tell('')}}/></label>
   <div className="ai-contact">{shown.map(f=><button key={f.id} aria-pressed={checked.includes(f.id)} disabled={!checked.includes(f.id)&&checked.length>=12}
    onClick={()=>{show([]);tell('');pick(checked.includes(f.id)?checked.filter(id=>id!==f.id):[...checked,f.id])}}>
    <img src={f.data} alt=""/><span>{f.label}</span></button>)}</div>
   <div className="ai-row"><button className="ai-link" disabled={!page} onClick={()=>go(page-1)}>上页</button>
    <button className="ai-link" onClick={()=>{pick(shown.map(f=>f.id));show([]);tell('')}}>仅选本页</button>
    <button className="ai-link" onClick={()=>{pick([]);show([]);tell('')}}>清空</button>
    <button className="ai-link" disabled={page*12+12>=frames.length} onClick={()=>go(page+1)}>下页</button></div>
   <p className="ai-sub">仅发送勾选的 {selected.length} 张 JPEG 缩略图和描述至 {policy.visionModel}。图片可能包含人像或文字，调用可能产生费用。</p>
   {!!selected.length&&<div className="ai-picked">{selected.map(f=><img key={f.id} src={f.data} title={f.label} alt={f.label}/>)}</div>}
   <button className="btn ai-wide" onClick={submit} disabled={!q.trim()||!selected.length}>确认发送并检索</button>
  </fieldset>
  {busy&&<button className="ai-link" onClick={()=>controller.current?.abort()}>取消检索</button>}
  <p className="ai-sub">{note}</p>
  {matches.map(m=>{
   const f=frames.find(row=>row.id===m.id)
   if(!f)return null
   return <button className="ai-hit" key={m.id} onClick={()=>{if(f.asset)e.setPreview(e.assets.find(a=>a.id===f.asset));else if(f.time!==undefined)e.seek(f.time)}}>
    <img src={f.data} alt=""/><span>{f.label} · {m.reason}</span></button>
  })}
 </details>
}
