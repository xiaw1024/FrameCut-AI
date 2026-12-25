import { blend, buffer, smooth, tint, type Surface, type Frame } from './transitions-compose.ts'

export function push(ctx: Surface, a: Frame, b: Frame, id: string, f: number) {
  const w = a.width, h = a.height
  if (id === 'split-slide') {
    const half = Math.round(h / 2)
    for (const [y, height, sign] of [[0, half, -1], [half, h - half, 1]]) {
      if (!height) continue
      const dx = sign * Math.round(w * f)
      ctx.drawImage(a, 0, y, w, height, dx, y, w, height)
      ctx.drawImage(b, 0, y, w, height, dx - sign * w, y, w, height)
    }
    return
  }
  const x = id === 'push-left' ? -w : id === 'push-right' ? w : 0
  const y = id === 'push-up' ? -h : id === 'push-down' ? h : 0
  const dx = Math.round(x * f), dy = Math.round(y * f)
  ctx.drawImage(a, dx, dy)
  ctx.drawImage(b, dx - x, dy - y)
}

function transform(ctx: Surface, frame: Frame, alpha: number, zoom: number, angle = 0) {
  if (alpha <= 0) return
  const w = frame.width, h = frame.height
  // Cover all four corners at any rotation, also for 9:16 and cinematic crops.
  const fill = Math.abs(Math.cos(angle)) + Math.abs(Math.sin(angle)) * Math.max(w / h, h / w)
  const z = Math.max(fill, zoom)
  ctx.save()
  ctx.globalAlpha = alpha
  ctx.globalCompositeOperation = 'lighter'
  ctx.translate(w / 2, h / 2)
  ctx.rotate(angle)
  ctx.scale(z, z)
  ctx.drawImage(frame, -w / 2, -h / 2)
  ctx.restore()
}

export function camera(ctx: Surface, a: Frame, b: Frame, id: string, f: number) {
  const phase = smooth((f - .24) / .52)
  if (id === 'spin') {
    transform(ctx, a, 1 - phase, 1, f * 1.24)
    transform(ctx, b, phase, 1, (f - 1) * 1.24)
  } else if (id === 'beat') {
    const pulse = Math.sin(Math.PI * f)
    const scale = 1 + .44 * pulse ** 14 + .09 * Math.sin(3 * Math.PI * f) ** 4
    const cut = smooth((f - .41) / .18)
    transform(ctx, a, 1 - cut, scale)
    transform(ctx, b, cut, scale)
  } else {
    const inwards = id === 'zoom-in'
    transform(ctx, a, 1 - phase, inwards ? 1 + f * 1.55 : 1)
    transform(ctx, b, phase, inwards ? 1 : 1 + (1 - f) * 1.55)
  }
}

export function smear(ctx: Surface, a: Frame, b: Frame, id: string, f: number) {
  const w = a.width, h = a.height
  const peak = Math.sin(Math.PI * f)
  const mixed = buffer(0, w, h)
  if (id === 'whip') push(mixed, a, b, 'push-left', smooth(f))
  else blend(mixed, a, b, smooth((f - .22) / .56))
  if (id === 'blur') {
    const blur = Math.min(w, h) * .022 * peak
    const scale = 1 + .15 * peak
    ctx.filter = 'blur(' + blur + 'px)'
    ctx.drawImage(mixed.canvas, w * (1 - scale) / 2, h * (1 - scale) / 2, w * scale, h * scale)
    return
  }
  // Render a horizontal stretch of the exposure, then combine seven weighted
  // taps. An oversized source keeps the left and right edges fully covered.
  const len = w * peak * (id === 'whip' ? .084 : .05)
  const exposure = smooth(peak * 3)
  if (exposure < 1) {
    ctx.globalAlpha = 1 - exposure
    ctx.drawImage(mixed.canvas, 0, 0)
    if (exposure < .001) return
  }
  const source = buffer(1, Math.max(1, Math.round(w / 5)), h)
  source.drawImage(mixed.canvas, 0, 0, source.canvas.width, h)
  ctx.globalCompositeOperation = 'lighter'
  for (let i = -3; i <= 3; i++) {
    ctx.globalAlpha = exposure * (4 - Math.abs(i)) / 16
    ctx.drawImage(source.canvas, len * (i / 3 - 1), 0, w + 2 * len, h)
  }
}

export function flip(ctx: Surface, a: Frame, b: Frame, f: number) {
  const w = a.width, h = a.height
  const fold = Math.abs(Math.cos(Math.PI * f))
  const width = Math.round(w * fold), left = Math.floor((w - width) / 2)
  blend(ctx, a, b, f)
  tint(ctx, '#09101c', (1 - fold) * .68)
  if (!width) return
  ctx.clearRect(left, 0, width, h)
  ctx.drawImage(f < .5 ? a : b, left, 0, width, h)
  const mask = new Path2D()
  mask.rect(left, 0, width, h)
  ctx.clip(mask)
  tint(ctx, '#ffefd3', .54 * (1 - fold))
}

export function cube(ctx: Surface, a: Frame, b: Frame, f: number) {
  const w = a.width, h = a.height
  const angle = Math.PI * .5 * f
  const seam = Math.round(w * Math.cos(angle) / (Math.cos(angle) + Math.sin(angle)))
  if (seam > 0) ctx.drawImage(a, 0, 0, seam, h)
  if (seam < w) ctx.drawImage(b, seam, 0, w - seam, h)
  const shade = ctx.createLinearGradient(0, 0, w, 0)
  shade.addColorStop(0, 'rgba(0,0,0,.6)')
  shade.addColorStop(seam / w, 'rgba(0,0,0,.14)')
  shade.addColorStop(seam / w, 'rgba(255,255,255,.21)')
  shade.addColorStop(1, 'rgba(0,0,0,.37)')
  tint(ctx, shade, Math.sin(Math.PI * f))
}
