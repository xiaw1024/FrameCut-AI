import { useSyncExternalStore } from 'react'
import { uid, type Clip, type Project } from './model'
import { isValidTextStyle, scaleTextPatch, textAnimations } from './typography-types'
import type { TextPatch, TextTemplate } from './typography-types'
import type { Editor } from './useEditor'

// Keep transforms, timing, effects and the user's wording out of style transfers.
export function styleOnly(source: Clip | TextPatch) {
  const {fontSize, fontFamily, color, align, bold, shadow, background, typography} = source
  return {fontSize, fontFamily, color, align, bold, shadow, background, typography:{...typography}}
}

export function saveTemplate(clip: Clip, project: Project, name: string): TextTemplate {
  const normalized = scaleTextPatch({...styleOnly(clip),x:0,y:0},1080 / Math.min(project.width,project.height))
  return { id:'custom-'+uid(), category:'我的', name, sample:name, tags:'自定义', featured:false, style:normalized }
}

function readCustom(): TextTemplate[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key) ?? '[]')
    if (!Array.isArray(value)) return []
    const items: TextTemplate[] = []
    for (const item of value) {
      const s = item?.style
      if (typeof item?.id !== 'string' || !item.id.startsWith('custom-') ||
        typeof item.name !== 'string' || !item.name.trim() || !s ||
        !Number.isFinite(s.fontSize) || s.fontSize < 1 || typeof s.fontFamily !== 'string' ||
        !['left','center','right'].includes(s.align) || !/^#[\da-f]{6}$/i.test(s.color) ||
        ![s.bold,s.shadow,s.background].every(v => typeof v === 'boolean') || !isValidTextStyle(s.typography)) continue
      items.push({id:item.id, name:item.name, sample:item.name, category:'我的', tags:'自定义',
        featured:false, style:{...styleOnly(s), x:0, y:0}})
    }
    return items
  } catch { return [] }
}

const key = 'frame.text.styles.v1'
const listeners = new Set<() => void>()
let store: {custom: TextTemplate[]; clipboard?: ReturnType<typeof styleOnly>} = {custom:readCustom()}

function subscribe(fn: () => void) {
  listeners.add(fn)
  return () => { listeners.delete(fn) }
}
export function useTextStyles() {
  return useSyncExternalStore(subscribe, () => store)
}
function update(patch: Partial<typeof store>) {
  store = {...store,...patch}
  listeners.forEach(fn => fn())
}
export function copyStyle(clip: Clip) { update({clipboard:styleOnly(clip)}) }

export function writeCustom(custom: TextTemplate[]) {
  try {
    localStorage.setItem(key,JSON.stringify(custom))
    update({custom})
    return true
  } catch { return false }
}

// Fit newly assigned entrances to the last visible frame. Existing cuts keep
// their original timing and offset until an animation is explicitly changed.
export function fitEntrance(style: TextPatch['typography'], seconds: number, fps: number) {
  const motion = textAnimations.find(m => m.id === style.animation)
  if (!motion || motion.id === 'none' || motion.loop) return style
  // Fractional clip starts can make local time a few ulps shorter than
  // the nominal last frame, so finish just before (not exactly at) it.
  const limit = Math.floor((seconds-1/fps-.00001)*100)/100
  if ((style.animationDuration ?? 1.2) <= limit) return style
  if (limit < .05) return {...style,animation:'none' as const}
  return {...style,animationDuration:limit}
}

// Reveal an entrance that would otherwise be invisible on the first frame.
// A style change inside a visible clip leaves the playhead where it was.
export function reveal(e: Editor, style: Clip['typography'], clip?: Clip) {
  const motion = textAnimations.find(m => m.id === style?.animation)
  const entrance = motion && !motion.loop && !['none','highlight'].includes(motion.id)
  const start = clip?.start ?? e.time
  const length = clip?.duration ?? e.preferences.textSeconds
  if (e.time >= start && e.time < start + length && (!entrance || e.time > start+.001)) return
  const frame = 1/e.project.fps
  // Round the entrance end up to a frame so typewriter text includes its
  // final grapheme, then keep the cursor strictly before the clip boundary.
  const offset = entrance ? Math.min(length-frame,Math.ceil(((style?.animationDuration ?? 1.2)+.00001)/frame)*frame) : 0
  e.seek(start+Math.max(0,offset))
}
