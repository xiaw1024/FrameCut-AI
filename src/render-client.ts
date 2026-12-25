import { useEffect, useState } from 'react'
import { isRenderLimits, renderIssue, type RenderLimits, type RenderOptions } from './render-policy'
import { bytesLabel } from './export-window'
import type { Upload } from './render-package'

// A static build makes no endpoint probes. Only a same-origin deployment
// explicitly advertising the renderer can receive a per-export upload.
export const advertised=document.querySelector('meta[name="frame-render"]')?.getAttribute('content')==='enabled'
const endpoint = new URL('./api/render/v1/',location.href)
type Connection={status:'ok'|'unknown'|'unsupported'|'limited';detail:string;advice?:string;caps?:RenderLimits}
const disabled:Connection={status:'unsupported',detail:'本站未启用服务器导出。本机导出无需上传素材。',advice:'可下载工程并在另一台设备继续编辑。'}
const detecting:Connection={status:'unknown',detail:'正在检查本站渲染服务…'}
const privacy='仅在你逐次确认后上传本次导出涉及的原文件和剪辑数据。'
async function checkServer(signal:AbortSignal){
  if (!advertised) throw new Error('本站未启用渲染服务。')
  if (!window.isSecureContext || !['http:','https:'].includes(location.protocol))
    throw new Error('请使用 HTTPS 或本机地址访问，当前页面不允许上传。')
  signal.throwIfAborted()
  const controller=new AbortController()
  const abort=()=>controller.abort()
  const timer=window.setTimeout(abort,4500)
  signal.addEventListener('abort',abort,{once:true})
  try {
    const response=await fetch(new URL('capabilities',endpoint),{
      mode:'same-origin',redirect:'error',cache:'no-store',signal:controller.signal,headers:{Accept:'application/json'},
    })
    if(!response.ok) throw new Error('unavailable')
    const caps:unknown=await response.json()
    if(!isRenderLimits(caps)) throw new Error('version')
    return caps
  } catch {throw new Error('暂时无法连接本站渲染服务，请重试或在本机导出。')}
  finally {window.clearTimeout(timer); signal.removeEventListener('abort',abort)}
}
export function useRenderServer(){
  const [cycle,setCycle]=useState(0)
  const [server,setServer]=useState<Connection>(advertised?detecting:disabled)
  useEffect(()=>{
    if(!advertised) return
    const controller=new AbortController()
    setServer(detecting)
    checkServer(controller.signal).then(caps=>{
      if(controller.signal.aborted) return
      setServer({caps,status:caps.busy?'limited':'ok',detail:caps.busy?'服务器正在渲染其他任务，请稍后刷新。':
        '本站支持 '+caps.formats.map(f=>f.toUpperCase()).join(' / ')+(caps.codecs?.includes('hevc')?'（含 H.265）':'')+
        ' 导出，每次最多上传 '+bytesLabel(caps.maxUploadBytes)+'、导出 '+Math.round(caps.maxDuration/60)+' 分钟。',advice:privacy})
    },err=>{
      if(!controller.signal.aborted) setServer({status:'limited',detail:err.message})
    })
    return ()=>controller.abort()
  },[cycle])
  return {server,refresh:()=>setCycle(n=>n+1)}
}

export async function requestRender(upload:Upload,options:RenderOptions,signal:AbortSignal,
  report:(phase:string,value?:number)=>void,handle?:FileSystemFileHandle) {
  report('确认服务器可用')
  const caps=await checkServer(signal)
  signal.throwIfAborted()
  const issue=renderIssue(upload.project,options,caps,upload.body.size)
  if(issue || caps.busy) throw new Error(issue || '服务器正在渲染其他任务，请稍后重试。')
  report('正在上传并等待渲染')
  const response=await fetch(new URL('export',endpoint),{
    method:'POST',body:upload.body,mode:'same-origin',redirect:'error',cache:'no-store',signal,
    headers:{'Content-Type':'application/octet-stream','X-Render-Version':'1',
      'X-Render-Options':encodeURIComponent(JSON.stringify(options))},
  })
  if(!response.ok){
    const reply=await response.json().catch(()=>null)
    throw new Error(typeof reply?.error==='string'?reply.error.slice(0,200):'服务器无法完成导出，请重试或使用本机导出。')
  }
  const mime='video/'+options.format
  if(!response.body || response.headers.get('Content-Type')?.split(';')[0]!==mime) throw new Error('服务器未返回视频文件。')
  const total=Number(response.headers.get('Content-Length'))
  if(total>caps.maxOutputBytes) throw new Error('返回的文件超出服务器限制。')
  const reader=response.body.getReader()
  // Fold received bytes into Blob parts every 64 MiB. Chrome can then keep a
  // multi-GB result in its blob store instead of the page's JS heap.
  const parts:Blob[]=[]
  let pending:Uint8Array<ArrayBuffer>[]=[],pendingSize=0
  const fold=()=>{
    if(!pending.length) return
    parts.push(new Blob(pending))
    pending=[];pendingSize=0
  }
  let size=0, lastUpdate=0
  const file=await handle?.createWritable()
  try {
    while(true){
      const {value,done}=await reader.read()
      if(done) break
      signal.throwIfAborted()
      size+=value.byteLength
      if(size>caps.maxOutputBytes) throw new Error('返回的文件超出服务器限制。')
      if(file) await file.write(value)
      else{
        pending.push(value)
        pendingSize+=value.byteLength
        if(pendingSize>=64*1024**2) fold()
      }
      if(performance.now()-lastUpdate>80){
        report('正在接收成片',total?Math.min(.99,size/total):undefined)
        lastUpdate=performance.now()
      }
    }
    signal.throwIfAborted()
    if(!size || (total>0 && size!==total)) throw new Error('接收的成片不完整，请重新导出。')
    if(file) await file.close()
    fold()
    return {size,blob:file?undefined:new Blob(parts,{type:mime})}
  } catch(err) {
    await reader.cancel().catch(()=>{})
    await file?.abort().catch(()=>{})
    throw err
  }
}
