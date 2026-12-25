import {packDraft as packCheck} from './storage'
import {useEffect,useRef,useState} from 'react'
import {BookOpen,MessageSquarePlus,ArrowUp,ArrowUpRight,CheckCircle2,ChevronRight,FileText,Globe,History,LoaderCircle,Monitor,ScanLine,Settings2,ShieldCheck,Sparkles,Square,Undo2,Workflow,X} from 'lucide-react'
import {errorText,type Editor} from './useEditor'
import {durationOf,formatTime,type Draft} from './model'
import {Interview} from './interview'
import {listEvidence, type InterviewSpan} from './interview-engine'
import {timedSelection} from './interview-match'
import {prepareInterview} from './interview-store'
import {activePlan,planFor,propose,type Plan} from './ai-plan'
import {decodeReply,localActions,makeRequest} from './ai-intent'
import {reportedSkills,skills,type SkillLoad} from './ai-skills'
import {SkillLibrary} from './SkillLibrary'
import {ModelActionError,needsReview,repairPrompt,type Repair} from './ai-model-actions'
import {actionFocus,directActions,revealEdit} from './ai-interaction'
import {ChatThread,editTools,useConversation} from './ChatThread'
import {chatReply,latestThrottle,publicAnswer} from './ai-stream'
import {EnhancementPanel} from './AudioEnhance'
import {runAnalysis} from './ai-analysis-tools'
import {runSpeech} from './ai-speech-tool'
import {consult,offlineAnswer,packageSteps,parseJob,parseWorkspace,workspaceTool,type ChatMode} from './ai-workspace'
import {ChatPermissions} from './ai-permissions'
import {useAiSession} from './ai-session'
import type {Command} from './ai-edits'
import {destination,generate,labels,readyFor,type Config} from './ai-connect'
import {usePeer} from './ai-peer'
import {NativeReviewHint} from './NativePanel'
import {isNativeConnected} from './native-connector'
import Settings from './ai-settings'
import {Proposal} from './Proposal'
import {Vision} from './ai-vision'
import {Workflows} from './ai-workflows'
import './assistant.css'

const tabs=[['chat',Sparkles,'对话'],['script',FileText,'文稿'],['vision',ScanLine,'画面'],['flows',Workflow,'工作流'],['settings',Settings2,'连接']] as const
type Tab=typeof tabs[number][0]
type Entry={id:string;title:string;detail:string;origin:string;result:string;peer?:string}
type Confirm={skills?:SkillLoad;repair?:Repair;readOnly:boolean;memory:boolean;selectedText?:boolean;kind:'test'|'edit';prompt:string;input:string;to:string;revision:number;selected?:string;focus?:string;time:number;refs:InterviewSpan[];native:boolean}
type Result={revision:number;title:string;origin:string;details:string[];color?:string}
type Props={editor:Editor;visible:boolean;show:(v:boolean)=>void;setPaired:(v:boolean)=>void}
const samples=['这条片子怎么剪更好？','帮我检查成片','标题换个颜色','第2个镜头加飘雪特效','给第一个镜头和第二个镜头之间加翻页转场']
const statuses:Record<string,string>={pending_review:'待审阅',cancelled:'已放弃',expired:'已过期',applied:'已应用',copied:'已另存'}

export default function Assistant({editor:e,visible,show,setPaired}:Props){
 const ai=useAiSession()
 const {config,models,setModels,caps,policy,preferences,launch,consumeLaunch}=ai
 const [tab,setTab]=useState<Tab>('chat')
 const [permissions,setPermissions]=useState(false)
 const [library,setLibrary]=useState(false)
 const [skill,setSkill]=useState('auto')
 const chosen=skills.find(s=>s.id===skill)
 const [enhance,setEnhance]=useState(false)
 const [chatMode,setChatMode]=useState<ChatMode>('auto')
 const chat=useConversation()
 const logRef=useRef<HTMLElement>(null)
 const pinned=useRef(true)
 const prefs=preferences.value
 const [result,setResult]=useState<Result>()
 const latest=useRef({editor:e,visible})
 latest.current={editor:e,visible}
 const composer=useRef<HTMLTextAreaElement>(null)
 const feedbackRef=useRef<HTMLDivElement>(null)
 const [input,type]=useState('')
 const [notice,notify]=useState('')
 const [scope,only]=useState(false)
 const [shareSelectedText,setShareSelectedText]=useState(false)
 const [share,textAccess]=useState(false)
 const lastLockedClip=useRef<string|null>(null)
 const [question,ask]=useState<Confirm>()
 const [busy,wait]=useState('')
 const [opened,open]=useState<string>()
 const [plans,setPlans]=useState<Plan[]>([])
 const [history,log]=useState<Entry[]>([])
 const [continued,follow]=useState<Plan>()
 const operations=useRef<AbortController|null>(null)
 const committing=useRef<string|undefined>(undefined)
 const ledger=useRef(new Map<string,Entry>()).current
 const mounted=useRef(false)
 const pendingFocus=useRef(false)
 const prevConfigVersion=useRef(ai.configVersion)
 const active=e.currentRevision()
 const applied=result?.revision===active?result:undefined
 const pending=plans.filter(plan=>activePlan(plan,e.draft,active,e.selected))
 const current=pending.find(p=>p.id===opened)
 const route=config.source
 function update(entry:Entry){
   ledger.set(entry.id,entry)
   if(ledger.size>128)ledger.delete(ledger.keys().next().value!)
   log([...ledger.values()].reverse().slice(0,20))
 }
 function retire(id:string,result:string){
   const item=ledger.get(id)
   if(item?.result!=='pending_review')return
   update({...item,result})
   setPlans(prev=>prev.filter(p=>p.id!==id))
   open(prev=>prev===id?undefined:prev)
   follow(prev=>prev?.id===id?undefined:prev)
 }
 function offer(plan:Plan){
   if(e.currentRevision()!==plan.revision||plan.before!==e.draft)throw Error('工程已变更，请重新生成')
   if([...ledger.values()].filter(x=>x.result==='pending_review').length>=8)throw Error('请先处理已有提案')
   update({id:plan.id,title:plan.title,origin:plan.origin,result:'pending_review',peer:plan.peer,detail:plan.details.slice(0,3).join(' · ')})
   setPlans(prev=>[plan,...prev])
   if(!plan.peer){show(true);notify('');open(plan.id);e.seek(e.time)}
   else e.notify('收到外部剪辑提案，请在 AI 助手中审阅')
 }
 const peer=usePeer(e,{
  offer,
  cancel:id=>{if(committing.current!==id)retire(id,'cancelled')},
  review:()=>{show(true);setLibrary(false);setPermissions(false);setTab('chat');e.notify('MCP 请求审阅，请选择提案检查差异')},
  status:id=>committing.current===id?'applying':ledger.get(id)?.result??'expired',
  revoke:key=>{for(const item of ledger.values())if(item.peer===key)retire(item.id,'cancelled')}
 },notify,setPaired)
 useEffect(()=>{
  mounted.current=true
  return ()=>{mounted.current=false;operations.current?.abort()}
 },[])
 useEffect(()=>{
  if(!visible){
    setEnhance(false);operations.current?.abort();ask(undefined);open(undefined);textAccess(false);setPermissions(false)
    setLibrary(false);setSkill('auto')
    return
  }
  ai.probe()
 },[visible,ai.probe])
 useEffect(()=>{
  if(ai.discoverError&&visible)notify(ai.discoverError)
 },[ai.discoverError,visible])
 useEffect(()=>{
  if(prevConfigVersion.current===ai.configVersion)return
  prevConfigVersion.current=ai.configVersion
  chat.separate();ask(undefined);notify('');textAccess(false);follow(undefined)
 },[ai.configVersion])
 useEffect(()=>{
  if(!visible||!launch)return
  setTab(launch.tab)
  setPermissions(false);setLibrary(false);ask(undefined);notify('')
  if(launch.lockSelection&&launch.clipId){
   only(true)
   const targetClip=e.project.clips.find(c=>c.id===launch.clipId)
   lastLockedClip.current=launch.clipId
   setShareSelectedText(targetClip?.kind==='text')
  }
  if(launch.tab==='chat')pendingFocus.current=true
  consumeLaunch()
 },[visible,launch,consumeLaunch])
 useEffect(()=>{
  if(!visible||tab!=='chat'||permissions||library||!pendingFocus.current)return
  pendingFocus.current=false
  composer.current?.focus({preventScroll:true})
 },[visible,tab,permissions,library,launch])
 useEffect(()=>{
  for(const plan of plans)if(plan.id!==committing.current&&!activePlan(plan,e.draft,active,e.selected))retire(plan.id,'expired')
  if(question&&(question.revision!==active||(question.selected&&question.selected!==e.selected))){
   ask(undefined);notify('工程或选中片段已变化，请重新确认')
  }
 },[active,e.selected])
 useEffect(()=>{
  if(!e.clip){
   only(false);setShareSelectedText(false);lastLockedClip.current=null
  }else if(e.clip.id!==lastLockedClip.current){
   setShareSelectedText(false);lastLockedClip.current=e.clip.id
  }else if(e.clip.kind!=='text'){
   setShareSelectedText(false)
  }
 },[e.clip?.id,e.clip?.kind])
 useEffect(()=>{
  if(!visible||permissions||library)return
  const el=logRef.current
  if(tab==='chat'&&el&&pinned.current&&chat.turns.length)el.scrollTop=el.scrollHeight
  else if(question||!chat.turns.length&&(notice||busy)||tab!=='chat'&&(notice||busy))feedbackRef.current?.scrollIntoView({block:'nearest'})
 },[visible,permissions,library,tab,question,notice,busy,applied,chat.turns])
 function change(c:Config){ai.changeConfig(c)}
 function refresh(){peer.stop();ai.refresh()}
 function showCandidate(id:string){e.seek(e.time);open(id)}
 const previous=continued&&activePlan(continued,e.draft,active,e.selected)?continued:undefined
 const selected=scope?e.selected??undefined:undefined
 async function run<T>(message:string,fn:(signal:AbortSignal)=>Promise<T>){
  if(operations.current)return
  const op=new AbortController()
  operations.current=op;wait(message);notify('')
  try{await fn(op.signal)}
  catch(error){
   if(mounted.current){
    const message=op.signal.aborted?'本轮已取消，原工程未改动':errorText(error)
    chat.finish(op.signal.aborted?'已停止':'本轮未完成',true);notify(message)
   }
  }
  finally{operations.current=null;if(mounted.current)wait('')}
 }
 async function deliver(plan:Plan,signal:AbortSignal,review=false){
   signal.throwIfAborted()
   const editor=latest.current.editor
   if(!activePlan(plan,editor.draft,editor.currentRevision(),editor.selected))throw Error('工程或选区已变动，本轮未应用')
   chat.step(...editTools(plan.actions??[],plan.details))
   if(review||prefs.reviewBeforeApply||plan.copyOnly||plan.peer){offer(plan);chat.finish('已生成待审提案，尚未写入工程。')}
   else{
    await apply(plan,false,signal)
    chat.step('已校验并写入工程，一次撤销可还原本轮修改')
    chat.finish(plan.details.slice(0,3).join(' · '))
   }
   textAccess(false);follow(undefined)
 }
 async function processTool(action:Command,input:string,signal:AbortSignal,local=false){
  const editor=latest.current.editor
  if(editor.modal||editor.pending||editor.busy||editor.preview)throw Error('请先完成当前操作')
  if(action.op==='workspace'){
   if(action.action==='open'&&action.panel==='enhance'&&Object.keys(action).length===3){
    const c=editor.clip
    if(!c||editor.locked||c.audioDetached||!editor.assets.some(a=>a.id===c.assetId&&a.hasAudio!==false&&a.kind!=='image'))throw Error('请先选中一段未锁定、带有原声的视频或音频')
    if(editor.project.tracks.some(t=>t.id===c.trackId && t.hidden))throw Error('请先显示轨道，再处理音频')
    editor.seek(editor.time);setEnhance(true)
    chat.step('打开本机音频处理');chat.finish('已打开降噪与响度统一，请试听后选择是否应用。')
   }else{
    const answer=workspaceTool(action,editor,pick,local,selected)
    chat.step('工作台 · '+({open:'打开工具',check:'成片检查',overview:'工程概览',seek:'定位播放头',select:'选择片段',pause:'暂停',play:'播放',undo:'撤销',redo:'重做'} as Record<string,string>)[String(action.action)])
    chat.finish(answer)
   }
  }else{
   if(selected)throw Error('该操作针对整个工程，请取消「仅选中片段」后重试。')
   if(action.op==='packaging'){
    const steps=packageSteps(e.draft,action)
    chat.step('栏目包装 · 匹配画幅、字幕和镜头接缝')
    return deliver(propose(e.draft,active,e.time,input,'栏目包装',steps),signal)
   }
   const transcribe=action.op==='transcribe'
   if(transcribe&&Object.keys(action).length!==1)throw Error('本机语音识别不接受额外参数')
   const label=transcribe?'本机语音识别':action.action==='preflight'?'本机编码检查':'本机画面分析'
   chat.step(label+' · 原片留在当前设备')
   const progress=(s:string)=>{if(!signal.aborted)wait(s)}
   const result=await (transcribe?runSpeech(e.draft,signal,progress):runAnalysis(e.draft,action,signal,progress))
   signal.throwIfAborted()
   if(active!==e.currentRevision())throw Error('运行期间工程已变动，未写入本轮结果')
   if(result.draft){
    const plan=planFor(e.draft,active,label,label,{draft:result.draft,details:result.details??[result.answer]})
    return deliver({...plan,actions:[action],input},signal)
   }
   chat.finish(result.answer)
  }
  follow(undefined);textAccess(false)
 }
 function focusComposer(){
  composer.current?.focus({preventScroll:true})
 }
 function stopReply(){
  operations.current?.abort()
  focusComposer()
 }
 function send(test=false){
  const request=input.trim()
  if(operations.current||question||(!test&&!request))return
  const readOnly=consult(request,chatMode)
  pinned.current=true
  // Focus on the user's send gesture, never on an asynchronous reply.
  if(!test){focusComposer();setResult(undefined)}
  void run('正在理解要求',async signal=>{
   if(!test&&chosen&&route==='rules')throw Error('请到「连接」选择模型，或把剪辑技能切回自动选择')
   const local=!test&&!previous&&!chosen&&(route==='rules'||prefs.localShortcuts)
   const work=local&&!readOnly?parseJob(request)??parseWorkspace(request):undefined
   const quick=local&&!readOnly&&!work?directActions(request,e.clip):undefined
   if(work||quick||route==='rules'&&!test){
    chat.start(request,work||quick?'本机快捷编辑':'本机规则',true)
    type('')
    if(work)return processTool(work,request,signal,true)
    if(quick){
     chat.step('本机识别 · 核对目标与轨道权限')
     const plan=propose(e.draft,active,e.time,request,'本机快捷编辑',quick,actionFocus(quick,selected,e.clip))
     return deliver(plan,signal)
    }
    const answer=offlineAnswer(request,e.draft,chatMode,chat.turns.at(-1)?.user)
    if(answer){
     chat.step('在浏览器内处理，未调用外部模型')
     chat.text(answer);chat.finish();textAccess(false);return
    }
   }
   if(!readyFor(config,caps))throw Error('请先到「连接」检查所选服务和模型参数')
   if(!test&&(share||route==='rules'))await prepareInterview(e.draft,e.docId)
   signal.throwIfAborted()
   if(active!==e.currentRevision())throw Error('工程已变动，请重试')
   const refs=test||!share?[]:listEvidence(e.draft).filter(s=>!s.locked&&(!selected||s.clipId===selected))
   if(route==='rules'){
    const match=request.match(/^(?=.*(?:采访|文稿|原话|精剪|粗剪))(?:请|帮我|把|将|这段)*(?:采访|文稿|原话)?(?:精剪|粗剪|剪辑|剪)(?:成|至|到|为)\s*(\d+(?:\.\d+)?)\s*秒[。！]?$/)
    if(!match&&/采访|文稿|原话|精剪|粗剪/.test(request.replace(/[「“"][^」”"]*[」”"]/g,'')))throw Error('本机可按整句选择时长，如「把采访精剪成30秒」。更复杂的要求请在文稿中选句或连接模型')
    let actions:Command[]|undefined
    if(match){
     const ids=timedSelection(listEvidence(e.draft).filter(s=>!s.locked),+match[1])
     if(!ids.length)throw Error('请到「文稿」生成转录或准备字幕，并确保目标长度容得下至少一句原话')
     actions=[{op:'assemble',ids}]
    }else{
     try{actions=localActions(request,e.time)}catch(error){
      if(!errorText(error).startsWith('本机规则未识别'))throw error
      chat.text(offlineAnswer(request,e.draft,'ask')!)
      chat.finish();textAccess(false);return
     }
    }
    const plan=propose(e.draft,active,e.time,request,labels.rules,actions,selected)
    if(match)plan.details.unshift('按整句优选，目标 '+match[1]+' 秒。请回听原话与上下文')
    return deliver(plan,signal)
   }
   const history=selected||previous||test?[]:chat.history()
   const lockedText=!test&&selected&&shareSelectedText&&e.clip?.kind==='text'&&!e.locked?e.clip.text:undefined
   const {prompt,skills:loaded}=test?{skills:undefined,prompt:'这是一次不涉及工程数据的连接测试。请只返回 JSON 对象 {"title":"连接测试","actions":[{"op":"mark","time":1}]}'}:
    makeRequest(request,e.draft,e.time,selected,refs,previous?.actions,{history,readOnly,focus:e.clip?.id,limit:caps.maxChars,skill,selectedText:lockedText})
   if(prompt.length>caps.maxChars)throw Error('当前发送内容超过 '+caps.maxChars+' 字，请缩小范围或关闭共享文稿')
   const q:Confirm={skills:loaded,input:request,readOnly,memory:history.length>0,selectedText:!!lockedText,kind:test?'test':'edit',prompt,refs,to:destination(config,caps),revision:active,time:e.time,selected,focus:e.clip?.id,native:isNativeConnected()}
   if(prefs.askBeforeSend)ask(q)
   else{wait('等待 '+labels[route]+' 返回');await callModel(q,signal)}
  })
 }
 function confirm(q:Confirm){
  if(q.repair)chat.resume()
  if(q.kind==='edit')focusComposer()
  ask(undefined)
  void run('等待 '+labels[route]+' 返回',signal=>callModel(q,signal))
 }
 async function callModel(q:Confirm,signal:AbortSignal){
   if(q.revision!==e.currentRevision()||q.native!==isNativeConnected()||q.focus!==latest.current.editor.clip?.id)throw Error('工程、选区或连接已变动，请重新生成')
   const answering=q.kind==='edit'
   if(q.repair){
    chat.text('')
    chat.step('请求 '+labels[route]+' 修正工具参数 · 1/1')
   }else if(answering){
    type('')
    chat.start(q.input,route==='personal'?config.model:labels[route],!!q.refs.length||!!q.selected||!!q.selectedText||!!previous)
    chat.step(q.readOnly?'只回答问题，已关闭编辑工具':'已读取时间线摘要',...q.selectedText?['已附带当前锁定文字原文（仅此 1 条）']:[],...q.refs.length?['已附带 '+q.refs.length+' 条授权文稿']:[],...q.memory?['已附带最近对话']:[],...q.skills?['剪辑技能 · '+q.skills.label]:[],'请求 '+labels[route])
    textAccess(false)
   }
   if(route==='personal')ai.markKeyUsed(config.endpoint)
   let received=false,receivedThought=false,lastUpdate=-Infinity
   const thoughts=latestThrottle((value:string)=>{if(!signal.aborted&&mounted.current)chat.thought(value)})
   const {text,usage}=await generate(config,q.prompt,signal,answering?raw=>{
    if(signal.aborted||!mounted.current)return
    if(!received){received=true;chat.step('开始接收回复');wait('正在回复')}
    if(performance.now()-lastUpdate<45)return
    lastUpdate=performance.now()
    chat.text(publicAnswer(raw,true))
   }:undefined,answering&&prefs.showThinking?thinking=>{
    if(signal.aborted||!mounted.current)return
    if(!receivedThought){receivedThought=true;chat.step('模型正在思考');wait('正在思考')}
    thoughts.push(thinking)
   }:undefined).finally(thoughts.flush)
   signal.throwIfAborted()
   if(!answering){
    const {actions}=decodeReply(text,[])
    if(actions[0].op!=='mark'||actions[0].time!==1)throw Error('模型能响应，但未正确返回测试动作')
    notify('连接成功，模型已返回有效的剪辑指令。测试未改动工程。');return
   }
   const reply=chatReply(text,q.readOnly)
   chat.text(reply.answer)
   chat.step(usage?'模型已回复 · 输入 '+usage.input+' / 输出 '+usage.output+' tokens':'已收到完整回复')
   if(!reply.payload){
    chat.finish();follow(undefined)
    return
   }
   if(q.revision!==e.currentRevision()||q.native!==isNativeConnected()||q.focus!==latest.current.editor.clip?.id)throw Error('等待期间工程、选区或连接已变动，本次响应已丢弃')
   const payload=JSON.parse(reply.payload)
   const used=reportedSkills(payload.skills,q.skills)
   if(used.length)chat.step('模型选用技能 · '+used.join('、'))
   const actionList=payload.actions
   if(Array.isArray(actionList)&&actionList.length===1&&['workspace','analyze','transcribe','packaging'].includes(actionList[0]?.op)){
    if(q.repair)throw Error('修正时切换到了其他工具，本轮未执行，请重新提出要求')
    return processTool(actionList[0],q.input,signal)
   }
   wait('正在校验剪辑步骤')
   let parsed:ReturnType<typeof decodeReply>
   try{parsed=decodeReply(reply.payload,q.refs)}
   catch(error){
    if(!(error instanceof ModelActionError)||!prefs.autoRepair||q.repair||!Array.isArray(actionList)||actionList.length>60)throw error
    const prompt=repairPrompt(q.prompt,error,caps.maxChars)
    if(!prompt)throw error
    const retry={...q,prompt,repair:{step:error.step,original:actionList}}
    chat.step(error.message)
    if(prefs.askBeforeSend){
     chat.finish('参数校验失败，尚未修改工程。',true)
     ask(retry);return
    }
    wait('正在请 '+labels[route]+' 修正工具参数')
    await callModel(retry,signal)
    return
   }
   const {title,actions,notes,repairs}=parsed
   if(repairs.length)chat.step('已统一第 '+repairs.join('、')+' 步的参数格式，未额外调用模型')
   const review=!!q.repair&&needsReview(q.repair,actions)
   if(review)chat.step('修正后操作或目标有变化，请核对提案')
   if(!q.refs.length&&actions.some(a=>a.op==='assemble'))throw Error('请授权共享文稿后再组接原话')
   const plan=propose(e.draft,q.revision,q.time,q.input,labels[route],actions,actionFocus(actions,q.selected,e.clip))
   plan.title=title
   plan.details.push(...notes.map((n:string)=>'模型提示 · '+n))
   if(usage)plan.details.push('模型用量 · 输入 '+usage.input+' / 输出 '+usage.output+' tokens')
   await deliver(plan,signal,review)
 }
 function candidate(draft:Draft,title:string,details:string[],copyOnly=false){
   offer({...planFor(e.draft,active,title,tab==='script'?'文稿剪辑':tab==='vision'?'画面分析':'工作流',{draft,details}),copyOnly})
 }
 async function accept(copy:boolean){
  const plan=current
  if(!plan||ledger.get(plan.id)?.result!=='pending_review')throw Error('提案已失效')
  return apply(plan,copy)
 }
 async function apply(plan:Plan,copy:boolean,automatic?:AbortSignal){
  if(!copy&&plan.copyOnly||automatic&&plan.peer)throw Error('此操作需要单独审阅')
  const result=plan.draft
  const target=copy?{...result,project:{...result.project,name:(result.project.name+' · '+plan.title).slice(0,98)}}:result
  await packCheck(target)
  automatic?.throwIfAborted()
  const {editor,visible:shown}=latest.current
  if(!mounted.current||!shown||!activePlan(plan,editor.draft,editor.currentRevision(),editor.selected)||
     (!automatic&&ledger.get(plan.id)?.result!=='pending_review')||committing.current)throw Error('提案已过期或正在写入')
  if(automatic&&(editor.modal||editor.preview||document.querySelector('dialog[open]')))throw Error('当前有其他窗口打开，本轮未应用。请关闭窗口后重试')
  committing.current=plan.id
  try {
   if(!(await editor.acceptPlan(plan.before,plan.revision,target,copy)))throw Error('提案已过期或无法写入，请检查保存状态')
   if(!copy){
    if(automatic)update({id:plan.id,title:plan.title,origin:plan.origin,result:'applied',detail:plan.details.slice(0,3).join(' · ')})
    else retire(plan.id,'applied')
    const reveal=revealEdit(plan,editor.time)
    if(reveal){
     if(reveal.single)editor.select(reveal.clip.id)
     editor.seek(reveal.time)
    }
    if(plan.actions&&!plan.peer)setResult({revision:editor.currentRevision(),title:plan.title,origin:plan.origin,details:plan.details,
      color:reveal?.clip.kind==='text'?reveal.clip.color:undefined})
   }
  }finally{committing.current=undefined}
  if(!automatic)e.notify(copy?'已打开独立副本，原稿保留在项目管理中':'已应用本轮提案，可按 Ctrl + Z 整轮撤销')
 }
 function undoApplied(){
  if(!applied||operations.current||e.currentRevision()!==applied.revision||!e.canUndo)return
  e.action('undo');setResult(undefined);notify('已撤销本轮剪辑')
 }
 function pick(next:Tab){ask(undefined);notify('');setLibrary(false);setPermissions(false);setTab(next)}
 function chooseSkill(next:string,example?:string){
  setSkill(next)
  if(example&&!input)type(example)
  if(route==='rules'&&skills.some(s=>s.id===next))pick('settings')
  else startChat()
 }
 function startChat(){
  pick('chat')
  requestAnimationFrame(()=>composer.current?.focus())
 }
 const access=route!=='rules'&&route!=='ollama'
 const modelName=route==='personal'?(readyFor(config,caps)?config.model.trim():'待配置'):undefined
 const mode=prefs.reviewBeforeApply?'先看提案':'直接应用'
 function newChat(){
  setSkill('auto');setLibrary(false);chat.clear();log(prev=>prev.filter(x=>x.result==='pending_review'));type('');ask(undefined);setResult(undefined);notify('');follow(undefined);textAccess(false)
  pinned.current=true;composer.current?.focus()
 }
 const showResult=tab==='chat'&&applied&&!busy&&!notice&&!question
 const feedback=(busy||notice||question||showResult)?<div ref={feedbackRef} className="ai-feedback">
  {busy&&<><div className="ai-row ai-wait"><LoaderCircle className="rotate" size={14}/><span>{busy}</span><button className="ai-link" onClick={stopReply}>取消</button></div><NativeReviewHint/></>}
  {notice&&<p role="status" className="ai-message">{notice}</p>}
  {showResult&&<div className="ai-message ai-applied" role="status">
    <div className="ai-row">
     <strong><CheckCircle2 size={14}/>已应用</strong>
     <button className="ai-link" aria-label="撤销本轮剪辑" onClick={undoApplied}><Undo2 size={13}/>撤销</button>
    </div>
    <p>{applied.color&&<i style={{backgroundColor:applied.color}}/>}{applied.details[0]||applied.title}</p>
    {applied.details.length>1&&<details><summary>查看本轮详情</summary>{applied.details.slice(1).map((v,i)=><p key={i}>{v}</p>)}</details>}
    <small>{applied.origin}{applied.origin==='本机快捷编辑'?' · 未调用外部模型':''}</small>
   </div>}
  {question&&<div className="ai-consent">
   <h3>{question.repair?'确认让 Agent 修正一次':question.kind==='test'?'确认发送测试样例':'确认本次发送内容'}</h3>
   <strong>{question.to}</strong>
   {question.skills&&<small>剪辑技能 · {question.skills.label}</small>}
   <p>{question.kind==='test'?'仅固定测试指令，不含工程。':'包括指令、操作规范、时间线摘要'+(question.selectedText?'、当前锁定文字原文':'')+'和 '+question.refs.length+' 条文稿。'+(previous?'包括上轮提案中的操作和文字。':'')+(question.memory?'含同一连接的近期对话。':'')+'不会发送源文件。'} 共 {question.prompt.length} 字符。调用可能产生费用。</p>
   <details><summary>逐字查看请求</summary><pre>{question.prompt}</pre></details>
   <div className="ai-row end"><button className="btn" onClick={()=>{ask(undefined);focusComposer()}}>取消</button><button className="btn primary" onClick={()=>confirm(question)}>确认本次调用</button></div>
  </div>}
 </div>:null
 return <aside hidden={!visible} className="panel ai-panel" aria-label="AI 剪辑助手">
  <header className="ai-head"><Sparkles size={16}/><h2>剪辑助手</h2>
   {tab==='chat'&&!permissions&&chat.turns.length>0&&<button className="ai-icon" aria-label="新对话" title="新对话，清除当前聊天上下文" disabled={!!busy} onClick={newChat}><MessageSquarePlus/></button>}
   <button className="ai-permission-open" aria-label="对话权限" aria-pressed={permissions} disabled={!!busy}
    onClick={()=>{ask(undefined);setLibrary(false);setPermissions(!permissions)}} title="对话权限"><ShieldCheck size={14}/><span>权限</span></button>
   <button className="ai-source" disabled={!!busy} onClick={()=>pick('settings')} title="切换对话处理方式">
    {access?<Globe size={12}/>:<Monitor size={12}/>}{labels[route]}<ChevronRight size={12}/></button>
   <button className="ai-icon" aria-label="收起助手" onClick={()=>show(false)}><X/></button>
  </header>
  <nav className="ai-tabs">{tabs.map(([id,Icon,name])=><button key={id} aria-pressed={!permissions&&!library&&tab===id} disabled={!!busy} onClick={()=>pick(id)}><Icon/>{name}{id==='chat'&&pending.length>0&&<i>{pending.length}</i>}</button>)}</nav>
  {permissions?<ChatPermissions preferences={preferences} close={()=>setPermissions(false)}/>:
   library?<SkillLibrary mode={skill} offline={route==='rules'} hasDraft={!!input} choose={chooseSkill} close={startChat} connect={()=>pick('settings')}/>:<>
  <section className="ai-body" key={tab} ref={logRef} onScroll={event=>{
   const node=event.currentTarget
   if(tab==='chat')pinned.current=node.scrollHeight-node.scrollTop-node.clientHeight<65
  }}>
   {tab==='chat'&&chat.turns.length>0&&<ChatThread turns={chat.turns} showReceipt={!!showResult} reuse={s=>{
    if(!busy){type(s);ask(undefined);notify('');composer.current?.focus()}
   }}/>}
   {tab!=='settings'&&feedback}
   {tab==='chat'&&<>
    {pending.map(plan=><div className="ai-proposal" key={plan.id}>
     <div className="ai-row"><small>{plan.origin} · 待审阅</small><small>{formatTime(durationOf(plan.draft.project))}</small></div>
     <strong>{plan.title}</strong><p>{plan.details[0]}</p>
     <div className="ai-row end"><button className="ai-link" onClick={()=>retire(plan.id,'cancelled')}>放弃</button>
      {route!=='rules'&&plan.actions&&!plan.peer&&!plan.actions.some(a=>a.op==='assemble')&&<button className="ai-link" onClick={()=>{follow(plan);ask(undefined)}}>基于此提案调整</button>}
      <button className="btn" onClick={()=>showCandidate(plan.id)}>审阅提案<ChevronRight/></button>
     </div>
    </div>)}
    {!chat.turns.length&&!pending.length&&!showResult&&!question&&!busy&&<div className="ai-welcome">
     <div className="ai-glyph"><Sparkles size={19}/></div><h3>{e.duration?'想聊聊思路，还是直接剪？':'今天想做什么视频？'}</h3>
     <p>{route==='rules'?'本机可以分析剪辑节奏、检查成片和调整时间线。连接模型后也能自由问答。':'聊聊创意、脚本或任何问题，也可以让我动手剪。'}{prefs.reviewBeforeApply?'剪辑前可以先对比提案。':'改动随时可以撤销。'}</p>
     {!e.duration&&<button className="btn ai-wide" onClick={e.loadExample}>使用转场示例开始</button>}
    </div>}
    {!pending.length&&!chat.turns.length&&!question&&!busy&&<div className="ai-examples">{samples.map(s=><button key={s} onClick={()=>{type(s);notify('');composer.current?.focus()}}><span>{s}</span><ArrowUpRight size={14}/></button>)}</div>}
    {!chat.turns.length&&history.some(x=>x.result!=='pending_review')&&<details className="ai-history">
     <summary><History size={14}/> 本次编辑记录</summary>
     {history.filter(x=>x.result!=='pending_review').map(x=><div key={x.id}><b>{x.title}</b><small>{statuses[x.result]} · {x.origin}</small><p>{x.detail}</p></div>)}
    </details>}
   </>}
   {tab==='script'&&<Interview editor={e} onPropose={(d,t,l)=>candidate(d,t,l,true)}/>}
   {tab==='vision'&&<Vision editor={e} onPropose={candidate} policy={policy}/>}
   {tab==='flows'&&<Workflows editor={e} policy={policy} onPropose={candidate}/>}
   {visible&&tab==='settings'&&<Settings caps={caps} config={config} retention={ai.retention} setRetention={ai.setRetention}
    boundEndpoint={ai.boundEndpoint} markKeyUsed={ai.markKeyUsed} models={models} setModels={setModels} change={change}
    clearKey={ai.clearKey} refresh={refresh} test={()=>send(true)} chat={startChat} feedback={feedback} peer={peer} policy={policy} pending={!!busy||!!question}/>}
  </section>
  {tab==='chat'&&<div className="ai-bottom">
   {previous&&<button className="ai-row ai-link" onClick={()=>{follow(undefined);ask(undefined)}}>参考 · {previous.title.slice(0,22)} <X size={12}/></button>}
   {scope&&e.clip&&<div className="ai-target-lock" role="status">
    <span>已锁定{e.clip.kind==='text'?(e.clip.isCaption?'字幕':'文字'):e.clip.kind==='audio'?'音频':'片段'}：<strong>{(e.clip.kind==='text'?e.clip.text:e.clip.name).slice(0,20)}</strong> · {formatTime(e.clip.start,e.project.fps)}</span>
    <span className="ai-target-lock-actions">
     {e.clip.kind==='text'&&!e.locked&&<label className="ai-check" title="仅发送当前锁定这一条文字的正文，方便直接改文案或纠错"><input type="checkbox" disabled={!!busy} checked={shareSelectedText} onChange={ev=>{setShareSelectedText(ev.target.checked);ask(undefined)}}/>含本条原文</label>}
     <button type="button" className="ai-link" disabled={!!busy} aria-label="解除仅限此片段锁定" onClick={()=>{only(false);setShareSelectedText(false);ask(undefined)}}>解除<X size={12}/></button>
    </span>
   </div>}
   <div className="ai-row ai-context"><button className="ai-ask" aria-pressed={chatMode==='ask'} title={chatMode==='ask'?'已关闭编辑，点击恢复自动判断':'仅回答问题，不修改工程'} disabled={!!busy} onClick={()=>{ask(undefined);setChatMode(chatMode==='ask'?'auto':'ask')}}>只问</button><span>{e.project.width} × {e.project.height} · {formatTime(e.time)}</span>
    {e.clip&&<label className="ai-check"><input type="checkbox" disabled={!!busy} checked={scope} onChange={ev=>{
     const next=ev.target.checked
     only(next)
     if(next&&e.clip?.kind==='text'){lastLockedClip.current=e.clip.id;setShareSelectedText(true)}
     else setShareSelectedText(false)
     ask(undefined)
    }}/>仅选中片段</label>}
    {route!=='rules'&&<label className="ai-check"><input type="checkbox" disabled={!!busy} checked={share} onChange={ev=>{textAccess(ev.target.checked);ask(undefined)}}/>共享文稿</label>}
   </div>
   <div className="ai-compose">
    <textarea ref={composer} maxLength={3000} value={input} onChange={ev=>{type(ev.target.value);ask(undefined)}} readOnly={!!busy&&!chat.turns.at(-1)?.busy} rows={2} aria-label="输入剪辑要求"
     placeholder={chatMode==='ask'?'只回答问题，不修改工程…':'问问题，或告诉我怎么剪…'} onKeyDown={ev=>{
       if(ev.nativeEvent.isComposing||ev.shiftKey)return
       if(ev.key==='Enter'){ev.preventDefault();send()}
       if((ev.ctrlKey||ev.metaKey)&&ev.key.toLowerCase()==='z'&&!input&&showResult){
        ev.preventDefault();undoApplied()
       }
     }}/>
    <div className="ai-row ai-compose-tools"><button className="ai-link ai-current-model" disabled={!!busy} onClick={()=>pick('settings')} title={modelName?'对话模型 · '+modelName:'切换对话处理方式'}>
     <span>{modelName?'个人 API · '+modelName:route==='rules'?'本机规则':labels[route]}</span><ChevronRight size={12}/>
    </button>
     <button className="ai-link ai-skill-toggle" aria-label="剪辑技能" disabled={!!busy} data-pinned={!!chosen} data-off={skill==='off'}
      title={'剪辑技能 · '+(chosen?.title??(skill==='off'?'已关闭':'自动选择'))} onClick={()=>{ask(undefined);setLibrary(true)}}>
      <BookOpen size={13}/><span>{chosen?.title??(skill==='off'?'技能已关':'技能')}</span>
     </button>
     <button className="ai-link ai-quick-mode" disabled={!!busy} title="更改对话权限" onClick={()=>{ask(undefined);setPermissions(true)}}>{prefs.askBeforeSend&&route!=='rules'&&<span className="ai-before-send">发送前确认 · </span>}{chatMode==='ask'?'不改工程':mode}</button>
     {busy?<button className="ai-send" aria-label="取消生成" onClick={stopReply}><Square size={12}/></button>:<button className="ai-send" aria-label="生成剪辑提案" title={mode+' · Enter 发送'} disabled={!input.trim()||!!question} onClick={()=>send()}><ArrowUp size={16}/></button>}
    </div>
   </div>
   {access&&!prefs.askBeforeSend&&<small className="ai-disclosure">发送指令、时间线摘要和近期对话，可能计费。{prefs.autoRepair?'参数错误时最多重试一次。':''}</small>}
  </div>}
  </>}
  {visible&&enhance&&e.clip&&<EnhancementPanel editor={e} clip={e.clip} asset={e.assets.find(a=>a.id===e.clip?.assetId)!} close={()=>setEnhance(false)}/>}
  {visible&&current&&<Proposal editor={e} plan={current} close={()=>open(undefined)} accept={accept}/>}
 </aside>
}
