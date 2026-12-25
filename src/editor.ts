import { durationOf, snapFrame, uid } from './model.ts'
import { cutEffects, stretchEffects } from './look-state.ts'
import { audioEnvelope, reconcileTransitions } from './junctions.ts'
import { shiftKeys, stretchKeys } from './keyframes.ts'
import type { Asset, Clip, Draft, Kind, Project, Track, TrackKind } from './model.ts'

export const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n))
export const trackFor = (kind: Kind) => kind === 'image' ? 'video' : kind
export const newTrack = (kind: TrackKind): Track => ({ id: uid(), kind, muted: false, hidden: false, locked: false })
export const blank = (): Draft => ({
  assets: [],
  project: {
    name: '未命名项目', width: 1920, height: 1080, fps: 30, background: '#000000',
    tracks: [newTrack('video'), newTrack('audio')], clips: [], markers: [],
  },
})

export const transformDefaults = { opacity: 1, scale: 1, rotation: 0, x: 0, y: 0, flip: false }
export const colorDefaults = { brightness: 1, contrast: 1, saturation: 1 }
export function createClip(p: Project, asset?: Asset, overrides: Partial<Clip> = {}): Clip {
  return {
    ...transformDefaults, ...colorDefaults, id: uid(), assetId: asset?.id, kind: asset?.kind ?? 'text',
    name: asset?.name ?? '默认文本', start: 0, offset: 0, trackId: '',
    duration: Math.max(1 / p.fps, snapFrame(asset?.duration ?? 3, p.fps)),
    speed: 1, volume: 1, fadeIn: 0, fadeOut: 0,
    text: '默认文本', fontSize: Math.round(p.height * .08), fontFamily: 'Microsoft YaHei',
    color: '#ffffff', align: 'center', bold: true, shadow: true, background: false,
    ...overrides,
  }
}

export function insertTrack(p: Project, kind: TrackKind) {
  const track = newTrack(kind)
  const tracks = [...p.tracks]
  const index = kind === 'audio' ? tracks.length : kind === 'text' ? 0 : tracks.findIndex(t => t.kind !== 'text')
  tracks.splice(index === -1 ? tracks.length : index, 0, track)
  return { project: { ...p, tracks }, track }
}

// Older projects can contain a hidden audio lane. Leave it untouched until revealed.
export const acceptsClips = (t: Track) => !t.locked && (t.kind !== 'audio' || !t.hidden)

// An explicit drop prefers its target lane. Appending in the library uses the main lane.
export function place(p: Project, clip: Clip, at?: number, trackId?: string) {
  const kind = trackFor(clip.kind)
  let compatible = p.tracks.filter(t => t.kind === kind && acceptsClips(t))
  if (kind === 'audio' && !compatible.some(t => t.id === trackId) && compatible.some(t => !t.muted)) {
    compatible = compatible.filter(t => !t.muted)
  }
  const main = compatible.find(t => t.id === trackId) ?? compatible.at(-1)
  const start = typeof at === 'number' ? Math.max(0, snapFrame(at, p.fps)) :
    p.clips.reduce((e, c) => c.trackId === main?.id ? Math.max(e, c.start + c.duration) : e, 0)
  const fits = (track: Track) => !p.clips.some(c => c.trackId === track.id &&
    c.start + c.duration > start + 1e-6 && start + clip.duration > c.start + 1e-6)
  let track = main && fits(main) ? main : compatible.find(fits)
  if (!track) {
    const added = insertTrack(p, kind)
    p = added.project
    track = added.track
  }
  const placed = { ...clip, trackId: track.id, start }
  return { project: { ...p, clips: [...p.clips, placed] }, placed }
}

export function patchClip(p: Project, id: string, patch: Partial<Clip>) {
  return { ...p, clips: p.clips.map(c => c.id === id ? { ...c, ...patch } : c) }
}

// A duration/speed change ripples only when it would otherwise overlap the following clip.
export function changeLength(p: Project, clip: Clip, duration: number, speed = clip.speed) {
  const len = Math.max(1 / p.fps, snapFrame(duration, p.fps))
  const after = p.clips.filter(c => c.trackId === clip.trackId && c.start > clip.start)
  const move = Math.max(0, clip.start + len - Math.min(...after.map(c => c.start)))
  const clips = p.clips.map(c => {
    if (c.id === clip.id) return { ...clip, ...stretchEffects(clip, len), ...stretchKeys(clip,len,p.fps), speed, duration: len, fadeIn: Math.min(len, clip.fadeIn), fadeOut: Math.min(len, clip.fadeOut) }
    return move && after.includes(c) ? { ...c, start: c.start + move } : c
  })
  return reconcileTransitions({ ...p, clips })
}

export type Cut = 'split' | 'trimStart' | 'trimEnd'
export function cut(p: Project, c: Clip, time: number, op: Cut) {
  const t = snapFrame(time, p.fps)
  const left = t - c.start, right = c.duration - left
  if (Math.min(left, right) < 1 / p.fps - 1e-6) return null
  const a = { ...c, ...cutEffects(c, 0, left), duration: left, fadeIn: Math.min(left, c.fadeIn), fadeOut: op === 'split' ? 0 : Math.min(c.fadeOut, left) }
  const b = { ...c, ...cutEffects(c, left, right), ...shiftKeys(c,left), start: t, duration: right, offset: c.offset + left * c.speed,
    textOffset:c.kind === 'text' && c.typography?.animation ? (c.textOffset ?? 0) + left : c.textOffset,
    fadeIn: op === 'split' ? 0 : Math.min(c.fadeIn, right), fadeOut: Math.min(c.fadeOut, right) }
  let pieces = op === 'trimStart' ? [b] : [a]
  if (op === 'split') pieces = [a, { ...b, id: uid() }]
  const selected = pieces.at(-1)!.id
  // Splitting a connected clip leaves its entrance on the left piece and
  // transfers only the outgoing junction to the new right piece.
  const transitions = p.transitions?.map(t => op === 'split' && t.from === c.id ? {...t,from:selected} : t)
  return { project: reconcileTransitions({ ...p, transitions, clips: p.clips.flatMap(item => item.id === c.id ? pieces : [item]) }), selected }
}

export function marker(p: Project, t: number) {
  t = snapFrame(t, p.fps)
  const other = p.markers.filter(m => Math.abs(m - t) > .5 / p.fps)
  const markers = other.length === p.markers.length ? [...other, t].sort((a, b) => a - b) : other
  return { ...p, markers }
}

export function previewTime(p: Project, time: number) {
  const end = durationOf(p)
  return end && Math.abs(time - end) < 1e-6 ? Math.max(0, end - .5 / p.fps) : time
}

// Ripple editing affects only the selected lane, leaving overlays and locked tracks intact.
export function removeClip(p: Project, clip: Clip, ripple: boolean) {
  if (p.tracks.find(t => t.id === clip.trackId)?.locked) return p
  return reconcileTransitions({ ...p, clips: p.clips.filter(c => c.id !== clip.id).map(c =>
    ripple && c.trackId === clip.trackId && c.start >= clip.start + clip.duration - 1e-7
      ? { ...c, start: Math.max(0, c.start - clip.duration) } : c) })
}

// Preserve the source mix without changing the state of unrelated clips on an existing lane.
export function detachedAudioTrack(project: Project, muted: boolean, clips: Clip[]) {
  const available = project.tracks.find(t => t.kind === 'audio' && acceptsClips(t) && t.muted === muted &&
    !project.clips.some(c => c.trackId === t.id && clips.some(clip =>
      c.start < clip.start + clip.duration - 1e-6 && c.start + c.duration > clip.start + 1e-6)))
  if (available) return {project,track:available}
  const track = {...newTrack('audio'),muted}
  return {project:{...project,tracks:[...project.tracks,track]},track}
}

export function extractAudio(p: Project, c: Clip, asset?: Asset) {
  const source = p.tracks.find(t => t.id === c.trackId)
  if (c.kind !== 'video' || c.audioDetached || !asset || asset.hasAudio === false ||
    !source || source.locked || source.hidden) return
  const {project,track} = detachedAudioTrack(p,source.muted,[c])
  const silent = patchClip(project, c.id, {audioDetached:true,volume:0})
  const {fadeIn,fadeOut} = audioEnvelope(p,c)
  const placed = createClip(p, asset, {kind:'audio', name:'音频 · ' + c.name, trackId:track.id,
    start:c.start, duration:c.duration, offset:c.offset, speed:c.speed, volume:c.volume, fadeIn, fadeOut})
  return {project:{...silent,clips:[...silent.clips,placed]},placed}
}

export function playbackRange(p: Project) {
  if (!p.range) return null
  const end = Math.min(p.range.end,durationOf(p))
  if (end - p.range.start < 1/p.fps - 1e-7) return null
  return {start:p.range.start,end}
}

export function setRange(p: Project, edge: 'in'|'out'|'clear', time: number): Project {
  if (edge === 'clear') return { ...p, range: undefined }
  const d = durationOf(p), f = 1 / p.fps
  if (d < f - 1e-7) return p
  const old = playbackRange(p)
  const t = clamp(snapFrame(time,p.fps),0,d)
  if (edge === 'in') {
    const start = Math.min(t,d-f)
    return { ...p,range:{start:Math.max(0,start),end:old && old.end - start >= f - 1e-7 ? old.end : d} }
  }
  const end = Math.max(t,f)
  return { ...p,range:{start:old && end - old.start >= f - 1e-7 ? old.start : 0,end} }
}
