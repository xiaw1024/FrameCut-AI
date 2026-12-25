import { RenderError, requireValue } from './contract.mjs'

function limit(value,fallback,min,max) {
  const n=value===undefined || value==='' ? fallback : Number(value)
  requireValue(Number.isSafeInteger(n) && n>=min && n<=max,400,'AI 等待队列配置有误。')
  return n
}

// One running task and FIFO waiters. Waiters hold no open upstream requests,
// CLI processes or disk files. Their grant cannot be stolen by a new arrival.
export function createInferenceQueue({env,publicOrigin}) {
  const capacity=limit(env.FRAMECUT_AI_QUEUE,0,0,128)
  const perUser=capacity>0 ? limit(env.FRAMECUT_AI_QUEUE_PER_USER,
    publicOrigin?Math.ceil(capacity/2):capacity,1,capacity):0
  const timeout=limit(env.FRAMECUT_AI_QUEUE_TIMEOUT_MS,45000,250,600000)
  const waiting=new Set()
  let running=false, closed=false
  function identity(headers) {
    // The proxy must remove any client-supplied X-FrameCut-User before it writes
    // its authenticated, opaque account ID. Never trust it on local sites.
    const id=publicOrigin && headers['x-framecut-user']
    return typeof id==='string' && /^[a-zA-Z0-9._@:-]{1,128}$/.test(id)?id:null
  }
  function lease() {
    running=true
    let released=false
    return ()=>{
      if (released) return
      released=true
      const next=waiting.values().next().value
      if (!closed && next) next.grant()
      else running=false
    }
  }
  function acquire(headers,signal) {
    signal.throwIfAborted()
    requireValue(!closed,503,'服务正在关闭。')
    if (!running) return Promise.resolve(lease())
    requireValue(waiting.size<capacity,429,capacity?'本站提案队列已满，请稍后重试。':'当前有提案正在处理，请稍后重试。')
    const user=identity(headers)
    let count=0
    for (const w of waiting) if (user===w.user) count++
    requireValue(count<perUser,429,'已达到本账号的排队上限，请先等待已有任务完成。')
    return new Promise((resolve,reject)=>{
      const item={
        user,
        grant() { if (remove()) resolve(lease()) },
        cancel(error) { if (remove()) reject(error) },
      }
      const cancel=()=>item.cancel(signal.reason)
      const timer=setTimeout(()=>item.cancel(new RenderError(504,'提案排队超时，未调用模型。请稍后重试。')),timeout)
      function remove() {
        if (!waiting.delete(item)) return false
        clearTimeout(timer)
        signal.removeEventListener('abort',cancel)
        return true
      }
      waiting.add(item)
      signal.addEventListener('abort',cancel,{once:true})
    })
  }
  return {
    acquire,
    close() {
      closed=true
      for (const entry of waiting) entry.cancel(new RenderError(503,'服务正在关闭。'))
    },
    get stats() { return {busy:running,queued:waiting.size,queueLimit:capacity} },
  }
}
