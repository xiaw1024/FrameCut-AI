import {useState} from 'react'
import {Check,ShieldCheck} from 'lucide-react'

const key='frame-assistant-permissions-v1'
const defaults={askBeforeSend:false,reviewBeforeApply:false,localShortcuts:false,autoRepair:true,showThinking:false}
export type ChatPreferences=typeof defaults

// Save editing preferences only. Never persist model credentials, prompt
// content, transcript grants or external agent authorizations here.
function read():ChatPreferences{
 try{
  const value=JSON.parse(localStorage.getItem(key)??'null')
  if(value&&['askBeforeSend','reviewBeforeApply','localShortcuts'].every(k=>typeof value[k]==='boolean'))
   return {askBeforeSend:value.askBeforeSend,reviewBeforeApply:value.reviewBeforeApply,localShortcuts:value.localShortcuts,
    autoRepair:typeof value.autoRepair==='boolean'?value.autoRepair:defaults.autoRepair,
    showThinking:typeof value.showThinking==='boolean'?value.showThinking:defaults.showThinking}
 }catch{ /* private browsing may disable persistent storage */ }
 return defaults
}
export function useChatPreferences(){
 const [value,update]=useState(read)
 const [saved,record]=useState(true)
 function set(patch:Partial<ChatPreferences>){
  const next={...value,...patch}
  update(next)
  try{localStorage.setItem(key,JSON.stringify(next));record(true)}
  catch{record(false)}
 }
 return {value,set,saved}
}
type Prefs=ReturnType<typeof useChatPreferences>
export function ChatPermissions({preferences,close}:{preferences:Prefs;close:()=>void}){
 const {value:p,set,saved}=preferences
 return <section className="ai-body ai-permissions" aria-label="对话权限设置">
  <div className="ai-row"><h3><ShieldCheck size={15}/> 对话权限</h3>
   <button className="btn" onClick={close}>完成</button></div>
  <div className="ai-setting">
   <h3>调用模型</h3>
   <div className="ai-segments" role="group" aria-label="调用模型">
    <button aria-pressed={!p.askBeforeSend} onClick={()=>set({askBeforeSend:false})}>直接发送</button>
    <button aria-pressed={p.askBeforeSend} onClick={()=>set({askBeforeSend:true})}>发送前确认</button>
   </div>
   <p>{p.askBeforeSend?'每次调用前核对目标和请求内容，确认后再发送。':'点击发送、按 Enter 或测试连接时直接调用所选服务，可能产生费用。'}</p>
  </div>
  <div className="ai-setting">
   <h3>应用剪辑</h3>
   <div className="ai-segments" role="group" aria-label="应用剪辑">
    <button aria-pressed={!p.reviewBeforeApply} onClick={()=>set({reviewBeforeApply:false})}>直接应用</button>
    <button aria-pressed={p.reviewBeforeApply} onClick={()=>set({reviewBeforeApply:true})}>先看提案</button>
   </div>
   <p>{p.reviewBeforeApply?'打开对比预览，由你选择应用、另存或放弃。':'对话中的可撤销编辑直接写入当前工程。每轮都能单独撤销。'}</p>
  </div>
  <div className="ai-setting">
   <h3>连接模型后的处理方式</h3>
   <div className="ai-segments" role="group" aria-label="处理方式">
    <button aria-pressed={!p.localShortcuts} onClick={()=>set({localShortcuts:false})}>仅用 Agent</button>
    <button aria-pressed={p.localShortcuts} onClick={()=>set({localShortcuts:true})}>本机快捷优先</button>
   </div>
   <p>{p.localShortcuts?'能识别的常用调整在本机完成，其他请求交给所选模型。':'所有对话和剪辑指令都交给所选模型理解，工作台负责校验和执行。'}</p>
   <label className="ai-check"><input type="checkbox" checked={p.autoRepair} onChange={ev=>set({autoRepair:ev.target.checked})}/>允许 Agent 修正参数一次</label>
   <p>工具参数有误时，将校验结果反馈给同一个模型，最多额外调用一次，可能计费。开启「发送前确认」时仍会先询问。</p>
   <label className="ai-check"><input type="checkbox" checked={p.showThinking} onChange={ev=>set({showThinking:ev.target.checked})}/>在对话中展示模型思考过程</label>
   <p>开启后，支持思考流的模型会在对话中实时展开思考内容（不含敏感密钥）。</p>
  </div>
  <div className="ai-rule"/>
  <p>发送内容包括指令、时间线摘要和同一连接的最近对话（最多 6 轮）。点「新对话」可清除聊天上下文。文稿需另行勾选，原片不会随对话发送。文稿组接、外部 MCP 提案、原片上传和送审仍需单独确认。</p>
  <small className="ai-setting-status"><Check size={13}/>{saved?'设置自动保存在此浏览器':'浏览器存储不可用，本次会话有效'}</small>
 </section>
}
