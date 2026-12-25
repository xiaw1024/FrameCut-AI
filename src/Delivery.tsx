import { useEffect, useMemo, useState } from 'react'
import { AlertTriangle, CheckCircle2, Laptop, LoaderCircle, RefreshCw, Server } from 'lucide-react'
import { type ExportCheck } from './export-check'
import { bytesLabel } from './export-window'
import type { Draft } from './model'
import { advertised, useRenderServer } from './render-client'
import type { Upload } from './render-package'
import { renderIssue, type RenderOptions } from './render-policy'

type Params = RenderOptions & {direct:boolean}
type Result={params:Params;check:ExportCheck;upload?:Upload}
export function useDelivery(draft:Draft,params:Params,active:boolean,initialRemote=false) {
  const {server,refresh}=useRenderServer()
  const [remote,setRemote]=useState(initialRemote && advertised)
  const [approved,approve]=useState<Upload>()
  const [attempt,retry]=useState(0)
  const [result,setResult]=useState<Result>()
  const {width,height,bitrate,format,codec,range,direct}=params
  const config=useMemo(()=>({width,height,bitrate,format,codec,range,direct}),
    [width,height,bitrate,format,codec,range?.start,range?.end,direct,draft,attempt,remote])
  useEffect(()=>{
    if(!active) return
    const controller=new AbortController()
    const {signal}=controller
    async function inspect(){
      try {
        if(remote){
          const {renderPackage}=await import('./render-package')
          signal.throwIfAborted()
          const upload=await renderPackage(draft,config.range)
          if(!signal.aborted) setResult({params:config,upload,check:{warnings:[]}})
        }else{
          const {checkExport}=await import('./export-check')
          signal.throwIfAborted()
          const check=await checkExport(draft,{...config,signal})
          if(!signal.aborted) setResult({params:config,check})
        }
      } catch(err){
        if(signal.aborted) return
        const blocker=remote?(err instanceof Error?err.message:'无法准备导出素材'):undefined
        setResult({params:config,check:{blocker,warnings:['本机检查未完成，导出时将重试。']}})
      }
    }
    const timer=window.setTimeout(inspect,100)
    return ()=>{ clearTimeout(timer);controller.abort() }
  },[config,draft,remote,active])
  const current=result?.params===config ? result : undefined
  const {upload,check}=current??{}
  const caps=server.caps
  const blocker=check?.blocker || (remote && (!caps || caps.busy ? server.detail :
    upload ? renderIssue(upload.project,config,caps,upload.body.size) : ''))
  const consent=!!upload && approved===upload
  const allowed=!!current && !blocker && (!remote || consent)
  return {remote,setRemote,server,check,upload,blocker,allowed,approve,consent,
    refresh:()=>{refresh();retry(n=>n+1)}}
}

export function Delivery({state,apply,choose}:{
  state:ReturnType<typeof useDelivery>
  apply:(suggestion:NonNullable<ExportCheck['suggestion']>)=>void
  choose:(remote:boolean)=>void
}){
  const {remote,server,check,upload,blocker,refresh,approve,consent}=state
  const suggestion=check?.suggestion
  const label=[suggestion?.format?.toUpperCase(),suggestion?.codec && (suggestion.codec==='hevc'?'H.265':'H.264'),
    suggestion?.size && suggestion.size+'p',suggestion?.direct?'直接写入磁盘':''].filter(Boolean).join(' · ')
  return <div className="ex-delivery">
    {advertised && <div className="ex-route" role="group" aria-label="导出方式">
      <button aria-pressed={!remote} onClick={()=>choose(false)}><Laptop/>本机导出</button>
      <button aria-pressed={remote} onClick={()=>choose(true)} disabled={!server.caps && !remote}><Server/>服务器导出</button>
    </div>}
    <div className="ex-verdict" role="status" data-blocked={!!blocker}>
      {!check && !blocker ? <><LoaderCircle className="ex-spinner"/>{remote?'正在核对传输范围':'正在检查素材和本机编码能力'}</> :
        blocker ? <><AlertTriangle/><span>{blocker}</span></> :
        remote ? <><Server/>本站渲染 · {location.host}</> :
        <><CheckCircle2/>{check?.warnings.length?'本机检查完成，请留意以下提示':'本机可导出当前设置'}</>}
      <button onClick={refresh} aria-label="重新检查导出" data-tip="重新检查"><RefreshCw/></button>
    </div>
    {!remote && <div className="ex-advice">
      {check?.warnings.map((warning,i)=><p key={i}>{warning}</p>)}
      {suggestion && label && <button className="btn" onClick={()=>apply(suggestion)}>使用建议设置 · {label}</button>}
      {advertised && (!server.caps || server.caps.busy) && <p>{server.detail}</p>}
      {blocker && !advertised && <p>本站未启用服务器导出。可下载工程，换用支持该格式的设备继续剪辑。</p>}
      {blocker && server.status==='ok' && <p>可尝试服务器导出。选择后会先列出上传内容。</p>}
    </div>}
    {remote && upload && <>
      <details className="ex-transfer">
        <summary>本次传输 · {upload.originals.length} 个源文件 · {bytesLabel(upload.body.size)}</summary>
        <ul>{upload.originals.map(a=><li key={a.id}><span>{a.name}</span><small>{bytesLabel(a.file.size)}</small></li>)}
          <li>剪辑参数和本区间可见的文字</li></ul>
      </details>
      <p className="ex-disclosure">仅上传本次导出用到的完整文件和剪辑数据。原文件包含裁掉的部分、内嵌音轨和元数据。服务结束后清理临时文件，字体和画面效果可能因服务器环境而异。</p>
      {!blocker && <label className="ex-approval"><input type="checkbox" checked={consent}
        onChange={ev=>approve(ev.target.checked?upload:undefined)}/>同意本次上传并在本站服务器处理</label>}
    </>}
  </div>
}
