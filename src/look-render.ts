import type { Clip, ClipEffect, Grade } from './model.ts'
import { effectTime } from './look-state.ts'
import { drawGrade, filters } from './grading.ts'
import { drawOptic, optics } from './optics.ts'
import { drawAtmosphere, atmospheres } from './atmosphere.ts'
import { drawReveal, reveals } from './reveals.ts'
import { applyArea } from './area.ts'

export type Look = {
  id: string; name: string; category: string; tags: string
  animated?: boolean; featured?: boolean; strength?: number
}
export const grades: Look[] = filters
const outNames: Record<string,string> = {
  'rev-left':'向左滑出', 'rev-up':'向下沉落', 'rev-focus':'渐变柔焦', 'rev-zoom':'拉远消失',
  'rev-pop':'弹性收缩', 'rev-circle':'圆形收拢', 'rev-spin':'旋转消失', 'rev-curtain':'双合幕',
}
const entrances = reveals.map(fx => ({...fx, category:'入场', tags:fx.tags.replace('入场 出场 ', '')+' 动画 转场 片头'}))
const exits = entrances.map(fx => ({...fx, id:fx.id+'-out', category:'出场', featured:false, name:outNames[fx.id] ?? fx.name,
  tags:fx.tags.replace('片头','片尾')}))
export const effects: Look[] = [...optics, ...atmospheres, ...entrances, ...exits]
export const effectCount = effects.length - exits.length
export const gradeIndex = new Map(grades.map(g => [g.id, g]))
export const effectIndex = new Map(effects.map(fx => [fx.id, fx]))
export const newEffect = (look: Look, strength = look.strength ?? .75): ClipEffect => ({id: look.id, strength, speed: 1})

type Surface = CanvasRenderingContext2D
type Pool = {
  buffers: Surface[]
  cached?: { source: WeakRef<CanvasImageSource>; id: string; strength: number }
}
const pools = new WeakMap<Surface, Pool>()

function buffer(pool: Pool, slot: number, w: number, h: number) {
  const ctx = pool.buffers[slot] ??= document.createElement('canvas').getContext('2d')!
  const canvas = ctx.canvas
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w
    canvas.height = h
  } else ctx.clearRect(0, 0, w, h)
  return ctx
}

type Treatment = {grade?: Grade; effects?: ClipEffect[]; duration: number}

// One surface for the resized/graded source and at most two for the layer
// stack. Each viewer, export and thumbnail renderer has an isolated pool.
export function renderLooks(output: Surface, source: CanvasImageSource, clip: Treatment, w: number, h: number, local: number) {
  const grade = clip.grade?.strength && !clip.grade.disabled && gradeIndex.has(clip.grade.id) ? clip.grade : undefined
  const layers = []
  for (const fx of clip.effects ?? []) {
    const at = effectTime(fx, local, clip.duration)
    if (at && effectIndex.has(fx.id)) layers.push({fx, at})
  }
  if (!grade && !layers.length) return source
  let pool = pools.get(output)
  if (!pool) {
    pool = { buffers: [] }
    pools.set(output, pool)
  }
  const cache = pool.cached
  const reusable = source instanceof HTMLImageElement || source instanceof ImageBitmap
  let image = pool.buffers[0]?.canvas
  if (!reusable || cache?.source.deref() !== source || image?.width !== w || image?.height !== h ||
    cache.id !== (grade?.id ?? '') || cache.strength !== (grade?.strength ?? 0)) {
    pool.cached = undefined
    const ctx = buffer(pool, 0, w, h)
    ctx.save()
    if (grade) drawGrade(ctx, source, grade.id, grade.strength)
    else ctx.drawImage(source, 0, 0, w, h)
    ctx.restore()
    image = ctx.canvas
    if (reusable) pool.cached = {source:new WeakRef(source), id: grade?.id ?? '', strength: grade?.strength ?? 0}
  }
  for (const [i, {fx, at}] of layers.entries()) {
    const ctx = buffer(pool, 1 + i % 2, w, h)
    const reveal = fx.id.startsWith('rev-')
    const reverse = reveal && fx.id.endsWith('-out')
    const paint = reveal ? drawReveal : fx.id.startsWith('atm-') ? drawAtmosphere : drawOptic
    ctx.save()
    paint(ctx, image, reverse ? fx.id.slice(0, -4) : fx.id, fx.strength, at.time, reverse ? 1 - at.progress : at.progress)
    ctx.restore()
    if (fx.area) applyArea(ctx, image, fx.area)
    image = ctx.canvas
  }
  return image
}

export function processedSource(ctx: Surface, source: CanvasImageSource, clip: Clip, w: number, h: number, local: number) {
  if (!clip.grade && !clip.effects?.length) return source
  // Work at the fitted output size. Allow extra detail when zoomed without
  // allocating buffers proportional to a 500% crop.
  const scale = Math.min(Math.max(1, clip.scale), Math.max(1, 2560 / Math.max(w, h)))
  return renderLooks(ctx, source, clip, Math.max(1, Math.round(w * scale)), Math.max(1, Math.round(h * scale)), local)
}
