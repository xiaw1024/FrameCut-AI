import { RenderError, requireValue } from './contract.mjs'

const maxText=128000
const maxThought=256000
const maxJsonBytes=4*1024*1024
const maxStreamBytes=16*1024*1024
const invalid=()=>new RenderError(502,'模型回复不完整或格式异常，请重试。')
const truncated=()=>new RenderError(502,'模型输出达到长度上限被截断，请缩小范围或分批处理后重试。')
const usage=(input,output)=>[input,output].every(n=>Number.isSafeInteger(n)&&n>=0)?{input,output}:undefined
const okChatFinish=reason=>{
  const norm=String(reason).toLowerCase()
  return norm==='stop'||norm==='end_turn'
}

const thoughtCut='\n…（思考内容过长，后续不再显示）'

// Public text fails closed when it exceeds the limit. Optional thought display
// uses drop=true: it stops relaying instead of failing an otherwise valid reply.
function secretScrubber(secret,max=maxText,drop=false) {
  const key=secret?.length>=8?secret:''
  let withheld='',size=0,stopped=false
  return (chunk,final=false)=>{
    if(typeof chunk!=='string')throw invalid()
    if(stopped)return ''
    size+=chunk.length
    if(size>max){
      requireValue(drop,502,'模型输出过长，请缩短输入或本轮任务。')
      stopped=true
      withheld=''
      return thoughtCut
    }
    let visible=withheld+chunk
    withheld=''
    if(key){
      requireValue(!visible.includes(key),502,'响应包含敏感信息，已阻止返回。')
      if(!final){
        for(let i=visible.indexOf(key[0],Math.max(0,visible.length-key.length+1));i>=0;i=visible.indexOf(key[0],i+1)){
          if(key.startsWith(visible.slice(i))){
            withheld=visible.slice(i)
            visible=visible.slice(0,i)
            break
          }
        }
      }
    }
    return visible
  }
}

// Some local models put a <think> block directly in the public content field.
// Keep unfinished tags and possible key prefixes until the next token so that
// neither a split tag nor a split credential is exposed to the browser.
function outputFilter(secret,captureThought=false) {
  const scrubVisible=secretScrubber(secret,maxText)
  const scrubThought=captureThought?secretScrubber(secret,maxThought,true):null
  let pending='',depth=0,size=0
  return (chunk,final=false)=>{
    if(typeof chunk!=='string')throw invalid()
    size+=chunk.length
    requireValue(size<=maxText+maxThought,502,'模型输出过长，请缩短输入或本轮任务。')
    let source=pending+chunk
    pending=''
    const start=source.lastIndexOf('<')
    if(start>=0 && !source.includes('>',start)){
      const tail=source.slice(start)
      if(/^<\/?(?:think|thinking|reasoning|analysis)\b/i.test(tail) || (!final && /^<\/?[a-z]{0,10}$/i.test(tail))){
        if(tail.length>1024)throw invalid()
        pending=tail
        source=source.slice(0,start)
      }
    }
    let rawVisible='',rawThought='',offset=0
    for(const tag of source.matchAll(/<(\/?)(?:think|thinking|reasoning|analysis)\b[^>]*>/gi)){
      const slice=source.slice(offset,tag.index)
      if(!depth)rawVisible+=slice
      else if(captureThought)rawThought+=slice
      depth=Math.max(0,depth+(tag[1]?-1:1))
      offset=tag.index+tag[0].length
    }
    const rest=source.slice(offset)
    if(!depth)rawVisible+=rest
    else if(captureThought)rawThought+=rest
    return {
      visible:scrubVisible(rawVisible,final),
      thought:scrubThought?scrubThought(rawThought,final):'',
    }
  }
}

export function visibleReply(text,key) {
  const clean=outputFilter(key,false)(text,true).visible.trim()
  requireValue(clean,502,'未收到可用的模型文本，请检查模型和服务配置。')
  return clean
}

function responseText(data) {
  return data.output?.filter(x=>x?.type==='message' && (!x.role || x.role==='assistant'))
    .flatMap(x=>x.content??[]).filter(x=>x?.type==='output_text').map(x=>x.text).join('') || data.output_text
}
function geminiText(data) {
  return data.candidates?.[0]?.content?.parts?.filter(x=>!x?.thought && typeof x?.text==='string').map(x=>x.text).join('')
}
function geminiThought(data) {
  return data.candidates?.[0]?.content?.parts?.filter(x=>x?.thought && typeof x?.text==='string').map(x=>x.text).join('')
}
function usageOf(data,protocol){
  if(protocol==='ollama')return usage(data.prompt_eval_count,data.eval_count)
  if(protocol==='gemini')return usage(data.usageMetadata?.promptTokenCount,data.usageMetadata?.candidatesTokenCount)
  if(protocol==='chat')return usage(data.usage?.prompt_tokens,data.usage?.completion_tokens)
  return usage(data.usage?.input_tokens,data.usage?.output_tokens)
}
export function completion(data,protocol,key){
  let text
  if(protocol==='responses'){
    if(data.status==='incomplete')throw truncated()
    if(data.status && data.status!=='completed')throw invalid()
    text=responseText(data)
  }else if(protocol==='ollama'){
    if(data.done_reason==='length')throw truncated()
    if(data.done===false)throw invalid()
    text=data.message?.content
  }else if(protocol==='anthropic'){
    if(data.stop_reason==='max_tokens')throw truncated()
    if(['tool_use','refusal'].includes(data.stop_reason))throw invalid()
    text=data.content?.filter(x=>x?.type==='text').map(x=>x.text).join('')
  }else if(protocol==='gemini'){
    const reason=data.candidates?.[0]?.finishReason
    if(reason==='MAX_TOKENS')throw truncated()
    if(reason && reason!=='STOP')throw invalid()
    text=geminiText(data)
  }else{
    const choice=data.choices?.[0]
    if(choice?.finish_reason){
      const norm=String(choice.finish_reason).toLowerCase()
      if(norm==='length')throw truncated()
      if(!okChatFinish(norm))throw invalid()
    }
    text=choice?.message?.content
  }
  return {text:visibleReply(text,key),usage:usageOf(data,protocol)}
}

// Gateways may ignore stream:true and return a single JSON document. Classify
// the bytes from this same request, never replay a potentially billable call.
async function* packets(response,protocol) {
  const decoder=new TextDecoder('utf-8',{fatal:true})
  const mime=response.headers.get('content-type')?.split(';')[0].trim().toLowerCase()
  let format,buffer='',size=0,fields=[],framed=false
  function* line(value){
    if(format==='ndjson'){
      if(value.trim()){
        framed=true
        yield value
      }
    }else if(value.startsWith('data:')){
      fields.push(value.slice(5).trimStart())
    }else if(value==='' && fields.length){
      yield fields.join('\n')
      fields=[]
    }
  }
  for await(const part of response.body??[]){
    size+=part.byteLength
    requireValue(size<=(format==='json'?maxJsonBytes:maxStreamBytes),502,'模型服务响应过大。')
    buffer+=decoder.decode(part,{stream:true})
    if(!format){
      const head=buffer.trimStart()
      if(!head)continue
      const lines=mime==='application/x-ndjson'||mime==='application/ndjson'||(protocol==='ollama'&&mime!=='application/json')
      format=!head.startsWith('{')?'sse':lines?'ndjson':'json'
      requireValue(size<=(format==='json'?maxJsonBytes:maxStreamBytes),502,'模型服务响应过大。')
    }
    if(format==='json')continue
    const rows=buffer.split(/\r?\n/)
    buffer=rows.pop()
    for(const row of rows)yield* line(row)
  }
  buffer+=decoder.decode()
  if(format==='json' || (format==='ndjson' && !framed && !mime))yield {json:buffer}
  else {
    if(buffer)yield* line(buffer)
    yield* line('')
  }
}

export async function streamCompletion(response,protocol,key,emit,emitThought) {
  const filter=outputFilter(key,!!emitThought)
  const fieldThoughtScrubber=emitThought?secretScrubber(key,maxThought,true):null
  let text='',done=false,count,claudeInput,received=false
  async function append(chunk,final=false){
    const {visible,thought}=filter(chunk,final)
    if(thought && emitThought)await emitThought(thought)
    if(!visible)return
    text+=visible
    await emit(visible)
  }
  async function appendThought(chunk,final=false){
    if(!emitThought||!fieldThoughtScrubber)return
    const clean=fieldThoughtScrubber(chunk,final)
    if(clean)await emitThought(clean)
  }
  for await(const raw of packets(response,protocol)){
    if(raw==='[DONE]'){
      if(protocol==='chat')done=true
      break
    }
    let data
    try{data=JSON.parse(raw.json??raw)}catch{throw invalid()}
    if(!data || typeof data!=='object' || data.error || data.type==='error')throw invalid()
    if(raw.json){
      if(emitThought && protocol==='chat'){
        const reasoning=data.choices?.[0]?.message?.reasoning_content ?? data.choices?.[0]?.message?.reasoning
        if(typeof reasoning==='string' && reasoning)await appendThought(reasoning,true)
      }
      return completion(data,protocol,key)
    }
    let next,thought
    if(protocol==='chat'){
      const choice=data.choices?.find(c=>c?.index===0 || c?.index===undefined)
      if(choice?.finish_reason){
        const norm=String(choice.finish_reason).toLowerCase()
        if(norm==='length')throw truncated()
        if(!okChatFinish(norm))throw invalid()
        done=true
      }
      thought=choice?.delta?.reasoning_content ?? choice?.delta?.reasoning
      next=choice?.delta?.content
      count=usageOf(data,protocol)??count
    }else if(protocol==='responses'){
      if(data.type==='response.incomplete')throw truncated()
      if(['response.failed','response.cancelled'].includes(data.type))throw invalid()
      if(data.type==='response.reasoning_summary_text.delta')thought=data.delta
      if(data.type==='response.output_text.delta')next=data.delta
      if(data.type==='response.completed'){
        if(data.response?.status==='incomplete')throw truncated()
        if(data.response?.error || data.response?.status && data.response.status!=='completed')throw invalid()
        if(!received && data.response)next=responseText(data.response)
        if(data.response)count=usageOf(data.response,protocol)
        done=true
      }
    }else if(protocol==='anthropic'){
      if(data.type==='message_start')claudeInput=data.message?.usage?.input_tokens
      if(data.type==='content_block_start' && data.content_block?.type==='text')next=data.content_block.text
      if(data.type==='content_block_delta' && data.delta?.type==='thinking_delta')thought=data.delta.thinking
      if(data.type==='content_block_delta' && data.delta?.type==='text_delta')next=data.delta.text
      if(data.type==='message_delta'){
        if(data.delta?.stop_reason==='max_tokens')throw truncated()
        if(['tool_use','refusal'].includes(data.delta?.stop_reason))throw invalid()
        count=usage(claudeInput,data.usage?.output_tokens)??count
      }
      if(data.type==='message_stop')done=true
    }else if(protocol==='gemini'){
      const reason=data.candidates?.[0]?.finishReason
      if(reason==='MAX_TOKENS')throw truncated()
      if(reason && reason!=='STOP')throw invalid()
      thought=geminiThought(data)
      next=geminiText(data)
      if(reason)done=true
      count=usageOf(data,protocol)??count
    }else if(protocol==='ollama'){
      if(data.done_reason==='length')throw truncated()
      thought=data.message?.thinking
      next=data.message?.content
      if(data.done===true){
        count=usageOf(data,protocol)
        done=true
      }
    }
    if(typeof thought==='string' && thought)await appendThought(thought)
    if(next){
      await append(next)
      received=true
    }
  }
  if(!done)throw invalid()
  await appendThought('',true)
  await append('',true)
  if(!text.trim())throw invalid()
  return {text:text.trim(),usage:count}
}
