import type { TextSource } from './typography-types.ts'

type Context = CanvasRenderingContext2D
const segmenter = typeof Intl.Segmenter === 'function'
  ? new Intl.Segmenter('zh', { granularity: 'grapheme' }) : undefined

export function graphemes(text: string): string[] {
  if (segmenter) return Array.from(segmenter.segment(text), part => part.segment)
  // Group combining marks, variation selectors, skin tones, flags and ZWJ emoji
  // in older browsers that lack the Unicode grapheme break implementation.
  return text.match(/\p{Regional_Indicator}{2}|.[\p{Mark}\p{Emoji_Modifier}]*(?:\u200d.[\p{Mark}\p{Emoji_Modifier}]*)*/gu) ?? []
}
const closing = /^[，。！？；：、…—）》〉」』】〕”’％,.!?:;%)\]}]/
const opening = /^[（《〈「『【〔“‘([{]/
const word = /^[\p{Script=Latin}\p{Number}_'-]/u
const space = /^\s+$/

// Prefer changes of word and legal CJK breaks. Only split an overlong word
// if even a fresh line is too short for it. Explicit blank lines survive.
export function wrapRanges(chars: string[], widths: number[], limit: number, spacing: number) {
  if (!limit || !chars.length) return [[0, chars.length]]
  const rows: number[][] = []
  let start = 0
  while (start < chars.length) {
    let end = start, preferred = start, prior = start, width = 0
    while (end < chars.length) {
      const next = width + widths[end] + (end === start ? 0 : spacing)
      if (end > start && next > limit + .001) break
      width = next
      const left = chars[end], right = chars[++end]
      if (!right || (!opening.test(left) && !closing.test(right) &&
        !(word.test(left) && word.test(right)))) {
        prior = preferred
        preferred = end
      }
    }
    if (end < chars.length && preferred > start) end = preferred
    // Avoid leaving one isolated character on the final line if the
    // preceding legal break gives both lines at least two characters.
    if (end === chars.length - 1 && prior > start + 1 && !space.test(chars[end])) {
      let tail = widths[end]
      for (let i = prior; i < end; i++) tail += widths[i] + spacing
      if (tail <= limit) end = prior
    }
    let last = end
    if (end < chars.length) {
      while (last > start && space.test(chars[last - 1])) last--
      while (end < chars.length && space.test(chars[end])) end++
    }
    if (last > start || !rows.length) rows.push([start, last])
    start = end
  }
  return rows
}

export function textFont(clip: TextSource) {
  const family = clip.fontFamily.replace(/["\\\n\r]/g, '')
  return (clip.typography?.italic ? 'italic ' : '') + (clip.bold ? 'bold ' : '') +
    clip.fontSize + 'px "' + family + '", "Microsoft YaHei", "PingFang SC", sans-serif'
}
type Glyph = { text:string; width:number; x:number; index:number }
type Line = { text:string; width:number; x:number; y:number; glyphs?:Glyph[] }
type Layout = {
  lines: Line[]; count: number; width: number; height: number; content: number; font:string
}
const cache = new WeakMap<Context, WeakMap<TextSource, {key:string; layout:Layout}>>()
const individual = new Set(['typewriter','rise','drop','bounce','highlight','wave'])

export function textLayout(ctx: Context, clip: TextSource): Layout {
  const style = clip.typography ?? {}
  const font = textFont(clip)
  const size = clip.fontSize
  const spacing = Math.max(-size * .45, style.letterSpacing ?? 0)
  const lineHeight = size * (style.lineHeight ?? 1.3)
  const limit = style.wrapWidth ?? 0
  const stroke = style.strokeWidth ?? 0
  const split = !!spacing || individual.has(style.animation ?? 'none')
  const padX = (clip.background ? style.paddingX ?? size * .32 : size * .06) + stroke
  const padY = (clip.background ? style.paddingY ?? size * .1 : 0) + stroke
  let layouts = cache.get(ctx)
  if (!layouts) { layouts = new WeakMap(); cache.set(ctx, layouts) }
  const key = [font, spacing, lineHeight, limit, split, padX, padY, clip.align, clip.text].join('|')
  const stored = layouts.get(clip)
  if (stored?.key === key) return stored.layout
  const lines: Line[] = []
  let count = 0, content = 0
  const widths = new Map<string, number>()
  ctx.save()
  ctx.font = font
  for (const paragraph of clip.text.split(/\r\n?|\n/)) {
    const chars = split || limit ? graphemes(paragraph) : []
    const advances = chars.map(char => {
      let w = widths.get(char)
      if (w === undefined) {
        w = Math.max(-spacing + size * .03, ctx.measureText(char).width)
        widths.set(char, w)
      }
      return w
    })
    for (const [start, end] of wrapRanges(chars, advances, limit, spacing)) {
      const text = limit ? chars.slice(start, end).join('') : paragraph
      const row: Line = { text, x:0, y:0, width:0 }
      if (split) {
        row.glyphs = []
        for (let i = start; i < end; i++) {
          if (i > start) row.width += spacing
          row.glyphs.push({text:chars[i], x:row.width, width:advances[i], index:count++})
          row.width += advances[i]
        }
      } else row.width = ctx.measureText(text).width
      lines.push(row)
      content = Math.max(content, row.width)
    }
  }
  ctx.restore()
  const bodyHeight = lines.length * lineHeight
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    line.x = clip.align === 'left' ? -content / 2 :
      clip.align === 'right' ? content / 2 - line.width : -line.width / 2
    line.y = (i + .5) * lineHeight - bodyHeight / 2
  }
  const overhang = style.italic ? size * .14 : 0
  const width = Math.max(size * .5, content) + 2 * (padX + overhang)
  const layout = { lines, count, font, width, height:bodyHeight + Math.max(0, size - lineHeight) + 2 * padY, content }
  layouts.set(clip, {key,layout})
  return layout
}
