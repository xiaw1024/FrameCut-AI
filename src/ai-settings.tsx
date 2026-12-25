import {type ReactNode,useEffect,useId,useRef,useState} from 'react'
import {ArrowRight,Check,CheckCircle2,ChevronDown,LoaderCircle,MessageSquareText,RefreshCw,Search,Unplug} from 'lucide-react'
import {type Caps,type Config,fetchModels,labels,type Policy,readyFor,type Source,session} from './ai-connect'
import {type RetentionPolicy} from './ai-session'
import {type usePeer} from './ai-peer'
import NativePanel,{NativeReviewHint} from './NativePanel'
import {isNativeConnected} from './native-connector'

type Props={caps:Caps;policy:Policy;config:Config;retention:RetentionPolicy;setRetention:(r:RetentionPolicy)=>void;boundEndpoint:string;markKeyUsed:(endpoint:string)=>void;change:(c:Config)=>void;clearKey:()=>void;refresh:()=>void;test:()=>void;chat:()=>void;
 feedback:ReactNode;peer:ReturnType<typeof usePeer>;pending:boolean;models:string[];setModels:(ids:string[])=>void}
export default function Settings({caps,policy,config,retention,setRetention,boundEndpoint,markKeyUsed,change,clearKey,refresh,test,chat,feedback,peer,pending,models,setModels}:Props){
 const [code,set]=useState('')
 const [allow,authorize]=useState(false)
 const c=config
 const canList=c.source==='personal'&&(c.protocol==='chat'||c.protocol==='responses')
 const [loading,setLoading]=useState(false)
 const [message,setMessage]=useState('')
 const [endpointNote,setEndpointNote]=useState('')
 const [expanded,expand]=useState(false)
 const request=useRef<AbortController|null>(null)
 const modelInput=useId()
 const keyInput=useId()
 useEffect(()=>{
  setLoading(false);setMessage('');expand(false)
  return ()=>{request.current?.abort();request.current=null}
 },[c.source,c.apiKey,c.endpoint,c.protocol])
 async function loadModels(){
  if(request.current||pending||!canList||!c.apiKey.trim())return
  const op=new AbortController()
  request.current=op
  setLoading(true);setMessage('');setEndpointNote('');expand(false)
  markKeyUsed(c.endpoint)
  try{
   const ids=await fetchModels(c,op.signal)
   if(op.signal.aborted)return
   setModels(ids)
   if(ids.length)expand(true)
   else setMessage('当前密钥未返回可用模型，可手动填写模型 ID。')
  }catch(err){
   if(!op.signal.aborted)setMessage(err instanceof Error && !(err instanceof TypeError)?err.message:'获取失败，请检查本机连接与服务地址。')
  }finally{
   if(request.current===op){request.current=null;setLoading(false)}
  }
 }
 const agents=caps.agents.filter(a=>Object.hasOwn(labels,a.id))
 const local=policy.local||isNativeConnected()
 function update(source:Source){
  if(source===c.source)return
  change({source,protocol:'chat',model:'',endpoint:'',apiKey:''})
 }
 const personal=c.source==='personal'
 const ready=readyFor(c,caps)
 const actions=<>
  {c.source!=='rules'&&<small>测试连接仅发送固定样例，可能产生费用。对话权限可在右上角设置。</small>}
  <div className="ai-connection-actions">
   {c.source!=='rules'&&<button className="btn" disabled={pending||loading||!ready} onClick={test}>测试连接</button>}
   <button className="btn primary" disabled={pending||loading||!ready} onClick={chat}>去对话剪辑<ArrowRight size={14}/></button>
  </div>
  {feedback}
 </>
 return <>
  <div className="ai-row"><h3>对话处理方式</h3><button className="ai-link" disabled={pending} onClick={refresh}><RefreshCw size={13}/> 重新检测</button></div>
  <div className="ai-choices">{(['rules','enterprise','personal','ollama'] as const).map(id=>{
   const disabled=id==='rules'?false:id==='enterprise'?!caps.enterprise:!caps[id]
   return <button key={id} disabled={disabled||pending} aria-pressed={id===c.source} onClick={()=>update(id)}>
    {labels[id]}<small>{id==='rules'?'无需联网':disabled?'未启用':id==='enterprise'?caps.enterprise?.model:id==='personal'?'自带密钥':'本机模型'}</small>
   </button>
  })}</div>
  {!session&&!local&&<p className="ai-sub">当前为纯网页工作台。使用本机助手启动器或连接已批准的扩展，即可使用个人模型和 MCP。切换地址前请先下载工程。</p>}
  {policy.role==='reader'&&session&&<p className="ai-sub">当前账号只允许本机编辑，未获得企业模型权限。</p>}
  <NativePanel onChange={refresh}/>
  {caps.queueLimit!=null&&(caps.busy||!!caps.queued)&&<p className="ai-sub">模型任务 · {caps.busy?'执行中':'空闲'}　等候 {caps.queued??0} / {caps.queueLimit}</p>}
  {personal&&<>
    <div className="ai-connection-info">
     <MessageSquareText size={16}/>
     <div><strong>用自己的模型聊天和剪辑</strong>
      <p>可以直接提问、讨论方案或下达剪辑要求。常用调整默认在本机完成。无需另选本机 Agent。</p>
      <details><summary>模型能看到什么？</summary>
       <p>调用模型时会发送指令、时间线摘要和同一连接的近期对话。文稿需单独勾选，原始音视频不会发送。语音识别、画面分析、配图和导出不使用此密钥。</p>
      </details>
     </div>
    </div>
    <label className="ai-field">接口协议<select disabled={pending} value={c.protocol} onChange={ev=>{setEndpointNote('');change({...c,protocol:ev.target.value,apiKey:'',endpoint:'',model:''})}}>
    <option value="chat">OpenAI 兼容 · Chat Completions</option><option value="responses">OpenAI · Responses</option><option value="anthropic">Anthropic Messages</option><option value="gemini">Gemini</option>
    </select></label>
    <label className="ai-field">服务地址<input disabled={pending} type="url" autoComplete="off" placeholder={canList?'留空使用 https://api.openai.com/v1':'留空使用协议默认地址'} value={c.endpoint} onChange={ev=>{
     const nextUrl=ev.target.value
     const normalized=nextUrl.trim()||'__default__'
     const shouldClearKey=!!c.apiKey.trim()&&!!boundEndpoint&&boundEndpoint!==normalized
     setEndpointNote(shouldClearKey?'服务地址已变更，为防止旧密钥发往其他服务已清空密钥。':'')
     change({...c,endpoint:nextUrl,apiKey:shouldClearKey?'':c.apiKey,model:shouldClearKey||models.includes(c.model)?'':c.model})
    }}/></label>
    {endpointNote&&<small className="ai-model-error" role="status">{endpointNote}</small>}
    <div className="ai-field">
     <div className="ai-row">
      <label htmlFor={keyInput}>个人 API Key</label>
      {c.apiKey&&<button type="button" className="ai-link" disabled={pending||loading} onClick={()=>{setEndpointNote('');clearKey()}}>清除密钥</button>}
     </div>
     <input id={keyInput} disabled={pending} type="password" value={c.apiKey} autoComplete="new-password" spellCheck={false} onChange={ev=>{setEndpointNote('');change({...c,apiKey:ev.target.value,model:models.includes(c.model)?'':c.model})}}/>
    </div>
    <div className="ai-field">
     <span>配置保留策略</span>
     <div className="ai-segments ai-segments-3" role="group" aria-label="配置保留策略">
      <button type="button" disabled={pending} aria-pressed={retention==='session'} onClick={()=>setRetention('session')}>刷新保留</button>
      <button type="button" disabled={pending} aria-pressed={retention==='local'} onClick={()=>setRetention('local')}>本机记住</button>
      <button type="button" disabled={pending} aria-pressed={retention==='memory'} onClick={()=>setRetention('memory')}>仅当前页</button>
     </div>
    </div>
    <p className="ai-sub">{retention==='session'?'地址、模型与密钥暂存在当前标签页会话，刷新页面不丢失，关闭标签页自动清除。':retention==='local'?'地址、模型与密钥保存在本机浏览器，重启浏览器仍保留；仅限个人受信任设备，随时可点「清除密钥」删除。':'密钥仅存页面内存，刷新页面或切换工程立即清除。'}绝不写入工程文件。{canList&&'获取模型仅查询列表。'}</p>
  </>}
  {['ollama','personal'].includes(c.source)&&<div className="ai-field ai-model-field" onBlur={ev=>{
   if(!ev.currentTarget.contains(ev.relatedTarget))expand(false)
  }}>
   <div className="ai-row">
    <label htmlFor={modelInput}>模型名称</label>
    {canList&&<button className="ai-model-fetch" disabled={pending||!c.apiKey.trim()}
     onClick={()=>loading?request.current?.abort():void loadModels()}>
     {loading?<LoaderCircle size={13} className="rotate"/>:<RefreshCw size={13}/>}
     {loading?'取消获取':models.length?'刷新模型':'获取模型'}
    </button>}
   </div>
   <div className="ai-model-input">
    <input id={modelInput} autoComplete="off" spellCheck={false} disabled={pending} value={c.model}
     placeholder={canList?'选择或手动输入模型 ID':'输入实际可用的模型 ID'}
     onChange={ev=>{expand(false);change({...c,model:ev.target.value})}}/>
    {canList&&models.length>0&&<button className="ai-icon" aria-label="选择模型" aria-expanded={expanded}
     disabled={loading||pending} onClick={()=>expand(!expanded)}><ChevronDown/></button>}
   </div>
   {expanded&&models.length>0&&!pending&&<ModelList ids={models} current={c.model} choose={model=>{
     expand(false)
     if(model!==undefined)change({...c,model})
     document.getElementById(modelInput)?.focus({preventScroll:true})
   }}/>}
   {loading&&<NativeReviewHint/>}
   {message?<small className="ai-model-error" role="status">{message}</small>:canList&&models.length>0&&
     <small role="status">已获取 {models.length} 个模型，请选择支持文本对话的模型。</small>}
  </div>}
  {personal&&actions}
  {local&&<>
   <div className="ai-rule"/>
   <h3>{personal?'或改用本机 Agent':'本机 Agent'}</h3>
   {agents.map(a=><button className="ai-mode" key={a.id} disabled={!a.available||pending} aria-pressed={c.source===a.id} onClick={()=>update(a.id)}>
    <span>{labels[a.id]}{a.available&&<CheckCircle2 size={13}/>}</span><small>{a.detail}</small></button>)}
   <p className="ai-sub">使用专用任务会话。本机 Agent 可能将指令发送至其云端，额度与认证由原厂管理。</p>
  </>}
  {!personal&&actions}
  <div className="ai-rule"/>
  <h3>允许外部 Agent 操作工程</h3>
  {peer.peer?<div className="ai-box">
   <strong>{peer.peer.client} · 已配对</strong><p className="ai-sub">至 {new Date(peer.peer.expiresAt).toLocaleTimeString()} · {peer.peer.transcript?'已授权文稿检索':'不共享文稿'}。切换工程将自动断开。</p>
   <button className="btn" onClick={peer.stop}><Unplug size={14}/>断开并撤销待审提案</button>
  </div>:local?<>
   <p className="ai-sub">在 Agent 的 MCP 设置中运行以下命令（使用实际安装目录），调用 editor_connect 获取 8 位配对码。</p>
   <code className="ai-code">node "&lt;安装目录&gt;/server/mcp.mjs" --port {policy.local?location.port:'5191'}</code>
   <label className="ai-field">MCP 配对码<input value={code} inputMode="numeric" autoComplete="off" placeholder="8 位数字" maxLength={8} onChange={ev=>set(ev.target.value.replace(/\D/g,''))}/></label>
   <label className="ai-check"><input type="checkbox" checked={allow} onChange={ev=>authorize(ev.target.checked)}/>同时允许检索文稿原文和时间码</label>
   <p className="ai-sub">授权后可读取当前工程结构、定位播放头、预检并提交提案。不会自动批准剪辑、上传或导出。对方可能使用云模型。</p>
   <NativeReviewHint/>
   <button className="btn ai-wide" disabled={code.length!==8||peer.pairing} onClick={()=>{void peer.pair(code,allow);set('');authorize(false)}}>仅配对此工程</button>
  </>:<p className="ai-sub">需要本机连接器。启动「启动AI剪辑.cmd」后打开本机工作台。</p>}
 </>
}

function ModelList({ids,current,choose}:{ids:string[];current:string;choose:(value?:string)=>void}){
 const [query,filter]=useState('')
 const [index,move]=useState(Math.max(0,ids.indexOf(current)))
 const key=useId()
 const root=useRef<HTMLDivElement>(null)
 const q=query.trim().toLowerCase()
 const matches=q?ids.filter(id=>id.toLowerCase().includes(q)):ids
 useEffect(()=>{root.current?.scrollIntoView({block:'nearest'})},[])
 useEffect(()=>{document.getElementById(key+'-'+index)?.scrollIntoView({block:'nearest'})},[index,key,query])
 return <div className="ai-model-list" ref={root}>
  <div className="ai-model-search">
   <Search size={14}/>
   <input autoFocus type="search" role="combobox" aria-label="搜索模型" aria-controls={key} aria-expanded="true"
    aria-activedescendant={matches[index]?key+'-'+index:undefined} autoComplete="off" spellCheck={false}
    placeholder="搜索模型 ID" value={query} onChange={ev=>{filter(ev.target.value);move(0)}}
    onKeyDown={ev=>{
     if(ev.nativeEvent.isComposing)return
     if(!['ArrowUp','ArrowDown','Escape','Enter'].includes(ev.key))return
     ev.preventDefault();ev.stopPropagation()
     if(ev.key==='Escape')choose()
     else if(ev.key==='Enter'){if(matches[index])choose(matches[index])}
     else if(matches.length)move((index+(ev.key==='ArrowDown'?1:-1)+matches.length)%matches.length)
    }}/>
   <span>{matches.length}</span>
  </div>
  <div className="ai-model-options" role="listbox" id={key} aria-label="可用模型">
   {matches.map((id,i)=><button key={id} id={key+'-'+i} type="button" role="option" aria-selected={id===current}
    tabIndex={-1} className={i===index?'focused':''} onMouseDown={ev=>ev.preventDefault()}
    onClick={()=>choose(id)}><span>{id}</span>{id===current&&<Check size={14}/>}</button>)}
  </div>
  {!matches.length&&<small>没有匹配的模型，可更换关键词或手动输入。</small>}
 </div>
}
