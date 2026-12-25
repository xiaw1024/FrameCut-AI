import { clamp } from './editor.ts'
import { cutEffects } from './look-state.ts'
import { shiftKeys } from './keyframes.ts'
import { snapFrame, type Clip, type Draft, type Project } from './model.ts'

export const end = (clip: Clip) => clip.start + clip.duration

// A seven-pixel tolerance makes snapping feel consistent at every zoom level.
export function snapTarget(seconds: number, fps: number, pps: number, targets: number[], duration?: number) {
  let distance = 7 / pps
  let candidate = snapFrame(seconds, fps), line: number | null = null
  const edges = duration ? [0, duration] : [0]
  for (const target of targets) {
    for (const delta of edges) {
      const diff = Math.abs(target - delta - seconds)
      if (diff < distance && target >= delta) {
        distance = diff
        candidate = snapFrame(target - delta, fps)
        line = target
      }
    }
  }
  return { candidate, line }
}

// For each free interval consider the closest start that still fits the whole clip.
export function moveClip(clip: Clip, requested: number, trackId: string, project: Project) {
  const occupied = project.clips.filter(c => c.trackId === trackId && c.id !== clip.id).sort((a, b) => a.start - b.start)
  let earliest = 0, closest = Infinity
  for (const other of occupied) {
    const latest = other.start - clip.duration
    if (latest + 1e-7 >= earliest) {
      const candidate = clamp(requested, earliest, latest)
      if (Math.abs(candidate - requested) < Math.abs(closest - requested)) closest = candidate
    }
    earliest = Math.max(earliest, end(other))
  }
  const last = Math.max(earliest, requested)
  const start = Math.abs(closest - requested) < Math.abs(last - requested) ? closest : last
  return { ...clip, start, trackId }
}

export function trimClip(clip: Clip, edge: 'start' | 'end', target: number, { project, assets }: Draft) {
  const bounded = clip.kind === 'video' || clip.kind === 'audio'
  const maxSource = assets.find(a => a.id === clip.assetId)?.duration ?? 0
  const { fps } = project
  let min = bounded ? Math.max(0, snapFrame(clip.start - clip.offset / clip.speed, fps)) : 0
  let max = bounded ? snapFrame(clip.start + (maxSource - clip.offset) / clip.speed, fps) : Infinity
  for (const c of project.clips) {
    if (c.trackId !== clip.trackId || c.id === clip.id) continue
    if (end(c) <= clip.start + 1e-7) min = Math.max(min, end(c))
    if (c.start >= end(clip) - 1e-7) max = Math.min(max, c.start)
  }
  const start = edge === 'start' ? clamp(target, min, end(clip) - 1 / fps) : clip.start
  const finish = edge === 'end' ? clamp(target, start + 1 / fps, Math.max(end(clip), max)) : end(clip)
  const duration = finish - start
  const offset = bounded ? Math.max(0, clip.offset + (start - clip.start) * clip.speed) : clip.offset
  const textOffset = clip.kind === 'text' && clip.typography?.animation
    ? Math.max(0,(clip.textOffset ?? 0) + start - clip.start) : clip.textOffset
  return { ...clip, ...cutEffects(clip, start - clip.start, duration), ...shiftKeys(clip,start-clip.start), textOffset, offset, start, duration, fadeIn: Math.min(clip.fadeIn, duration), fadeOut: Math.min(clip.fadeOut, duration) }
}


// A bare decimal is seconds, the four-part form is hours:minutes:seconds:frames.
export function parseClock(value: string, fps: number) {
  const text = value.trim().replaceAll('：', ':')
  if (!/^\d+(?::\d{1,2}){0,3}(?:\.\d{1,3})?$/.test(text)) return null
  const nums = text.split(':').map(Number)
  let frames = 0
  if (nums.length === 4) {
    frames = nums.pop()!
    if (!Number.isInteger(frames) || frames >= fps) return null
  }
  if (nums.slice(1).some(n => n >= 60)) return null
  const seconds = nums.reduce((sum,n) => sum * 60 + n, 0) + frames / fps
  return seconds <= 7 * 86400 ? snapFrame(seconds, fps) : null
}

export function intervals(fps: number, pps: number) {
  const pixels = pps / fps
  const seconds = [1,2,5,10,15,20,30,60,120,300,600,900,1800,3600,7200,10800,21600,43200,86400]
  const majorSec = seconds.find(n => n * pps >= 84) ?? 86400
  const major = [1,2,3,5,6,8,10,12,15,20,24,25,30]
    .find(n => n < fps && fps % n === 0 && pixels * n >= 104) ?? majorSec * fps
  const minor = [10,8,6,5,4,3,2,1].find(n => major % n === 0 && major * pixels / n >= 6) ?? 1
  return { major, minor: major / minor }
}
