import {
  ALL_FORMATS, BlobSource, BufferTarget, CanvasSink, CanvasSource, HLS, Input,
  Mp4OutputFormat, Output, Quality, StreamTarget, WebMOutputFormat,
  type InputVideoTrack, type StreamTargetChunk,
} from 'mediabunny'
import type { Clip, Draft } from './model'
import { drawFrame } from './render'
import { ensureCutout } from './cutout'
import { videoCodec, videoKind } from './export-check-codecs'
import { audioEnvelope, sourceSeconds, visualBounds } from './junctions'
import { audioEncoder, audioLayer, mixAudio, sampleRate } from './export-audio'
import { exportWindow, type ExportRange } from './export-window'

export type ExportOptions = {
  width: number
  height: number
  format: 'mp4' | 'webm'
  // MP4 video codec. Omitted means H.264.
  codec?: 'avc' | 'hevc'
  bitrate: number
  signal: AbortSignal
  onProgress: (fraction: number) => void
  range?: ExportRange | null
}

type Plan = ReturnType<typeof exportWindow>
type Visual = {
  id: string
  first: number
  end: number
  read: () => Promise<CanvasImageSource>
  close: () => void | Promise<unknown> | undefined
}

function frameBounds(clip: Clip, plan: Plan) {
  const frame = (t: number) => Math.ceil((t - 1e-7) * plan.project.fps)
  const {start, end} = visualBounds(plan.project,clip)
  return {
    id: clip.id,
    first: Math.max(0, frame(start)),
    end: frame(Math.min(plan.duration, end)),
  }
}

// Decode images only while visible, especially on long timelines of photographs.
function imageLayer(clip: Clip, url: string, plan: Plan): Visual {
  let image: HTMLImageElement | undefined
  return {
    ...frameBounds(clip, plan),
    async read() {
      if (!image) {
        image = new Image()
        image.src = url
        await image.decode().catch(() => { throw new Error('无法读取图片「' + clip.name + '」，请重新导入') })
      }
      return image
    },
    close() { image = undefined },
  }
}

// WebCodecs and <video> may infer different YUV matrices when the file
// contains no tag. Supply the player's choice to this export sink only.
// A tagged source always takes precedence. Keep the shared track immutable.
async function matchPlayerColor(track: InputVideoTrack, preview?: VideoColorSpaceInit) {
  if (!preview?.matrix || preview.matrix === 'rgb') return track
  const config = await track.getDecoderConfig()
  if (!config || config.colorSpace?.matrix) return track
  const colorSpace = {
    matrix: preview.matrix,
    primaries: config.colorSpace?.primaries ?? preview.primaries,
    transfer: config.colorSpace?.transfer ?? preview.transfer,
    fullRange: config.colorSpace?.fullRange ?? preview.fullRange,
  }
  const local: InputVideoTrack = Object.create(track)
  local.getDecoderConfig = async () => ({...config, colorSpace})
  return local
}

// Each decoder advances only for its visible interval. A sorted sequence of
// timestamps allows duplicate / dropped frames without seeking each frame.
async function videoLayer(clip: Clip, track: InputVideoTrack, plan: Plan, origin: number, duration:number): Promise<Visual> {
  const earliest = await track.getFirstTimestamp()
  // Millisecond WebM timestamps can round 2/30 s up to 67 ms. Allow
  // half a container tick so a frame on this boundary is not dropped.
  const epsilon = Math.min(.0005, .5 / await track.getTimeResolution()) + 1e-7
  const bounds = frameBounds(clip, plan)
  let frames: ReturnType<CanvasSink['canvasesAtTimestamps']> | undefined
  function* timestamps() {
    for (let i = bounds.first; i < bounds.end; i++) {
      yield Math.max(earliest, origin + sourceSeconds(clip,i / plan.project.fps,duration)) + epsilon
    }
  }
  return {
    ...bounds,
    async read() {
      frames ??= new CanvasSink(track, { poolSize: 1, alpha: true }).canvasesAtTimestamps(timestamps())
      const frame = await frames.next()
      if (!frame.value) throw new Error('无法读取视频帧，请检查素材「' + clip.name + '」')
      return frame.value.canvas
    },
    async close() {
      await frames?.return()
      frames = undefined
    },
  }
}

async function prepare(plan: Plan, signal: AbortSignal, preview = false) {
  const { project, assets, duration } = plan
  if (project.clips.some(c=>c.cutout?.mode==='person')) {
    await ensureCutout()
    signal.throwIfAborted()
  }
  const inputs = new Map<string, Input>()
  const sources = new Map<string, CanvasImageSource>()
  const visuals: Visual[] = []
  const active = new Set<Visual>()
  const audio: ReturnType<typeof audioLayer>[] = []
  let index = 0
  async function close() {
    await Promise.allSettled([...active, ...audio].map(layer => layer.close()))
    sources.clear()
    for (const input of inputs.values()) input.dispose()
  }
  try {
    const byId = new Map(assets.map(a => [a.id, a]))
    for (const clip of project.clips) {
      signal.throwIfAborted()
      const track = project.tracks.find(t => t.id === clip.trackId)
      if (!track || clip.kind === 'text') continue
      const detached = clip.kind === 'video' && clip.audioDetached
      const audible = !preview && !track.muted && !detached && clip.volume > 0 &&
        clip.start < duration - 1e-7 && clip.start + clip.duration > 1e-7
      if (clip.kind === 'audio' && !audible) continue
      const asset = byId.get(clip.assetId!)
      if (!asset) throw new Error('请重新导入缺失的素材「' + clip.name + '」')
      if (clip.kind === 'image') {
        visuals.push(imageLayer(clip, asset.url, plan))
        continue
      }
      let input = inputs.get(asset.id)
      if (!input) {
        input = new Input({ source: new BlobSource(asset.file), formats: ALL_FORMATS.filter(f => f !== HLS) })
        inputs.set(asset.id, input)
        if (!await input.canRead()) throw new Error('无法解析素材「' + asset.name + '」，请先转换媒体格式')
      }
      const origin = Math.max(0, await input.getFirstTimestamp())
      if (clip.kind === 'video') {
        const video = await input.getPrimaryVideoTrack()
        if (!video || !await video.canDecode()) throw new Error('浏览器无法解码「' + asset.name + '」的视频')
        visuals.push(await videoLayer(clip, await matchPlayerColor(video, asset.previewColor), plan, origin, asset.duration))
      }
      if (audible && (clip.kind === 'audio' || asset.hasAudio !== false)) {
        const sound = await input.getPrimaryAudioTrack()
        if (sound && await sound.canDecode()) audio.push(audioLayer(audioEnvelope(project,clip), sound, origin, duration))
        else if (sound || asset.hasAudio || clip.kind === 'audio')
          throw new Error('无法解码「' + asset.name + '」的声音，请转换格式或将该轨道静音')
      }
    }
    visuals.sort((a, b) => a.first - b.first)
  } catch (error) {
    await close()
    throw error
  }
  async function draw(ctx: CanvasRenderingContext2D, frame: number) {
    while (index < visuals.length && visuals[index].first <= frame) active.add(visuals[index++])
    for (const layer of active) {
      if (frame >= layer.end) {
        active.delete(layer)
        sources.delete(layer.id)
        await layer.close()
      } else {
        sources.set(layer.id, await layer.read())
      }
    }
    signal.throwIfAborted()
    drawFrame(ctx, project, frame / project.fps, sources, plan.fadeEdges)
  }
  return { draw, audio, close }
}

/** Render one frame exactly as it will be exported, without touching playback. */
export async function exportPreview(draft: Draft, time: number, canvas: HTMLCanvasElement, signal: AbortSignal) {
  const ctx = canvas.getContext('2d', { alpha: false })
  if (!ctx) throw new Error('当前浏览器无法显示预览')
  const plan = exportWindow(draft, { start: time, end: time + 1 / draft.project.fps })
  const layers = await prepare(plan, signal, true)
  try {
    await layers.draw(ctx, 0)
  } finally {
    await layers.close()
  }
}

/** Non-realtime render independent from preview playback. */
async function encode(draft: Draft, options: ExportOptions, target: BufferTarget | StreamTarget) {
  const { width, height, format, bitrate, signal, onProgress } = options
  signal.throwIfAborted()
  const plan = exportWindow(draft, options.range)
  const { duration, project: { fps } } = plan
  if (!window.isSecureContext) throw new Error('请通过 HTTPS 或本机地址打开页面后导出')
  const mp4 = format === 'mp4'
  const quality = new Quality({ bitrate })
  const kind = videoKind(format, options.codec)
  const codec = await videoCodec(kind,width,height,quality,fps)
  if (!codec) throw new Error(kind === 'hevc'
    ? '当前设备没有可用的 H.265 硬件编码，请改用 H.264'
    : '当前浏览器无法编码所选视频，请降低分辨率、切换格式或使用新版 Chrome / Edge')

  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d', { alpha: false })
  if (!ctx) throw new Error('无法创建导出画布，请降低分辨率')
  const output = new Output({ target, format: mp4 ? new Mp4OutputFormat() : new WebMOutputFormat() })
  let layers: Awaited<ReturnType<typeof prepare>> | undefined
  try {
    onProgress(0)
    layers = await prepare(plan, signal)
    const video = new CanvasSource(canvas, { codec, quality })
    output.addVideoTrack(video, { frameRate: fps })
    const audio = layers.audio.length ? await audioEncoder(mp4) : undefined
    if (audio) output.addAudioTrack(audio)
    signal.throwIfAborted()
    await output.start()
    const count = Math.ceil((duration - 1e-7) * fps)
    const samples = Math.round(duration * sampleRate)
    let nextSample = 0
    let lastUpdate = performance.now()
    for (let i = 0; i < count; i++) {
      signal.throwIfAborted()
      await layers.draw(ctx, i)
      const time = i / fps
      await video.add(time, Math.min(1 / fps, duration - time))
      // Keep audio interleaved with video while bounding decoded PCM memory.
      while (audio && nextSample < Math.min(samples, Math.round((i + 1) * sampleRate / fps))) {
        const size = Math.min(sampleRate / 2, samples - nextSample)
        await audio.add(await mixAudio(layers.audio, nextSample, size, signal))
        nextSample += size
      }
      if (performance.now() - lastUpdate > 80) {
        onProgress((i + 1) / count * .98)
        await new Promise(resolve => setTimeout(resolve, 0))
        lastUpdate = performance.now()
      }
    }
    signal.throwIfAborted()
    onProgress(.99)
    await output.finalize()
    signal.throwIfAborted()
  } finally {
    if (output.state === 'started') await output.cancel().catch(() => {})
    await layers?.close()
    canvas.width = canvas.height = 0
  }
}

export async function exportVideo(draft: Draft, options: ExportOptions): Promise<Blob> {
  const target = new BufferTarget()
  await encode(draft, options, target)
  options.signal.throwIfAborted()
  if (!target.buffer?.byteLength) throw new Error('导出文件为空，请检查媒体格式')
  const result = new Blob([target.buffer], { type: 'video/' + options.format })
  options.onProgress(1)
  return result
}

/** Stream the encoded file to `write` without holding it in memory. Chunks
 * arrive in order, except that the muxer may later rewrite an earlier header,
 * so each chunk carries its absolute position. Returns the final file size. */
export async function exportToSink(draft: Draft, options: ExportOptions, write: (chunk: StreamTargetChunk) => Promise<void>) {
  const { signal } = options
  signal.throwIfAborted()
  let bytes = 0
  const stream = new WritableStream<StreamTargetChunk>({
    async write(chunk) {
      signal.throwIfAborted()
      await write(chunk)
      bytes = Math.max(bytes, chunk.position + chunk.data.byteLength)
    },
  })
  await encode(draft, options, new StreamTarget(stream, { chunked: true, chunkSize: 2 * 1024 ** 2 }))
  signal.throwIfAborted()
  if (!bytes) throw new Error('导出文件为空，请检查媒体格式')
  return bytes
}

export async function exportToFile(draft: Draft, options: ExportOptions, handle: FileSystemFileHandle) {
  options.signal.throwIfAborted()
  const file = await handle.createWritable()
  let bytes = 0
  try {
    // The muxer closes its target even on cancellation. Use an intermediate
    // stream so that only successful finalization commits the user's file.
    bytes = await exportToSink(draft, options, chunk => file.write(chunk))
    await file.close()
  } catch (err) {
    await file.abort().catch(() => {})
    throw err
  }
  options.onProgress(1)
  return bytes
}
