import {useEffect, useRef, useState, useSyncExternalStore} from 'react'
import {disconnectNative,getNativeState,pairNative,subscribeNative} from './native-connector'

export default function NativePanel({onChange}:{onChange?:()=>void}) {
  const {connected,pairing,message,code,trusted} = useSyncExternalStore(subscribeNative,getNativeState)
  const before=useRef(connected)
  const [id,setId]=useState('')
  useEffect(()=>{
    if (before.current!==connected) {before.current=connected;onChange?.()}
  },[connected,onChange])
  if (location.protocol!=='https:') return null
  return <details open={connected||pairing||!!message} style={{marginBlock:8}}>
    <summary style={{cursor:'pointer'}}>Chrome 本机连接器 · {connected?'已连接':pairing?'等待配对':'未连接'}</summary>
    <p className="subtle">仅连接批准的本站标签页。首次使用请按部署文档安装帧序扩展与本机宿主。</p>
    {!connected && !pairing && <input style={{width:'100%',marginBottom:8}} value={id} autoComplete="off"
      aria-label="Chrome 扩展 ID" placeholder="请输入帧序扩展 ID" onChange={e=>setId(e.target.value.trim())}/>}
    {code && <strong style={{letterSpacing:4,fontSize:20}}>{code}</strong>}
    {message && <p className="subtle" role="status">{message}</p>}
    {connected&&<p className="subtle">{trusted?'本页已信任一个对话模型。打开工具栏的帧序扩展可查看或撤销。':
      '在工具栏的帧序扩展批准发送时，可选择在本次配对内信任该模型。'}获取模型列表和 MCP 配对仍需单独确认。</p>}
    <button type="button" className="btn" onClick={()=>connected||pairing?disconnectNative():pairNative(id)}>
      {connected?'断开扩展':pairing?'取消配对':'连接本机扩展'}</button>
  </details>
}

export function NativeReviewHint() {
  const {review}=useSyncExternalStore(subscribeNative,getNativeState)
  return review?<p className="device-note issue" role="alert">请在工具栏打开帧序扩展，核对本次请求和授权范围，选择允许或拒绝。</p>:null
}
