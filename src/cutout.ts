import { paintChroma } from './cutout-chroma.ts'
import { cutoutReady, paintPerson, segmentPerson, type PersonMask } from './cutout-person.ts'
import type { Cutout } from './cutout-types.ts'

export { cutoutReady, ensureCutout } from './cutout-person.ts'

type Layer = {
  ctx: CanvasRenderingContext2D
  mask?: PersonMask
  signature?: string
  url?: string
}

const images = new WeakMap<CanvasImageSource, Layer>()
let transient: Layer | undefined

function layer(): Layer {
  return {ctx: document.createElement('canvas').getContext('2d')!}
}

// VideoFrame is ephemeral during export. Reuse the output until the caller
// immediately composites it into its own track surface. Still-image masks
// survive slider changes, while a seek or a new video frame always re-runs.
export function applyCutout(source: CanvasImageSource, settings: Cutout): CanvasImageSource {
  if (settings.mode === 'person' && !cutoutReady()) return source
  const dim = source as HTMLVideoElement & HTMLImageElement & VideoFrame
  const w = dim.videoWidth || dim.displayWidth || dim.naturalWidth || dim.width
  const h = dim.videoHeight || dim.displayHeight || dim.naturalHeight || dim.height
  if (!(w > 0 && h > 0)) return source
  const still = source instanceof HTMLImageElement || source instanceof ImageBitmap
  const url = source instanceof HTMLImageElement ? source.currentSrc || source.src : ''
  const signature = still ? JSON.stringify(settings) : undefined
  let entry = still ? images.get(source) : transient
  if (!entry) {
    entry = layer()
    if (still) images.set(source, entry)
    else transient = entry
  }
  const {ctx} = entry
  if (ctx.canvas.width !== w || ctx.canvas.height !== h || entry.url !== url) {
    ctx.canvas.width = w
    ctx.canvas.height = h
    entry.mask = undefined
    entry.url = url
  } else if (still && entry.signature === signature) return ctx.canvas
  else ctx.clearRect(0, 0, w, h)
  entry.signature = undefined
  if (settings.mode === 'chroma') paintChroma(ctx, source, settings)
  else {
    if (!still || !entry.mask) entry.mask = segmentPerson(source, w, h, entry.mask)
    paintPerson(ctx, source, entry.mask, settings)
  }
  entry.signature = signature
  return ctx.canvas
}
