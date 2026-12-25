import type { Clip } from './model.ts'

export const textAnimations = [
  { id: 'none', name: '无动画', loop: false },
  { id: 'typewriter', name: '打字机', loop: false },
  { id: 'rise', name: '逐字浮现', loop: false },
  { id: 'bounce', name: '逐字弹跳', loop: false },
  { id: 'drop', name: '逐字落下', loop: false },
  { id: 'pop', name: '弹性放大', loop: false },
  { id: 'wipe', name: '擦亮入场', loop: false },
  { id: 'curtain', name: '中间展开', loop: false },
  { id: 'highlight', name: '逐字高亮', loop: false },
  { id: 'wave', name: '波浪', loop: true },
  { id: 'breathe', name: '呼吸', loop: true },
  { id: 'shine', name: '扫光', loop: true },
  { id: 'swing', name: '摇摆', loop: true },
  { id: 'pulse', name: '心跳', loop: true },
] as const
export type TextAnimation = typeof textAnimations[number]['id']

// Dimensions are project pixels, not CSS pixels. A zero width, glow or
// stroke disables that feature. The original Clip switches still control
// the shadow and background, including for pre-typography projects.
export interface TextStyle {
  italic?: boolean
  underline?: boolean
  letterSpacing?: number       // -200..1000, default 0
  lineHeight?: number          // .7..4, default 1.3 times font size
  wrapWidth?: number           // 0..32768, default 0 (manual breaks)
  strokeWidth?: number         // 0..512, default 0
  strokeColor?: string         // #000000
  shadowColor?: string         // #000000
  shadowOpacity?: number       // 0..1, default .9
  shadowBlur?: number          // 0..1024, default fontSize*.09
  shadowX?: number             // -2048..2048, default 0
  shadowY?: number             // -2048..2048, default fontSize*.04
  backgroundColor?: string     // #000000
  backgroundOpacity?: number   // 0..1, default .68
  radius?: number              // 0..2048, default fontSize*.12
  paddingX?: number            // 0..2048, default fontSize*.32
  paddingY?: number            // 0..2048, default fontSize*.10
  gradient?: boolean           // from clip.color to gradientColor
  gradientColor?: string       // #60a5fa
  gradientAngle?: number       // -360..360, default 90 (top to bottom)
  glow?: number                // 0..1024, default 0
  glowColor?: string           // #ffffff
  animation?: TextAnimation    // none
  animationDuration?: number   // .05..3600 seconds per cycle, default 1.2
  highlightColor?: string      // #ffdb45
}

export type TextPatch = Pick<Clip, 'x' | 'y' | 'fontSize' | 'fontFamily' | 'bold' |
  'color' | 'align' | 'shadow' | 'background'> & { typography: TextStyle }
export interface TextTemplate {
  id: string
  name: string
  category: string
  tags: string
  sample: string
  featured: boolean
  style: TextPatch
}

export type TextSource = Omit<TextPatch, 'x' | 'y' | 'typography'> & {
  text: string; textOffset?: number; typography?: TextStyle
}

const limits = {
  letterSpacing: [-200,1000], lineHeight: [.7,4], wrapWidth: [0,32768],
  strokeWidth: [0,512], shadowOpacity: [0,1], shadowBlur: [0,1024],
  shadowX: [-2048,2048], shadowY: [-2048,2048], backgroundOpacity: [0,1],
  radius: [0,2048], paddingX: [0,2048], paddingY: [0,2048],
  gradientAngle: [-360,360], glow: [0,1024], animationDuration: [.05,3600],
} as const
const colors = ['strokeColor', 'shadowColor', 'backgroundColor', 'gradientColor', 'glowColor', 'highlightColor']

export function isValidTextStyle(value: unknown): value is TextStyle {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value)
  if (prototype !== null && prototype !== Object.prototype) return false
  return Object.entries(value).every(([key, v]) => {
    if (Object.hasOwn(limits, key)) {
      const [min, max] = limits[key as keyof typeof limits]
      return typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max
    }
    if (key === 'animation') return textAnimations.some(item => item.id === v)
    if (colors.includes(key)) return typeof v === 'string' && /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(v)
    return ['italic', 'underline', 'gradient'].includes(key) && typeof v === 'boolean'
  })
}

export function textSafeWidth(style: Pick<TextPatch,'x'|'background'|'fontSize'|'typography'>, width: number) {
  const t = style.typography
  const inset = (t.strokeWidth ?? 0) + (style.background ? t.paddingX ?? style.fontSize * .32 : 0)
  return Math.max(1, Math.round(width * (.9 - 2 * Math.abs(style.x)) - 2 * inset))
}

type Size = {width: number; height: number}
export function reflowText(style: TextPatch, from: Size, to: Size) {
  const result = scaleTextPatch(style, Math.min(to.width,to.height) / Math.min(from.width,from.height))
  // Only follow the canvas for automatic widths. Retain manual line breaks
  // and custom columns when switching between landscape and portrait.
  if (style.typography.wrapWidth === textSafeWidth(style,from.width)) {
    result.typography.wrapWidth = textSafeWidth(result,to.width)
  }
  return result
}

// Relative line height, colour, angle, time and normalized positions do not scale.
export function scaleTextPatch(style: TextPatch, factor: number): TextPatch {
  const typography = { ...style.typography }
  const scale = factor > 0 && Number.isFinite(factor) ? factor : 1
  for (const key of ['letterSpacing', 'wrapWidth', 'strokeWidth', 'shadowBlur', 'shadowX',
    'shadowY', 'radius', 'paddingX', 'paddingY', 'glow'] as const) {
    const n = typography[key]
    if (n === undefined) continue
    const [min, max] = limits[key]
    typography[key] = Math.max(min, Math.min(max, n * scale))
  }
  return { ...style, fontSize: Math.max(1, Math.min(8192, Math.round(style.fontSize * scale))), typography }
}
