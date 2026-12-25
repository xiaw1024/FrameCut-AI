import { durationOf, type Draft } from './model.ts'
import { junctions, visualBounds } from './junctions.ts'

export type ExportRange = { start: number; end: number }

// The rendering timeline has a different origin than the project. A negative
// start is intentional: a cut inside a fade or a retimed clip must pick up at
// its original phase, including when the entire window is inside one clip.
export function exportWindow(draft: Draft, range?: ExportRange | null) {
  const { project, assets } = draft
  const full = durationOf(project)
  const start = Math.max(0, range?.start ?? 0)
  const end = Math.min(full, range?.end ?? full)
  if (!full) throw new Error('请先在时间轴上添加片段')
  if (!(end - start > 1e-7)) throw new Error('导出区间无效，请重新设置入点和出点')
  const visible = new Set(project.tracks.filter(t => !t.hidden).map(t => t.id))
  const clips = project.clips
    .filter(c => {
      const span = visualBounds(project,c)
      return visible.has(c.trackId) && span.start + 1e-7 < end && span.end > start + 1e-7
    })
    .map(c => ({ ...c, start: c.start - start }))
  // Outside a transition's blend interval its neighbour needs no decoder.
  // The original cut still owns the visual fade, even after that neighbour
  // has been filtered out. Keep the audio fades on the clips untouched.
  return { project: { ...project, clips }, assets, duration: end - start, fadeEdges: junctions(project) }
}

export function outputSize(width: number, height: number, shortEdge: number) {
  const scale = shortEdge / Math.min(width, height)
  return { width: Math.round(width * scale / 2) * 2, height: Math.round(height * scale / 2) * 2 }
}

export type SourceResolution = { width: number; height: number; kind: 'video' | 'image' }

/** The largest visible source picture in [from, until), compared by short edge.
 * Videos decide when present; photos are often far larger than the footage
 * and only count for slideshow-style projects without any video. */
export function sourceResolution(draft: Draft, from: number, until: number): SourceResolution | undefined {
  const { project, assets } = draft
  const shown = new Set(project.tracks.filter(t => !t.hidden).map(t => t.id))
  const byId = new Map(assets.map(a => [a.id, a]))
  for (const kind of ['video', 'image'] as const) {
    let best: SourceResolution | undefined
    for (const c of project.clips) {
      if (c.kind !== kind || !shown.has(c.trackId) || c.start >= until - 1e-7 || c.start + c.duration <= from + 1e-7) continue
      const a = c.assetId ? byId.get(c.assetId) : undefined
      if (!a || !(a.width > 0) || !(a.height > 0)) continue
      if (!best || Math.min(a.width, a.height) > Math.min(best.width, best.height)) best = { width: a.width, height: a.height, kind }
    }
    if (best) return best
  }
  return undefined
}

export function bytesLabel(bytes: number) {
  if (bytes < 1024) return Math.round(bytes) + ' B'
  const base = bytes >= 1024 ** 3 ? 3 : bytes >= 1024 ** 2 ? 2 : 1
  return (bytes / 1024 ** base).toFixed(1) + [' B', ' KB', ' MB', ' GB'][base]
}
