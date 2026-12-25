import {
  Camera, ChevronDown, Frame, Grid3X3, Maximize, Minimize, Pause, Play,
  Repeat, SkipBack, SkipForward, StepBack, StepForward, Volume2, VolumeX,
} from 'lucide-react'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react'
import { clamp, patchClip, previewTime } from './editor'
import { formatTime } from './model'
import { download, type Editor } from './useEditor'
import { IconButton, ratios } from './ui'
import { usePreview } from './viewer-media'
import { corners, objectsAt, pick, transform, type Gesture } from './viewer-geometry'
import './viewer.css'
import { recordTransform } from './keyframes'

function parseTimecode(value: string, fps: number) {
  if (/^\d+([.]\d+)?$/.test(value)) return Number(value)
  if (!/^\d+(:\d{1,2}){1,3}$/.test(value)) return NaN
  const parts = value.split(':').map(Number)
  const f = parts.length === 4 ? parts.pop()! : 0
  const s = parts.pop()!, m = parts.pop()!, h = parts.pop() ?? 0
  return f >= fps || s > 59 || m > 59 ? NaN : h * 3600 + m * 60 + s + f / fps
}

function Clock({ editor: e }: { editor: Editor }) {
  const [input, setInput] = useState<string | null>(null)
  const { time, project: { fps }, duration } = e
  const display = formatTime(time, fps)
  function enter() {
    if (e.playing) e.seek(time)
    setInput(display)
  }
  return <div className="clock">
    {input === null ?
      <button onClick={enter} aria-label="跳转至时间码" data-tip="点击输入时间码或秒数">{display}</button> :
      <input autoFocus aria-label="输入时间码" value={input} spellCheck={false} maxLength={13}
        onChange={ev => setInput(ev.target.value)} onFocus={ev => ev.target.select()} onBlur={() => setInput(null)}
        onKeyDown={ev => {
          if (ev.key === 'Escape') return setInput(null)
          if (ev.key !== 'Enter') return
          const seconds = parseTimecode(input.trim(), fps)
          if (!Number.isFinite(seconds)) return e.notify('请输入时码（时:分:秒:帧）或秒数')
          e.seek(Math.min(seconds, duration))
          setInput(null)
        }} />}
    <span className="viewer-duration"> / <span>{formatTime(duration, fps)}</span></span>
  </div>
}

function Transport({ editor: e, muted, mute, full, fullscreen }: {
  editor: Editor; muted: boolean; mute: () => void; full: boolean; fullscreen: () => void
}) {
  const { time, duration, project, playing, loop, range } = e
  const frames = Math.round(duration * project.fps)
  const current = clamp(Math.round(time * project.fps), 0, frames)
  const jump = (frame: number) => e.seek(clamp(frame, 0, frames) / project.fps)
  return <div className="player-bar">
    <div className="viewer-scrubber">
      <div className="viewer-line">
        <div style={{ width: (frames ? current / frames * 100 : 0) + '%' }} />
        {range && duration > 0 && <span style={{ left: (range.start / duration * 100) + '%', width: ((range.end - range.start) / duration * 100) + '%' }} />}
        {duration > 0 && project.markers.map(t => t <= duration && <i key={t} style={{ left: t / duration * 100 + '%' }} />)}
      </div>
      <input type="range" aria-label="预览进度" min="0" max={frames} step="1" value={current} disabled={!frames}
        aria-valuetext={formatTime(time, project.fps)} onChange={ev => jump(ev.target.valueAsNumber)}
        onPointerUp={ev => ev.currentTarget.blur()}
        onKeyDown={ev => { if (ev.key === ' ') { ev.preventDefault(); e.togglePlayback() } }} />
    </div>
    <Clock editor={e} />
    <div className="viewer-transport">
      <IconButton label="回到开头 (Home)" disabled={!current && !time} onClick={() => jump(0)}><SkipBack /></IconButton>
      <IconButton label="上一帧 (←)" disabled={!current && !time} onClick={() => jump(current - 1)}><StepBack /></IconButton>
      <IconButton label={playing ? '暂停 (Space)' : '播放 (Space)'} className="play-btn" onClick={e.togglePlayback}>
        {playing ? <Pause fill="currentColor" /> : <Play fill="currentColor" />}
      </IconButton>
      <IconButton label="下一帧 (→)" disabled={current >= frames} onClick={() => jump(current + 1)}><StepForward /></IconButton>
      <IconButton label="跳到结尾 (End)" disabled={current >= frames} onClick={() => jump(frames)}><SkipForward /></IconButton>
    </div>
    <div className="view-tools">
      <IconButton label={loop ? '关闭循环播放' : '循环播放'} aria-pressed={loop} onClick={e.toggleLoop}><Repeat /></IconButton>
      <IconButton label={muted ? '取消预览静音' : '预览静音'} aria-pressed={muted} onClick={mute}>{muted ? <VolumeX /> : <Volume2 />}</IconButton>
      <IconButton label={full ? '退出全屏' : '全屏预览'} onClick={fullscreen}>{full ? <Minimize /> : <Maximize />}</IconButton>
    </div>
  </div>
}

function ImportPrompt({ open }: { open: () => void }) {
  return <button className="viewer-prompt" onClick={open} onDoubleClick={ev => ev.stopPropagation()}>
    <svg aria-hidden="true" viewBox="0 0 88 64" fill="none" strokeWidth="1.6" strokeLinejoin="round">
      <rect x="20" y="9" width="48" height="36" rx="6" transform="rotate(-13 44 27)" fill="#111315" stroke="#393e43" />
      <rect x="27" y="16" width="48" height="36" rx="6" transform="rotate(10 51 34)" fill="#171a1e" stroke="#485057" />
      <rect x="16" y="21" width="48" height="36" rx="6" fill="#202429" stroke="#6c777e" />
      <path d="M36 32.5a1 1 0 0 1 1.5-.87l11 6.5a1 1 0 0 1 0 1.74l-11 6.5a1 1 0 0 1-1.5-.87z" fill="currentColor" stroke="none" />
    </svg>
    <span>拖入素材或<span>点击导入</span></span>
  </button>
}

export function Viewer({ editor: e, onEditText }: { editor: Editor; onEditText: () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const scroll = useRef<HTMLDivElement>(null)
  const viewer = useRef<HTMLElement>(null)
  const gesture = useRef<Gesture | null>(null)
  const [zoom, setZoom] = useState(0)
  const [full, setFull] = useState(false)
  const [muted, setMuted] = useState(false)
  const [grid, setGrid] = useState(false)
  const [drag, setDrag] = useState<Gesture | null>(null)
  const [announcement, setAnnouncement] = useState('')
  const { project: p, assets, playing, time, selected } = e
  const at = previewTime(p, time)
  const ratio = p.width / p.height
  const ratioName = ratios.find(([w,h]) => Math.abs(w/h - ratio) < .001)?.[2]
  const trial = e.audition
  const current = useMemo(() => {
    if (drag?.transform) return patchClip(p, drag.box.clip.id, recordTransform(drag.box.clip,drag.transform,at,p.fps))
    return trial ? patchClip(p, trial.clip.id, trial.patch) : p
  }, [drag, p, trial, at])
  const {pending,failed,retry} = usePreview(canvas, current, assets, at, playing, muted, e.notify)
  const objects = useMemo(() => playing ? [] : objectsAt(current, assets, at), [current, assets, at, playing])
  const selection = objects.find(o => o.clip.id === selected && !o.locked)
  const empty = !assets.length && !p.clips.length

  useEffect(() => {
    const update = () => setFull(document.fullscreenElement === viewer.current)
    document.addEventListener('fullscreenchange', update)
    return () => document.removeEventListener('fullscreenchange', update)
  }, [])
  useLayoutEffect(() => {
    const node = scroll.current
    if (!node) return
    node.scrollLeft = (node.scrollWidth - node.clientWidth) / 2
    node.scrollTop = (node.scrollHeight - node.clientHeight) / 2
  }, [zoom, ratio, full])
  useEffect(() => {
    if (gesture.current && (playing || selected !== gesture.current.box.clip.id)) {
      gesture.current = null
      setDrag(null)
    }
  }, [playing, selected])

  function snapshot() {
    canvas.current?.toBlob(blob => {
      if (blob) download(blob, p.name + '-' + formatTime(time, p.fps).replaceAll(':','-') + '.png')
      else e.notify('当前帧保存失败，请重试')
    })
  }
  async function fullscreen() {
    try {
      if (document.fullscreenElement) await document.exitFullscreen()
      else await viewer.current!.requestFullscreen()
    } catch { e.notify('浏览器无法进入全屏') }
  }
  function hit(event: {clientX:number;clientY:number}) {
    const rect = canvas.current!.getBoundingClientRect()
    const unit = p.width / rect.width
    return pick(objects, (event.clientX - rect.x) * unit, (event.clientY - rect.y) * unit, 3 * unit)
  }
  function begin(event: PointerEvent<HTMLDivElement>) {
    if (event.button || playing || !event.isPrimary || empty) return
    const handle = (event.target as HTMLElement).closest<HTMLElement>('[data-corner]')
    const box = handle ? selection : hit(event)
    if (!box) return e.select(null)
    if (box.clip.id !== selected) e.select(box.clip.id)
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    gesture.current = {
      id: event.pointerId, box, x: event.clientX, y: event.clientY,
      corner: handle ? corners[Number(handle.dataset.corner)] : undefined,
    }
  }
  function move(event: PointerEvent<HTMLDivElement>) {
    const g = gesture.current
    if (!g) {
      if (!playing && !empty) event.currentTarget.style.cursor = hit(event) ? 'grab' : 'default'
      return
    }
    if (event.pointerId !== g.id || !event.currentTarget.hasPointerCapture(g.id)) return
    const dx = event.clientX - g.x, dy = event.clientY - g.y
    if (!g.transform && Math.hypot(dx,dy) < 3) return
    const unit = p.width / canvas.current!.getBoundingClientRect().width
    g.transform = transform(g, p, dx * unit, dy * unit, event.altKey ? 0 : 5 * unit)
    setDrag({ ...g })
  }
  function finish(event: PointerEvent<HTMLDivElement>) {
    const g = gesture.current
    if (!g || g.id !== event.pointerId) return
    if (event.type === 'pointerup' && g.transform && selected === g.box.clip.id && !e.locked) {
      e.edit(g.transform)
      setAnnouncement(g.corner ? '已缩放至 ' + Math.round(g.transform.scale * 100) + '%' : '已移动片段')
    }
    gesture.current = null
    setDrag(null)
  }
  function nudge(event: KeyboardEvent<HTMLButtonElement>, resize: boolean) {
    if (!selection || !event.key.startsWith('Arrow')) return
    const {clip} = selection
    const step = event.shiftKey ? 10 : 1
    const x = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0
    const y = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0
    event.preventDefault()
    event.stopPropagation()
    if (resize) {
      const scale = clamp(clip.scale + (x - y) * step / 100, .01, 5)
      e.edit({scale}, 'scale')
      setAnnouncement('已缩放至 ' + Math.round(scale * 100) + '%')
    } else {
      e.edit({x:clamp(clip.x + x * step / p.width, -1, 1), y:clamp(clip.y + y * step / p.height, -1, 1)}, 'position')
      setAnnouncement('已移动 ' + step + ' 像素')
    }
  }
  const boxStyle: CSSProperties = selection ? {
    width: selection.width / p.width * 100 + '%', height: selection.height / p.height * 100 + '%',
    left: selection.cx / p.width * 100 + '%', top: selection.cy / p.height * 100 + '%',
    transform: 'translate(-50%, -50%) rotate(' + selection.clip.rotation + 'deg)',
  } : {}

  return <section className="panel viewer" aria-label="画面预览" ref={viewer}>
    <header className="viewer-head">
      <h2>播放器</h2>
      <div className="view-tools">
        <button className="viewer-ratio" aria-label="画面比例" data-tip="画面比例" onClick={() => e.openModal('ratio')}>
          <Frame /><span>{ratioName ?? p.width + '×' + p.height}</span><ChevronDown />
        </button>
        <label className="zoom-select" data-tip="预览缩放">{zoom ? zoom * 100 + '%' : '适应'} <ChevronDown />
          <select aria-label="预览缩放" value={zoom} onChange={ev => { setZoom(Number(ev.target.value)); ev.target.blur() }}>
            <option value="0">适应</option>{[.25,.5,.75,1,1.5,2].map(z => <option key={z} value={z}>{z*100}%</option>)}
          </select>
        </label>
        <span className="viewer-divider" />
        <IconButton label="构图辅助线" aria-pressed={grid} onClick={() => setGrid(!grid)}><Grid3X3 /></IconButton>
        <IconButton label="保存当前帧" disabled={pending || failed || !!trial} onClick={snapshot}><Camera /></IconButton>
      </div>
    </header>
    <div id="look-stage" className="stage" onDoubleClick={ev => {
      const box = !playing && hit(ev)
      if (box && box.clip.kind === 'text') {
        if (full) void document.exitFullscreen()
        e.select(box.clip.id)
        e.setTab('text')
        onEditText()
        requestAnimationFrame(() => {
          const input = document.querySelector<HTMLTextAreaElement>('.text-controls textarea')
          input?.focus()
          input?.select()
        })
      } else void fullscreen()
    }} onDrop={ev => {
      if (!ev.dataTransfer.files.length || ev.dataTransfer.types.includes('application/x-editor-asset')) return
      ev.preventDefault()
      ev.stopPropagation()
      void e.importFiles(Array.from(ev.dataTransfer.files), time)
    }}>
      <div ref={scroll} className="view-scroll">
        {failed && !pending && <button className="btn preview-retry" onClick={retry} onDoubleClick={ev=>ev.stopPropagation()}>
          画面处理未完成，点击重试
        </button>}
        <div className={'frame' + (drag ? ' is-dragging' : '')}
          style={{ aspectRatio: ratio, width: zoom ? p.width * zoom + 'px' : 'min(100cqw, ' + ratio * 100 + 'cqh)' }}
          onPointerDown={begin} onPointerMove={move} onPointerUp={finish} onPointerCancel={finish} onLostPointerCapture={finish}>
          <canvas aria-label="视频预览" width={p.width} height={p.height} ref={canvas} />
          {empty && <ImportPrompt open={() => e.filePicker.current?.click()} />}
          {pending && <i className="viewer-loading" aria-hidden="true" />}
          {grid && <div className="viewer-guides" aria-hidden="true" />}
          {selection && <div className="viewer-box" style={boxStyle}>
            <button className="viewer-move" aria-label="方向键移动所选片段" onKeyDown={ev => nudge(ev, false)} />
            {corners.map((corner, i) => (
              <button key={i} data-corner={i} className="viewer-knob" aria-label={corner.label + '角，方向键等比缩放'}
                onDoubleClick={ev => ev.stopPropagation()} onKeyDown={ev => nudge(ev,true)} />
            ))}
          </div>}
          {drag && !drag.corner && drag.transform?.x === 0 && <i className="guide-y" />}
          {drag && !drag.corner && drag.transform?.y === 0 && <i className="guide-x" />}
        </div>
      </div>
      {trial && <span className="viewer-meter trial-label">预览 · {trial.label}</span>}
      {drag?.transform && <output className="viewer-meter">{drag.corner ? Math.round(drag.transform.scale * 100) + '%' :
        'X ' + Math.round(drag.transform.x * p.width) + '  Y ' + Math.round(drag.transform.y * p.height)}</output>}
    </div>
    <Transport editor={e} muted={muted} mute={() => setMuted(!muted)} full={full} fullscreen={fullscreen} />
    <span className="sr-only" aria-live="polite">{announcement}</span>
  </section>
}
