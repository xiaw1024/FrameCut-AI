import {readFile} from 'node:fs/promises'
import {randomUUID} from 'node:crypto'
import {once} from 'node:events'
import {endianness} from 'node:os'
import {allowed,bridgeRoot,caps,generate,models,isId,needsReview} from './native-policy.mjs'

// Chrome supplies the extension origin as the launcher's first argument.
// Configuration belongs to the host installer, never to a browser request.
const config = JSON.parse(await readFile(process.argv[2],'utf8'))
const {extensionId,site,port}=config
if (!/^[a-p]{32}$/.test(extensionId) || process.argv[3]!=='chrome-extension://'+extensionId+'/' ||
    !Number.isInteger(port) || port<1 || port>65535 || new URL(site).origin!==site || !site.startsWith('https://')) {
  process.exit(1)
}
const origin='http://127.0.0.1:'+port
const jobs = new Map()
const le=endianness()==='LE'
const maxFrame=768*1024
let token, page, closed=false, starting=false, pairing=false
const expiration=setTimeout(shutdown,30*60_000).unref()
// Catalog responses may originate at an external gateway. Never return raw
// error text, diagnostics, credentials or provider metadata to the web page.
function catalogResult(response,data,apiKey) {
  if (!response.ok) {
    const errors={
      400:'请检查模型服务地址、协议和密钥格式。',
      401:'无法验证个人 API 密钥，请核对后重试。',
      403:'无权查询模型列表，请核对个人 API 密钥权限和服务状态。',
      404:'模型列表接口不可用，请检查本机助手版本和服务地址。',
      429:'请求过于频繁，请稍后重试。',
    }
    return {status:response.status,data:{error:errors[response.status]||'模型列表查询失败，请检查服务状态。'}}
  }
  const ids=data?.models
  if (!Array.isArray(ids) || !ids.every(id=>typeof id==='string' && id.length>0 &&
      id!==apiKey && !id.includes(token) && !(apiKey.length>=8 && id.includes(apiKey)) &&
      !/[\x00-\x20\x7f]/.test(id))) {
    return {status:502,data:{error:'模型服务未返回有效的模型列表。'}}
  }
  return {status:200,data:{models:ids}}
}
function send(message) {
  if (closed || process.stdout.destroyed) return
  const body=Buffer.from(JSON.stringify(message),'utf8')
  if (body.length>maxFrame) return send({id:message.id,type:'error',error:'本机返回内容超出限制。'})
  const header=Buffer.alloc(4)
  if (le) header.writeUInt32LE(body.length)
  else header.writeUInt32BE(body.length)
  return process.stdout.write(Buffer.concat([header,body]))
}
async function start() {
  if (starting) return
  starting=true
  const response=await fetch(origin+'/',{redirect:'error',signal:AbortSignal.timeout(5000)})
  if (!response.ok || !response.headers.get('content-type')?.startsWith('text/html')) throw Error()
  const match=/<meta name="framecut-session" data-local="yes" content="([\w-]{16,160})">/.exec(await response.text())
  if (!match) throw Error()
  token=match[1]
  send({type:'ready',stream:true})
}
async function closeTab(current) {
  if (!current) return
  await fetch(origin+bridgeRoot+'close',{method:'POST',redirect:'error',
    headers:{origin,'content-type':'application/json','X-FrameCut-Session':token},
    body:JSON.stringify({projectId:current.projectId,token:current.token}),
    signal:AbortSignal.timeout(1400)}).catch(()=>{})
}
async function shutdown() {
  if (closed) return
  closed=true
  clearTimeout(expiration)
  for (const job of jobs.values()) job.abort()
  process.stdin.destroy()
  await closeTab(page)
  // Native messaging requires EOF on disconnect, even with a pending pipe.
  process.stdout.end()
}
// Only verified answer text and token counts may cross the native port. Hold
// possible prefixes so a secret split across network or model frames cannot
// be reconstructed from an otherwise innocent series of deltas.
function guardText(apiKey) {
  const privateValues=[token,page?.token,apiKey?.length>=8?apiKey:null].filter(Boolean)
  return text=>{
    if (typeof text!=='string' || text.length>128000 || privateValues.some(value=>text.includes(value))) throw Error()
    let limit=text.length
    for (const value of privateValues) {
      const start=Math.max(0,text.length-value.length+1)
      for (let i=text.indexOf(value[0],start); i>=0 && i<limit; i=text.indexOf(value[0],i+1)) {
        if (value.startsWith(text.slice(i))) {limit=i;break}
      }
    }
    return limit
  }
}
function modelResult(data,check) {
  check(data.text)
  if (data.error!==undefined || !data.text.trim()) throw Error()
  const answer={text:data.text}
  const {input,output}=data.usage||{}
  if ([input,output].every(n=>Number.isSafeInteger(n)&&n>=0)) answer.usage={input,output}
  return answer
}
async function generationStream(response,id,check,signal) {
  const decoder=new TextDecoder('utf-8',{fatal:true})
  let size=0,buffer='',held='',all=''
  for await (const part of response.body) {
    signal.throwIfAborted()
    size+=part.byteLength
    if (size>4_000_000) throw Error()
    buffer+=decoder.decode(part,{stream:true})
    const packets=buffer.split('\n')
    buffer=packets.pop()
    for (const line of packets) {
      if (!line.trim()) continue
      const event=JSON.parse(line)
      if (event.error!==undefined || typeof event.text!=='string') throw Error()
      if (event.type==='done') {
        const data=modelResult(event,check)
        if (all && all.trim()!==data.text.trim()) throw Error()
        if (held) send({id,type:'delta',text:held})
        send({id,type:'result',status:200,data})
        return
      }
      if (event.type!=='delta' || all.length+event.text.length>128000) throw Error()
      all+=event.text
      held+=event.text
      const limit=check(held)
      if (limit) {
        if (send({id,type:'delta',text:held.slice(0,limit)})===false) await once(process.stdout,'drain',{signal})
        held=held.slice(limit)
      }
    }
  }
  throw Error()
}
async function call(message,signal) {
  const {path,method,id}=message
  let body=message.body
  if (path===bridgeRoot+'pair') {
    if (page || pairing) throw Error()
    pairing=true
  } else if (path.startsWith(bridgeRoot) && method==='POST') {
    if (!page || page.alias!==body.token || page.projectId!==body.projectId) throw Error()
    body={...body,token:page.token}
  }
  const streaming=path===generate && message.stream===true
  const check=path===generate && guardText(body.apiKey)
  const result=await fetch(origin+path,{
    method,redirect:'error',signal,
    headers:{origin,'X-FrameCut-Session':token,...(body ? {'content-type':'application/json'} : {}),
      ...(streaming && {Accept:'application/x-ndjson'})},
    body:body ? JSON.stringify(body) : undefined,
  })
  if (path===generate && !result.ok) {
    await result.body?.cancel().catch(()=>{})
    if (!signal.aborted) send({id,type:'result',status:result.status,data:{error:'本机助手未完成生成。'}})
    return
  }
  if (streaming && result.headers.get('content-type')?.split(';')[0].trim()==='application/x-ndjson'){
    return generationStream(result,id,check,signal)
  }
  let data=await result.json()
  if (path===models) {
    if (!signal.aborted) send({id,type:'result',...catalogResult(result,data,body.apiKey)})
    return
  }
  if (!data || typeof data!=='object') throw Error()
  if (!result.ok) {
    if (path.startsWith(bridgeRoot) && result.status===410) page=undefined
    data={error:typeof data.error==='string'?data.error.slice(0,500):'本机助手拒绝操作。'}
  } else if (path===bridgeRoot+'pair') {
    if (typeof data.token!=='string') throw Error()
    const next={alias:randomUUID(),projectId:body.projectId,token:data.token}
    if (signal.aborted || closed) {await closeTab(next);return}
    page=next
    data={token:page.alias,client:data.client,expiresAt:data.expiresAt}
  } else if (path===bridgeRoot+'close') page=undefined
  else if (path===caps) {
    const {version,agents,maxChars,personal,ollama,busy}=data
    data={version,agents,maxChars,personal,ollama,busy,enterprise:null}
  } else if (path===generate) data=modelResult(data,check)
  if (!signal.aborted) send({id,type:'result',status:result.status,data})
}
async function receive(packet) {
  if (packet?.site!==site) return shutdown()
  if (packet.type==='start') {
    try { await start() } catch { send({type:'offline'}); await shutdown() }
    return
  }
  if (!token) return shutdown()
  if (packet.type==='cancel' && isId(packet.id)) return jobs.get(packet.id)?.abort()
  const message=packet.request
  if (packet.type!=='request' || !allowed(message) || needsReview(message.path) && packet.confirmed!==true) {
    send({type:'error',id:message?.id,error:'未批准此请求。'})
    return
  }
  const {id,path}=message
  if (jobs.size>=10 || jobs.has(id) || path===bridgeRoot+'pair' && pairing) {
    send({type:'error',id,error:'已有请求处理中。'})
    return
  }
  const stop=new AbortController()
  jobs.set(id,stop)
  try {
    const duration=path===generate?605_000:27_000
    await call(message,AbortSignal.any([stop.signal,AbortSignal.timeout(duration)]))
  } catch {
    if (!stop.signal.aborted) send({type:'error',id,error:'本机助手未响应，请核对本机启动状态和配对。'})
  } finally {
    if (path===bridgeRoot+'pair') pairing=false
    jobs.delete(id)
  }
}

let buffer=Buffer.alloc(0)
process.stdin.on('data',chunk=>{
  buffer=Buffer.concat([buffer,chunk])
  while (buffer.length>=4 && !closed) {
    const size=le?buffer.readUInt32LE():buffer.readUInt32BE()
    if (size<2 || size>maxFrame) {void shutdown();return}
    if (buffer.length<size+4) return
    const body=buffer.subarray(4,size+4)
    buffer=buffer.subarray(size+4)
    try { void receive(JSON.parse(body.toString('utf8'))).catch(shutdown) }
    catch {void shutdown();return}
  }
})
process.stdin.once('end',shutdown)
process.stdin.once('error',shutdown)
process.stdout.once('error',shutdown)
process.once('SIGINT',shutdown)
process.once('SIGTERM',shutdown)
