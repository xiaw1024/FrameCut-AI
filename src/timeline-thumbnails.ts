import { useEffect, useState } from 'react'
import type { Asset } from './model'

// Cuts of one source share a small set of thumbnails. At most one muted
// decoder runs in the background. The original File owns the cache lifetime.
type Strip = { frames: string[]; listeners: Set<() => void>; complete: boolean }
const cache = new WeakMap<File, Strip>()
let queue = Promise.resolve()
const queued = new Set<Strip>()
const sampleCount = (asset:Asset) => Math.min(24, Math.max(4, Math.ceil(asset.duration * 4)))

function waitFor(video: HTMLVideoElement, event: 'loadeddata' | 'seeked') {
  return new Promise<void>((resolve, reject) => {
    const timer = window.setTimeout(failed, 5000)
    function clear() {
      clearTimeout(timer)
      video.removeEventListener(event, ready)
      video.removeEventListener('error', failed)
    }
    function failed() { clear(); reject(new Error('无法读取缩略图')) }
    function ready() { clear(); resolve() }
    video.addEventListener(event, ready)
    video.addEventListener('error', failed)
  })
}

async function decode(asset: Asset, strip: Strip) {
  if (!strip.listeners.size || strip.complete) return
  const video = document.createElement('video')
  video.muted = true
  video.preload = 'auto'
  video.playsInline = true
  const canvas = document.createElement('canvas')
  canvas.width = 112
  canvas.height = 64
  const ctx = canvas.getContext('2d', {alpha:false})
  if (!ctx) return
  try {
    const loaded = waitFor(video, 'loadeddata')
    video.src = asset.url
    await loaded
    const ratio = Math.max(canvas.width / video.videoWidth, canvas.height / video.videoHeight)
    const w = video.videoWidth * ratio, h = video.videoHeight * ratio
    const count = sampleCount(asset)
    for (let n = strip.frames.length; n < count && strip.listeners.size; n++) {
      const t = (n + .5) * asset.duration / count
      if (Math.abs(video.currentTime - t) > .001) {
        const ready = waitFor(video, 'seeked')
        video.currentTime = t
        await ready
      }
      ctx.drawImage(video, (canvas.width-w)/2, (canvas.height-h)/2, w, h)
      strip.frames.push(canvas.toDataURL('image/jpeg', .75))
      if (n % 4 === 3 || n === count-1) {
        strip.listeners.forEach(update => update())
        await new Promise(resolve => setTimeout(resolve, 16))
      }
    }
    strip.complete = strip.frames.length === count
  } catch {
    // A source can still be editable even if fast seeking is unavailable.
    strip.complete = true
  } finally {
    video.removeAttribute('src')
    video.load()
  }
}

export function useFilmstrip(asset: Asset, active: boolean) {
  const [, refresh] = useState(0)
  useEffect(() => {
    if (!active) return
    let strip = cache.get(asset.file)
    if (!strip) {
      strip = { frames: [], listeners: new Set(), complete:false }
      cache.set(asset.file, strip)
    }
    if (strip.complete) return
    const update = () => refresh(n => n+1)
    strip.listeners.add(update)
    const entry = strip
    const timer = window.setTimeout(() => {
      if (entry.complete || queued.has(entry)) return
      queued.add(entry)
      queue = queue.then(() => decode(asset, entry)).finally(() => queued.delete(entry))
    }, 320)
    return () => {
      clearTimeout(timer)
      entry.listeners.delete(update)
    }
  }, [asset, active])
  return cache.get(asset.file)?.frames
}

export function frameAt(asset: Asset, sourceTime: number, frames?: string[]) {
  const count = sampleCount(asset)
  const index = Math.max(0, Math.min(count - 1, Math.floor(sourceTime / asset.duration * count)))
  return frames?.[index] ?? asset.thumbnail
}
