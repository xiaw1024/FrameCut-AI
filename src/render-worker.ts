import { unpackDraft } from './storage'
import { exportToSink } from './export'
import { isRenderLimits, renderIssue, type RenderLimits, type RenderOptions } from './render-policy'

// This entry has no editor, project catalogue, application user or save hooks.
// A host creates a fresh page and an isolated browser context for each request.
declare global {
  interface Window {
    readRenderInput?:()=>Promise<File>
    writeRenderOutput?:(chunk:Uint8Array,position:number)=>Promise<void>
    runRender?:(options:RenderOptions,limits:RenderLimits)=>Promise<RenderOptions['format']>
  }
}
window.runRender=async (options,limits)=>{
  const write=window.writeRenderOutput
  if (!window.readRenderInput || !write || !isRenderLimits(limits)) throw new Error('渲染环境未准备好')
  // A disk-backed file: unpacking slices it and media are decoded on demand,
  // so the upload size does not determine this page's memory use.
  const input=await window.readRenderInput()
  if(!(input instanceof File) || input.size>limits.maxUploadBytes) throw new Error('工程包超出限制')
  const draft=await unpackDraft(input)
  try {
    const issue=renderIssue(draft.project,options,limits,input.size)
    if(issue) throw new Error(issue)
    // Stream each muxer chunk to the host's output file. A long programme
    // never has to fit in this page's memory or in one ArrayBuffer.
    await exportToSink(draft,{...options,signal:new AbortController().signal,onProgress:()=>{}},async chunk=>{
      if(chunk.position+chunk.data.byteLength>limits.maxOutputBytes) throw new Error('导出文件超出服务上限')
      await write(chunk.data,chunk.position)
    })
    return options.format
  } finally {
    draft.assets.forEach(a=>URL.revokeObjectURL(a.url))
  }
}
