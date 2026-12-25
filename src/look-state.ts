import type { Clip, ClipEffect } from './model.ts'

export function effectTime(fx: ClipEffect, local: number, duration: number) {
  const start = fx.start ?? 0
  const span = (fx.end ?? duration) - start
  const elapsed = local - start
  if (fx.disabled || !fx.strength || elapsed < -1e-7 || elapsed + 1e-7 >= span) return null
  return { time: Math.max(0, elapsed) * fx.speed, progress: Math.max(0, elapsed) / span }
}

// A cut changes the visible window only. Stretching from the duration field
// instead maps the window to the new length, preserving its relative position.
export function cutEffects(c: Clip, left: number, duration: number) {
  if (!c.effects?.length) return {}
  const effects = c.effects.map(fx => ({
    ...fx, start: (fx.start ?? 0) - left, end: (fx.end ?? c.duration) - left,
  })).filter(fx => fx.start + 1e-7 < duration && fx.end > 1e-7)
  return {effects}
}

export function stretchEffects(c: Clip, duration: number) {
  if (!c.effects?.length) return {}
  const ratio = duration / c.duration
  return { effects: c.effects.map(fx => ({ ...fx,
    start: fx.start == null ? undefined : fx.start * ratio,
    end: fx.end == null ? undefined : fx.end * ratio,
  })) }
}
