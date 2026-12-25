import type { Cutout } from './cutout-types.ts'

type Mask = { width: number; height: number; getAsFloat32Array(): Float32Array }
type Segmenter = {
  segment(image: HTMLCanvasElement, receive: (result: { confidenceMasks?: Mask[] }) => void): void
  close(): void
}
type Runtime = {
  FilesetResolver: { isSimdSupported(): Promise<boolean>; forVisionTasks(root: string): Promise<unknown> }
  ImageSegmenter: { createFromOptions(files: unknown, options: object): Promise<Segmenter> }
}

const size = 256
let model: Segmenter | undefined
let loading: Promise<void> | undefined
let input: CanvasRenderingContext2D
let matte: CanvasRenderingContext2D
let alpha: ImageData

function surface() {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  return canvas.getContext('2d')!
}

async function load() {
  const root = new URL('cutout/', document.baseURI).href
  const modulePath = root + 'vision_bundle.mjs'
  const { FilesetResolver, ImageSegmenter }: Runtime = await import(/* @vite-ignore */ modulePath)
  if (!await FilesetResolver.isSimdSupported()) throw new Error('此浏览器不支持 WebAssembly SIMD，请使用新版 Chrome 或 Edge')
  const files = await FilesetResolver.forVisionTasks(root.slice(0, -1))
  input = surface()
  matte = surface()
  alpha = matte.createImageData(size, size)
  // The first inference also compiles the graphics kernels. Warm up outside
  // the playback/export loop, and retry on CPU if GPU delegation is unavailable.
  for (const delegate of ['GPU', 'CPU']) {
    let candidate: Segmenter | undefined
    try {
      candidate = await ImageSegmenter.createFromOptions(files, {
        baseOptions: { delegate, modelAssetPath: root + 'selfie_segmenter.tflite' },
        runningMode: 'IMAGE', outputConfidenceMasks: true, outputCategoryMask: false,
      })
      candidate.segment(input.canvas, result => {
        if (result.confidenceMasks?.[0]?.getAsFloat32Array().length !== size * size) {
          throw new Error('人像模型未返回有效蒙版')
        }
      })
      model = candidate
      return
    } catch (error) {
      candidate?.close()
      if (delegate === 'CPU') throw new Error('人像抠像初始化失败，请检查浏览器图形加速和本地模型文件', { cause: error })
    }
  }
}

export const cutoutReady = () => !!model
export function ensureCutout(): Promise<void> {
  return loading ??= load().catch(error => {
    loading = undefined
    throw error
  })
}

export type PersonMask = { data: Float32Array; x: number; y: number; width: number; height: number }

export function segmentPerson(source: CanvasImageSource, w: number, h: number, reuse?: PersonMask): PersonMask {
  if (!model) throw new Error('人像模型尚未初始化')
  const ratio = size / Math.max(w, h)
  const width = Math.max(1, Math.round(w * ratio)), height = Math.max(1, Math.round(h * ratio))
  const x = Math.floor((size - width) / 2), y = Math.floor((size - height) / 2)
  // Preserve the original aspect ratio on the square model input. The exact
  // same rectangle is cropped out of the mask before applying it to the frame.
  input.fillStyle = 'black'
  input.fillRect(0, 0, size, size)
  input.drawImage(source, x, y, width, height)
  const data = reuse?.data ?? new Float32Array(size * size)
  let received = false
  model.segment(input.canvas, result => {
    const mask = result.confidenceMasks?.[0]
    if (!mask || mask.width !== size || mask.height !== size) return
    // The callback owns a borrowed mask. Copy its values before returning;
    // MediaPipe releases its GPU textures at the end of the callback.
    data.set(mask.getAsFloat32Array())
    received = true
  })
  if (!received) throw new Error('未能读取当前帧的人像蒙版')
  return {data, x, y, width, height}
}

export function paintPerson(ctx: CanvasRenderingContext2D, source: CanvasImageSource, mask: PersonMask, c: Cutout) {
  const {width: w, height: h} = ctx.canvas
  const feather = .015 + c.softness * .48
  const low = Math.max(.001, c.tolerance - feather)
  const high = Math.min(.999, c.tolerance + feather)
  const scale = 1 / (high - low)
  for (let i = 0; i < mask.data.length; i++) {
    const t = Math.min(1, Math.max(0, (mask.data[i] - low) * scale))
    const a = t * t * (3 - 2 * t)
    alpha.data[i * 4 + 3] = 255 * (c.invert ? 1 - a : a)
  }
  matte.putImageData(alpha, 0, 0)
  ctx.drawImage(source, 0, 0, w, h)
  ctx.save()
  ctx.globalCompositeOperation = 'destination-in'
  ctx.imageSmoothingQuality = 'medium'
  ctx.drawImage(matte.canvas, mask.x, mask.y, mask.width, mask.height, 0, 0, w, h)
  ctx.restore()
}
