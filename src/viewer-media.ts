import { useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { clamp } from './editor'
import type { Asset, Clip, Project } from './model'
import { drawFrame, fadeAt } from './render'
import { cutoutReady, ensureCutout } from './cutout'
import { audioEnvelope, sourceSeconds, visualBounds } from './junctions'

type Source = HTMLMediaElement | HTMLImageElement

function openSource(asset: Asset, kind: Clip['kind'], redraw: () => void, warn: (message:string) => void) {
  const element = kind === 'image' ? new Image() : document.createElement(kind === 'audio' ? 'audio' : 'video')
  let disposed = false
  if (element instanceof HTMLImageElement) element.onload = redraw
  else {
    if (element instanceof HTMLVideoElement) element.playsInline = true
    element.preload = 'auto'
    element.preservesPitch = false
    element.onloadedmetadata = element.onloadeddata = element.onseeked = redraw
  }
  element.onerror = () => {
    warn('无法预览素材「' + asset.name + '」')
    redraw()
  }
  element.src = asset.url
  return {
    element, url: asset.url,
    play(media: HTMLMediaElement) {
      void media.play().catch(err => {
        if (!disposed && err.name === 'NotAllowedError') warn('请允许浏览器播放媒体')
      })
    },
    close() {
      disposed = true
      element.onerror = null
      if (element instanceof HTMLMediaElement) {
        element.pause()
        element.onloadedmetadata = element.onloadeddata = element.onseeked = null
        element.removeAttribute('src')
        element.load()
      } else element.onload = null
    },
  }
}

export const isActive = (c: Clip, t: number) => t + 1e-7 >= c.start && t + 1e-7 < c.start + c.duration

/** Warm upcoming decoders and render a complete composition. Keep the previous
 * compositor frame during a seek instead of flashing black between decoded frames. */
export function usePreview(
  canvas: RefObject<HTMLCanvasElement | null>, project: Project, assets: Asset[], time: number,
  playing: boolean, muted: boolean, notify: (message: string) => void,
) {
  const [pending, setPending] = useState(false)
  const [revision, redraw] = useState(0)
  const pool = useRef(new Map<string, ReturnType<typeof openSource>>()).current
  const sources = useMemo(() => new Map(assets.map(a => [a.id, a])), [assets])
  const tracks = useMemo(() => new Map(project.tracks.map(t => [t.id, t])), [project.tracks])
  const nextFrame = useRef(0)
  const needsPerson=useMemo(()=>project.clips.some(c=>c.cutout?.mode==='person' && !tracks.get(c.trackId)?.hidden),[project,tracks])
  const [modelError,setModelError]=useState(false)
  const [attempt,retry]=useState(0)
  const [failed,setFailed]=useState(false)
  const ready=cutoutReady()
  useLayoutEffect(()=>{
    setModelError(false)
    if (!needsPerson || ready) return
    let cancelled=false
    ensureCutout().then(()=>{
      if(!cancelled){setModelError(false);redraw(n=>n+1)}
    },err=>{
      if(!cancelled){setModelError(true);notify(err instanceof Error?err.message:'无法加载人像抠像模型')}
    })
    return ()=>{cancelled=true}
  },[needsPerson,ready,attempt])
  useLayoutEffect(() => () => {
    cancelAnimationFrame(nextFrame.current)
    pool.forEach(entry => entry.close())
    pool.clear()
  }, [pool])
  useLayoutEffect(() => {
    const visible = new Map<string, CanvasImageSource>()
    const live = new Set<string>()
    let waiting = false
    let unmasked = false

    function update() {
      if (nextFrame.current) return
      nextFrame.current = requestAnimationFrame(() => {
        nextFrame.current = 0
        redraw(value => value + 1)
      })
    }
    for (const clip of project.clips) {
      if (!clip.assetId) continue
      const interval = visualBounds(project, clip)
      if (time < interval.start - .65 || time > interval.end + .25) continue
      const track = tracks.get(clip.trackId)
      const asset = sources.get(clip.assetId)
      if (!track || track.hidden || !asset) continue
      const active = time + 1e-7 >= interval.start && time + 1e-7 < interval.end
      if(active && clip.cutout?.mode==='person' && !ready) {
        if(modelError) unmasked=true
        else waiting=true
      }
      live.add(clip.id)
      let entry = pool.get(clip.id)
      if (!entry || entry.url !== asset.url) {
        entry?.close()
        entry = openSource(asset, clip.kind, update, notify)
        pool.set(clip.id, entry)
      }
      const el: Source = entry.element
      if (el instanceof HTMLImageElement) {
        if (active && el.complete && el.naturalWidth) visible.set(clip.id, el)
        else if (active && !el.complete) waiting = true
        continue
      }
      if (el.error) continue
      const position = clip.offset + (time - clip.start) * clip.speed
      const running = active && playing && position >= -1e-7 && position < asset.duration - .001
      const silent = muted || !isActive(clip, time) || track.muted || !clip.volume || clip.audioDetached === true
      const gain = clamp(clip.volume * fadeAt(audioEnvelope(project,clip), time), 0, 1)
      if (el.muted !== silent) el.muted = silent
      if (el.volume !== gain) el.volume = gain
      const speed = clamp(clip.speed, .25, 4)
      if (el.playbackRate !== speed) el.playbackRate = speed
      if (!running && !el.paused) el.pause()
      // Wait for the in-flight seek, then jump straight to the latest requested
      // position. During playback let the media clock advance between frame ticks.
      if ((active || time < clip.start) && el.readyState >= 1 && !el.seeking) {
        const target = sourceSeconds(clip, Math.max(interval.start,time), asset.duration)
        const tolerance = running && !el.paused ? Math.max(.09, 1.5 * speed / project.fps) : .0008
        if (Math.abs(el.currentTime - target) > tolerance) el.currentTime = target
      }
      if (running && el.paused && !el.ended) entry.play(el)
      if (active && el instanceof HTMLVideoElement) {
        if (el.readyState >= 2 && !el.seeking) visible.set(clip.id, el)
        else waiting = true
      }
    }
    pool.forEach((entry, id) => {
      if (!live.has(id)) { entry.close(); pool.delete(id) }
    })
    setPending(waiting)
    if (waiting) return
    const ctx = canvas.current?.getContext('2d', { alpha: false })
    if (!ctx) return
    try {
      drawFrame(ctx, project, time, visible)
      setFailed(unmasked)
    } catch(err) {
      if(!failed) notify(err instanceof Error?err.message:'画面合成失败，请检查素材')
      setFailed(true)
      // Reset canvas state after a failed per-frame effect.
      ctx.reset()
    }
  }, [canvas, project, sources, tracks, time, playing, muted, revision, pool, ready, modelError, attempt])
  return {pending,failed,retry:()=>retry(n=>n+1)}
}
