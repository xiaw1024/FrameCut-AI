import {allowed,bridgeRoot,generate,models,isId,needsReview} from './native-policy.mjs'
import {site} from './site.mjs'

const tabs=new Map()
const badge=(tabId,text)=>chrome.action.setBadgeText({tabId,text}).catch(()=>{})
const hostName='com.framecut.editor'

// Mirror the local provider's URL construction for one approved operation.
// Never send a request body or credentials to the browser-action popup.
function destination({path,stream,body:{endpoint,protocol,model}}) {
  const openAI=protocol==='chat'||protocol==='responses'
  const fallback=openAI?'https://api.openai.com/v1':protocol==='anthropic'?
    'https://api.anthropic.com/v1':'https://generativelanguage.googleapis.com/v1beta'
  const url=new URL(endpoint||fallback)
  let base=url.href.replace(/\/+$/,'')
  if (openAI && base===url.origin) base+='/v1'
  if (path===models) return base+'/models'
  if (protocol==='gemini') return base+'/models/'+encodeURIComponent(model.replace(/^models\//,''))+
    (stream?':streamGenerateContent?alt=sse':':generateContent')
  return base+({chat:'/chat/completions',responses:'/responses',anthropic:'/messages'})[protocol]
}

// Keep one target, never the request, API key or prompt. CLI agents expose
// their name only; their own configuration controls the actual provider.
function target(request) {
  const {source,protocol,model}=request.body
  if (source==='personal') return {source,protocol,model,destination:destination(request)}
  if (source==='ollama') return {source,model}
  return {source}
}
function matches(trust,request) {
  if (!trust || request.path!==generate) return false
  const next=target(request)
  return trust.source===next.source && trust.model===next.model &&
    trust.protocol===next.protocol && trust.destination===next.destination
}
// Agent and model errors can contain raw upstream responses, prompts or
// credentials. Allow only a local explanation and the HTTP status through.
function generationReply({id,type,status,data}) {
  if (type!=='result' || !Number.isInteger(status) || status<200 || status>599) {
    return {id,type:'error',error:'本机助手未完成生成，请检查连接和模型设置。'}
  }
  if (status===200 && typeof data?.text==='string' && data.text.length<=128000 && data.error===undefined) {
    const {input,output}=data.usage||{}
    const result={text:data.text}
    if ([input,output].every(n=>Number.isSafeInteger(n)&&n>=0)) result.usage={input,output}
    return {id,type,status,data:result}
  }
  const errors={
    400:'请检查模型名称、协议和请求内容。',
    401:'身份验证失败，请核对密钥或本机 Agent 登录状态。',
    403:'没有使用该模型的权限，请核对账号和服务设置。',
    404:'找不到模型或服务，请核对服务地址和模型名称。',
    413:'发送内容过长，请缩短后重试。',
    429:'请求过于频繁或额度不足，请检查后重试。',
    503:'本机助手或模型暂时不可用，请检查服务状态。',
    504:'模型响应超时，请稍后重试。',
  }
  return {id,type,status:status>=400?status:502,data:{error:errors[status]||'生成失败，请检查模型或本机 Agent 的配置。'}}
}

chrome.runtime.onConnectExternal.addListener(port=>{
  const caller=port.sender
  const tabId=caller?.tab?.id
  if (port.name!=='framecut-editor-v1' || !Number.isInteger(tabId) || caller.frameId!==0 ||
      caller.id || caller.origin!==site || new URL(caller.url).origin!==site || tabs.has(tabId)) {
    port.disconnect()
    return
  }
  const state={tabId,port,code:String(100000+(crypto.getRandomValues(new Uint32Array(1))[0]%900000)),
    nonce:crypto.randomUUID(),granted:false,review:null,previous:new Map(),attempts:0}
  tabs.set(tabId,state)
  state.send=message=>{
    try {port.postMessage(message)} catch {close()}
  }
  let timer=setTimeout(()=>close('配对已超时。'),120_000)
  function close(error) {
    if (tabs.get(tabId)!==state) return
    tabs.delete(tabId)
    clearTimeout(timer)
    clearTimeout(state.reviewTimer)
    state.granted=false
    state.trust=undefined
    state.review=null
    state.previous.clear()
    state.host?.disconnect()
    if (error) state.send({type:'closed',error})
    port.disconnect()
    void badge(tabId,'')
  }
  state.close=close
  state.expired=()=>{
    if (!state.granted || Date.now()<state.expiresAt) return false
    close('本机配对已到期。')
    return true
  }
  state.setTrust=value=>{
    state.trust=value
    state.nonce=crypto.randomUUID()
    state.send({type:'trust',active:!!value})
    if (state.granted && !state.review) void badge(tabId,value?'信':'开')
  }
  state.begin=()=>{
    const host=chrome.runtime.connectNative(hostName)
    state.host=host
    host.onDisconnect.addListener(()=>{
      void chrome.runtime.lastError
      close('本机连接已关闭。请检查本机助手和 Chrome 宿主是否安装。')
    })
    host.onMessage.addListener(message=>{
      if (tabs.get(tabId)!==state || state.expired()) return
      if (message.type==='ready' && !state.granted) {
        clearTimeout(timer)
        state.granted=true
        state.code=undefined
        state.expiresAt=Date.now()+30*60_000
        timer=setTimeout(()=>close('本机配对已到期。'),30*60_000)
        state.stream=message.stream===true
        state.send({type:'connected',stream:state.stream})
        void badge(tabId,'开')
      } else if (message.type==='offline') close('请先在本机启动帧序助手。')
      else if (state.granted && state.previous.has(message.id)) {
        const {id}=message
        const job=state.previous.get(id)
        if (message.type==='delta') {
          if (job.stream && typeof message.text==='string' && message.text.length &&
            message.error===undefined && (job.size+=message.text.length)<=128000) {
            // Drop all host metadata, credentials and diagnostics. Keep the
            // approved request live until exactly one final result or cancel.
            state.send({type:'delta',id,text:message.text})
            return
          }
          state.previous.delete(id)
          host.postMessage({site,type:'cancel',id})
          state.send({id,type:'error',error:'本机助手返回的增量内容无效。'})
          return
        }
        state.previous.delete(message.id)
        state.send(job.path===generate?generationReply(message):message)
      }
    })
    host.postMessage({type:'start',site})
  }
  function forward(request,confirmed) {
    // The extension port can disappear while acknowledging approval.
    if (!state.granted || state.expired()) return
    state.previous.set(request.id,{path:request.path,stream:request.stream===true,size:0})
    try {state.host.postMessage({site,type:'request',request,confirmed})}
    catch {close('本机连接已关闭，请重新配对。')}
  }
  state.decide=(approved,remember=false)=>{
    const request=state.review
    if (!request) return
    state.review=null
    clearTimeout(state.reviewTimer)
    if (approved && remember && request.path===generate) state.setTrust(target(request))
    else void badge(tabId,state.trust?'信':'开')
    if (approved) {
      state.send({type:'approved',id:request.id})
      forward(request,true)
    } else state.send({type:'error',id:request.id,error:'本机未批准这次请求。'})
  }
  port.onDisconnect.addListener(()=>close())
  port.onMessage.addListener(message=>{
    if (!state.granted || state.expired() || !isId(message?.id)) return
    if (message.type==='cancel') {
      if (state.review?.id===message.id) state.decide(false)
      if (state.previous.delete(message.id)) state.host.postMessage({site,type:'cancel',id:message.id})
      return
    }
    const valid=allowed(message) && (!message.stream || state.stream)
    if (!valid || state.previous.size>=10 || state.previous.has(message.id) ||
        state.review?.id===message.id || JSON.stringify(message).length>230000) {
      const personal=message.body?.source==='personal' && (message.path===models || message.path===generate)
      const error=!valid && personal?'请检查个人 API 参数。请填写 HTTPS 基础地址，去掉凭据、查询参数和具体接口名。':
        '未开放此操作或请求过大。'
      state.send({type:'error',id:message.id,error})
      return
    }
    if (!needsReview(message.path)) return forward(message,false)
    if (state.review) {
      state.send({type:'error',id:message.id,error:'请先处理上一条本机授权请求。'})
      return
    }
    if (matches(state.trust,message)) {
      state.send({type:'approved',id:message.id})
      return forward(message,true)
    }
    state.review=message
    state.nonce=crypto.randomUUID()
    state.reviewTimer=setTimeout(()=>state.decide(false),message.path===bridgeRoot+'pair'?90_000:115_000)
    state.send({type:'review',id:message.id})
    void badge(tabId,'审')
  })
  void badge(tabId,'配')
  state.send({type:'pair',code:state.code})
})

// Only the browser-action popup can approve requests. The page cannot issue
// internal runtime messages or supply a different tab's approval nonce.
chrome.runtime.onMessage.addListener((message,sender,reply)=>{
  if (sender.id!==chrome.runtime.id || sender.url!==chrome.runtime.getURL('popup.html')) return false
  chrome.tabs.query({active:true,currentWindow:true}).then(([tab])=>{
    const state=tabs.get(tab?.id)
    if (!state || state.expired()) return reply({mode:'idle',site})
    if (message.type==='read') {
      const {nonce,review}=state
      if (!state.granted) return reply({nonce,site,mode:state.host?'starting':'pair'})
      const summary={nonce,site}
      if (state.trust) Object.assign(summary,{trust:state.trust,expiresAt:state.expiresAt})
      if (review?.path===bridgeRoot+'pair') {
        return reply({...summary,mode:'mcp',transcript:review.body.transcript})
      }
      if (review?.path===models) {
        return reply({...summary,mode:'models',protocol:review.body.protocol,destination:destination(review)})
      }
      if (review?.path===generate) {
        return reply({...summary,mode:'generate',...target(review),prompt:review.body.prompt})
      }
      return reply({...summary,mode:'connected'})
    }
    if (!message.nonce || message.nonce!==state.nonce) return reply({error:'授权请求已变化，请重新打开扩展。'})
    if (message.type==='revoke') state.close('已在扩展中断开本机连接。')
    else if (message.type==='forget' && state.trust) state.setTrust(undefined)
    else if (message.type==='pair' && !state.host) {
      if (state.code!==message.code) {
        if (++state.attempts>=5) state.close('配对码输入错误次数过多。')
        return reply({error:'请核对当前帧序页面显示的 6 位配对码。'})
      }
      state.begin()
    } else if (message.type==='decide' && state.review) state.decide(message.approved===true,message.remember===true)
    else return reply({error:'请求已结束，请返回帧序。'})
    reply({ok:true})
  }).catch(()=>reply({error:'未找到对应的工作台标签页。'}))
  return true
})
