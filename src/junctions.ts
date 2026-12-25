import { snapFrame, type Clip, type Project, type Transition } from './model.ts'

export type Junction = {
  left: Clip; right: Clip; time: number; max: number; locked: boolean; hidden: boolean
  effect?: Transition
}

export type Span = Junction & { effect: Transition; start: number; end: number }
const epsilon = 1e-7
const cache = new WeakMap<Project, ReturnType<typeof indexCuts>>()

// A transition belongs to an ordered pair, never just a timestamp. Its two
// half-windows may touch but not overlap the next transition on the same lane.
function indexCuts(p:Project) {
  const pairs:Junction[] = []
  const gaps = new Map<string, number>()
  const byTrack = new Map<string,Clip[]>()
  const outgoing = new Map((p.transitions ?? []).map(t => [t.from, t]))
  const incoming = new Map<string,Span>()
  const leaving = new Map<string,Span>()
  for (const c of p.clips) {
    if (c.kind !== 'image' && c.kind !== 'video') continue
    if (!byTrack.has(c.trackId)) byTrack.set(c.trackId, [])
    byTrack.get(c.trackId)!.push(c)
  }
  for (const track of p.tracks) {
    const clips = byTrack.get(track.id)
    if (!clips) continue
    clips.sort((a,b) => a.start - b.start)
    for (let i=1; i<clips.length; i++) {
      const left = clips[i-1], right = clips[i]
      const delta = right.start - left.start - left.duration
      if (delta > epsilon) gaps.set(track.id, (gaps.get(track.id) ?? 0) + 1)
      if (Math.abs(delta) > epsilon) continue
      const max = Math.floor(Math.min(5,left.duration,right.duration) * p.fps + epsilon) / p.fps
      if (max < 2/p.fps - epsilon) continue
      const pair:Junction = {left,right,time:right.start,max,locked:track.locked,hidden:track.hidden}
      const fx = outgoing.get(left.id)
      if (fx && fx.to === right.id) {
        const duration = Math.max(2/p.fps, Math.min(max, snapFrame(fx.duration,p.fps)))
        const effect = fx.duration === duration ? fx : {...fx, duration}
        pair.effect = effect
        const span = {...pair, effect, start:right.start-duration/2, end:right.start+duration/2}
        incoming.set(right.id, span)
        leaving.set(left.id, span)
      }
      pairs.push(pair)
    }
  }
  return { pairs, gaps, incoming, leaving }
}
export function junctions(project: Project) {
  let entries = cache.get(project)
  if (!entries) {
    entries = indexCuts(project)
    cache.set(project, entries)
  }
  return entries
}

export function closestCut(p:Project, time:number, selected?: string | null) {
  const pairs = junctions(p).pairs
  const preferred = pairs.filter(j => !j.hidden && !j.locked)
  const candidates = preferred.length ? preferred : pairs
  const touching = candidates.filter(j => j.left.id === selected || j.right.id === selected)
  let best:Junction|undefined
  for (const pair of touching.length ? touching : candidates) {
    if (!best || Math.abs(pair.time-time) < Math.abs(best.time-time)) best = pair
  }
  return best
}

export function reconcileTransitions(p:Project):Project {
  if (!p.transitions?.length) return p
  const spans = junctions(p).leaving
  const kept = p.transitions.filter(t => spans.get(t.from)?.effect.to === t.to).map(t => spans.get(t.from)!.effect)
  return kept.length === p.transitions.length && kept.every((t,i) => t === p.transitions![i]) ? p : {...p,transitions:kept}
}

export type TransitionSettings = Omit<Transition,'from'|'to'>
export function setTransitions(p:Project, targets:Junction[], values:TransitionSettings|null) {
  const ids = new Set(targets.filter(j => !j.locked && !j.hidden).map(j => j.left.id))
  const transitions = (p.transitions ?? []).filter(t => !ids.has(t.from))
  if (values) {
    for (const j of targets) if (ids.has(j.left.id)) transitions.push({...values, from:j.left.id, to:j.right.id})
  }
  return reconcileTransitions({...p, transitions})
}

// Compact only gaps after the first clip. Keep deliberate lead-in, audio,
// overlays, captions and the positions of other tracks untouched.
export function closeGaps(p:Project, trackId:string):Project {
  if (!p.tracks.some(t => t.id === trackId && t.kind === 'video' && !t.locked && !t.hidden)) return p
  const items = p.clips.filter(c => c.trackId === trackId).sort((a,b)=>a.start-b.start)
  if (items.length < 2 || !junctions(p).gaps.has(trackId)) return p
  let next = items[0].start
  const starts = new Map<string,number>()
  for (const c of items) {
    starts.set(c.id, next)
    next += c.duration
  }
  return {...p,clips:p.clips.map(c => c.trackId === trackId ? {...c,start:starts.get(c.id)!} : c)}
}

export function visualBounds(p:Project, c:Clip) {
  const {incoming,leaving} = junctions(p)
  return {start:incoming.get(c.id)?.start ?? c.start, end:leaving.get(c.id)?.end ?? c.start + c.duration}
}

export function transitionProgress(span:Span, time:number) {
  const t = Math.max(0,Math.min(1,(time - span.start) / span.effect.duration))
  switch (span.effect.easing) {
    case 'smooth': return t*t*(3-2*t)
    case 'in': return t*t
    case 'out': return 1-(1-t)**2
    default: return t
  }
}

// Limit visual handles to real, available source timestamps. If the user
// has trimmed off media it can keep moving through the cut. Otherwise
// continue showing the first/last decodable frame, leaving audio in sync.
export function sourceSeconds(clip:Clip,time:number,mediaDuration:number) {
  return Math.max(0, Math.min(Math.max(0,mediaDuration-.001),clip.offset + (time-clip.start)*clip.speed))
}

export function audioEnvelope(p:Project, c:Clip):Clip {
  if (c.kind !== 'video' || !p.transitions?.length) return c
  const {incoming, leaving} = junctions(p)
  const a = incoming.get(c.id)?.effect, b = leaving.get(c.id)?.effect
  if (!a?.smoothAudio && !b?.smoothAudio) return c
  return {...c,
    fadeIn: a?.smoothAudio ? Math.max(c.fadeIn, a.duration/2) : c.fadeIn,
    fadeOut: b?.smoothAudio ? Math.max(c.fadeOut, b.duration/2) : c.fadeOut,
  }
}
