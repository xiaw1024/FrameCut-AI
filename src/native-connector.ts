// The HTTPS app cannot read the local service's session token. It only
// receives replies from its own approved extension Port, never an open proxy.
type Event<T> = {addListener:(callback:(message:T)=>void)=>void}
type Reply = {id?:string; type:string; code?:string; error?:string; active?:boolean; status?:number; data?:unknown; stream?:boolean; text?:string}
type Port = {
  postMessage:(message:unknown)=>void
  disconnect:()=>void
  onMessage:Event<Reply>
  onDisconnect:Event<void>
}
type Runtime = {connect:(id:string,options:{name:string})=>Port;lastError?:unknown}
type State = {connected:boolean; pairing:boolean; code:string; message:string; review:boolean; trusted:boolean}
const runtime = ()=>(window as Window & {chrome?:{runtime?:Runtime}}).chrome?.runtime
const listeners = new Set<()=>void>()
let state:State = {connected:false,pairing:false,code:'',message:'',review:false,trusted:false}
let port:Port|undefined
let supportsStream=false
let timer:number|undefined
let pairingTick:number|undefined
const pending = new Map<string,{finish:(reply:Reply)=>void;abort:()=>void}>()
let reviewId:string|undefined
const endpoint = /^\/api\/(?:ai\/v1\/(?:capabilities|generate|models)|bridge\/v1\/(?:status|pair|poll|reply|close))$/
export const getNativeState = ()=>state
export const isNativeConnected = ()=>state.connected
export function subscribeNative(fn:()=>void) {
  listeners.add(fn)
  return ()=>{listeners.delete(fn)}
}
function update(patch:Partial<State>) {
  state = {...state,...patch}
  listeners.forEach(fn=>fn())
}
function leave() { disconnectNative('已离开页面，本机配对已解除。') }
export function disconnectNative(message='已断开本机连接。') {
  window.removeEventListener('pagehide',leave)
  window.clearTimeout(timer)
  window.clearInterval(pairingTick)
  const old=port
  port=undefined
  supportsStream=false
  old?.disconnect()
  for (const item of pending.values()) item.finish({type:'error',error:message})
  update({connected:false,pairing:false,code:'',message,review:false,trusted:false})
}
export function pairNative(id:string) {
  if (state.pairing || port) return
  const chrome=runtime()
  if (!/^[a-p]{32}$/.test(id)) return update({message:'请输入 Chrome 显示的 32 位扩展 ID。'})
  if (location.protocol!=='https:' || !chrome?.connect) return update({message:'请在已安装并允许本站访问帧序扩展的 Chrome 中连接。'})
  const failure='连接失败。请检查扩展 ID、允许域名、本机助手和原生宿主安装。'
  try {
    const socket = chrome.connect(id,{name:'framecut-editor-v1'})
    port=socket
    window.addEventListener('pagehide',leave)
    update({pairing:true,message:'正在联系本机扩展…'})
    timer=window.setTimeout(()=>disconnectNative('配对超时，请重新连接。'),120_000)
    // A waiting external Port alone does not keep a Manifest V3 worker alive.
    pairingTick=window.setInterval(()=>{
      try {socket.postMessage({type:'waiting'})} catch {disconnectNative(failure)}
    },18_000)
    socket.onDisconnect.addListener(()=>{
      void chrome.lastError
      if (port===socket) disconnectNative(state.pairing ? failure : '扩展连接已断开，请重新配对。')
    })
    socket.onMessage.addListener(reply=>{
      if (port!==socket) return
      if (reply.type==='pair' && /^\d{6}$/.test(reply.code??'')) {
        update({code:reply.code,message:'请点浏览器工具栏「帧序连接器」，在扩展里输入此码。'})
      } else if (reply.type==='connected') {
        supportsStream=reply.stream===true
        window.clearTimeout(timer)
        window.clearInterval(pairingTick)
        timer=window.setTimeout(()=>disconnectNative('扩展配对已到期。'),30*60_000)
        update({pairing:false,connected:true,code:'',message:'此标签页已连接本机助手，30 分钟内有效。'})
      } else if (reply.type==='trust' && state.connected) update({trusted:reply.active===true})
      else if (reply.type==='closed') disconnectNative(reply.error||failure)
      else if (reply.id && pending.has(reply.id)) {
        if (reply.type==='review') {reviewId=reply.id;update({review:true})}
        else if (reply.type==='approved') {
          if (reviewId===reply.id) {reviewId=undefined;update({review:false})}
        }
        else pending.get(reply.id)?.finish(reply)
      }
    })
  } catch { disconnectNative(failure) }
}
export async function connectorFetch(path:string,init:RequestInit={}):Promise<Response> {
  if (!endpoint.test(path)) throw new Error('未开放此连接器请求。')
  if (location.protocol==='http:' && ['127.0.0.1','localhost'].includes(location.hostname)) return fetch(path,init)
  const socket=port
  if (!socket || !state.connected) throw new Error('未连接本机扩展，请重新配对。')
  init.signal?.throwIfAborted()
  if (init.body!=null && typeof init.body!=='string') throw new Error('本机连接器只接受 JSON。')
  const body=init.body ? JSON.parse(init.body) : undefined
  const id = crypto.randomUUID()
  return new Promise<Response>((resolve,reject)=>{
    const generate=path==='/api/ai/v1/generate'
    const stream=generate && supportsStream && new Headers(init.headers).get('accept')==='application/x-ndjson'
    const models=path==='/api/ai/v1/models'
    const pairing=path==='/api/bridge/v1/pair'
    const timeout=window.setTimeout(abort,generate?730_000:models?150_000:pairing?95_000:32_000)
    const encoder=new TextEncoder()
    let controller:ReadableStreamDefaultController<Uint8Array>|undefined
    const push=(event:unknown)=>controller?.enqueue(encoder.encode(JSON.stringify(event)+'\n'))
    function cleanup() {
      pending.delete(id)
      window.clearTimeout(timeout)
      init.signal?.removeEventListener('abort',abort)
      if (reviewId===id) {reviewId=undefined;update({review:false})}
    }
    function abort() {
      if (!pending.has(id)) return
      cleanup()
      try { socket?.postMessage({type:'cancel',id}) } catch { /* already disconnected */ }
      const reason=init.signal?.reason??new Error('本机扩展响应超时。')
      if (controller) controller.error(reason)
      else reject(reason)
    }
    function finish(reply:Reply) {
      // Open the stream lazily. Legacy hosts and one-shot providers send
      // only a final result, so retain their ordinary JSON response.
      if (stream && reply.type==='delta' && typeof reply.text==='string' && !reply.error) {
        if (!controller) {
          const bytes=new ReadableStream<Uint8Array>({
            start(value){controller=value},
            cancel(){controller=undefined;abort()},
          })
          resolve(new Response(bytes,{headers:{'Content-Type':'application/x-ndjson; charset=utf-8'}}))
        }
        push({type:'delta',text:reply.text})
        return
      }
      cleanup()
      if (controller) {
        const output=reply.data as {text?:string;usage?:unknown}|undefined
        if (reply.type==='result' && reply.status===200 && typeof output?.text==='string' && !reply.error)
          push({type:'done',text:output.text,usage:output.usage})
        else push({type:'error',error:reply.error||'本机模型回复中断，未应用本轮剪辑。'})
        controller.close()
        return
      }
      if (reply.error || !reply.status) return reject(new Error(reply.error||'扩展响应无效。'))
      resolve(new Response(JSON.stringify(reply.data),{status:reply.status,headers:{'Content-Type':'application/json'}}))
    }
    pending.set(id,{finish,abort})
    init.signal?.addEventListener('abort',abort,{once:true})
    try { socket.postMessage({type:'call',path,id,method:init.method??'GET',body,...(stream && {stream:true})}) }
    catch { finish({type:'error',error:'无法联系本机扩展。'}) }
  })
}
