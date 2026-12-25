import {once} from 'node:events'
import { RenderError, requireValue } from './contract.mjs'
import { agentIds, agentPool } from './inference-agent.mjs'
import { generate, listModels, providers } from './inference-provider.mjs'
import { createInferenceQueue } from './inference-queue.mjs'

// These endpoints must be mounted *after* render-service's Host and Origin
// checks. The local connector is never active behind a configured public URL.
const root='/api/ai/v1/'
const common=['source','prompt','approved']
const personal=[...common,'protocol','endpoint','apiKey','model']
const catalogFields=['source','approved','protocol','endpoint','apiKey']
const integer=(value,fallback,min,max)=>{
  if (value===undefined || value==='') return fallback
  const n=Number(value)
  requireValue(Number.isSafeInteger(n) && n>=min && n<=max,400,'AI 服务的数值限制配置有误。')
  return n
}

function send(res,status,body) {
  if (res.destroyed || res.writableEnded) return
  const raw=JSON.stringify(body)
  if (status>=400) res.setHeader('Connection','close')
  res.writeHead(status,{'Content-Type':'application/json; charset=utf-8',
    'Content-Length':Buffer.byteLength(raw),'Cache-Control':'no-store'})
  res.end(raw)
}

function writeEvent(res,event) {
  if(!res.headersSent)res.writeHead(200,{
    'Content-Type':'application/x-ndjson; charset=utf-8',
    'Cache-Control':'no-store, no-transform','X-Accel-Buffering':'no',
  })
  const line=JSON.stringify(event)+'\n'
  return event.type==='delta'||event.type==='thought'?res.write(line):res.end(line)
}

async function read(req,limit,catalog) {
  const headers=req.headers
  requireValue(/^application\/json(?:;\s*charset=utf-8)?$/i.test(headers['content-type'] ?? '') &&
    !headers['content-encoding'] && !headers['transfer-encoding'],415,'请使用 JSON 格式发送请求。')
  const len=Number(headers['content-length'])
  requireValue(Number.isSafeInteger(len) && len>0,411,'缺少请求长度。')
  const tooLong=catalog?'模型查询参数超出限制。':'剪辑上下文超出限制，请缩小选区。'
  requireValue(len<=(catalog?16000:limit*6+16000),413,tooLong)
  let size=0
  const chunks=[]
  for await (const part of req) {
    size+=part.byteLength
    requireValue(size<=len,413,tooLong)
    chunks.push(part)
  }
  requireValue(size===len,400,'请求不完整。')
  let body
  try { body=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks))) }
  catch { throw new RenderError(400,'请求格式错误。') }
  requireValue(body && typeof body==='object' && !Array.isArray(body),400,'请求格式错误。')
  const {source,prompt,approved}=body
  requireValue(approved===true,403,'请先确认本次发送的内容和目标服务。')
  if (catalog) {
    requireValue(source==='personal' && Object.keys(body).every(k=>catalogFields.includes(k)),
      400,'模型列表只接受个人 API 的连接参数。')
    return body
  }
  const allowed=source==='personal'?personal:source==='ollama'?[...common,'model','protocol']:common
  requireValue(Object.keys(body).every(k=>allowed.includes(k)) &&
    ['enterprise','personal','ollama',...agentIds].includes(source),400,'不支持的模型来源或参数。')
  if (source==='ollama') requireValue(body.protocol===undefined || body.protocol==='ollama',400,'Ollama 协议无效。')
  requireValue(typeof prompt==='string' && prompt.trim().length>0 && !prompt.includes('\0'),400,'请填写剪辑要求。')
  requireValue(prompt.length<=limit,413,tooLong)
  return body
}

export function createInference({publicOrigin,local,token,env=process.env}={}) {
  const isLocal=!publicOrigin && (local===true || env.FRAMECUT_AI_LOCAL==='1')
  const connector=providers(env,isLocal)
  const agents=agentPool(env,isLocal)
  const maxChars=integer(env.FRAMECUT_AI_MAX_CHARS,32000,1000,100000)
  const maxTokens=integer(env.FRAMECUT_AI_MAX_TOKENS,8192,256,32768)
  const timeoutMs=integer(env.FRAMECUT_AI_TIMEOUT_MS,120000,1000,600000)
  const rpm=integer(env.FRAMECUT_AI_RPM,30,1,600)
  const active=new Set()
  const shutdown=new AbortController()
  const starts=[]
  const queue=createInferenceQueue({env,publicOrigin})

  async function route(req,res) {
    requireValue(!shutdown.signal.aborted,503,'服务正在关闭。')
    if (token) requireValue(req.headers['x-framecut-session']===token,403,'页面授权已失效，请刷新工作台。')
    if (isLocal) {
      requireValue(['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress) &&
        !['forwarded','x-forwarded-for','x-forwarded-host','x-real-ip'].some(key=>Object.hasOwn(req.headers,key)),
      403,'本机模式仅允许直接访问。')
    }
    if (req.url===root+'capabilities') {
      requireValue(req.method==='GET',405,'只支持 GET。')
      const available=await agents.capabilities(shutdown.signal)
      return send(res,200,{version:1,...connector.advertised,agents:available,maxChars,...queue.stats})
    }
    const catalog=req.url===root+'models'
    requireValue(catalog || req.url===root+'generate',404,'接口不存在。')
    requireValue(req.method==='POST',405,'只支持 POST。')
    const body=await read(req,maxChars,catalog)
    const agent=agentIds.includes(body.source)
    const target=agent?null:catalog?connector.catalog(body):connector.select(body)
    requireValue(!res.destroyed && !shutdown.signal.aborted,499,'本次提案已取消。')
    const controller=new AbortController()
    const signal=AbortSignal.any([controller.signal,shutdown.signal])
    let release, timer
    const disconnect=()=>{if(!res.writableFinished)controller.abort(new RenderError(499,'本次提案已取消。'))}
    res.once('close',disconnect)
    try {
      release=await queue.acquire(req.headers,signal)
      signal.throwIfAborted()
      const now=Date.now()
      while (starts.length && starts[0]<=now-60000) starts.shift()
      requireValue(starts.length<rpm,429,'本站已达到每分钟模型请求上限，请稍后重试。')
      starts.push(now)
      timer=setTimeout(()=>controller.abort(new RenderError(504,catalog?'获取模型超时，请稍后重试或手动填写。':
        '模型响应超时，请缩短输入或稍后重试。')),catalog?Math.min(15000,timeoutMs):timeoutMs)
      const streaming=!catalog && req.headers.accept?.split(',').some(v=>v.split(';')[0].trim()==='application/x-ndjson')
      const wantThought=streaming && req.headers['x-framecut-stream-thought']==='1'
      const emit=async text=>{
        signal.throwIfAborted()
        if(!writeEvent(res,{type:'delta',text}))await once(res,'drain',{signal})
      }
      const emitThought=wantThought?async text=>{
        signal.throwIfAborted()
        if(!writeEvent(res,{type:'thought',text}))await once(res,'drain',{signal})
      }:undefined
      const result=catalog ? await listModels(target,signal) : agent ? await agents.run(body.source,body.prompt,signal) :
        await generate(target,body.prompt,maxTokens,signal,streaming?emit:undefined,emitThought)
      signal.throwIfAborted()
      if(streaming)writeEvent(res,{type:'done',...result})
      else send(res,200,result)
    } catch (error) {
      if (signal.aborted) throw signal.reason
      throw error
    } finally {
      clearTimeout(timer)
      res.off('close',disconnect)
      release?.()
    }
  }
  return {
    async handle(req,res) {
      const work=route(req,res)
      active.add(work)
      try { await work } catch (err) {
        if(res.destroyed || res.writableEnded)return
        const error=err instanceof RenderError?err.message:'无法连接上游服务或读取结果，请检查模型配置和网络。'
        if(res.headersSent)writeEvent(res,{type:'error',error})
        else send(res,err instanceof RenderError?err.status:502,{error})
      } finally {active.delete(work)}
    },
    async close() {
      queue.close()
      shutdown.abort(new RenderError(503,'服务正在关闭。'))
      await Promise.allSettled([...active])
    },
  }
}
