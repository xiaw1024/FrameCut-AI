import { buffer, partition, smooth, type Surface, type Frame } from './transitions-compose.ts'

const tau = 2 * Math.PI
function diagonal(w: number, h: number, top: number, bottom: number) {
  const path = new Path2D()
  path.moveTo(0, 0)
  path.lineTo(top * w, 0)
  path.lineTo(bottom * w, h)
  path.lineTo(0, h)
  path.closePath()
  return path
}

export function wipe(ctx: Surface, a: Frame, b: Frame, id: string, f: number) {
  const w = a.width, h = a.height, cx = w / 2, cy = h / 2
  const radius = Math.hypot(cx, cy)
  const mask = new Path2D()
  switch (id) {
    case 'slide': {
      const x = Math.round(w * (1 - f))
      mask.rect(x, 0, w - x, h)
      return partition(ctx, a, b, mask, x)
    }
    case 'wipe':
      mask.rect(0, 0, Math.round(w * f), h)
      break
    case 'diagonal':
      return partition(ctx, a, b, diagonal(w, h, 2 * f, 2 * f - 1))
    case 'iris':
      mask.arc(cx, cy, radius * f, 0, tau)
      break
    case 'blinds':
      for (let i = 0; i < 8; i++) mask.rect(0, h * i / 8, w, h * f / 8)
      break
    case 'curtain': {
      const left = Math.round(cx * (1 - f))
      mask.rect(left, 0, Math.round(cx * (1 + f)) - left, h)
      break
    }
    case 'clock': case 'shutter': {
      const n = id === 'clock' ? 1 : 6
      for (let i = 0; i < n; i++) {
        const angle = tau * (i / n - .25)
        mask.moveTo(cx, cy)
        mask.arc(cx, cy, radius + 1, angle, angle + f * tau / n)
        mask.closePath()
      }
      break
    }
    case 'diamond':
      mask.moveTo(cx, cy - h * f)
      mask.lineTo(cx + w * f, cy)
      mask.lineTo(cx, cy + h * f)
      mask.lineTo(cx - w * f, cy)
      mask.closePath()
      break
    case 'wave':
      mask.moveTo(0, h)
      for (let i = 0; i <= 48; i++) {
        const x = i / 48
        const crest = Math.sin(Math.PI * f) * Math.sin(tau * (1.6 * x - f))
        mask.lineTo(w * x, h * (1 - f + .065 * crest))
      }
      mask.lineTo(w, h)
      mask.closePath()
      break
    case 'checker': {
      const cols = Math.round(6 * w / Math.min(w, h)), rows = Math.round(6 * h / Math.min(w, h))
      const tw = w / cols, th = h / rows
      for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
        const delay = (x + y) % 2 ? .4 : 0
        const half = smooth((f - delay) / .6) / 2
        mask.rect((x + .5 - half) * tw, (y + .5 - half) * th, half * 2 * tw, half * 2 * th)
      }
      break
    }
    case 'strips':
      for (let i = 0; i < 9; i++) {
        const edge = h * smooth((f - i * .055) / .56)
        mask.rect(i * w / 9, 0, w / 9, edge)
      }
      break
    case 'ripple':
      for (let i = 0; i < 6; i++) {
        const amount = smooth((f - i * .11) / .45)
        if (amount === 0) continue
        for (const r of [radius * i / 6, radius * (i + amount) / 6]) {
          mask.moveTo(cx + r, cy)
          mask.arc(cx, cy, r, 0, tau)
        }
      }
      break
  }
  partition(ctx, a, b, mask)
}

// A tapered fold, its highlight and the shadow cast onto the next page use
// one shared seam so the illusion holds for both portrait and landscape.
export function pageTurn(ctx: Surface, a: Frame, b: Frame, f: number) {
  const w = a.width, h = a.height, amount = Math.sin(Math.PI * f)
  const top = 1 - f + .11 * amount, bottom = 1 - f - .11 * amount
  partition(ctx, b, a, diagonal(w, h, top, bottom))
  const slope = (bottom - top) * w / h
  const intercept = top * w
  const width = w * .2 * amount
  if (width < .01) return
  const layer = buffer(2, w, h)
  layer.save()
  layer.transform(1, 0, slope, 1, intercept, 0)
  const shade = layer.createLinearGradient(-width, 0, width / 2, 0)
  shade.addColorStop(0, 'rgba(20,10,16,0)')
  shade.addColorStop(.29, 'rgba(32,19,12,.19)')
  shade.addColorStop(.3, 'rgba(255,246,225,.78)')
  shade.addColorStop(.49, 'rgba(255,255,246,.95)')
  shade.addColorStop(.64, 'rgba(177,164,151,.9)')
  shade.addColorStop(.665, 'rgba(53,39,34,.66)')
  shade.addColorStop(.667, 'rgba(0,0,0,.4)')
  shade.addColorStop(1, 'rgba(0,0,0,0)')
  layer.fillStyle = shade
  layer.fillRect(-width, 0, width * 1.5, h)
  layer.restore()
  ctx.globalCompositeOperation = 'source-atop'
  ctx.globalAlpha = Math.min(1, amount * 4)
  ctx.drawImage(layer.canvas, 0, 0)
}

export function sweep(ctx: Surface, a: Frame, b: Frame, f: number) {
  const w = a.width, h = a.height
  const top = 1.3 * f, bottom = top - .3
  partition(ctx, a, b, diagonal(w, h, top, bottom))
  const x = top * w
  const slope = .3 * w / h
  const dx = Math.min(w, h) * .16 / Math.hypot(1, slope)
  const layer = buffer(2, w, h)
  const glow = layer.createLinearGradient(x - dx, -slope * dx, x + dx, slope * dx)
  glow.addColorStop(0, 'rgba(60,180,255,0)')
  glow.addColorStop(.45, 'rgba(120,200,255,.5)')
  glow.addColorStop(.5, 'white')
  glow.addColorStop(.55, 'rgba(150,225,255,.65)')
  glow.addColorStop(1, 'rgba(100,200,255,0)')
  layer.fillStyle = glow
  layer.fillRect(0, 0, w, h)
  ctx.globalCompositeOperation = 'source-atop'
  ctx.globalAlpha = Math.min(1, Math.sin(Math.PI * f) * 4)
  ctx.drawImage(layer.canvas, 0, 0)
}
