import { useEffect, useMemo, useRef, useState } from 'react'
import { AlertCircle, CheckCircle2, ClipboardCheck, Download, Film, HardDrive, LoaderCircle, MapPin, Server } from 'lucide-react'
import { checks, type Issue } from './ai-checks'
import { Delivery, useDelivery } from './Delivery'
import { requestRender } from './render-client'
import { formatTime, type Draft } from './model'
import { bytesLabel, outputSize, sourceResolution } from './export-window'
import type { ExportOptions } from './export'
import type { VideoKind } from './export-check-codecs'
import { Dialog } from './ui'
import { download, errorText, type Editor } from './useEditor'
import './export-dialog.css'

type Picker = (options: {
  suggestedName: string
  types: { description: string; accept: Record<string, string[]> }[]
}) => Promise<FileSystemFileHandle>
type VideoFile = { name: string; size: number; blob?: Blob }
type Progress = { value: number; elapsed: number; serverPhase?:string }
const rates = [[4, '精简'], [8, '标准'], [16, '高清']] as const
// Short edges. 1440 (2K) matches the render server's 2560 × 1440 pixel limit.
const sizes = [1440, 1080, 720, 540]
const codecNames: Record<VideoKind, string> = { avc: 'H.264', hevc: 'H.265', webm: 'VP9 / VP8' }
const pickFile = (window as Window & { showSaveFilePicker?: Picker }).showSaveFilePicker?.bind(window)

// Chrome encodes H.265 only with a hardware encoder. Probe the exact output
// so the option is offered only where an export can actually succeed.
async function localHevc(width: number, height: number, bitrate: number, fps: number) {
  const [{ videoCodec }, { Quality }] = await Promise.all([import('./export-check-codecs'), import('mediabunny')])
  return !!await videoCodec('hevc', width, height, new Quality({ bitrate }), fps)
}

function exportError(error: unknown, toDisk: boolean) {
  const name = error instanceof Error ? error.name : ''
  if (name === 'NotAllowedError' || name === 'SecurityError') return '无权写入此位置。请更换保存位置，或取消勾选“直接保存到磁盘”。'
  if (name === 'QuotaExceededError') return '可用空间不足，请清理存储空间或更换磁盘。'
  if (name === 'NotReadableError' || name === 'NotFoundError') return '无法读取素材，请检查原文件是否仍在，再重新导入。'
  if (name === 'RangeError') return '可用内存不足，请降低分辨率、缩短导出区间或直接保存到磁盘。'
  const details = errorText(error)
  if (/[\u4e00-\u9fff]/.test(details)) return details
  if (toDisk && /write|writable|disk/i.test(details)) return '写入失败，请检查磁盘空间及文件权限，或改用普通下载。'
  return '编码失败，请尝试降低分辨率或切换格式。' + (details ? ' ' + details : '')
}

function Thumbnail({draft, start, duration, active}: {draft: Draft; start: number; duration: number; active: boolean}) {
  const { project } = draft
  const canvas = useRef<HTMLCanvasElement>(null)
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  // Pick a representative frame near the beginning, avoiding a title's initial black fade.
  const frames = Math.max(0, Math.ceil(duration * project.fps - 1e-7) - 1)
  const time = start + Math.floor(Math.min(frames / 2, project.fps)) / project.fps
  const scale = 640 / Math.max(project.width, project.height)
  useEffect(() => {
    if (!duration || !active) return
    const abort = new AbortController()
    setStatus('loading')
    import('./export').then(async ({ exportPreview }) => {
      if (abort.signal.aborted || !canvas.current) return
      await exportPreview(draft, time, canvas.current, abort.signal)
      if (!abort.signal.aborted) setStatus('ready')
    }).catch(() => { if (!abort.signal.aborted) setStatus('error') })
    return () => abort.abort()
  }, [draft, time, duration, active])
  return <div className="ex-thumb">
    <canvas ref={canvas} width={Math.round(project.width * scale)} height={Math.round(project.height * scale)}
      aria-label="导出预览" hidden={status !== 'ready' || !duration}/>
    {!duration ? <Film size={30}/> : status === 'ready' ? <time>{formatTime(time, project.fps)}</time>
      : status === 'error' ? <span>此帧无法预览</span> : active ? <LoaderCircle className="ex-spinner" size={22}/> : <Film size={30}/>}
  </div>
}

function ProgressView({ progress, canceling }: {progress: Progress; canceling: boolean}) {
  const { value, elapsed } = progress
  if(progress.serverPhase) return <div className="ex-progress">
    <div role="status"><strong>{canceling?'正在取消':progress.serverPhase}</strong>
      <span>已用时 {formatTime(elapsed)}</span></div>
    <progress max="1" value={value||undefined} aria-label="服务器导出进度"/>
  </div>
  const remaining = Math.ceil(elapsed * (1 - value) / value)
  const phase = canceling ? '正在取消' : value === 0 ? '准备素材' : value >= .99 ? '正在写入文件' : '正在导出'
  const eta = value < .01 || elapsed < 1 ? '正在估算剩余时间' : '预计还需 ' + formatTime(remaining)
  return <div className="ex-progress">
    <div role="status"><strong>{phase}</strong><span>{Math.floor(value * 100)}%</span></div>
    <progress max="1" value={value} aria-label="导出进度" />
    <div><span>已用时 {formatTime(elapsed)}</span>{!canceling && value < .99 && <span>{eta}</span>}</div>
  </div>
}

export type ExportDraftSettings = {
  docId: string
  name: string
  format: ExportOptions['format']
  codec?: ExportOptions['codec']
  size: number
  rate: number
  direct: boolean
  selected: boolean
  remote: boolean
  issueLabel?: string
}

export default function ExportDialog({
  editor: e,
  saved,
  onSaveReturn,
}: {
  editor: Editor
  saved?: ExportDraftSettings | null
  onSaveReturn?: (settings: ExportDraftSettings | null) => void
}) {
  const p = e.project
  const restored = saved && saved.docId === e.docId ? saved : undefined
  const [name, setName] = useState(restored?.name ?? (p.name || '未命名项目'))
  const [choice, setChoice] = useState<VideoKind>(restored?.format === 'webm' ? 'webm' : restored?.codec === 'hevc' ? 'hevc' : 'avc')
  const format: ExportOptions['format'] = choice === 'webm' ? 'webm' : 'mp4'
  // Send a codec only for H.265, so H.264 requests stay as before.
  const codec: ExportOptions['codec'] = choice === 'hevc' ? 'hevc' : undefined
  const [size, setSize] = useState(restored?.size ?? 1080)
  const [rate, setRate] = useState(restored?.rate ?? 8)
  const [direct, saveDirect] = useState(restored?.direct ?? false)
  const [selected, exportSelected] = useState(Boolean(restored?.selected && e.range))
  const [preflightToggle, setPreflightToggle] = useState<boolean | null>(null)
  const [progress, setProgress] = useState<Progress>()
  const [canceling, setCanceling] = useState(false)
  const [error, setError] = useState('')
  const [result, setResult] = useState<VideoFile>()
  const controller = useRef<AbortController | null>(null)
  const busy = progress != null
  const range = selected ? e.range : null
  const from = range?.start ?? 0
  const until = range?.end ?? e.duration
  const duration = Math.max(0, until - from)
  const { width, height } = outputSize(p.width, p.height, size)
  const bitrate = Math.round(rate * 1e6 * size / 1080)
  const delivery = useDelivery(e.draft, { width, height, format, codec, bitrate, range, direct }, !!duration && !busy && !result, restored?.remote)
  const { remote } = delivery
  const [hevcHere, setHevcHere] = useState<boolean>()
  useEffect(() => {
    let live = true
    setHevcHere(undefined)
    localHevc(width, height, bitrate, p.fps).then(ok => { if (live) setHevcHere(ok) }, () => { if (live) setHevcHere(false) })
    return () => { live = false }
  }, [width, height, bitrate, p.fps])
  const hevc = remote ? delivery.server.caps ? !!delivery.server.caps.codecs?.includes('hevc') : undefined : hevcHere
  const source = useMemo(() => sourceResolution(e.draft, from, until), [e.draft, from, until])
  const sourceShort = source ? Math.min(source.width, source.height) : 0
  const preflightIssues = useMemo(() => {
    if (!duration || busy || result) return []
    const ctx = document.createElement('canvas').getContext('2d') ?? undefined
    return checks(e.draft, '', ctx, range)
  }, [e.draft, range?.start, range?.end, duration, busy, result])
  const warnCount = preflightIssues.filter(item => item.severity === 'warn').length
  const infoCount = preflightIssues.length - warnCount
  const audio = p.clips.some(c => (c.kind === 'audio' || c.kind === 'video' && !c.audioDetached)
    && c.start < until && c.start + c.duration > from && c.volume > 0
    && p.tracks.some(t => t.id === c.trackId && !t.hidden && !t.muted)
    && e.assets.find(a => a.id === c.assetId)?.hasAudio !== false)
  const estimate = (bitrate + (audio ? 128000 : 0)) * duration / 8
  const baseName = name.trim().replace(/[<>:"/\\|?*]/g, '_').replace(/\.(mp4|webm)$/i,'').trim()
  const fileName = (baseName || '未命名项目') + '.' + format
  const close = () => e.openModal(null)

  useEffect(() => { if (saved) onSaveReturn?.(null) }, [])
  useEffect(() => () => controller.current?.abort(), [])

  function locateIssue(issue: Issue) {
    onSaveReturn?.({
      docId: e.docId,
      name,
      format,
      codec,
      size,
      rate,
      direct,
      selected,
      remote,
      issueLabel: formatTime(issue.time, p.fps) + ' · ' + issue.kind,
    })
    close()
    e.seek(issue.time)
    if (issue.clipId) e.select(issue.clipId)
    e.notify('已定位到问题处，修复后可点顶栏「返回导出」恢复设置')
  }
  useEffect(() => {
    if (!busy) return
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = true }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [busy])

  async function start() {
    if (!duration || controller.current || !delivery.allowed) return
    const abort = new AbortController()
    const { signal } = abort
    controller.current = abort
    setError('')
    setCanceling(false)
    setProgress({ value: 0, elapsed: 0 })
    let picking = false
    try {
      let handle: FileSystemFileHandle | undefined
      if (direct && pickFile) {
        picking = true
        handle = await pickFile({ suggestedName: fileName, types: [{
          description: format.toUpperCase() + ' 视频', accept: { ['video/' + format]: ['.' + format] },
        }] })
        picking = false
      }
      signal.throwIfAborted()
      const epoch = performance.now()
      if (remote) {
        const {upload,consent}=delivery
        if(!consent || !upload) throw new Error('请先确认本次传输的内容。')
        delivery.approve(undefined)
        let phase='准备传输',fraction=0
        const update=()=>setProgress({value:fraction,serverPhase:phase,elapsed:(performance.now()-epoch)/1000})
        update()
        const timer=window.setInterval(update,500)
        try{
          const video=await requestRender(upload,{width,height,format,...(codec?{codec}:{}),bitrate,range},signal,
            (message,value)=>{phase=message;fraction=value??0;update()},handle)
          setResult({...video,name:handle?.name??fileName})
          if(video.blob) download(video.blob,fileName)
        } finally {window.clearInterval(timer)}
        return
      }
      const { exportVideo, exportToFile } = await import('./export')
      const options: ExportOptions = {
        width, height, format, codec, bitrate, signal, range,
        onProgress(value) { setProgress({value, elapsed:(performance.now() - epoch) / 1000}) },
      }
      if (handle) {
        const bytes = await exportToFile(e.draft, options, handle)
        setResult({name: handle.name, size: bytes})
      } else {
        const blob = await exportVideo(e.draft, options)
        if (signal.aborted) return
        setResult({ name: fileName, size:blob.size, blob })
        download(blob, fileName)
      }
    } catch (err) {
      if (!signal.aborted && !(picking && err instanceof Error && err.name === 'AbortError')) {
        const details=errorText(err)
        setError(remote && !picking && !/[\u4e00-\u9fff]/.test(details)
          ?'与服务器的连接中断，未收到完整成片。请检查网络或改用本机导出。':exportError(err, direct))
      }
    } finally {
      controller.current = null
      setProgress(undefined)
      setCanceling(false)
    }
  }

  return <Dialog title="导出视频" close={close} busy={busy}>
    <div className="ex-dialog">
      <div className="ex-grid">
        <div className="ex-summary">
          <Thumbnail draft={e.draft} start={from} duration={duration} active={!busy && !result && !remote}/>
          <dl>
            <div><dt>视频规格</dt><dd>{width} × {height} · {p.fps} fps · {codecNames[choice]}</dd></div>
            <div><dt>音频</dt><dd>{audio ? (format === 'mp4' ? 'AAC' : 'Opus') + ' · 48 kHz' : '无音轨'}</dd></div>
            <div><dt>导出时长</dt><dd>{formatTime(duration,p.fps)}</dd></div>
            <div><dt>{result ? '文件大小' : '预估大小'}</dt><dd>{bytesLabel(result?.size ?? estimate)}</dd></div>
          </dl>
        </div>
        {result ? <div className="ex-success" role="status">
          <CheckCircle2 size={42}/><strong>{result.blob ? '视频已生成' : '视频已保存到磁盘'}</strong>
          <p>{result.name}</p>
        </div> : progress ? <div className="ex-rendering">
          <h2>{fileName}</h2>
          <ProgressView progress={progress} canceling={canceling}/>
          <p>请保持页面打开，直到导出完成。</p>
        </div> :
          <fieldset className="ex-settings">
            <label className="ex-name"><span>文件名称</span>
              <span><input aria-label="文件名称" value={name} placeholder="未命名项目" onChange={ev => setName(ev.target.value)} maxLength={110}/>
              <span>.{format}</span></span>
            </label>
            <label><span>格式</span><select value={choice === 'avc' ? 'mp4' : choice}
              onChange={ev => setChoice(ev.target.value === 'mp4' ? 'avc' : ev.target.value as VideoKind)}>
              <option value="mp4">MP4 · H.264</option>
              <option value="hevc" disabled={hevc !== true}>MP4 · H.265{hevc === undefined ? '（检测中）' :
                hevc ? '' : remote ? '（服务器无硬件编码）' : '（本机无硬件编码）'}</option>
              <option value="webm">WebM · VP9 / VP8</option></select></label>
            <label><span>分辨率</span><select value={size} onChange={ev => setSize(+ev.target.value)}>
              {sizes.map(n => {
                const dimensions = outputSize(p.width, p.height, n)
                const tag = !sourceShort ? '' : n === sourceShort ? ' · 原片' : n > sourceShort ? ' · 高于原片' : ''
                return <option key={n} value={n}>{dimensions.width} × {dimensions.height}{n === 1440 ? '（2K）' : ''}{tag}</option>
              })}</select></label>
            {source && <small className="ex-source" data-upscale={size > sourceShort}>
              {(source.kind === 'video' ? '原片 ' : '原图 ') + source.width + ' × ' + source.height +
                (size > sourceShort ? ' · 高于原片，素材画面会放大，文字和图形更清晰' : size === sourceShort ? ' · 与原片一致' : '')}
            </small>}
            <div><span>画质</span><div className="ex-segments" role="group" aria-label="画质">
              {rates.map(([n, text]) => <button key={n} type="button" onClick={() => setRate(n)} aria-pressed={n === rate}>{text}</button>)}
            </div></div>
            {e.range && <><div><span>导出范围</span><div className="ex-segments" role="group" aria-label="导出范围">
              <button type="button" aria-pressed={!selected} onClick={() => exportSelected(false)}>全部时间轴</button>
              <button type="button" aria-pressed={selected} onClick={() => exportSelected(true)}>入点至出点</button>
            </div></div>
            {range && <small>{formatTime(from,p.fps)} – {formatTime(until,p.fps)}</small>}</>}
            {pickFile && <label className="ex-disk">
              <input type="checkbox" checked={direct} onChange={ev => saveDirect(ev.target.checked)}/>
              <span>直接保存到磁盘</span><small>{remote && !direct && estimate >= 1024 ** 3 ? '成片较大，建议勾选' : '适合长视频'}</small>
            </label>}
          </fieldset>}
      </div>
      {!!duration && !busy && !result && <Delivery state={delivery}
        choose={next=>{setError('');delivery.setRemote(next)}}
        apply={v=>{
          setError('')
          if(v.size)setSize(v.size)
          if(v.format||v.codec){
            const nextFormat=v.format??format
            setChoice(nextFormat==='webm'?'webm':v.codec??(v.format?'avc':choice))
          }
          if(v.direct && pickFile) saveDirect(true)
        }}/>}
      {!!duration && !busy && !result && <details className="ex-preflight" data-has-warn={warnCount > 0}
        open={preflightToggle ?? warnCount > 0} onToggle={ev => setPreflightToggle(ev.currentTarget.open)}>
        <summary>
          <ClipboardCheck size={14}/>
          <span>交付前检查（{range ? '当前导出区间' : '全部时间轴'}）</span>
          <small>{!preflightIssues.length ? '未发现明显问题' :
            [warnCount ? warnCount + ' 项建议回看' : '', infoCount ? infoCount + ' 项提示核对' : ''].filter(Boolean).join(' · ') + '（不阻断导出）'}</small>
        </summary>
        {!preflightIssues.length ? <p className="ex-preflight-empty">未发现画面空档、字幕重叠或超出安全区等问题。</p> :
          <ul className="ex-preflight-list" aria-label="交付前检查结果">
            {preflightIssues.slice(0, 40).map((issue, idx) => <li key={issue.time + issue.kind + idx}>
              <time>{formatTime(issue.time, p.fps)}</time>
              <span className={'ex-issue-tag ' + issue.severity}>{issue.kind}</span>
              <span className="ex-issue-detail">{issue.detail}</span>
              <button type="button" className="btn" aria-label={`定位到 ${formatTime(issue.time, p.fps)} · ${issue.kind}`}
                onClick={() => locateIssue(issue)}><MapPin size={12}/>定位</button>
            </li>)}
          </ul>}
      </details>}
      {error && <p className="ex-alert" role="alert"><AlertCircle size={15}/>{error}</p>}
      {!duration && <p className="ex-alert">请先将素材或文字添加到时间轴。</p>}
      <footer className="ex-actions">
        {remote ? <span><Server size={14}/>服务器导出</span> :
          <span><HardDrive size={14}/>{direct ? '保存到所选位置' : '本机处理 · 素材不上传'}</span>}
        {result ? <>
          {result.blob && <button className="btn" onClick={() => download(result.blob!, result.name)}>重新下载</button>}
          <button className="btn primary" onClick={close}>完成</button>
        </> : progress ? <button className="btn" disabled={canceling || progress.value >= .99}
          onClick={() => { setCanceling(true); controller.current?.abort() }}>{canceling ? '正在取消…' : '取消导出'}</button>
          : <><button className="btn" onClick={close}>取消</button>
            <button className="btn primary" onClick={start} disabled={!duration || !delivery.allowed}><Download />{remote?'上传并导出':'开始导出'}</button></>}
      </footer>
    </div>
  </Dialog>
}
