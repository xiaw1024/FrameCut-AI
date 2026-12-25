export type Surface = CanvasRenderingContext2D
export type Frame = HTMLCanvasElement

export function smooth(t: number) {
  const p = Math.min(1, Math.max(0, t))
  return p * p * (3 - 2 * p)
}

// The two sources are premultiplied RGBA. Source-over with two lowered alpha
// values would dim even a blend of two completely opaque frames.
export function blend(ctx: Surface, a: Frame, b: Frame, p: number) {
  ctx.save()
  if (p < 1) {
    ctx.globalAlpha = 1 - p
    ctx.drawImage(a, 0, 0)
  }
  if (p > 0) {
    ctx.globalAlpha = p
    ctx.globalCompositeOperation = 'lighter'
    ctx.drawImage(b, 0, 0)
  }
  ctx.restore()
}

export function tint(ctx: Surface, paint: string | CanvasGradient, alpha: number) {
  ctx.save()
  ctx.globalCompositeOperation = 'source-atop'
  ctx.fillStyle = paint
  ctx.globalAlpha = Math.min(1, Math.max(0, alpha))
  ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height)
  ctx.restore()
}

// Clip each source separately. Transparent pixels in the incoming frame must
// reveal lower tracks, never the outgoing frame they have already replaced.
export function partition(ctx: Surface, a: Frame, b: Frame, incoming: Path2D, dx = 0) {
  const outgoing = new Path2D(incoming)
  outgoing.rect(0, 0, a.width, a.height)
  ctx.save()
  ctx.clip(outgoing, 'evenodd')
  ctx.drawImage(a, 0, 0)
  ctx.restore()
  ctx.save()
  ctx.globalCompositeOperation = 'lighter'
  ctx.clip(incoming, 'evenodd')
  ctx.drawImage(b, dx, 0)
  ctx.restore()
}

// A fixed number of scratch surfaces shared by every transition; the caller
// consumes each one synchronously before it can be reused at a different size.
const buffers: Surface[] = []
export function buffer(slot: number, width: number, height: number) {
  const ctx = buffers[slot] ??= document.createElement('canvas').getContext('2d')!
  if (ctx.canvas.width !== width || ctx.canvas.height !== height) {
    ctx.canvas.width = width
    ctx.canvas.height = height
  } else ctx.clearRect(0, 0, width, height)
  return ctx
}
