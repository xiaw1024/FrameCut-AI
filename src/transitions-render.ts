import { blend, buffer, smooth, tint, type Surface, type Frame } from './transitions-compose.ts'
import { pageTurn, sweep, wipe } from './transitions-masks.ts'
import { camera, cube, flip, push, smear } from './transitions-motion.ts'

function light(ctx: Surface, a: Frame, b: Frame, id: string, f: number) {
  const w = a.width, h = a.height, radius = Math.hypot(w, h)
  const peak = Math.sin(Math.PI * f)
  const x = w * (1.6 * f - .3), y = h * (.62 - .24 * f)
  blend(ctx, a, b, smooth((f - .23) / .54))
  if (id === 'flash') {
    const burst = ctx.createRadialGradient(w * .5, h * .5, 0, w * .5, h * .5, radius * .55)
    burst.addColorStop(0, 'white')
    burst.addColorStop(.52, 'rgba(255,255,248,.97)')
    burst.addColorStop(1, 'rgba(255,214,160,.68)')
    tint(ctx, burst, peak ** 10)
  } else if (id === 'leak') {
    const leak = ctx.createRadialGradient(x, h * .18, 0, x, h * .18, radius * .72)
    leak.addColorStop(0, 'rgba(255,252,197,.98)')
    leak.addColorStop(.26, 'rgba(255,184,77,.9)')
    leak.addColorStop(.57, 'rgba(255,72,13,.58)')
    leak.addColorStop(1, 'rgba(255,25,0,0)')
    tint(ctx, leak, peak)
    const edge = ctx.createLinearGradient(x - w * .16, 0, x + w * .2, h * .07)
    edge.addColorStop(0, 'rgba(255,100,0,0)')
    edge.addColorStop(.52, 'rgba(255,236,185,.84)')
    edge.addColorStop(1, 'rgba(255,60,12,0)')
    tint(ctx, edge, peak)
  } else if (id === 'prism') {
    const span = Math.min(w, h) * .52
    const glass = ctx.createLinearGradient(x - span, y - span * .54, x + span, y + span * .54)
    glass.addColorStop(0, 'rgba(170,76,255,0)')
    glass.addColorStop(.23, '#806aff')
    glass.addColorStop(.39, '#47e6ff')
    glass.addColorStop(.5, '#fafff5')
    glass.addColorStop(.62, '#ffec75')
    glass.addColorStop(.75, '#ff8157')
    glass.addColorStop(1, 'rgba(255,79,187,0)')
    tint(ctx, glass, .68 * peak)
  } else {
    const flare = ctx.createRadialGradient(x, y, 0, x, y, radius * .32)
    flare.addColorStop(0, 'white')
    flare.addColorStop(.12, 'rgba(198,235,255,.93)')
    flare.addColorStop(.4, 'rgba(82,158,255,.42)')
    flare.addColorStop(1, 'rgba(90,88,255,0)')
    tint(ctx, flare, peak)
    const streak = ctx.createLinearGradient(0, y - .04 * h, 0, y + .04 * h)
    streak.addColorStop(0, 'rgba(180,214,255,0)')
    streak.addColorStop(.46, 'rgba(160,218,255,.68)')
    streak.addColorStop(.5, 'white')
    streak.addColorStop(.54, 'rgba(160,218,255,.68)')
    streak.addColorStop(1, 'rgba(180,214,255,0)')
    tint(ctx, streak, peak)
  }
}

function glitch(ctx: Surface, frame: Frame, f: number) {
  const w = frame.width, h = frame.height
  const peak = Math.sin(Math.PI * f)
  for (let i = 0; i < 14; i++) {
    const y = Math.round(h * i / 14), dh = Math.round(h * (i + 1) / 14) - y
    const n = Math.sin(31.22 * i + 11 * f) * Math.cos(43.12 * i + 22 * f)
    const x = Math.round(.31 * w * peak * n * Math.abs(n))
    if (!dh) continue
    ctx.drawImage(frame, 0, y, w, dh, x, y, w, dh)
    if (x === 0) continue
    const from = x > 0 ? w - x : 0, to = x > 0 ? 0 : w + x
    ctx.drawImage(frame, from, y, Math.abs(x), dh, to, y, Math.abs(x), dh)
  }
}

// Separate red from green/blue using 2D blend modes. Apply the shifted colour
// back onto the original alpha only, including for chroma-keyed footage.
function chromatic(ctx: Surface, frame: Frame, f: number) {
  const w = frame.width, h = frame.height, peak = Math.sin(Math.PI * f)
  const spread = Math.min(w, h) * peak * .086
  const rgb = buffer(2, w, h)
  const channel = buffer(3, w, h)
  rgb.save()
  rgb.globalCompositeOperation = 'lighter'
  for (const red of [true, false]) {
    channel.save()
    channel.fillStyle = '#000'
    channel.fillRect(0, 0, w, h)
    channel.drawImage(frame, red ? -spread * 2 : 0, 0, w + spread * 2, h)
    channel.globalCompositeOperation = 'multiply'
    channel.fillStyle = red ? '#f00' : '#0ff'
    channel.fillRect(0, 0, w, h)
    channel.restore()
    rgb.drawImage(channel.canvas, 0, 0)
  }
  rgb.restore()
  ctx.drawImage(frame, 0, 0)
  ctx.globalCompositeOperation = 'source-atop'
  ctx.globalAlpha = peak
  ctx.drawImage(rgb.canvas, 0, 0)
}

function pixelate(ctx: Surface, frame: Frame, f: number) {
  const w = frame.width, h = frame.height
  const block = Math.max(1, Math.min(w, h) * .058 * Math.sin(Math.PI * f) ** 2)
  if (block === 1) {
    ctx.drawImage(frame, 0, 0)
    return
  }
  const small = buffer(4, Math.max(1, Math.round(w / block)), Math.max(1, Math.round(h / block)))
  small.drawImage(frame, 0, 0, small.canvas.width, small.canvas.height)
  ctx.imageSmoothingEnabled = false
  ctx.drawImage(small.canvas, 0, 0, w, h)
}

function grid(ctx: Surface, frame: Frame, f: number) {
  const scale = 1 / (1 + 2 * Math.sin(Math.PI * f) ** 2)
  const pattern = ctx.createPattern(frame, 'repeat')
  if (!pattern) return ctx.drawImage(frame, 0, 0)
  const dx = frame.width * (1 - scale) / 2, dy = frame.height * (1 - scale) / 2
  pattern.setTransform(new DOMMatrix().translate(dx, dy).scale(scale))
  ctx.fillStyle = pattern
  ctx.fillRect(0, 0, frame.width, frame.height)
}

export function drawTransitionFrame(ctx: Surface, a: Frame, b: Frame, id: string, p: number) {
  const f = smooth(p)
  switch (id) {
    case 'fade-black': case 'fade-white':
      blend(ctx, a, b, f)
      tint(ctx, id === 'fade-black' ? 'black' : 'white', Math.sin(Math.PI * p) ** 2)
      return
    case 'blur': case 'motion-blur': case 'whip':
      return smear(ctx, a, b, id, f)
    case 'push-left': case 'push-right': case 'push-up': case 'push-down': case 'split-slide':
      return push(ctx, a, b, id, f)
    case 'slide': case 'wipe': case 'diagonal': case 'iris': case 'blinds': case 'curtain':
    case 'clock': case 'diamond': case 'wave': case 'checker': case 'strips': case 'shutter': case 'ripple':
      return wipe(ctx, a, b, id, f)
    case 'zoom-in': case 'zoom-out': case 'spin': case 'beat':
      return camera(ctx, a, b, id, f)
    case 'flip': return flip(ctx, a, b, f)
    case 'cube': return cube(ctx, a, b, f)
    case 'flash': case 'leak': case 'prism': case 'flare': return light(ctx, a, b, id, f)
    case 'sweep': return sweep(ctx, a, b, f)
    case 'page': return pageTurn(ctx, a, b, f)
    case 'glitch': case 'rgb': case 'mosaic': case 'tiles': {
      const mixed = buffer(0, a.width, a.height)
      blend(mixed, a, b, smooth((f - .25) / .5))
      if (id === 'glitch') return glitch(ctx, mixed.canvas, f)
      if (id === 'rgb') return chromatic(ctx, mixed.canvas, f)
      if (id === 'mosaic') return pixelate(ctx, mixed.canvas, f)
      return grid(ctx, mixed.canvas, f)
    }
    default: return blend(ctx, a, b, p)
  }
}
