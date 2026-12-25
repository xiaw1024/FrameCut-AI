import { connectorFetch, isNativeConnected } from './native-connector'
const endpoint = '/api/bridge/v1/'
export type BridgeName = 'editor_get_context' | 'transcript_search' | 'timeline_locate' |
  'edit_propose' | 'edit_request_review' | 'export_preflight' | 'task_status' | 'task_cancel'
export type BridgeRequest = {id:string; name:BridgeName; args:Record<string,unknown>}
export type BridgeConnection = {
  client:string; transcript:boolean; projectId:string; expiresAt:number; close:()=>void
}
type Result = Record<string,unknown>
type ConnectOptions = {
  code:string; projectId:string; transcript:boolean; signal?:AbortSignal
  onRequest:(request:BridgeRequest,signal:AbortSignal)=>Result|Promise<Result>
  onDisconnect:(message:string)=>void
}
function local() {
  return isNativeConnected() || location.protocol === 'http:' && ['127.0.0.1','localhost'].includes(location.hostname)
}
async function post<T>(name:string,body:Result,signal?:AbortSignal):Promise<T> {
  const response = await connectorFetch(endpoint + name,{method:'POST',mode:'same-origin',redirect:'error',
    credentials:'omit',cache:'no-store',headers:{'Content-Type':'application/json'},
    body:JSON.stringify(body),signal,keepalive:name==='close'})
  const value = await response.json().catch(()=>null)
  if (!response.ok || !value) throw new Error(value?.error ?? '本机连接已中断，请重新配对。')
  return value
}
export async function bridgeAvailable():Promise<boolean> {
  if (!local()) return false
  try {
    const res = await connectorFetch(endpoint+'status',{cache:'no-store',mode:'same-origin',
      redirect:'error',credentials:'omit',signal:AbortSignal.timeout(3200)})
    if (!res.ok) return false
    const value = await res.json()
    return value.version===1 && value.enabled===true
  } catch { return false }
}

export async function connectBridge({code,projectId,transcript,onRequest,onDisconnect,signal}:ConnectOptions):Promise<BridgeConnection> {
  if (!local()) throw new Error('请在本机连接器启动的工作台配对。')
  if (!/^\d{8}$/.test(code.trim())) throw new Error('请输入助手提供的 8 位配对码。')
  signal?.throwIfAborted()
  // Pairing is an explicit user action. Never persist this tab's capability in
  // project data, browser storage, URLs, UI state or tool responses.
  const timeout=AbortSignal.timeout(isNativeConnected()?95_000:6500)
  const pair = await post<{token:string;expiresAt:number;client:string}>('pair',
    {code:code.trim(),projectId,transcript},signal?AbortSignal.any([signal,timeout]):timeout)
  if (typeof pair.token !== 'string' || !pair.token || !Number.isSafeInteger(pair.expiresAt) ||
    pair.expiresAt<=Date.now() || typeof pair.client !== 'string') throw new Error('连接器版本不兼容。')
  const identity = {token:pair.token,projectId}
  const pending = new Map<string,AbortController>()
  const life = new AbortController()
  const expiry = window.setTimeout(()=>disconnect('配对已到期，如需继续请重新授权。'),pair.expiresAt-Date.now())
  function close() {
    if (life.signal.aborted) return
    window.clearTimeout(expiry)
    window.removeEventListener('pagehide',leave)
    signal?.removeEventListener('abort',close)
    life.abort()
    for (const command of pending.values()) command.abort()
    pending.clear()
    void post('close',identity,AbortSignal.timeout(3500)).catch(()=>{})
  }
  function leave() { disconnect('页面已离开，配对已撤销。') }
  function disconnect(reason:string) {
    if (life.signal.aborted) return
    close()
    onDisconnect(reason)
  }
  function failed(err:unknown) {
    disconnect(err instanceof Error && !(err instanceof TypeError) ? err.message : '本机连接已断开，请重新配对。')
  }
  async function run(request:BridgeRequest) {
    const operation = new AbortController()
    pending.set(request.id,operation)
    try {
      let reply:Result
      try {
        if (request.name==='transcript_search' && !transcript) throw new Error('未授权文稿检索。')
        const result = await onRequest(request,operation.signal)
        reply = {result}
      } catch (err) {
        reply = {error:err instanceof Error ? err.message.slice(0,500) : '操作未完成。'}
      }
      if (!operation.signal.aborted && !life.signal.aborted) {
        await post('reply',{...identity,id:request.id,...reply},AbortSignal.any([life.signal,AbortSignal.timeout(8000)]))
      }
    } finally { pending.delete(request.id) }
  }
  async function poll() {
    while (!life.signal.aborted) {
      const reply = await post<{request:BridgeRequest|null;cancelled?:string}>('poll',identity,
        AbortSignal.any([life.signal,AbortSignal.timeout(25000)]))
      if (life.signal.aborted) return
      if (reply.cancelled) pending.get(reply.cancelled)?.abort()
      if (reply.request) void run(reply.request).catch(failed)
    }
  }
  if (signal?.aborted) { close(); signal.throwIfAborted() }
  window.addEventListener('pagehide',leave)
  signal?.addEventListener('abort',close,{once:true})
  void poll().catch(failed)
  return {client:pair.client,transcript,projectId,expiresAt:pair.expiresAt,close}
}
