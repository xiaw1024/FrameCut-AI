import {memo,useRef,useState} from 'react'
import {Check,ChevronDown,Copy,CornerUpLeft,LoaderCircle,Sparkles} from 'lucide-react'
import {uid} from './model'
import type {Dialogue} from './ai-intent'
import type {Command} from './ai-edits'

const tools:Record<string,string>={
 mark:'时间标记',title:'添加标题',captions:'字幕样式',correct:'字幕修订',trim:'区间剪辑',ratio:'画幅',
 transition:'批量转场',grade:'画面调色',swap:'镜头调序',volume:'音量',assemble:'文稿组接',motion:'镜头动画',split:'分割',fade:'淡入淡出',
 textStyle:'文字编辑',adjustClip:'画面调整',filter:'滤镜',effect:'特效',junction:'转场',compose:'构图与画中画',keyframe:'关键帧',cutout:'抠像',mix:'音频调整',typography:'文字排版',
 analyze:'画面分析',transcribe:'语音识别',timelineClip:'片段编辑',timelineTrack:'轨道管理',timelineAdd:'添加素材',timelineRange:'入出点',timelineMarker:'标记',timelineProject:'工程设置'
}
export function editTools(actions:Command[],details:string[]){
 return actions.map((a,i)=>(tools[a.op]||'编辑器')+(details[i]?' · '+details[i]:''))
}

type Turn={
 id:string;user:string;assistant:string;thought?:string;origin:string;steps:string[];busy:boolean;private:boolean;channel:number
 outcome?:string;failed?:boolean
}
export function useConversation(){
 const [turns,setTurns]=useState<Turn[]>([])
 const current=useRef('')
 const channel=useRef(0)
 function patch(fn:(turn:Turn)=>Turn){
  const id=current.current
  if(id)setTurns(prev=>prev.map(t=>t.id===id?fn(t):t))
 }
 function start(user:string,origin:string,privateTurn=false){
  const id=uid()
  current.current=id
  const next:Turn={id,user,origin,assistant:'',steps:[],busy:true,private:privateTurn,channel:channel.current}
  setTurns(prev=>[...prev.slice(-29),next])
 }
 const step=(...steps:string[])=>patch(t=>({...t,steps:[...t.steps,...steps]}))
 function text(assistant:string){patch(t=>t.assistant===assistant?t:{...t,assistant})}
 function thought(value:string){patch(t=>t.thought===value?t:{...t,thought:value})}
 function finish(outcome?:string,failed=false){
  patch(t=>({...t,busy:false,failed,outcome}))
  current.current=''
 }
 function resume(){
  const last=turns.at(-1)
  if(!last?.failed)throw Error('本轮对话已失效，请重新发送')
  current.current=last.id
  patch(t=>({...t,busy:true,failed:false,outcome:undefined}))
 }
 function history():Dialogue[]{
  const result:Dialogue[]=[]
  let left=4400
  for(const t of [...turns].reverse()){
   if(t.channel!==channel.current||t.private)break
   if(t.failed||t.busy)continue
   const assistant=[t.assistant,t.outcome].filter(Boolean).join('\n').slice(0,1100)
   const user=t.user.slice(0,800)
   if(!assistant)continue
   if((left-=assistant.length+user.length)<0||result.length>=6)break
   result.unshift({user,assistant})
  }
  return result
 }
 function separate(){channel.current++}
 function clear(){separate();current.current='';setTurns([])}
 return {turns,start,step,text,thought,finish,resume,history,separate,clear}
}

// Render plain text with basic Markdown emphasis only. No HTML or remote embeds.
function Body({text}:{text:string}){
 return <div className="ai-answer">{text.split(/(\*\*[^*\n]+\*\*|\x60[^\x60\n]+\x60)/g).map((s,i)=>
  i%2?s.startsWith('**')?<strong key={i}>{s.slice(2,-2)}</strong>:<code key={i}>{s.slice(1,-1)}</code>:s.replace(/(^|\n)#{1,5} /g,'$1'))}</div>
}
const Message=memo(function Message({turn:t,reuse,receipt}:{turn:Turn;receipt:boolean;reuse:(s:string)=>void}){
 const [copied,setCopy]=useState(false)
 const [copyError,warn]=useState(false)
 async function copy(){
  try{await navigator.clipboard.writeText([t.assistant,t.outcome].filter(Boolean).join('\n'));setCopy(true);warn(false);window.setTimeout(()=>setCopy(false),1700)}
  catch{warn(true)}
 }
 return <article className="ai-turn">
   <div className="ai-user-text">{t.user}</div>
   <div className="ai-responder"><Sparkles size={14}/>帧序 <small>{t.origin}</small></div>
   {t.steps.length>0&&<details className="ai-trace">
    <summary>{t.busy?<LoaderCircle className="rotate" size={12}/>:<ChevronDown size={13}/>}<span>{t.busy?t.steps.at(-1):'处理记录 · '+t.steps.length+' 步'}</span></summary>
    <ol>{t.steps.map((step,i)=><li key={i}>{step}</li>)}</ol>
   </details>}
   {t.thought&&<details className="ai-trace ai-thought" open={t.busy&&!t.assistant}>
    <summary>{t.busy&&!t.assistant?<LoaderCircle className="rotate" size={12}/>:<ChevronDown size={13}/>}<span>{t.busy&&!t.assistant?'正在思考…':'思考过程'}</span></summary>
    <pre>{t.thought}</pre>
   </details>}
   {t.assistant&&<Body text={t.assistant}/>}
   {t.outcome&&!receipt&&<div className={t.failed?'ai-outcome failed':'ai-outcome'}>{t.outcome}</div>}
   {!t.busy&&<div className="ai-turn-actions">
    {(t.assistant||t.outcome)&&<button className="ai-icon" aria-label="复制回答" title="复制回答" onClick={copy}>{copied?<Check/>:<Copy/>}</button>}
    <button className="ai-icon" aria-label="重新编辑问题" title="重新编辑问题" onClick={()=>reuse(t.user)}><CornerUpLeft/></button>
    {copyError&&<small>请手动选择文字复制</small>}
   </div>}
  </article>
})
export function ChatThread({turns,reuse,showReceipt}:{turns:Turn[];showReceipt:boolean;reuse:(s:string)=>void}){
 return <div role="log" aria-label="对话记录" aria-live="polite" className="ai-thread">{turns.map((t,index)=><Message receipt={showReceipt&&index===turns.length-1} key={t.id} turn={t} reuse={reuse}/>)}</div>
}
