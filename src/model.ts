import type { TextStyle } from './typography-types.ts'
import type { Keyframe } from './keyframes.ts'
import type { Picture } from './picture.ts'
import type { Cutout } from './cutout-types.ts'

export type AssetKind = 'image' | 'video' | 'audio'
export type Kind = AssetKind | 'text'
export type TrackKind = 'video' | 'audio' | 'text'
export type Asset = {
  id: string; kind: AssetKind; name: string; file: File; url: string
  duration: number; width: number; height: number
  thumbnail?: string; peaks?: number[]; hasAudio?: boolean
  previewColor?: VideoColorSpaceInit
}
export type Grade = { id: string; strength: number; disabled?: boolean }
export type EffectArea = { shape: 'rect' | 'ellipse'; x: number; y: number; width: number; height: number; invert: boolean }
// Seconds relative to clip start. After trimming, start can be negative to
// preserve the original motion phase and end can extend beyond the new cut.
export type ClipEffect = Grade & { speed: number; start?: number; end?: number; area?: EffectArea }
export type Clip = {
  keyframes?: Keyframe[]
  picture?: Picture
  cutout?: Cutout
  typography?: TextStyle
  isCaption?: boolean
  textOffset?: number
  grade?: Grade
  effects?: ClipEffect[]
  audioDetached?: boolean
  id: string; trackId: string; assetId?: string; kind: Kind; name: string
  start: number; duration: number; offset: number; speed: number
  volume: number; opacity: number; scale: number; x: number; y: number; rotation: number
  flip: boolean; brightness: number; contrast: number; saturation: number
  fadeIn: number; fadeOut: number
  text: string; fontSize: number; fontFamily: string; color: string; bold: boolean
  align: 'left' | 'center' | 'right'; shadow: boolean; background: boolean
}
export type Track = { id: string; kind: TrackKind; muted: boolean; hidden: boolean; locked: boolean }
export type Transition = {
  from: string; to: string; id: string; duration: number
  easing?: 'linear' | 'smooth' | 'in' | 'out'
  smoothAudio?: boolean
}
export type Project = {
  transitions?: Transition[]
  range?: {start:number; end:number}
  name: string; width: number; height: number; fps: number; background: string
  tracks: Track[]; clips: Clip[]; markers: number[]
}
export type Draft = {project: Project; assets: Asset[]}
// Times in seconds, offset in source seconds. First track on top. Hidden tracks are silent.
// volume 0..2, opacity 0..1, speed/scale/brightness/contrast/saturation 1 = normal,
// x/y center offset in fractions of canvas width/height, rotation degrees, fontSize in project pixels.
export const durationOf = (p: Project) => p.clips.reduce((max, c) => Math.max(max, c.start + c.duration), 0)
export const snapFrame = (t: number, fps: number) => Math.round(t * fps) / fps
export const uid = () => crypto.randomUUID?.() ??
  Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2,'0')).join('')
export const formatTime = (time: number, fps?: number) => {
  const t = Math.max(0, time) + 1e-7
  const pad = (n: number) => String(Math.floor(n)).padStart(2, '0')
  return [pad(t / 3600), pad(t / 60 % 60), pad(t % 60), ...(fps ? [pad(t % 1 * fps)] : [])].join(':')
}
