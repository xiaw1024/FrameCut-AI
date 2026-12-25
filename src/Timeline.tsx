import {
  memo, useEffect, useLayoutEffect, useMemo, useRef, useState,
  type CSSProperties, type DragEvent, type MouseEvent, type PointerEvent, type ReactNode,
} from 'react'
import { createPortal } from 'react-dom'
import {
  AlignEndVertical, AlignStartVertical, ArrowDown, ArrowUp, AudioLines, Bookmark,
  ChevronDown, Copy, Eye, EyeOff, Film, Image, Layers3, Brackets, Plus, ChevronsRightLeft,
  Ellipsis, ListPlus, LockKeyhole, LockKeyholeOpen, Magnet, Music, ScanLine, Scissors, Trash2,
  Type, Video, Volume2, VolumeX, X, ZoomIn, ZoomOut, FoldHorizontal, Timer, Sparkles, Diamond, PictureInPicture2, ScanFace,
} from 'lucide-react'
import { durationOf, formatTime, snapFrame, type Asset, type Clip, type Draft, type Project, type Track, type TrackKind } from './model'
import { acceptsClips, clamp, insertTrack, patchClip, trackFor } from './editor'
import { end, intervals, moveClip, parseClock, snapTarget, trimClip } from './timeline-tools'
import { frameAt, useFilmstrip } from './timeline-thumbnails'
import { junctions, type Junction, type TransitionSettings } from './junctions'
import { transitions } from './transitions'
import { keyIndex } from './keyframes'
import './timeline.css'

type Props = {
  activeJoin?: string
  focusJoin: (pair:Junction) => void
  editJoin: (pair:Junction, settings:TransitionSettings) => void
  draft: Draft
  time: number
  playing: boolean
  selected: string | null
  seek: (time: number) => void
  select: (id: string | null) => void
  change: (project: Project) => void
  action: (name: 'keyframe' | 'split' | 'trimStart' | 'trimEnd' | 'duplicate' | 'delete' | 'undo' | 'redo' | 'marker' | 'addTrack' | 'fit' | 'rippleDelete' | 'extractAudio') => void
  addAsset: (id: string, start: number, trackId?: string) => void
  importFiles: (files: File[], start: number, trackId?: string) => void
  range?: { start: number; end: number } | null
  onRange?: (edge: 'in' | 'out' | 'clear') => void
  canUndo?: boolean
  canRedo?: boolean
  onAiClip?: (clipId: string) => void
}


const RULER = 36, TAIL = 32
const assetType = 'application/x-editor-asset'
const transitionType = 'application/x-editor-transition'
const transitionNames = new Map(transitions.map(t=>[t.id,t.name]))
const labels = { video: '视频', audio: '音频', text: '文字' }
const icons = { video: Video, audio: Music, text: Type }
const kinds: TrackKind[] = ['video', 'text', 'audio']

type Edge = 'start' | 'end' | 'move'
type Menu = { type:'clip' | 'track' | 'add' | 'more'; x:number; y:number; id?:string; trigger:HTMLElement }

function Tool({ label, onClick, active, disabled, children, text }: {
  label: string; onClick: () => void; active?: boolean; disabled?: boolean; children: ReactNode; text?: string
}) {
  return <button type="button" className="tl-tool" data-tip={label} aria-label={label} aria-pressed={active}
    disabled={disabled} onClick={onClick}>{children}{text && <span className="tl-button-label">{text}</span>}</button>
}

// A portal avoids cutting off context menus when the timeline is collapsed.
function MenuLayer({ menu, close, children }: {menu:Menu; close:()=>void; children:ReactNode}) {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const el = ref.current!
    const move = () => {
      const rect = el.getBoundingClientRect()
      const top = menu.y + rect.height > innerHeight - 6 ? menu.y - rect.height - 5 : menu.y
      el.style.left = clamp(menu.x, 6, innerWidth - rect.width - 6) + 'px'
      el.style.top = clamp(top, 6, innerHeight - rect.height - 6) + 'px'
    }
    const outside = (event: globalThis.PointerEvent) => {
      if (!el.contains(event.target as Node) && (menu.type === 'clip' || !menu.trigger.contains(event.target as Node))) close()
    }
    const keys = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        close()
        menu.trigger.focus({preventScroll:true})
      } else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
        event.preventDefault()
        event.stopPropagation()
        const buttons = [...el.querySelectorAll<HTMLButtonElement>('button:enabled')]
        const next = buttons.indexOf(document.activeElement as HTMLButtonElement) + (event.key === 'ArrowUp' ? -1 : 1)
        buttons[(buttons.length + next) % buttons.length]?.focus()
      } else if (event.key !== 'Enter' && event.key !== ' ' && event.key !== 'Tab') close()
    }
    move()
    el.querySelector<HTMLButtonElement>('button:enabled')?.focus({preventScroll:true})
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', keys, true)
    window.addEventListener('resize', move)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('keydown', keys, true)
      window.removeEventListener('resize', move)
    }
  }, [menu])
  return createPortal(<div ref={ref} className="tl-menu" role="group" aria-label="时间轴操作"
    onBlur={e => { if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) close() }}
    onContextMenu={e => e.preventDefault()} onClick={close}>{children}</div>, document.body)
}

function Timecode({ time, fps, seek }: Pick<Props, 'time' | 'seek'> & {fps:number}) {
  const [editing, setEditing] = useState(false)
  const [invalid, setInvalid] = useState(false)
  const stamp = formatTime(time, fps)
  if (editing) return <input autoFocus className="tl-time-input" aria-label="输入时间码" maxLength={16}
    defaultValue={stamp} aria-invalid={invalid} onFocus={e => e.target.select()}
    onBlur={() => setEditing(false)} onChange={e => { setInvalid(false); e.currentTarget.setCustomValidity('') }}
    onKeyDown={e => {
      if (e.key === 'Escape') setEditing(false)
      if (e.key === 'Enter') {
        const value = parseClock(e.currentTarget.value, fps)
        if (value == null) {
          setInvalid(true)
          e.currentTarget.setCustomValidity('请输入秒数或时码，例如 12.5 或 00:00:12:10')
          e.currentTarget.reportValidity()
          return
        }
        seek(value)
        setEditing(false)
      }
    }} />
  return <button type="button" className="tl-time" data-tip="跳转到时间码，支持秒数或时:分:秒:帧"
    aria-label={'跳转到时间码 ' + stamp} onClick={() => { seek(time); setInvalid(false); setEditing(true) }}>
    <Timer size={14} />{stamp}
  </button>
}

const Ticks = memo(function Ticks({ width, scroll, fps, pps }: { width: number; scroll: number; fps: number; pps: number }) {
  const pixels = pps / fps
  const {major, minor} = intervals(fps, pps)
  const ticks: ReactNode[] = []
  const from = Math.max(0, Math.floor((scroll - 80) / pixels / minor) * minor)
  for (let i = from; i * pixels < scroll + width + 2; i += minor) {
    const stamp = formatTime(i / fps)
    const label = i % fps ? (i % fps) + 'f' : i < 3600 * fps ? stamp.slice(3) : stamp
    const showLabel = !(i % major)
    ticks.push(<span key={i} className={showLabel ? 'tl-tick tl-number' : 'tl-tick'}
      style={{ left: i * pixels }}>{showLabel && label}</span>)
  }
  return ticks
})

type ClipView = { clip:Clip; x:number; width:number; total:number }
function Filmstrip({ clip, x, width, total, asset, active }: ClipView & {asset:Asset; active:boolean}) {
  const frames = useFilmstrip(asset, active)
  const count = Math.max(1, Math.ceil(total / 68))
  const size = total / count
  const start = Math.floor(x / size)
  const until = Math.min(count, Math.ceil((x + width) / size))
  const images = []
  for (let i = start; i < until; i++) {
    const t = clip.offset + (i + .5) / count * clip.duration * clip.speed
    const url = frameAt(asset, t, frames)
    if (url) images.push(<img key={i} alt="" src={url} width={112} height={64} draggable={false}
      style={{left:i * size, width:Math.ceil(size)}}/>)
  }
  return <span className="tl-strip">{images}</span>
}

// Resample only the visible slice. At low zoom each bar takes the peak of
// its span, so a short transient remains visible on a ten-minute clip.
const Wave = memo(function Wave({ clip, x, width, total, asset }: ClipView & {asset:Asset}) {
  const peaks = asset.peaks
  if (!peaks?.length || !width) return null
  const count = Math.max(1, Math.floor(width/3))
  const first = clip.offset * peaks.length / asset.duration
  const step = clip.duration * clip.speed * peaks.length / asset.duration / total
  const path = []
  for (let i = 0; i < count; i++) {
    const left = Math.floor(first + (x + i * width/count) * step)
    const right = Math.ceil(first + (x + (i+1) * width/count) * step)
    let peak = 0
    for (let j = left; j < Math.min(right, peaks.length); j++) peak = Math.max(peak, peaks[j] || 0)
    const h = Math.round(Math.sqrt(Math.min(1, peak * clip.volume)) * 49)
    if (h) path.push('M' + (i*3+1) + ' ' + -h + 'V' + h)
  }
  return path.length ? <svg className="tl-wave" aria-hidden="true" preserveAspectRatio="none"
    style={{left:x, width}} viewBox={'0 -50 ' + (count*3) + ' 100'}><path d={path.join('')} /></svg> : null
})

const ClipArt = memo(function ClipArt({ clip, asset, x, width, total, fps, active }: ClipView & {asset?:Asset;fps:number;active:boolean}) {
  const Icon = clip.kind === 'image' ? Image : icons[clip.kind]
  const silent = (clip.kind === 'video' || clip.kind === 'audio') && !clip.volume
  return <>
    {asset?.thumbnail && clip.kind !== 'audio' && (clip.kind==='video' ? <Filmstrip {...{clip,asset,x,width,total,active}} /> :
      <span className="tl-strip" style={{ backgroundImage: 'url("' + asset.thumbnail + '")' }} />)}
    {asset?.peaks && !silent && <Wave {...{clip,asset,x,width,total}} />}
    {clip.fadeIn > 0 && <span className="tl-fade tl-fade-in" style={{width:100 * clip.fadeIn / clip.duration + '%'}}/>}
    {clip.fadeOut > 0 && <span className="tl-fade tl-fade-out" style={{width:100 * clip.fadeOut / clip.duration + '%'}}/>}
    <span className="tl-name" style={{ left:x, width }}>
      {width > 58 && <Icon/>}
      {width > 88 && (clip.grade || !!clip.effects?.length) && <Sparkles aria-label="已应用滤镜或特效" className="clip-looks" />}
      {width > 88 && clip.picture && <PictureInPicture2 aria-label="画中画"/>}
      {width > 88 && clip.cutout && <ScanFace aria-label="已抠像"/>}
      {silent && <VolumeX/>}
      {clip.speed !== 1 && <strong>{clip.speed}×</strong>}
      <span>{clip.kind === 'text' ? clip.text : clip.name}</span>
      {width > 190 && <time>{formatTime(clip.duration, fps).slice(clip.duration >= 3600 ? 0 : 3)}</time>}
    </span>
  </>
})

export default function Timeline({ draft, time, playing, selected, seek, select, change, action, addAsset, importFiles, range, onRange, activeJoin, focusJoin, editJoin, onAiClip }: Props) {
  const { project, assets } = draft
  const { clips, tracks, markers, fps } = project
  const {pairs} = junctions(project)
  const scrollRef = useRef<HTMLDivElement>(null)
  const cancelGesture = useRef<(() => void) | null>(null)
  const pendingScroll = useRef<number | null>(null)
  const [bounds, setBounds] = useState({width:1000, height:170})
  const head = bounds.width < 540 ? 98 : bounds.width < 940 ? 140 : 170
  const rowHeight = clamp(Math.floor((bounds.height - RULER - 4) / Math.max(2,tracks.length)), 40, 82)
  const compact = bounds.width < 700
  const width = Math.max(50, bounds.width-head)
  const [scroll, setScroll] = useState(0)
  const [zoom, setZoom] = useState<number | null>(null)
  const [snapping, setSnapping] = useState(true)
  const [preview, setPreview] = useState<Clip | null>(null)
  const [guide, setGuide] = useState<number | null>(null)
  const [drop, setDrop] = useState<{ start: number; trackId?: string } | null>(null)
  const [menu, setMenu] = useState<Menu | null>(null)
  const [notice, setNotice] = useState('')
  const duration = durationOf(project)
  const basePps = width / (width > 1120 ? 6 : 4)
  const length = Math.max(duration, time, preview ? end(preview) : 0, markers.at(-1) ?? 0, range?.end ?? 0)
  // Limit the scroll surface at extreme zoom: Chromium clips wide elements.
  const maxPps = Math.min(Math.max(basePps, fps * 55), 20_000_000 / Math.max(length,1))
  const fitPps = Math.min(maxPps, duration ? (width - TAIL) / duration : basePps)
  const minPps = Math.min(basePps, fitPps)
  const pps = clamp(zoom ?? minPps, minPps, maxPps)
  const canvasWidth = Math.max(width, Math.ceil(length * pps + TAIL - 1e-7))
  const selectedClip = clips.find(c => c.id === selected)
  const selectedRow = tracks.findIndex(t => t.id === (selectedClip?.trackId ?? pairs.find(j => j.left.id === activeJoin)?.left.trackId))
  const editable = selectedClip && !tracks[selectedRow]?.locked
  const inClip = editable && time >= selectedClip.start + 1 / fps - 1e-7 && time <= end(selectedClip) - 1 / fps + 1e-7
  const menuTrackIndex = tracks.findIndex(t => menu?.type === 'track' && t.id === menu.id)
  const menuTrack = tracks[menuTrackIndex]
  const assetsById = useMemo(() => new Map(assets.map(a => [a.id, a])), [assets])
  const trackNumbers = useMemo(() => {
    const numbers = new Map<string, number>()
    let audio = 0, video = 0, text = 0
    for (const track of tracks) if (track.kind === 'audio') numbers.set(track.id, ++audio)
    for (const track of [...tracks].reverse()) {
      if (track.kind !== 'audio') numbers.set(track.id, track.kind === 'video' ? ++video : ++text)
    }
    return numbers
  }, [tracks])
  const canExtract = editable && !tracks[selectedRow]?.hidden && selectedClip.kind === 'video' && !selectedClip.audioDetached &&
    assetsById.get(selectedClip.assetId || '')?.hasAudio !== false
  const byTrack = useMemo(() => {
    const result = new Map<string, Clip[]>()
    for (const clip of clips) {
      const c = preview?.id === clip.id ? preview : clip
      if (!result.has(c.trackId)) result.set(c.trackId, [])
      result.get(c.trackId)!.push(c)
    }
    return result
  }, [clips, preview])

  useLayoutEffect(() => {
    const node = scrollRef.current!
    const observer = new ResizeObserver(() => setBounds({width:node.clientWidth, height:node.clientHeight}))
    observer.observe(node)
    return () => observer.disconnect()
  }, [])

  useLayoutEffect(() => {
    const node = scrollRef.current!
    const x = time * pps
    if (pendingScroll.current !== null) {
      node.scrollLeft = pendingScroll.current
      pendingScroll.current = null
    } else if (!cancelGesture.current && (x < node.scrollLeft || x >= node.scrollLeft + width - 1)) {
      node.scrollLeft = Math.max(0, x - width * (playing ? 0.1 : 0.4))
    }
  }, [time, playing, width, pps])

  useLayoutEffect(() => {
    const node = scrollRef.current!
    if (selectedRow < 0) return
    const top = selectedRow * rowHeight
    const bottom = top + rowHeight + RULER
    if (top < node.scrollTop) node.scrollTop = top
    else if (bottom > node.scrollTop + node.clientHeight) node.scrollTop = bottom - node.clientHeight
  }, [selectedRow, selected, rowHeight])

  useEffect(() => () => cancelGesture.current?.(), [project])

  function showMenu(e: MouseEvent<HTMLElement>, type:Menu['type'], id?:string) {
    e.preventDefault()
    e.stopPropagation()
    const trigger = e.currentTarget
    if (e.type === 'contextmenu') {
      if (type === 'clip' && id) {
        const clip = clips.find(c => c.id === id)
        select(id)
        if (clip && (time < clip.start || time >= end(clip))) {
          const seconds = e.clientX ? position(e.clientX, e.clientY).seconds : clip.start
          seek(clamp(seconds,clip.start,end(clip) - 1/fps))
        } else if (playing) seek(time)
      }
      const rect = trigger.getBoundingClientRect()
      setMenu({ type, id, trigger, x:e.clientX || rect.left, y:e.clientY || rect.bottom })
    } else {
      const rect = trigger.getBoundingClientRect()
      setMenu(menu?.trigger === trigger ? null : { type, id, trigger, x:rect.left, y:rect.bottom+5 })
    }
  }

  function zoomTo(next: number, anchor = clamp(time * pps - scroll, 0, width)) {
    const value = clamp(next, minPps, maxPps)
    if (value !== pps) pendingScroll.current = (scroll + anchor) / pps * value - anchor
    setZoom(value)
  }

  useEffect(() => {
    const node = scrollRef.current!
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return
      e.preventDefault()
      zoomTo(pps * Math.pow(2, -e.deltaY * 0.003), clamp(e.clientX - node.getBoundingClientRect().left - head, 0, width))
    }
    node.addEventListener('wheel', wheel, { passive: false })
    return () => node.removeEventListener('wheel', wheel)
  })

  function patchTrack(track: Track, values: Partial<Track>) {
    change({ ...project, tracks: tracks.map(t => t === track ? { ...track, ...values } : t) })
  }

  function addTrack(kind: TrackKind) {
    const next = insertTrack(project, kind)
    change(next.project)
    requestAnimationFrame(() => {
      const node = scrollRef.current
      if (node) node.scrollTop = next.project.tracks.indexOf(next.track) * rowHeight
    })
  }

  function moveTrack(direction: number) {
    const next = [...tracks]
    next.splice(menuTrackIndex, 1)
    next.splice(menuTrackIndex + direction, 0, menuTrack)
    change({ ...project, tracks: next })
  }

  function commit(clip: Clip) {
    const old = clips.find(c => c.id === clip.id)
    if (old && old.start === clip.start && old.duration === clip.duration && old.trackId === clip.trackId) return
    change(patchClip(project, clip.id, clip))
    if (time < clip.start || time >= end(clip)) seek(clip.start)
    setNotice(clip.name + '，起点 ' + formatTime(clip.start, fps) + '，时长 ' + formatTime(clip.duration, fps))
  }

  function position(clientX: number, clientY: number) {
    const node = scrollRef.current!
    const rect = node.getBoundingClientRect()
    const x = clientX - rect.left - head
    const row = clientY - rect.top < RULER ? -1 : Math.floor((clientY - rect.top + node.scrollTop - RULER) / rowHeight)
    return { x, track: tracks[row], seconds: Math.max(0, (x + node.scrollLeft) / pps) }
  }

  function begin(e: PointerEvent<HTMLElement>, clip?: Clip, edge: Edge = 'move') {
    if (e.button !== 0 || !e.isPrimary || cancelGesture.current) return
    e.stopPropagation()
    const node = scrollRef.current!
    const { clientX, clientY, pointerId } = e
    const origin = position(clientX, clientY)
    const offset = clip ? origin.seconds - (edge === 'end' ? end(clip) : clip.start) : 0
    const targets = [0, ...(range ? [range.start, range.end] : []), ...markers, ...clips.filter(c => c !== clip).flatMap(c => [c.start, end(c)])]
    if (clip) {
      // A mouse click selects the clip but leaves Space and arrows controlling playback.
      // A keyboard user can still tab directly to a clip and nudge it with the arrows.
      e.preventDefault()
      node.focus({ preventScroll: true })
      select(clip.id)
      if (playing) seek(time)
      if (tracks.find(t => t.id === clip.trackId)?.locked) return
      targets.push(time)
    } else {
      if (clientY - node.getBoundingClientRect().top >= RULER) select(null)
      seek(snapFrame(origin.seconds, fps))
    }
    node.setPointerCapture(pointerId)
    let active = false, frame = 0, result: Clip | null = null
    const update = (pointer: globalThis.PointerEvent) => {
      const point = position(pointer.clientX, pointer.clientY)
      let { candidate, line } = snapTarget(point.seconds - offset, fps, pps,
        snapping && !pointer.altKey ? targets : [], edge === 'move' ? clip?.duration : undefined)
      if (clip) {
        const track = point.track
        const id = track && acceptsClips(track) && track.kind === trackFor(clip.kind) ? track.id : clip.trackId
        result = edge === 'move' ? moveClip(clip, candidate, id, project) : trimClip(clip, edge, candidate, draft)
        if (line !== null && Math.min(Math.abs(line - result.start), Math.abs(line - end(result))) > 1e-7) line = null
        setPreview(result)
        setGuide(line)
      } else seek(candidate)
      const speed = point.x < 0 ? Math.max(-22, point.x) : point.x > width ? Math.min(22, point.x - width) : 0
      if (speed) {
        node.scrollLeft += speed
        frame = requestAnimationFrame(() => update(pointer))
      }
    }
    const move = (pointer: globalThis.PointerEvent) => {
      if (pointer.pointerId !== pointerId || (!active && Math.hypot(pointer.clientX - clientX, pointer.clientY - clientY) < 3)) return
      active = true
      cancelAnimationFrame(frame)
      update(pointer)
    }
    const cancel = () => {
      cancelAnimationFrame(frame)
      node.removeEventListener('pointermove', move)
      node.removeEventListener('pointerup', finish)
      node.removeEventListener('lostpointercapture', cancel)
      window.removeEventListener('keydown', escape, true)
      window.removeEventListener('blur', cancel)
      if (node.hasPointerCapture(pointerId)) node.releasePointerCapture(pointerId)
      cancelGesture.current = null
      setPreview(null)
      setGuide(null)
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.stopImmediatePropagation(); cancel() }
    }
    const finish = (pointer: globalThis.PointerEvent) => {
      if (pointer.pointerId !== pointerId) return
      cancel()
      if (result) commit(result)
      else if (clip && (time < clip.start || time >= end(clip))) seek(clip.start)
    }
    cancelGesture.current = cancel
    node.addEventListener('pointermove', move)
    node.addEventListener('pointerup', finish)
    node.addEventListener('lostpointercapture', cancel)
    window.addEventListener('keydown', escape, true)
    window.addEventListener('blur', cancel)
  }

  function handleDrop(e: DragEvent, submit: boolean) {
    const { types, files } = e.dataTransfer
    if (types.includes(transitionType)) {
      e.preventDefault()
      e.stopPropagation()
      const {seconds,track} = position(e.clientX,e.clientY)
      const match = pairs.filter(j => !j.locked && !j.hidden && j.left.trackId === track?.id &&
        Math.abs(j.time-seconds)*pps <= Math.max(28,(j.effect?.duration ?? 0)*pps/2))
        .sort((a,b)=>Math.abs(a.time-seconds)-Math.abs(b.time-seconds))[0]
      e.dataTransfer.dropEffect = match ? 'copy' : 'none'
      setDrop(!submit && match ? {start:match.time,trackId:match.left.trackId} : null)
      if (submit && match) {
        const id = e.dataTransfer.getData(transitionType)
        if (transitionNames.has(id)) editJoin(match, {...match.effect,id,duration:match.effect?.duration ?? .8})
      }
      return
    }
    if (!types.includes(assetType) && !types.includes('Files')) return
    e.preventDefault()
    e.stopPropagation()
    const { seconds, track } = position(e.clientX, e.clientY)
    if (track && !acceptsClips(track)) {
      e.dataTransfer.dropEffect = 'none'
      setDrop(null)
      return
    }
    const targets = snapping && !e.altKey ? [0, time, ...(range ? [range.start, range.end] : []), ...markers, ...clips.flatMap(c => [c.start, end(c)])] : []
    const { candidate: start } = snapTarget(seconds, fps, pps, targets)
    if (!submit) {
      e.dataTransfer.dropEffect = 'copy'
      setDrop({ start, trackId: track?.id })
      return
    }
    setDrop(null)
    const id = e.dataTransfer.getData(assetType)
    if (id) addAsset(id, start, track?.id)
    else if (files.length) importFiles(Array.from(files), start, track?.id)
  }

  const line = guide ?? drop?.start
  const hasMarker = markers.some(m => Math.abs(m - time) < .5/fps)
  const gridSize = intervals(fps,pps).major * pps / fps
  const selection = range && range.end > range.start ? {
    left:range.start * pps, width:Math.max(2,(range.end-range.start)*pps)
  } : null
  const styles = {
    '--tl-head': head + 'px', '--tl-row': rowHeight + 'px', '--tl-ruler': RULER + 'px',
    '--tl-step':gridSize + 'px', '--tl-view':width + 'px',
  } as CSSProperties
  return <section className={'tl-panel' + (rowHeight < 50 ? ' tl-dense' : '')} aria-label="时间轴" style={styles}>
    <div className="tl-tools" role="group" aria-label="剪辑工具">
      <div className="tl-title">
        <Layers3/><strong>时间轴</strong>
        <button type="button" className="tl-tool tl-menu-trigger" aria-expanded={menu?.type === 'add'} data-tip="添加轨道" aria-label="添加轨道"
          onClick={e => showMenu(e, 'add')}><ListPlus /><ChevronDown/></button>
      </div>
      <div className="tl-actions">
        <Tool text="分割" label="分割 (Ctrl+B)" disabled={!inClip} onClick={() => action('split')}><Scissors /></Tool>
        {!compact && <>
          <Tool label="删除播放头左侧 (Q)" disabled={!inClip} onClick={() => action('trimStart')}><AlignStartVertical /></Tool>
          <Tool label="删除播放头右侧 (W)" disabled={!inClip} onClick={() => action('trimEnd')}><AlignEndVertical /></Tool>
          <span className="tl-divider" />
        </>}
        <Tool text="复制" label="复制片段 (Ctrl+D)" disabled={!editable} onClick={() => action('duplicate')}><Copy /></Tool>
        <Tool text="删除" label="删除片段 (Delete)" disabled={!editable} onClick={() => action('delete')}><Trash2 /></Tool>
        {!compact && <>
          <Tool label="波纹删除 (Shift+Delete)" disabled={!editable} onClick={() => action('rippleDelete')}><FoldHorizontal /></Tool>
          <Tool label="分离音频 (Ctrl+Shift+A)" disabled={!canExtract} onClick={() => action('extractAudio')}><AudioLines /></Tool>
          <span className="tl-divider"/>
        </>}
        <Tool label="添加或移除关键帧 (K)" disabled={!editable||selectedClip.kind==='audio'}
          active={!!selectedClip && keyIndex(selectedClip,time-selectedClip.start,fps)>=0} onClick={()=>action('keyframe')}><Diamond/></Tool>
        <Tool text="标记" label="添加或移除标记 (M)" active={hasMarker} onClick={() => action('marker')}><Bookmark /></Tool>
        {compact && <button type="button" className="tl-tool" data-tip="更多剪辑工具" aria-label="更多剪辑工具"
          aria-expanded={menu?.type === 'more'} onClick={e=>showMenu(e,'more')}><Ellipsis/></button>}
        {!compact && onRange && <>
          <Tool label="设置入点 (I)" disabled={!duration} onClick={() => onRange('in')}>
            <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M12 3H6v14h6M9 10h7"/></svg>
          </Tool>
          <Tool label="设置出点 (O)" disabled={!duration} onClick={() => onRange('out')}>
            <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M8 3h6v14H8m3-7H4"/></svg>
          </Tool>
          {range && <button className="tl-tool tl-range-info" type="button" aria-label="清除区间 (Alt+X)" data-tip="清除区间 (Alt+X)" onClick={() => onRange('clear')}>
            <Brackets/><span>{formatTime(range.end-range.start, fps)}</span><X/>
          </button>}
        </>}
      </div>
      {preview && <span className="tl-drag-info">起点 <time>{formatTime(preview.start,fps)}</time> 时长 <time>{formatTime(preview.duration,fps)}</time></span>}
      <div className="tl-zoom-tools">
        <Tool text="吸附" label="自动吸附 (按住 Alt 临时关闭)" active={snapping} onClick={() => setSnapping(!snapping)}><Magnet /></Tool>
        <Tool label="适应时间轴" onClick={() => {
          zoomTo(fitPps)
          scrollRef.current!.scrollLeft = 0
          pendingScroll.current = pps === fitPps ? null : 0
        }}><ScanLine /></Tool>
        <span className="tl-divider" />
        <Tool label="缩小时间轴" disabled={pps <= minPps} onClick={() => zoomTo(pps / 1.5)}><ZoomOut /></Tool>
        <input type="range" min={Math.log2(minPps)} max={Math.log2(maxPps)} step="any" value={Math.log2(pps)}
          onChange={e => zoomTo(2 ** e.currentTarget.valueAsNumber)} className="tl-zoom" aria-label="时间轴缩放" data-tip="时间轴缩放 (Ctrl + 滚轮)" />
        <Tool label="放大时间轴" disabled={pps >= maxPps} onClick={() => zoomTo(pps * 1.5)}><ZoomIn /></Tool>
      </div>
    </div>
    {menu && <MenuLayer menu={menu} close={() => setMenu(null)}>
      {menu.type === 'more' ? <>
        <button disabled={!inClip} onClick={() => action('trimStart')}><AlignStartVertical/>删除左侧<kbd>Q</kbd></button>
        <button disabled={!inClip} onClick={() => action('trimEnd')}><AlignEndVertical/>删除右侧<kbd>W</kbd></button>
        <button disabled={!editable} onClick={() => action('rippleDelete')}><FoldHorizontal/>波纹删除<kbd>Shift+Delete</kbd></button>
        <button disabled={!canExtract} onClick={() => action('extractAudio')}><AudioLines/>分离音频<kbd>Ctrl+Shift+A</kbd></button>
        {onRange && <>
          <hr/>
          <button disabled={!duration} onClick={()=>onRange('in')}><Brackets/>设置入点<kbd>I</kbd></button>
          <button disabled={!duration} onClick={()=>onRange('out')}><Brackets/>设置出点<kbd>O</kbd></button>
          <button disabled={!range} onClick={()=>onRange('clear')}><X/>清除区间<kbd>Alt+X</kbd></button>
        </>}
      </> : menu.type === 'clip' && menu.id === selected && selectedClip ? <>
        {onAiClip && <>
          <button disabled={!editable} onClick={() => onAiClip(selectedClip.id)}>
            <Sparkles/>AI 处理此{selectedClip.kind === 'text' ? (selectedClip.isCaption ? '字幕' : '文字') : '片段'}…
          </button>
          <hr/>
        </>}
        <button disabled={!inClip} onClick={() => action('split')}><Scissors/>分割<kbd>Ctrl+B</kbd></button>
        <button disabled={!inClip} onClick={() => action('trimStart')}><AlignStartVertical/>删除左侧<kbd>Q</kbd></button>
        <button disabled={!inClip} onClick={() => action('trimEnd')}><AlignEndVertical/>删除右侧<kbd>W</kbd></button>
        <hr/>
        <button disabled={!editable} onClick={() => action('duplicate')}><Copy/>复制片段<kbd>Ctrl+D</kbd></button>
        <button disabled={!editable} onClick={() => commit(moveClip(selectedClip, snapFrame(time, fps), selectedClip.trackId, project))}>
          <AlignStartVertical/>将起点移至播放头附近</button>
        {selectedClip.kind === 'video' && <button disabled={!canExtract} onClick={() => action('extractAudio')}>
          <AudioLines/>分离音频<kbd>Ctrl+Shift+A</kbd></button>}
        <hr/>
        <button disabled={!editable} onClick={() => action('rippleDelete')}><FoldHorizontal/>波纹删除<kbd>Shift+Delete</kbd></button>
        <button disabled={!editable} className="tl-danger" onClick={() => action('delete')}><Trash2/>删除片段<kbd>Delete</kbd></button>
      </> : menuTrack ? <>
        <button disabled={!menuTrackIndex} onClick={() => moveTrack(-1)}><ArrowUp />上移轨道</button>
        <button disabled={menuTrackIndex === tracks.length - 1} onClick={() => moveTrack(1)}><ArrowDown />下移轨道</button>
        <button disabled={tracks.length <= 1 || menuTrack.locked || clips.some(c => c.trackId === menuTrack.id)}
          onClick={() => change({ ...project, tracks: tracks.filter(t => t !== menuTrack) })}><Trash2 />删除空轨道</button>
      </> : kinds.map(kind => {
        const Icon = icons[kind]
        return <button key={kind} onClick={() => addTrack(kind)}><Icon />添加{labels[kind]}轨道</button>
      })}
    </MenuLayer>}
    <div className="tl-scroll" ref={scrollRef} tabIndex={-1} onScroll={e => setScroll(e.currentTarget.scrollLeft)}
      onDragOver={e => handleDrop(e, false)} onDrop={e => handleDrop(e, true)}
      onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDrop(null) }}>
      <div className="tl-board" style={{ width:head + canvasWidth }}
        onPointerDown={e => begin(e)}>
        <div className="tl-ruler">
          <div className="tl-head" onPointerDown={e => e.stopPropagation()}><Timecode time={time} fps={fps} seek={seek}/></div>
          <div className="tl-scale">
            {selection && <span className="tl-selection" style={selection} />}
            <Ticks width={width} scroll={scroll} fps={fps} pps={pps} />
            {markers.map(m => <button key={m} className="tl-marker" style={{ left: Math.max(6, m * pps) }} title={'定位标记 ' + formatTime(m, fps) + ' (M 移除)'}
              aria-label={'定位标记 ' + formatTime(m, fps)} onPointerDown={e => e.stopPropagation()} onClick={() => seek(m)}><Bookmark /></button>)}
            <span className={'tl-pointer' + (time * pps < 6 ? ' tl-at-start' : '')} style={{ left: time * pps }} role="slider" aria-label="播放位置" tabIndex={0}
              aria-valuemin={0} aria-valuemax={Math.max(duration, time)} aria-valuenow={time} aria-valuetext={formatTime(time, fps)}
              onKeyDown={e => {
                if (!['Home', 'End', 'ArrowLeft', 'ArrowRight'].includes(e.key)) return
                e.stopPropagation()
                e.preventDefault()
                seek(e.key === 'Home' ? 0 : e.key === 'End' ? duration : Math.max(0, time + (e.key === 'ArrowLeft' ? -1 : 1) / fps))
              }} />
          </div>
        </div>
        {tracks.map((track, trackIndex) => {
          const Icon = icons[track.kind]
          const menuTitle = labels[track.kind] + '轨道选项'
          const items = byTrack.get(track.id)
          const number = trackNumbers.get(track.id)
          return <div key={track.id} className={'tl-row tl-track-' + track.kind + (selectedRow === trackIndex ? ' tl-track-active' : '')}>
            <div className="tl-head" onPointerDown={e => e.stopPropagation()} onContextMenu={e => showMenu(e, 'track', track.id)}>
              <button type="button" className="tl-tool tl-menu-trigger" aria-label={menuTitle} data-tip={menuTitle} aria-expanded={menu?.id === track.id}
                onClick={e => showMenu(e, 'track', track.id)}><Icon /><span>{labels[track.kind]} {number}</span><small>{number}</small></button>
              <Tool label={track.locked ? '解锁轨道' : '锁定轨道'} onClick={() => patchTrack(track, { locked: !track.locked })}>
                {track.locked ? <LockKeyhole /> : <LockKeyholeOpen className="tl-unlocked" />}
              </Tool>
              {track.kind !== 'text' && <Tool label={track.muted ? '取消静音' : '轨道静音'} onClick={() => patchTrack(track, { muted: !track.muted })}>
                {track.muted ? <VolumeX /> : <Volume2 />}
              </Tool>}
              {(track.kind !== 'audio' || track.hidden) && <Tool label={track.hidden ? '显示轨道' : '隐藏轨道'} onClick={() => patchTrack(track, { hidden: !track.hidden })}>
                {track.hidden ? <EyeOff /> : <Eye />}
              </Tool>}
            </div>
            <div className={'tl-lane' + (drop?.trackId === track.id ? ' tl-hover' : '') + (track.locked ? ' tl-locked' : '')}
              style={{ opacity: track.hidden || (track.kind === 'audio' && track.muted) ? 0.42 : 1 }}>
              {!items?.length && acceptsClips(track) && <span className="tl-prompt">
                {track.kind === 'video' ? <><Film/>拖入视频或图片</> : track.kind === 'audio' ? <><AudioLines/>拖入音频</> : <><Type/>添加文字或字幕</>}
              </span>}
              {items?.map(c => {
                const current = c.id === selected
                const widthPx = c.duration * pps
                const x = Math.max(0,scroll - c.start * pps)
                const visible = Math.min(widthPx - x, scroll + width - c.start * pps - x)
                const name = c.kind === 'text' ? c.text : c.name
                const title = name + ' · ' + formatTime(c.duration, fps) + (track.locked ? ' · 已锁定' : ' · 方向键左右移动片段')
                return <button key={c.id} type="button" title={title} aria-label={title} aria-pressed={current}
                  className={'tl-clip tl-' + c.kind + (current ? ' tl-selected' : '') + (preview?.id === c.id ? ' tl-moving' : '')}
                  style={{ left: c.start * pps, width: Math.max(2, widthPx) }}
                  onPointerDown={e => begin(e, c)}
                  onContextMenu={e => showMenu(e, 'clip', c.id)}
                  onClick={e => { if (e.detail === 0) { select(c.id); seek(c.start) } }}
                  onKeyDown={e => {
                    if (track.locked || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return
                    e.stopPropagation()
                    e.preventDefault()
                    const steps = (e.key === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? 10 : 1)
                    select(c.id)
                    commit(moveClip(c, snapFrame(c.start + steps / fps, fps), track.id, project))
                  }}>
                  {visible > 0 && <ClipArt clip={c} x={x} width={visible} total={widthPx} fps={fps}
                    active={!playing && !preview && widthPx > 46} asset={c.assetId ? assetsById.get(c.assetId) : undefined} />}
                  {widthPx>20 && c.keyframes?.map(k=>{
                    if(k.time< -1e-7 || k.time>=c.duration-1e-7 || k.time*pps<x-8 || k.time*pps>x+visible+8) return null
                    const at=c.start+k.time
                    return <span key={k.time} title={'定位关键帧 '+formatTime(at,fps)}
                      className={'tl-diamond'+(Math.abs(time-at)<.5/fps?' current':'')}
                      style={{left:clamp(k.time*pps,11,widthPx-11)}}
                      onPointerDown={ev=>{ev.preventDefault();ev.stopPropagation();select(c.id);seek(at)}}/>
                  })}
                  {!track.locked && widthPx > 14 && <>
                    <span className="tl-edge tl-left" title="拖动调整入点" onPointerDown={e => begin(e, c, 'start')} />
                    <span className="tl-edge tl-right" title="拖动调整出点" onPointerDown={e => begin(e, c, 'end')} />
                  </>}
                </button>
              })}
              {!preview && track.kind === 'video' && pairs.map(pair => {
                if (pair.left.trackId !== track.id || pair.time*pps < scroll-12 || pair.time*pps > scroll+width+12) return null
                const active = activeJoin === pair.left.id, fx = pair.effect
                const size = Math.min(pair.left.duration,pair.right.duration)*pps
                const hovering = drop?.trackId === track.id && drop.start === pair.time
                if (size < 20 && !fx && !active && !hovering) return null
                const label = fx ? '编辑转场 ' + (transitionNames.get(fx.id) ?? '交叉溶解') : '添加转场'
                return <div className={'tl-join' + (fx ? ' has-join' : '') + (active || hovering ? ' picked' : '')}
                  style={{left:pair.time*pps,width:Math.max(0,(fx?.duration ?? 0)*pps)}} key={pair.left.id}>
                  <button type="button" disabled={track.locked || track.hidden} aria-pressed={active}
                    aria-label={label+' '+formatTime(pair.time,fps)} data-tip={label+(fx?' · '+ +fx.duration.toFixed(2)+' 秒':'')}
                    onPointerDown={event=>event.stopPropagation()} onClick={()=>focusJoin(pair)}>
                    {fx ? <ChevronsRightLeft size={15}/> : <Plus size={13}/>}
                  </button>
                </div>
              })}
            </div>
          </div>
        })}
        <div className="tl-corner" style={{ left: scroll }} onPointerDown={e => e.stopPropagation()} />
        {selection && <div className="tl-selection-body" style={{...selection,left: head + selection.left}}/>}
        {line != null && line * pps >= scroll && <div className="tl-guide" style={{ left: head + line * pps }} />}
        {time * pps >= scroll && <div className="tl-playhead" style={{ left: head + time * pps }} />}
      </div>
    </div>
    <span className="tl-announce" aria-live="polite">{notice}</span>
  </section>
}
