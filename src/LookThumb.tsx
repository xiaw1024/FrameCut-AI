import { memo, useEffect, useRef, useState } from 'react'
import { sceneUrl } from './examples'
import { treatment, type Card } from './look-library'
import { renderLooks } from './look-render'

const width = 192, height = 120

// All cards in a tab share a single small, cropped source. Only visible
// previews enter the queue, and only one card can be animating at a time.
export function useSwatch(url: string) {
  const [image, setImage] = useState<HTMLCanvasElement>()
  useEffect(() => {
    const img = new Image()
    img.onload = () => {
      const canvas = document.createElement('canvas')
      canvas.width = width
      canvas.height = height
      const fit = Math.max(width / img.width, height / img.height)
      const w = img.width * fit, h = img.height * fit
      canvas.getContext('2d')!.drawImage(img, (width - w) / 2, (height - h) / 2, w, h)
      setImage(canvas)
    }
    img.onerror = () => { img.onerror = null; img.src = sceneUrl('peaks') }
    img.src = url
    return () => { img.onload = img.onerror = null }
  }, [url])
  return image
}

const jobs = new Set<() => void>()
let frame = 0
function paintBatch() {
  const start = performance.now()
  for (const job of jobs) {
    jobs.delete(job)
    job()
    if (performance.now() - start > 6) break
  }
  frame = jobs.size ? requestAnimationFrame(paintBatch) : 0
}

export const LookThumb = memo(function LookThumb({image, card, play}: {
  image?: HTMLCanvasElement; card: Card; play: boolean
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const target = canvas.current!
    if (!image) return
    const ctx = target.getContext('2d')!
    const clip = {...treatment(card), duration: 2.4}
    const animate = play && card.animated && !matchMedia('(prefers-reduced-motion: reduce)').matches
    let active = false, skipped = false, next = 0, last = 0
    const start = performance.now()
    function draw() {
      const now = performance.now()
      if (now - last >= 60 || !last) {
        const local = animate ? ((now - start) / 1000) % clip.duration : 1.12
        const result = renderLooks(ctx, image!, clip, width, height, local)
        ctx.clearRect(0, 0, width, height)
        ctx.drawImage(result, 0, 0)
        last = now
      }
      if (animate) next = requestAnimationFrame(draw)
    }
    function update() {
      jobs.delete(draw)
      cancelAnimationFrame(next)
      if (!active || skipped || document.hidden) return
      jobs.add(draw)
      if (!frame) frame = requestAnimationFrame(paintBatch)
    }
    function visibility(ev: Event) {
      skipped = (ev as ContentVisibilityAutoStateChangeEvent).skipped
      update()
    }
    const observer = new IntersectionObserver(([entry]) => { active = entry.isIntersecting; update() })
    observer.observe(target)
    target.addEventListener('contentvisibilityautostatechange', visibility)
    document.addEventListener('visibilitychange', update)
    return () => {
      active = false
      observer.disconnect()
      target.removeEventListener('contentvisibilityautostatechange', visibility)
      document.removeEventListener('visibilitychange', update)
      update()
    }
  }, [image, card, play])
  return <canvas aria-hidden="true" width={width} height={height} ref={canvas} />
})
