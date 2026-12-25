import { textLayout } from './typography-layout.ts'
import { textAnimations, type TextSource, type TextStyle, type TextTemplate } from './typography-types.ts'

export * from './typography-types.ts'
export { textTemplates, templatePatch } from './typography-templates.ts'

type Context = CanvasRenderingContext2D
type Paint = string | CanvasGradient
const clamp = (v: number) => Math.max(0, Math.min(1, v))
const tau = Math.PI * 2
const ease = (x: number) => 1 - (1 - x) ** 3
const back = (x: number) => 1 + (x - 1) ** 2 * (2.55 * (x - 1) + 1.55)

export function measureStyledText(ctx: Context, clip: TextSource) {
  const { width, height } = textLayout(ctx, clip)
  return { width, height }
}

// Compute every pose directly from clip time. A backwards seek, export and
// first play produce the same result, even across a trimmed animation.
export function textPhase(style: TextStyle, local: number) {
  const spec = textAnimations.find(a => a.id === style.animation)
  if (!spec || spec.id === 'none') return 1
  const t = Math.max(0, local) / (style.animationDuration ?? 1.2)
  return spec.loop ? t % 1 : clamp(t)
}

function alphaColor(hex: string, alpha: number) {
  let digits = hex.slice(1)
  if (digits.length < 5) digits = digits.replace(/./g, '$&$&')
  const opacity = digits.length === 8 ? parseInt(digits.slice(6), 16) : 255
  return '#' + digits.slice(0, 6) + Math.round(opacity * alpha).toString(16).padStart(2, '0')
}

function ink(ctx: Context, clip: TextSource, width: number, height: number): Paint {
  const style = clip.typography
  if (!style?.gradient) return clip.color
  const a = (style.gradientAngle ?? 90) * Math.PI / 180
  const dx = Math.cos(a), dy = Math.sin(a)
  const radius = Math.max(1, (Math.abs(dx) * width + Math.abs(dy) * height) * .5)
  const gradient = ctx.createLinearGradient(-radius * dx, -radius * dy, radius * dx, radius * dy)
  gradient.addColorStop(0, clip.color)
  gradient.addColorStop(1, style.gradientColor ?? '#60a5fa')
  return gradient
}

function shimmer(ctx: Context, width: number, size: number, progress: number) {
  const span = Math.max(size * .7, width * .12)
  const x = (progress - .5) * (width + 2 * span)
  const gradient = ctx.createLinearGradient(x - span, -span * .25, x + span, span * .25)
  gradient.addColorStop(0, '#ffffff00')
  // The cool penumbra keeps the moving band legible on pure white lettering.
  gradient.addColorStop(.28, '#627eaf60')
  gradient.addColorStop(.5, '#fffffff0')
  gradient.addColorStop(.72, '#627eaf60')
  gradient.addColorStop(1, '#ffffff00')
  return gradient
}

/** Draw around the current origin in project pixels. The caller owns the
 * transform. Canvas shadow offsets and blur are in backing-store pixels and
 * need the explicit zoom even though geometry already has the correct scale. */
export function drawStyledText(ctx: Context, clip: TextSource, localSeconds = 0, zoom = 1) {
  const { width, height, lines, font, count, content } = textLayout(ctx, clip)
  const style = clip.typography ?? {}
  const mode = style.animation
  const t = textPhase(style, localSeconds + (clip.textOffset ?? 0))
  const size = clip.fontSize
  const stroke = style.strokeWidth ?? 0
  const shadow = alphaColor(style.shadowColor ?? '#000000', style.shadowOpacity ?? .9)
  const alpha = ctx.globalAlpha
  ctx.save()
  ctx.font = font
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'left'
  ctx.lineJoin = 'round'
  ctx.lineWidth = 2 * stroke
  ctx.strokeStyle = style.strokeColor ?? '#000000'
  ctx.shadowColor = 'transparent'
  if (mode === 'pop') {
    const scale = .45 + .55 * back(t)
    ctx.scale(scale, scale)
    ctx.globalAlpha = alpha * Math.min(1, t * 4)
  } else if (mode === 'breathe') {
    const breath = .5 - .5 * Math.cos(tau * t)
    const scale = 1 + .045 * breath
    ctx.scale(scale, scale)
    ctx.globalAlpha = alpha * (.82 + .18 * breath)
  } else if (mode === 'pulse') {
    const beat = (at: number) => Math.exp(-(((t - at) / .065) ** 2))
    const scale = 1 + beat(.2) * .10 + beat(.4) * .06
    ctx.scale(scale, scale)
  } else if (mode === 'swing') ctx.rotate(Math.sin(tau * t) * .076)
  if ((mode === 'wipe' || mode === 'curtain') && t < 1) {
    const fraction = mode === 'wipe' ? t : ease(t)
    ctx.beginPath()
    ctx.rect(mode === 'wipe' ? -width / 2 : -width * fraction / 2,
      -height / 2, width * fraction, height)
    ctx.clip()
  }
  if (clip.background) {
    ctx.save()
    ctx.globalAlpha *= style.backgroundOpacity ?? .68
    ctx.fillStyle = style.backgroundColor ?? '#000000'
    ctx.beginPath()
    ctx.roundRect(-width / 2, -height / 2, width, height, style.radius ?? size * .12)
    ctx.fill()
    ctx.restore()
  }
  const fill = ink(ctx, clip, content, Math.max(size, height / lines.length) * (lines.length - 1) + size)
  const glint = mode === 'shine' || (mode === 'wipe' && t < 1)
    ? shimmer(ctx, width, size, t) : undefined

  function paint(text: string, x: number, y: number, color: Paint) {
    ctx.fillStyle = color
    if (style.glow) {
      ctx.shadowColor = style.glowColor ?? '#ffffff'
      ctx.shadowBlur = style.glow * zoom
      ctx.shadowOffsetX = ctx.shadowOffsetY = 0
      ctx.fillText(text, x, y)
      ctx.shadowColor = 'transparent'
    }
    if (clip.shadow) {
      ctx.shadowColor = shadow
      ctx.shadowBlur = (style.shadowBlur ?? size * .09) * zoom
      ctx.shadowOffsetX = (style.shadowX ?? 0) * zoom
      ctx.shadowOffsetY = (style.shadowY ?? size * .04) * zoom
    }
    if (stroke) {
      ctx.strokeText(text, x, y)
      ctx.shadowColor = 'transparent'
    }
    ctx.fillText(text, x, y)
    ctx.shadowColor = 'transparent'
    if (glint) {
      ctx.fillStyle = glint
      ctx.fillText(text, x, y)
    }
  }

  for (const line of lines) {
    let underline = line.width
    if (!line.glyphs) paint(line.text, line.x, line.y, fill)
    else {
      underline = 0
      for (const glyph of line.glyphs) {
        const { text, index } = glyph
        if (mode === 'typewriter' && index >= Math.ceil(count * t)) break
        let y = line.y, color = fill
        const opacity = ctx.globalAlpha
        if (mode === 'wave') y -= Math.sin(t * tau - index * .85) * size * .14
        if (mode === 'highlight' && index < Math.ceil(t * count)) color = style.highlightColor ?? '#ffdb45'
        if (mode === 'rise' || mode === 'bounce' || mode === 'drop') {
          const spread = count <= 1 ? 0 : .66
          const phase = clamp((t - spread * index / Math.max(1, count - 1)) / (1 - spread))
          if (!phase) break
          ctx.globalAlpha *= Math.min(1, phase * 3)
          if (mode === 'rise') y += size * .5 * (1 - ease(phase))
          else if (mode === 'bounce') y += size * (.6 * (1 - phase) ** 3 - .28 * Math.sin(Math.PI * phase))
          else y -= size * .9 * (1 - back(phase))
        }
        paint(text, line.x + glyph.x, y, color)
        ctx.globalAlpha = opacity
        underline = glyph.x + glyph.width
      }
    }
    if (style.underline && underline > 0) {
      ctx.fillStyle = fill
      ctx.fillRect(line.x, line.y + size * .51, underline, Math.max(1, size * .05))
    }
  }
  ctx.restore()
}

/** A transparent, centered swatch with no timeline transform or clip state. */
export function drawTextTemplate(ctx: Context, template: TextTemplate, localSeconds?: number) {
  const clip: TextSource = { ...template.style, text:template.sample }
  if (localSeconds === undefined) clip.typography = { ...clip.typography, animation:'none' }
  const {width, height} = measureStyledText(ctx, clip)
  const {width:w, height:h} = ctx.canvas
  const scale = Math.min(w * .85 / width, h * .71 / height)
  ctx.save()
  ctx.translate(w / 2, h / 2)
  ctx.scale(scale, scale)
  drawStyledText(ctx, clip, localSeconds, scale)
  ctx.restore()
}
