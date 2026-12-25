import { Quality } from 'mediabunny'
import type { Draft } from './model.ts'
import { bytesLabel, exportWindow, outputSize, type ExportRange } from './export-window.ts'
import { cutoutReady } from './cutout-person.ts'
import { audioAvailable, audioBitrate, audioSampleRate, videoCodec, videoKind, type VideoKind } from './export-check-codecs.ts'
import { inspectInputs, selectedInputs } from './export-check-input.ts'

type Format = 'mp4'|'webm'
type Codec = 'avc'|'hevc'
export type CheckOptions = {
  width:number; height:number; bitrate:number; format:Format; codec?:Codec
  range?:ExportRange|null; direct:boolean; signal:AbortSignal
}
type Suggestion = {format?:Format;codec?:Codec;size?:number;direct?:boolean}
export type ExportCheck = {blocker?:string; warnings:string[]; suggestion?:Suggestion}
type AudioStatus = 'ok'|'fallback'|'unavailable'|'unknown'

// An API that hangs or throws unexpectedly is inconclusive. A user-initiated
// cancellation, in contrast, must reach the caller and retire stale results.
async function probe<T>(signal:AbortSignal, ms:number, work:(s:AbortSignal)=>Promise<T>) {
  signal.throwIfAborted()
  const local = new AbortController()
  const cancel = () => local.abort()
  signal.addEventListener('abort',cancel,{once:true})
  const timer = setTimeout(cancel,ms)
  try {
    const timeout = new Promise<undefined>(resolve => {
      local.signal.addEventListener('abort',()=>resolve(undefined),{once:true})
    })
    const result = await Promise.race([timeout,work(local.signal).catch(()=>undefined)])
    signal.throwIfAborted()
    return result
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort',cancel)
  }
}

let testedAac = false
async function checkAudio(mp4:boolean, signal:AbortSignal):Promise<AudioStatus> {
  const supported = await audioAvailable(mp4)
  if (!mp4) return supported ? 'ok' : 'unavailable'
  // An earlier export may already have registered the bundled AAC extension.
  // Do not mistake its support predicate for a native encoder.
  if (supported && typeof AudioEncoder !== 'undefined') {
    const native = await AudioEncoder.isConfigSupported({codec:'mp4a.40.2',sampleRate:audioSampleRate,
      numberOfChannels:2,bitrate:audioBitrate}).catch(()=>undefined)
    if (native?.supported) return 'ok'
  }
  signal.throwIfAborted()
  if (typeof Worker==='undefined' || typeof WebAssembly==='undefined') return supported ? 'unknown' : 'unavailable'
  if (testedAac) return 'fallback'
  const worker = new Worker(new URL('./export-check-aac.ts',import.meta.url),{type:'module'})
  try {
    // Some browsers restrict nested workers more than top-level workers.
    // A failed isolated probe alone must not lock out the main-thread export.
    const passed = await new Promise<boolean>(resolve => {
      signal.addEventListener('abort',()=>resolve(false),{once:true})
      worker.onerror = event => {event.preventDefault();resolve(false)}
      worker.onmessage = event => resolve(event.data===true)
      worker.postMessage(null)
    })
    if (passed) testedAac = true
    return passed ? 'fallback' : 'unknown'
  } finally { worker.terminate() }
}

function hasSimd() {
  // Minimal module returning i8x16.splat(0). No vision runtime or model fetch.
  if (typeof WebAssembly==='undefined') return false
  try {
    return WebAssembly.validate(Uint8Array.of(
      0,97,115,109,1,0,0,0,1,5,1,96,0,1,123,3,2,1,0,10,8,1,6,0,65,0,253,15,11,
    ))
  } catch { return undefined }
}

function canvasAvailable(width:number,height:number) {
  const canvas = document.createElement('canvas')
  try {
    canvas.width = width
    canvas.height = height
    return canvas.width===width && canvas.height===height && !!canvas.getContext('2d',{alpha:false})
  } finally { canvas.width = canvas.height = 0 }
}

/** Read-only local checks. Only the selected timeline window contributes
 * decode requirements, model requirements or estimated file size. */
export async function checkExport(draft:Draft, options:CheckOptions):Promise<ExportCheck> {
  const {signal,width,height,format,bitrate,direct} = options
  signal.throwIfAborted()
  const warnings:string[] = []
  const stop = (blocker:string):ExportCheck => ({blocker,warnings})
  let plan:ReturnType<typeof exportWindow>
  let needs:ReturnType<typeof selectedInputs>
  try {
    plan = exportWindow(draft,options.range)
    needs = selectedInputs(plan)
  } catch (err) {
    return stop(err instanceof Error ? err.message : '请检查导出区间和素材')
  }
  const {project,duration} = plan
  const fps = project.fps
  if (![width,height].every(n=>Number.isInteger(n) && n>0)) return stop('导出宽高必须为正整数')
  if (!Number.isFinite(fps) || fps<=0) return stop('请检查项目帧率')
  if (!Number.isInteger(bitrate) || bitrate<=0) return stop('请检查视频码率')
  if (typeof window==='undefined' || !window.isSecureContext) return stop('本地导出需要 HTTPS 或本机地址')
  if (project.clips.some(c=>c.cutout?.mode==='person') && !cutoutReady()) {
    if (hasSimd()===false) return stop('所选区间有人像抠像，当前浏览器不支持所需的 WebAssembly SIMD')
    warnings.push('人像抠像尚未初始化，导出时将加载并检查本地模型')
  }

  const inputs = await probe(signal,8000,s=>inspectInputs(needs,s))
  if (inputs?.blocker) return stop(inputs.blocker)
  if (!inputs) warnings.push('素材检查未完成，导出时将再次读取')
  else {
    warnings.push(...inputs.warnings.slice(0,2))
    if (inputs.warnings.length>2) warnings.push('另有 '+(inputs.warnings.length-2)+' 项素材检查未完成')
  }
  const sound = inputs?.audio ?? needs.some(item=>item.sound?.required)
  const checks = new Map<Format,Promise<AudioStatus>>()
  const audio = (kind:Format) => {
    if (!sound) return Promise.resolve<AudioStatus>('ok')
    let result = checks.get(kind)
    if (!result) {
      result = probe(signal,4000,s=>checkAudio(kind==='mp4',s)).then(v=>v??'unknown')
      checks.set(kind,result)
    }
    return result
  }
  const video = (kind:VideoKind,w:number,h:number,bps:number) => probe(signal,2500,async s=>{
    const codec = await videoCodec(kind,w,h,new Quality({bitrate:bps}),fps)
    s.throwIfAborted()
    return !!codec && canvasAvailable(w,h)
  })
  const kind = videoKind(format,options.codec)
  const [picture,soundtrack] = await Promise.all([video(kind,width,height,bitrate),audio(format)])
  signal.throwIfAborted()
  const audioName = format==='mp4' ? 'AAC' : 'Opus'
  if (picture===undefined) warnings.push('无法确认所选视频编码能力，可尝试直接导出')
  if (soundtrack==='fallback') warnings.push('将使用内置 AAC 软件编码，处理时间可能增加')
  if (soundtrack==='unknown') warnings.push('未能确认 '+audioName+' 编码能力，导出时将重试')
  const blocker = picture===false
    ? kind==='hevc' ? '当前设备没有可用的 H.265 硬件编码（'+width+' × '+height+' · '+fps+' fps），请改用 H.264'
    : '当前浏览器不支持 '+(format==='mp4'?'MP4':'WebM')+' 的 '+width+' × '+height+' · '+fps+' fps 视频编码或画布'
    : soundtrack==='unavailable' ? '当前浏览器无法编码 '+audioName+' 音频，请切换格式或静音相关轨道' : undefined

  const estimate = (bitrate + (sound ? audioBitrate : 0))*duration/8
  const picker = typeof (window as Window & {showSaveFilePicker?:unknown}).showSaveFilePicker==='function'
  const disk = direct && picker
  const suggestion:Suggestion = {}
  const mb = 1024**2
  if (direct && !picker) {
    warnings.push('当前环境无法直接选择写入位置，将使用普通下载')
    suggestion.direct = false
  }
  if (!disk && estimate >= 256*mb) {
    warnings.push('预计生成 '+bytesLabel(estimate)+'，普通下载需在内存中保存成片。'+
      (picker ? '建议直接保存到磁盘' : '建议缩短导出区间或降低码率'))
    if (picker) suggestion.direct = true
  }
  if (disk && estimate >= 256*mb) warnings.push('预计写入 '+bytesLabel(estimate)+'，请确认目标磁盘留有足够空间')
  const pixels = width*height
  const memory = (navigator as Navigator & {deviceMemory?:number}).deviceMemory
  const lowMemory = !!memory && (pixels*4*8 + (disk ? 0 : estimate*2)) > memory*1024*mb*.25
  const intensive = lowMemory || pixels*fps >= 3840*2160*50
  if (intensive) warnings.push(lowMemory ? '导出可能占用较多内存，建议降低分辨率或分段导出' :
    '高分辨率与高帧率组合对设备要求较高，降低分辨率可缩短导出时间')
  if (bitrate/(pixels*fps)<.025) warnings.push('当前码率相对分辨率和帧率偏低，运动画面可能出现色块')

  // Offer only a format/size whose actual codec pair passed. Keep the
  // chosen quality tier by using the dialog's proportional short-edge rate.
  // A blocked H.265 export falls back to H.264 first, then WebM.
  if (blocker || intensive) {
    const others:Record<VideoKind,VideoKind[]> = {hevc:['avc','webm'], avc:['webm'], webm:['avc']}
    const formatOf = (k:VideoKind):Format => k==='webm' ? 'webm' : 'mp4'
    const short = Math.min(width,height)
    const sizes = [2160,1440,1080,720,540].filter(n=>n<short)
    const candidates = blocker ? [short,...sizes] : sizes
    const deadline = performance.now()+3500
    outer: for (const size of candidates) {
      const dimensions = size===short ? {width,height} : outputSize(project.width,project.height,size)
      for (const next of blocker ? [kind,...others[kind]] : [kind]) {
        if (performance.now()>deadline) break outer
        if (next===kind && size===short) continue
        const support = await audio(formatOf(next))
        if (support!=='ok' && support!=='fallback') continue
        if (!await video(next,dimensions.width,dimensions.height,Math.max(1,Math.round(bitrate*size/short)))) continue
        if (formatOf(next)!==format) suggestion.format = formatOf(next)
        if (next!==kind && next!=='webm') suggestion.codec = next
        if (size!==short) suggestion.size = size
        break outer
      }
    }
  }
  signal.throwIfAborted()
  if (blocker && !suggestion.format && !suggestion.codec && !suggestion.size) return stop(blocker)
  return {warnings,...(blocker && {blocker}),...(Object.keys(suggestion).length && {suggestion})}
}
