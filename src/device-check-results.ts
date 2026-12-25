export type DeviceId = 'secure'|'canvas'|'h264'|'vp9'|'wasm'|'simd'|'webgl2'|'worker'|
  'portrait'|'captions'|'audio'|'storage'|'disk'|'memory'
export type DeviceStatus = 'ok'|'limited'|'unsupported'|'unknown'
export type DeviceItem = {
  id:DeviceId; name:string; status:DeviceStatus; detail:string; advice:string; where:'browser'|'device'
  encoder?:boolean; decoder?:boolean
}

type Codec = {encoder?:boolean;decoder?:boolean}
export type Observations = {
  secure?:boolean; canvas?:boolean; pixels?:boolean; h264?:Codec; vp9?:Codec
  wasm?:boolean; simd?:boolean; webgl2?:boolean; worker?:boolean; workerWasm?:boolean
  storage?:boolean; usage?:number; quota?:number; memory?:number; threads?:number
  audioBuffer?:boolean; workerBlob?:boolean; offlineAudio?:boolean; aac?:boolean; opus?:boolean
}

const size = (n:number) => {
  const units = ['B','KiB','MiB','GiB','TiB']
  let i = 0
  while (n>=1024 && i<units.length-1) { n/=1024; i++ }
  return +n.toFixed(1)+' '+units[i]
}

function codecItem(id:'h264'|'vp9', result:Codec = {}, alternate?:Codec):DeviceItem {
  const {encoder,decoder} = result
  const name = id==='h264' ? 'MP4 · H.264' : 'WebM · VP9'
  const hint = alternate?.encoder ? (id==='h264' ? '可尝试 WebM。' : '可尝试 MP4。') :
    id==='vp9' ? '导出 WebM 时还会尝试 VP8。' : '尝试较低分辨率或更换浏览器。'
  const status: DeviceStatus = encoder===false ? decoder===false?'unsupported':'limited' :
    encoder===true ? decoder===false?'limited':'ok' : 'unknown'
  const state = (v?:boolean) => v===true?'支持':v===false?'不支持':'未确认'
  return {id,name,where:'device',status,encoder,decoder,
    detail:encoder && decoder ? '支持编码和解码。' : '编码'+state(encoder)+' · 解码'+state(decoder),
    advice:encoder===false ? hint : decoder===false ? '转码源视频后再尝试导出。' : ''}
}

function diskItem({usage,quota}:Observations):DeviceItem {
  const base = {id:'disk',name:'站点存储配额',where:'browser'} as const
  if (usage==null || quota==null || !Number.isFinite(usage) || !Number.isFinite(quota) || usage<0 || quota<0)
    return {...base,status:'unknown',detail:'浏览器未提供完整配额估算。',advice:''}
  const left = Math.max(0,quota-usage)
  return {...base,status:left ? 'ok':'limited',
    detail:'约余 '+size(left)+' · 已用 '+size(usage)+' / '+size(quota),
    advice:left ? '' : '保存工程备份后再管理站点空间。'}
}

function memoryItem({memory,threads}:Observations):DeviceItem {
  const reported = memory!=null && Number.isFinite(memory) && memory>0
  const cpu = threads && Number.isInteger(threads) && threads>0 ? ' · '+threads+' 个逻辑线程' : ''
  return {id:'memory',name:'设备内存',where:'device',status:reported?'ok':'unknown',advice:'',
    detail:(reported ? '浏览器估计约 '+memory+' GiB' : '浏览器未提供内存估值')+cpu}
}

// Each result describes the precise test performed. Unknown means no reliable
// signal, never a reason for disabling an action.
export function deviceItems(o:Observations):DeviceItem[] {
  const items:DeviceItem[] = []
  function add(id:DeviceId,name:string,status:DeviceStatus,detail:string,advice='') {
    items.push({id,name,status,detail,advice,where:['audio','captions','portrait'].includes(id)?'device':'browser'})
  }
  function simple(id:DeviceId,name:string,ok:boolean|undefined,pass:string,fail:string,advice:string) {
    if (ok===undefined) add(id,name,'unknown','暂时无法确认。')
    else add(id,name,ok?'ok':'unsupported',ok?pass:fail,ok?'':advice)
  }
  simple('secure','安全上下文',o.secure,'页面处于安全上下文。','部分编解码接口受到限制。','使用 HTTPS 或本机地址打开。')
  if (o.canvas && o.pixels===false) add('canvas','Canvas 2D','limited','可以绘制，像素回读受限。','检查浏览器的画布隐私设置。')
  else simple('canvas','Canvas 2D',o.canvas && o.pixels,'已完成绘制和像素回读。','无法创建二维画布。','请换用支持 Canvas 的浏览器。')
  items.push(codecItem('h264',o.h264,o.vp9),codecItem('vp9',o.vp9,o.h264))
  simple('wasm','WebAssembly',o.wasm,'已实例化测试模块。','无法运行 WebAssembly 模块。','检查浏览器和站点的脚本限制。')
  simple('simd','WebAssembly SIMD',o.simd,'向量指令测试通过。','当前环境不能运行 SIMD 模块。','升级浏览器后重试人像抠像。')
  if (o.webgl2===false) add('webgl2','WebGL 2','limited','图形上下文不可用，部分滤镜和特效使用兼容渲染。','检查图形加速设置。')
  else simple('webgl2','WebGL 2',o.webgl2,'已绘制并读取测试像素。','','')
  simple('worker','后台线程',o.worker,'模块 Worker 通信正常。','无法运行模块 Worker。','检查浏览器及站点的 Worker 权限。')
  simple('storage','本地草稿 · IndexedDB',o.storage,'独立临时库的写入和读回通过。','当前无法可靠读写本地草稿。','请及时下载工程备份并检查站点存储权限。')

  const image = [o.canvas,o.pixels,o.wasm,o.simd]
  if (image.includes(false)) add('portrait','人像抠像','unsupported','需要 Canvas 像素读写和 WebAssembly SIMD。','纯色背景可尝试色度抠像。')
  else if (image.includes(undefined) || o.webgl2===undefined) add('portrait','人像抠像','unknown','部分画布或推理能力尚未确认。')
  else if (!o.webgl2) add('portrait','人像抠像','limited','即使使用 CPU，模型也可能需要 WebGL 2。','可先在单帧上尝试。')
  else add('portrait','人像抠像','ok','图形与 SIMD 条件具备，可尝试 GPU 或 CPU 推理。')

  const voice = [o.wasm,o.worker,o.workerWasm,o.storage]
  const decoding = o.aac===true || o.opus===true
  if (voice.includes(false)) add('captions','普通话字幕','unsupported',
    o.worker===false ? '无法启动识别线程。' : o.storage===false ? '无法使用本地模型缓存。' : '识别线程无法运行 WebAssembly。',
    '可导入 SRT 字幕或手动添加。')
  else if (voice.includes(undefined)) add('captions','普通话字幕','unknown','尚未确认模型缓存或线程运行条件。')
  else if (decoding) add('captions','普通话字幕','ok','本地识别条件具备，支持分段读取音频。')
  else if (o.offlineAudio) add('captions','普通话字幕','limited','可以尝试 Web Audio 兼容解码。','优先使用不超过 5 分钟且不超过 32 MiB 的素材。')
  else if (o.aac===false && o.opus===false) add('captions','普通话字幕','limited','常用压缩音频解码受限。','可尝试 PCM WAV。')
  else add('captions','普通话字幕','unknown','未确认音轨解码能力。')

  const audio = [o.worker,o.workerBlob,o.audioBuffer]
  if (audio.includes(false)) add('audio','音频增强','unsupported',
    o.worker===false ? '无法启动音频处理线程。' : o.audioBuffer===false ? '无法创建音频缓冲区。' : '后台文件读写不可用。',
    '检查浏览器的音频和 Worker 支持。')
  else if (audio.includes(undefined)) add('audio','音频增强','unknown','未确认音频缓冲区或处理线程。')
  else if (decoding) add('audio','音频增强','ok','双声道缓冲和后台处理可用，支持 '+[o.aac&&'AAC',o.opus&&'Opus'].filter(Boolean).join('、')+' 解码。')
  else if (o.aac===false && o.opus===false) add('audio','音频增强','limited','常用压缩音频解码受限。','可先转换为 PCM WAV。')
  else add('audio','音频增强','unknown','未确认压缩音轨解码能力。')
  items.push(diskItem(o),memoryItem(o))
  return items
}
