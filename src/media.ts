import { uid, type Asset, type AssetKind } from './model.ts'

function kindOf(file: File): AssetKind {
  if (!file.size) throw new Error('文件为空')
  if (/\.(m3u8?|pls|mpd)$/i.test(file.name) || /mpegurl/i.test(file.type)) {
    throw new Error('请导入本地媒体文件，暂不支持播放列表')
  }
  if (file.type.startsWith('image/') || /\.(png|jpe?g|webp|bmp|avif|gif|svg)$/i.test(file.name)) return 'image'
  if (file.type.startsWith('audio/') || /\.(mp3|wav|aac|m4a|flac|ogg|oga|opus|weba)$/i.test(file.name)) return 'audio'
  if (file.type.startsWith('video/') || /\.(mp4|webm|mov|m4v|mkv|avi|ogv)$/i.test(file.name)) return 'video'
  throw new Error('请选择视频、图片或音频文件')
}

function poster(source: CanvasImageSource, width: number, height: number) {
  const canvas = document.createElement('canvas')
  const ratio = Math.min(1, 320 / width, 240 / height)
  canvas.width = Math.max(1, Math.round(width * ratio))
  canvas.height = Math.max(1, Math.round(height * ratio))
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('无法生成缩略图')
  ctx.fillStyle = '#252525'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height)
  return canvas.toDataURL('image/jpeg', 0.82)
}

function waitFor(media: HTMLMediaElement, event: 'loadeddata' | 'seeked') {
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => finish('读取媒体超时'), 15_000)
    const ready = () => finish()
    const failed = () => finish(media instanceof HTMLVideoElement
      ? '本机无法播放此视频。请检查文件，或转为 H.264 + AAC 的 MP4 再导入。'
      : '本机无法播放此音频。请检查文件，或转为 WAV / MP3 再导入。')
    function finish(error?: string) {
      clearTimeout(timer)
      media.removeEventListener(event, ready)
      media.removeEventListener('error', failed)
      if (error) reject(new Error(error))
      else resolve()
    }
    media.addEventListener(event, ready)
    media.addEventListener('error', failed)
  })
}

function peak(buffer: AudioBuffer, from = 0, until = buffer.length) {
  let max = 0
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const samples = buffer.getChannelData(c)
    for (let i = from; i < until; i++) max = Math.max(max, Math.abs(samples[i]))
  }
  return Math.min(1, max)
}

// For short files, a low sample rate keeps the waveform small. Never decode a
// large file into one AudioBuffer just to draw a timeline thumbnail.
async function waveform(file: File) {
  const ctx = new OfflineAudioContext(1, 1, 8000)
  const pcm = await ctx.decodeAudioData(await file.arrayBuffer())
  const step = pcm.length / 384
  return Array.from({ length: 384 }, (_, i) => peak(pcm, Math.floor(i * step), Math.floor((i + 1) * step)))
}

async function probe(asset: Asset) {
  const { file, kind } = asset
  if (kind === 'audio') asset.hasAudio = true
  const small = () => file.size <= 32 * 1024 * 1024 && asset.duration <= 300
  if (kind === 'video' || !small() || !(asset.duration > 0)) {
    const { Input, ALL_FORMATS, BlobSource, AudioBufferSink, HLS } = await import('mediabunny')
    const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS.filter(f => f !== HLS) })
    try {
      // Some local WebM recordings omit the duration in the container header.
      if (!Number.isFinite(asset.duration) || !(asset.duration > 0)) {
        asset.duration = await input.computeDuration(undefined, { skipLiveWait: true })
      }
      const [audio] = await input.getAudioTracks()
      asset.hasAudio = Boolean(audio)
      if (audio && !small() && kind === 'audio' && await audio.canDecode()) {
        const times = Array.from({ length: 160 }, (_, i) => (i + 0.5) * asset.duration / 160)
        const peaks: number[] = []
        for await (const piece of new AudioBufferSink(audio).buffersAtTimestamps(times)) {
          peaks.push(piece ? peak(piece.buffer) : 0)
        }
        asset.peaks = peaks
      }
    } catch {
      // Native playback can work even if track inspection is unavailable.
    } finally {
      input.dispose()
    }
  }
  if (!Number.isFinite(asset.duration) || asset.duration <= 0) throw new Error('无法读取媒体时长')
  if (asset.hasAudio !== false && small()) asset.peaks = await waveform(file).catch(() => undefined)
  if (asset.peaks) asset.hasAudio = true
}

/** The caller owns the returned object URL for as long as the asset is in use. */
export async function readAsset(file: File): Promise<Asset> {
  const kind = kindOf(file)
  const asset: Asset = {
    id: uid(), name: file.name, kind, file, url: URL.createObjectURL(file),
    width: 0, height: 0, duration: 5,
  }
  try {
    if (kind === 'image') {
      const image = new Image()
      image.src = asset.url
      await image.decode().catch(() => { throw new Error('浏览器无法解码图片，请检查格式或文件是否完整') })
      asset.width = image.naturalWidth
      asset.height = image.naturalHeight
      asset.thumbnail = poster(image, asset.width, asset.height)
      asset.hasAudio = false
    } else {
      const media = document.createElement(kind)
      media.preload = 'auto'
      media.muted = true
      try {
        const loaded = waitFor(media, 'loadeddata')
        media.src = asset.url
        await loaded
        asset.duration = media.duration
        if (media instanceof HTMLVideoElement) {
          asset.width = media.videoWidth
          asset.height = media.videoHeight
          if (!asset.width || !asset.height) throw new Error('未读到视频画面，请检查视频编码')
          if (media.duration > 0.2 && Number.isFinite(media.duration)) {
            const seeked = waitFor(media, 'seeked')
            media.currentTime = Math.min(0.5, media.duration / 4)
            await seeked
          }
          asset.thumbnail = poster(media, asset.width, asset.height)
          // Remember the browser's interpretation of untagged footage.
          // Obtaining a VideoFrame here reuses the decoded poster frame.
          if (typeof VideoFrame !== 'undefined') {
            try {
              const sample = new VideoFrame(media)
              try { asset.previewColor = sample.colorSpace.toJSON() }
              finally { sample.close() }
            } catch { /* Optional hint, not every video can be wrapped. */ }
          }
        }
      } finally {
        media.removeAttribute('src')
        media.load()
      }
      await probe(asset)
    }
    return asset
  } catch (error) {
    URL.revokeObjectURL(asset.url)
    throw error
  }
}
