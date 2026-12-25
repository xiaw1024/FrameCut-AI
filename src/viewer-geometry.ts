import { clamp } from './editor'
import type { Asset, Clip, Project } from './model'
import { measureStyledText } from './typography'
import { isActive } from './viewer-media'
import { localFrame, pose } from './keyframes'
import { pictureSize } from './picture'

export interface Bounds {
  clip: Clip
  cx: number
  cy: number
  width: number
  height: number
  radians: number
  locked: boolean
}
let measuring: CanvasRenderingContext2D | null = null

// Use project pixels throughout. CSS zoom, portrait formats and DPR affect
// pointer coordinates only once, at the canvas boundary.
export function objectsAt(project: Project, assets: Asset[], time: number) {
  const result: Bounds[] = []
  for (const track of project.tracks) {
    if (track.kind === 'audio' || track.hidden) continue
    for (const original of project.clips) {
      if (original.trackId !== track.id || !isActive(original, time)) continue
      const clip = pose(original,localFrame(original,time,project.fps))
      let width: number, height: number
      if (clip.kind === 'text') {
        measuring ??= document.createElement('canvas').getContext('2d')
        if (!measuring) continue
        const box = measureStyledText(measuring,clip)
        width = box.width
        height = box.height
      } else {
        const asset = assets.find(a => a.id === clip.assetId)
        if (!asset?.width || !asset.height) continue
        const box = pictureSize(project,asset,clip.picture)
        width = box.width
        height = box.height
      }
      result.push({
        clip, locked: track.locked,
        cx: project.width * (.5 + clip.x), cy: project.height * (.5 + clip.y),
        width: width * clip.scale, height: height * clip.scale,
        radians: clip.rotation * Math.PI / 180,
      })
    }
  }
  return result
}

export function pick(objects: Bounds[], x: number, y: number, margin: number) {
  return objects.find(o => {
    if (o.locked || !o.clip.opacity) return false
    const dx = x - o.cx, dy = y - o.cy
    const cos = Math.cos(o.radians), sin = Math.sin(o.radians)
    if(o.clip.picture?.shape==='circle') return Math.hypot(dx,dy)<=o.width/2+margin
    return Math.abs(dx * cos + dy * sin) <= o.width / 2 + margin &&
      Math.abs(dy * cos - dx * sin) <= o.height / 2 + margin
  })
}

export const corners = [
  { label: '左上', x: -1, y: -1 }, { label: '右上', x: 1, y: -1 },
  { label: '左下', x: -1, y: 1 }, { label: '右下', x: 1, y: 1 },
] as const

export type Transform = Pick<Clip, 'x' | 'y' | 'scale'>
export interface Gesture {
  id: number
  box: Bounds
  x: number
  y: number
  corner?: typeof corners[number]
  transform?: Transform
}

export function transform(g: Gesture, p: Project, dx: number, dy: number, snap: number): Transform {
  const { clip, radians, width, height } = g.box
  const constrain = (v:number) => clamp(v, -1, 1)
  if (!g.corner) {
    const x = clip.x + dx / p.width, y = clip.y + dy / p.height
    return {
      x: Math.abs(x * p.width) <= snap ? 0 : constrain(x),
      y: Math.abs(y * p.height) <= snap ? 0 : constrain(y),
      scale: clip.scale,
    }
  }
  // Project the mouse delta onto the rotated diagonal. Keep the opposite
  // corner fixed so that proportional resizing never distorts the frame.
  const w = g.corner.x * width, h = g.corner.y * height
  const vx = w * Math.cos(radians) - h * Math.sin(radians)
  const vy = w * Math.sin(radians) + h * Math.cos(radians)
  const delta = (vx * dx + vy * dy) / Math.max(1, vx * vx + vy * vy)
  let scale = clamp(Math.round(clip.scale * (1 + delta) * 100) / 100, .01, 5)
  if (snap && Math.abs(scale - 1) < .015) scale = 1
  const offset = (scale / Math.max(.01, clip.scale) - 1) / 2
  return { scale, x: constrain(clip.x + offset * vx / p.width), y: constrain(clip.y + offset * vy / p.height) }
}
