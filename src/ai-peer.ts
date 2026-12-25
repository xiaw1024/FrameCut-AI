import {useEffect,useRef,useState} from 'react'
import {uid} from './model'
import {context} from './ai-intent'
import {propose,type Plan} from './ai-plan'
import {listEvidence} from './interview-engine'
import {prepareInterview} from './interview-store'
import {connectBridge,type BridgeRequest,type BridgeConnection} from './bridge-client'
import {errorText,type Editor} from './useEditor'

type Exposure={offer:(p:Plan)=>void;review:(id:string)=>void;cancel:(id:string)=>void;status:(id:string)=>string;revoke:(key:string)=>void}
export function usePeer(e:Editor,api:Exposure,notify:(msg:string)=>void,setPaired:(v:boolean)=>void){
 const [peer,setPeer]=useState<BridgeConnection>()
 const [pairing,wait]=useState(false)
 const latest=useRef({e,api})
 latest.current={e,api}
 const active=useRef<AbortController|undefined>(undefined)
 const key=useRef('')
 function stop(){
  active.current?.abort()
  active.current=undefined
  if(key.current)latest.current.api.revoke(key.current)
  key.current=''
  setPeer(undefined);setPaired(false);wait(false)
 }
 useEffect(()=>()=>{active.current?.abort();setPaired(false)},[])
 async function pair(code:string,transcript:boolean){
  stop()
  const op=new AbortController()
  const identity=uid()
  active.current=op
  key.current=identity
  wait(true)
  const plans=new Set<string>()
  const issued=new Map<string,string>()
  const check=(signal:AbortSignal)=>{
   signal.throwIfAborted()
   if(active.current!==op||op.signal.aborted||latest.current.e.docId!==e.docId||latest.current.e.pending||latest.current.e.busy)throw Error('工程不在当前授权范围')
  }
  async function receive({name,args}:BridgeRequest,signal:AbortSignal):Promise<Record<string,unknown>>{
   check(signal)
   const {e:editor,api:ui}=latest.current
   const {draft,time}=editor
   const revision=editor.currentRevision()
   if(name==='editor_get_context')return {...context(draft,time),revision,transcript}
   if(name==='timeline_locate'){
    if(editor.modal||document.querySelector('dialog[open]')||document.hidden)throw Error('请先回到编辑器，关闭其他对话框')
    const at=Number(args.time)
    if(!Number.isFinite(at)||at<0||at>editor.duration)throw Error('定位时间超出工程')
    editor.seek(at)
    return {time:at}
   }
   if(name==='export_preflight'){
    const {checkExport}=await import('./export-check')
    const {width,height}=draft.project
    const result=await checkExport(draft,{width,height,format:'mp4',bitrate:8000000,direct:false,signal}).catch(()=>undefined)
    check(signal)
    if(revision!==editor.currentRevision())throw Error('工程已更改')
    return {format:'mp4',width,height,supported:result? !result.blocker:null,warningCount:result?.warnings.length,alternative:result?.suggestion}
   }
   if(name==='transcript_search'||name==='edit_propose'){
    if(transcript) await prepareInterview(draft,editor.docId)
    check(signal)
    if(revision!==editor.currentRevision())throw Error('工程已更改')
    if(name==='transcript_search'){
     if(!transcript)throw Error('未授权文稿')
     const q=String(args.query??'').toLowerCase().trim()
     const matches=listEvidence(draft).filter(v=>!v.locked&&v.text.toLowerCase().includes(q)).slice(0,Math.min(30,Number(args.limit)||10))
     const items=matches.map(({id,text,start,end,kind})=>{
      const ref=uid()
      issued.set(ref,id)
      return {id:ref,text:text.slice(0,600),start,end,kind}
     })
     return {items,revision}
    }
    const instruction=String(args.instruction??'')
    const steps=Array.isArray(args.actions)?args.actions.map(a=>{
     if(a?.op==='correct'&&!transcript)throw Error('未授权文稿')
     if(a?.op!=='assemble')return a
     if(!transcript||!Array.isArray(a.ids)||!a.ids.every((id:string)=>issued.has(id)))throw Error('无效的文稿引用')
     return {...a,ids:a.ids.map((id:string)=>issued.get(id))}
    }):undefined
    let plan:Plan
    try{plan=propose(draft,revision,time,instruction,'外部 MCP',steps)}
    catch{throw Error('无法生成提案，请检查操作类型、范围、轨道和授权')}
    if(!transcript&&plan.actions?.some(a=>a.op==='correct'||(a.op==='textStyle'&&a.target!=='title'&&a.text!==undefined)))throw Error('未授权文稿')
    plans.add(plan.id)
    ui.offer({...plan,peer:identity})
    return {planId:plan.id,taskId:plan.id,status:'pending_review',revision}
   }
   const id=String(args.planId??args.taskId)
   if(!plans.has(id))throw Error('不是本会话提交的提案')
   const status=ui.status(id)
   if(status==='pending_review'){
    if(name==='task_cancel'){ui.cancel(id);return {taskId:id,status:'cancelled'}}
    if(name==='edit_request_review')ui.review(id)
   }
   return {taskId:id,status}
  }
  try{
   const value=await connectBridge({code,projectId:identity,transcript,signal:op.signal,onRequest:receive,onDisconnect:why=>{
    if(active.current===op){stop();notify(why)}
   }})
   if(op.signal.aborted){value.close();return}
   setPeer(value);setPaired(true);notify('已连接 '+value.client+'，仅对当前工程有效')
  }catch(err){if(active.current===op){stop();notify(errorText(err))}}
  finally{if(active.current===op)wait(false)}
 }
 return {peer,pairing,pair,stop}
}
