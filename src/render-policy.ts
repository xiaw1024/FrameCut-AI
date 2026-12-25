import { durationOf, type Project } from './model.ts'
import { bytesLabel } from './export-window.ts'

export type RenderCodec='avc'|'hevc'
export type RenderOptions={
  format:'mp4'|'webm';width:number;height:number;bitrate:number
  // MP4 only. Omitted means H.264, so existing requests stay unchanged.
  codec?:RenderCodec
  range?:{start:number;end:number}|null
}
export type RenderLimits={
  version:1;available:true;busy:boolean;maxUploadBytes:number;maxOutputBytes:number
  maxDuration:number;maxWidth:number;maxHeight:number;maxPixels:number;maxFps:number
  formats:RenderOptions['format'][]
  // Video codecs the server's browser can encode. Absent on older servers.
  codecs?:RenderCodec[]
}
export function isRenderLimits(value:unknown):value is RenderLimits{
  if(!value || typeof value!=='object') return false
  const r=value as RenderLimits
  return r.version===1 && r.available===true && typeof r.busy==='boolean'
    && [r.maxDuration,r.maxFps,r.maxHeight,r.maxWidth,r.maxPixels,r.maxUploadBytes,r.maxOutputBytes].every(v=>Number.isSafeInteger(v)&&v>0)
    && Array.isArray(r.formats) && r.formats.length>0 && r.formats.every(v=>v==='mp4'||v==='webm')
    && (r.codecs===undefined || Array.isArray(r.codecs) && r.codecs.every(v=>v==='avc'||v==='hevc'))
}

// Used both before requesting consent and inside the isolated renderer.
export function renderIssue(p:Project, options:RenderOptions, caps:RenderLimits, bytes:number) {
  const {width,height,bitrate,format,range}=options
  if(p.width<2 || p.height<2 || p.width>caps.maxWidth || p.height>caps.maxHeight || p.width*p.height>caps.maxPixels)
    return '原工程的画布尺寸超出服务限制，请在本机导出。'
  if(!caps.formats.includes(format)) return '服务器不支持此格式，请切换格式。'
  if(options.codec==='hevc' && (format!=='mp4' || !caps.codecs?.includes('hevc')))
    return '服务器未检测到可用的 H.265 硬件编码，请改用 H.264。'
  if(![width,height].every(v=>Number.isInteger(v)&&v>=2&&v%2===0) || width>caps.maxWidth || height>caps.maxHeight || width*height>caps.maxPixels)
    return '超出服务器分辨率限制，请降低分辨率。'
  if(!Number.isSafeInteger(bitrate)||bitrate<1e6||bitrate>32e6) return '服务器不支持此码率。'
  if(!Number.isFinite(p.fps)||p.fps<1||p.fps>caps.maxFps) return '服务器最高支持 '+caps.maxFps+' fps，请调整工程帧率。'
  if(bytes>caps.maxUploadBytes) return '超过单次上传上限 '+bytesLabel(caps.maxUploadBytes)+'。可减少素材或在本机导出。'
  const total=durationOf(p)
  if(range && (!Number.isFinite(range.start)||!Number.isFinite(range.end)||range.start<0||range.end>total+1e-6||range.end<=range.start))
    return '导出区间无效，请重新设置入点和出点。'
  const duration=range?range.end-range.start:total
  if(!duration || duration>caps.maxDuration+1e-6) return '服务器单次最多导出 '+caps.maxDuration+' 秒，请缩短区间。'
  if(duration*bitrate/8>caps.maxOutputBytes) return '预计成片超过服务器上限，请调低画质或缩短导出区间。'
  return ''
}
