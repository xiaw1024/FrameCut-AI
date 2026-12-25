import { randomBytes, randomInt, randomUUID } from 'node:crypto'
import { isRecord, validTool } from './mcp-tools.mjs'
import { RenderError, requireValue } from './contract.mjs'

const prefix = '/api/bridge/v1/'
const noSession = '连接已失效，请回到助手重新配对。'
const key = () => randomBytes(32).toString('base64url')
const sizeLimit = 192 * 1024

function checkSource(req, side) {
  const h = req.headers
  const port = req.socket.localPort
  requireValue(req.socket.remoteAddress === '127.0.0.1' &&
    [`127.0.0.1:${port}`, `localhost:${port}`].includes(h.host) &&
    !h.forwarded && !h['x-forwarded-for'] && !h['x-forwarded-host'] && !h['x-forwarded-proto'] &&
    (!h['sec-fetch-site'] || h['sec-fetch-site'] === 'same-origin'),403,'限本机工作台使用')
  if (side === 'status') {
    requireValue(req.method === 'GET' && (!h.origin || h.origin === 'http://' + h.host),403,'限本机工作台使用')
    return
  }
  requireValue(req.method === 'POST' && h.origin === 'http://' + h.host,403,'需要同源请求')
  requireValue(h['content-type'] === 'application/json' && !h['content-encoding'] &&
    !h['transfer-encoding'],415,'请使用 JSON 请求')
  // Browsers supply Fetch Metadata headers that page code cannot remove.
  // The native endpoint is only for the stdio process, never a web API.
  if (side === 'agent') requireValue(h['x-frame-bridge'] === 'stdio' &&
    !Object.keys(h).some(k => k.startsWith('sec-fetch-')),403,'此操作需要本机连接器')
}

async function read(req) {
  const length = Number(req.headers['content-length'])
  requireValue(Number.isSafeInteger(length) && length > 0 && length <= sizeLimit,413,'消息大小超出限制')
  const parts = []
  for await (const chunk of req) parts.push(chunk)
  let data
  try { data = JSON.parse(Buffer.concat(parts).toString('utf8')) } catch { /* reject below */ }
  requireValue(isRecord(data),400,'请求格式无效')
  return data
}

function send(res,status,data) {
  if (res.destroyed || res.writableEnded) return
  const body = JSON.stringify(data)
  res.writeHead(status,{'Content-Type':'application/json; charset=utf-8',
    'Content-Length':Buffer.byteLength(body),'Cache-Control':'no-store','X-Content-Type-Options':'nosniff',
    'Cross-Origin-Resource-Policy':'same-origin'})
  res.end(body)
}

// Per-process, per-pair capabilities. The code is short-lived, single-use and
// conveys no right to operate a project. Long-lived tokens never enter MCP.
export function createBridge({enabled=false, now=Date.now, commandTimeout=45_000}={}) {
  const native = new Map(), pages = new Map(), invitations = new Map()
  const failed = []
  let closed = false
  function remove(s) {
    native.delete(s.secret)
    if (invitations.get(s.code)===s) invitations.delete(s.code)
    pages.delete(s.token)
    s.poll?.()
    for (const job of s.jobs.values()) job.finish(410,{error:noSession})
    s.queue.length = 0
  }
  function sweep() {
    for (const s of native.values()) {
      if (now() >= s.expiresAt || s.token && (now()-s.browserAt > 45_000 || now()-s.clientAt > 45_000)) remove(s)
    }
    while (failed.length && failed[0] <= now()-60_000) failed.shift()
  }
  const sweepTimer = enabled ? setInterval(sweep,5000).unref() : undefined
  function close() {
    closed = true
    clearInterval(sweepTimer)
    for (const s of native.values()) remove(s)
  }
  function invite(data) {
    requireValue(native.size < 24,429,'连接数已达上限，请稍后重试。')
    requireValue(typeof data.client === 'string' && /^[\p{L}\p{N}_. ()-]{1,64}$/u.test(data.client),400,'客户端名称无效')
    let code
    do { code = String(randomInt(10_000_000,100_000_000)) } while (invitations.has(code))
    const s = {client:data.client, code, expiresAt:now()+120_000, secret:key(), clientAt:now(),
      jobs:new Map(), queue:[], owned:new Set()}
    invitations.set(code,s)
    native.set(s.secret,s)
    return {secret:s.secret, code, expiresAt:s.expiresAt}
  }
  function pair(data) {
    requireValue(failed.length < 8,429,'无效配对次数过多，请一分钟后重试。')
    const s = invitations.get(data.code)
    if (!s) {
      failed.push(now())
      throw new RenderError(403,'配对码无效、已使用或已过期。请向助手获取新码。')
    }
    requireValue(typeof data.projectId === 'string' && data.projectId.length > 0 &&
      data.projectId.length <= 160 && typeof data.transcript === 'boolean',400,'项目标识或授权范围无效')
    invitations.delete(s.code)
    s.token = key()
    s.projectId = data.projectId
    s.transcript = data.transcript
    s.browserAt = now()
    s.clientAt = now()
    s.expiresAt = now()+30*60_000
    pages.set(s.token,s)
    return {token:s.token, expiresAt:s.expiresAt, client:s.client}
  }
  function poll(s,res) {
    requireValue(!s.poll,409,'同一页面不能同时发起多次轮询')
    return new Promise(resolve => {
      const timer = setTimeout(finish,12_000)
      function finish() {
        clearTimeout(timer)
        res.off('close',finish)
        s.poll = undefined
        if (!pages.has(s.token)) send(res,410,{error:noSession})
        else if (!res.destroyed) {
          const message = s.queue.shift() ?? {request:null}
          send(res,200,{...message, expiresAt:s.expiresAt})
        }
        resolve()
      }
      res.once('close',finish)
      s.poll = finish
      if (s.queue.length || res.destroyed) finish()
    })
  }
  function invoke(s, data, res) {
    const {name,args} = data
    requireValue(s.token,409,'请先在帧序工作台输入配对码。')
    requireValue(name !== 'editor_connect' && validTool(name,args),400,'未开放的工具或参数无效')
    if (name === 'transcript_search' || name === 'edit_propose' && args.actions?.some(a=>a.op==='assemble'||a.op==='correct')) {
      requireValue(s.transcript,403,'此连接没有文稿权限。请用户主动断开，按需授权并重新配对。')
    }
    if (name === 'edit_request_review' || name === 'task_status' || name === 'task_cancel') {
      requireValue(s.owned.has(args.planId ?? args.taskId),403,'此连接未创建该提案或任务。')
    }
    requireValue(s.jobs.size < 6 && s.queue.length < 12,429,'请求过多，请稍后重试。')
    const request = {id:randomUUID(),name,args}
    return new Promise(resolve => {
      const cancel = () => finish(499,{error:'任务已取消'})
      const timer = setTimeout(()=>finish(504,{error:'等待编辑器响应超时，已取消请求。'}),commandTimeout)
      function finish(status,result) {
        clearTimeout(timer)
        res.off('close',cancel)
        s.jobs.delete(request.id)
        if ((status === 499 || status === 504) && pages.has(s.token)) {
          const i = s.queue.findIndex(x=>x.request?.id === request.id)
          if (i >= 0) s.queue.splice(i,1)
          else {
            s.queue.push({request:null,cancelled:request.id})
            s.poll?.()
          }
        }
        send(res,status,result)
        resolve()
      }
      res.once('close',cancel)
      s.jobs.set(request.id,{name,finish})
      s.queue.push({request})
      if (res.destroyed) cancel()
      else s.poll?.()
    })
  }
  function reply(s,data) {
    const job = s.jobs.get(data.id)
    // A disconnected caller may have cancelled while the page was replying.
    if (!job) return {accepted:false}
    if (typeof data.error === 'string') job.finish(422,{error:data.error.slice(0,500)})
    else {
      requireValue(isRecord(data.result),400,'工具返回格式错误')
      if (job.name === 'edit_propose') {
        for (const id of [data.result.planId,data.result.taskId]) {
          if (typeof id === 'string' && id.length && id.length <= 160) s.owned.add(id)
        }
        while (s.owned.size > 256) s.owned.delete(s.owned.values().next().value)
      }
      job.finish(200,{result:data.result})
    }
    return {accepted:true}
  }
  async function handle(req,res) {
    try {
      requireValue(enabled && !closed,404,'此服务未启用本机连接器')
      const path = req.url?.startsWith(prefix) ? req.url.slice(prefix.length) : ''
      const actor = ['invite','session','invoke','release'].includes(path) ? 'agent' :
        ['pair','poll','reply','close'].includes(path) ? 'page' : path === 'status' ? 'status' : null
      requireValue(actor,404,'未知接口')
      checkSource(req,actor)
      if (actor === 'status') return send(res,200,{enabled:true,version:1})
      const data = await read(req)
      requireValue(!closed,410,noSession)
      sweep()
      if (path === 'invite') return send(res,200,invite(data))
      if (path === 'pair') return send(res,200,pair(data))
      const s = actor === 'agent' ? native.get(data.secret) : pages.get(data.token)
      requireValue(s && (actor === 'agent' || data.projectId === s.projectId),410,noSession)
      if (path === 'close' || path === 'release') {
        remove(s)
        return send(res,200,{closed:true})
      }
      if (actor === 'agent') s.clientAt = now()
      else s.browserAt = now()
      if (path === 'session') return send(res,200,{paired:!!s.token, expiresAt:s.expiresAt,
        ...(s.token ? {transcript:s.transcript} : {code:s.code})})
      if (path === 'poll') return await poll(s,res)
      if (path === 'reply') return send(res,200,reply(s,data))
      return await invoke(s,data,res)
    } catch (err) {
      if (!req.complete) req.resume()
      const safe = err instanceof RenderError
      send(res,safe ? err.status : 500,{error:safe ? err.message : '本机连接器请求失败'})
    }
  }
  return {handle,close}
}
