// The gateway normalizes vendor SSE, Ollama and CLI responses. Only
// display public answer text. An incomplete stream must never trigger an edit.
export type ModelResult={text:string;usage?:{input:number;output:number}}
const incomplete='回复中断，未应用本轮剪辑。请重试。'
export async function consumeStream(response:Response,signal:AbortSignal,show:(text:string)=>void,showThought?:(text:string)=>void):Promise<ModelResult>{
 const reader=response.body?.getReader()
 if(!reader)throw Error(incomplete)
 const decoder=new TextDecoder('utf-8',{fatal:true})
 let pending='',output='',thought='',size=0
 const cancel=()=>{void reader.cancel().catch(()=>{})}
 signal.addEventListener('abort',cancel,{once:true})
 try{
  for(;;){
   signal.throwIfAborted()
   const {value,done}=await reader.read()
   signal.throwIfAborted()
   size+=value?.byteLength??0
   if(size>8_000_000)throw Error('模型响应过大')
   pending+=decoder.decode(value,{stream:!done})
   const lines=pending.split('\n')
   pending=done?'':lines.pop()!
   let changed=false,thoughtChanged=false
   for(const line of lines){
    if(!line.trim())continue
    let entry
    try{entry=JSON.parse(line)}catch{throw Error(incomplete)}
    if(entry?.type==='error')throw Error(String(entry.error||incomplete).slice(0,300))
    if(typeof entry?.text!=='string'||entry.text.length>100000)throw Error(incomplete)
    if(entry.type==='done'){
     if(!entry.text.trim())throw Error(incomplete)
     if(thoughtChanged)showThought?.(thought)
     if(changed)show(output)
     return {text:entry.text,usage:entry.usage}
    }
    if(entry.type==='thought'){
     thought+=entry.text;thoughtChanged=true
     if(thought.length>128000)thought=thought.slice(-128000)
     continue
    }
    if(entry.type!=='delta')throw Error(incomplete)
    output+=entry.text;changed=true
    if(output.length>100000)throw Error('模型响应过大')
   }
   if(thoughtChanged)showThought?.(thought)
   if(changed)show(output)
   if(done)throw Error(incomplete)
  }
 }finally{
  signal.removeEventListener('abort',cancel)
  cancel()
  reader.releaseLock()
 }
}

// Coalesce rapid stream updates, such as model thoughts, into at most one call
// per interval. The latest value always arrives: late values are delivered by a
// trailing timer, and flush() delivers any pending value immediately.
export function latestThrottle<T>(apply:(value:T)=>void,ms=45){
 let last=-Infinity,timer:ReturnType<typeof setTimeout>|undefined,box:{value:T}|undefined
 function fire(){
  timer=undefined
  if(!box)return
  const {value}=box
  box=undefined;last=performance.now()
  apply(value)
 }
 return {
  push(value:T){
   box={value}
   if(timer!==undefined)return
   const wait=last+ms-performance.now()
   if(wait<=0)fire()
   else timer=setTimeout(fire,wait)
  },
  flush(){
   if(timer!==undefined)clearTimeout(timer)
   fire()
  },
 }
}

// Hide any private sections emitted inline by a provider. Unknown or unfinished
// control blocks stay out of the transcript, including across delta boundaries.
export function publicAnswer(raw:string,partial=false){
 let text=raw.replace(/<(think|thinking|reasoning|analysis)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi,'').trimStart()
 if(partial){
  if(/^(?:\{|\x60{1,3}(?:json|framecut-edit)?\s*\{)/i.test(text))return ''
  text=text.split(/<framecut-edit\b|\x60\x60\x60framecut-edit/i,1)[0]
  const marker=text.lastIndexOf('<')
  if(marker>=0&&!text.slice(marker).includes('>'))text=text.slice(0,marker)
  text=text.replace(/\x60{1,3}(?:h(?:m(?:g(?:-(?:e(?:d(?:i(?:t)?)?)?)?)?)?)?)?$/i,'')
 }
 return text.trimEnd()
}

export type ChatReply={answer:string;payload?:string}
export function chatReply(raw:string,readOnly=false):ChatReply{
 if(typeof raw!=='string'||raw.length>100000)throw Error('模型响应过大或格式错误')
 const body=publicAnswer(raw)
 if(!body)throw Error('模型没有返回可显示的回答，请调整问题或模型设置。')
 const block=body.match(/^([\s\S]*?)<framecut-edit>\s*([\s\S]+?)\s*<\/framecut-edit>$/i)
  ??body.match(/^([\s\S]*?)\x60\x60\x60framecut-edit\s*([\s\S]+?)\s*\x60\x60\x60$/i)
 const answer=block?.[1].trim()??''
 if(!block&&/<framecut-edit\b|\x60\x60\x60framecut-edit/i.test(body))throw Error(incomplete)
 const rawJson=block?.[2]??body.replace(/^\x60\x60\x60(?:json)?\s*/i,'').replace(/\s*\x60\x60\x60$/,'')
 let data
 try{data=JSON.parse(rawJson)}catch{
  if(block||/^\{\s*"(?:title|actions|notes)"\s*:/.test(rawJson))throw Error(incomplete)
  return {answer:body}
 }
 if(block&&(!data||typeof data!=='object'||!Array.isArray(data.actions)))throw Error(incomplete)
 if(!data||typeof data!=='object'||Array.isArray(data)||(!block&&!Array.isArray(data.actions)&&!data.answer&&!data.reply&&!data.message))
  return {answer:body}
 const message=[answer,data.answer,data.reply,data.message].find(s=>typeof s==='string'&&s.trim())?.trim()
 const notes=Array.isArray(data.notes)?data.notes.filter((v:unknown)=>typeof v==='string').slice(0,5).join('\n'):''
 if(!data.actions?.length)return {answer:message||notes||'你想先聊聊方案，还是直接调整时间线？'}
 if(readOnly)return {answer:[message||notes,'本轮仅讨论方案，时间线未修改。'].filter(Boolean).join('\n\n')}
 return {answer:message||'',payload:rawJson}
}
