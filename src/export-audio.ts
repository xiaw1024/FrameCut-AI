import {
  AudioBufferSink, AudioBufferSource, Quality,
  type InputAudioTrack, type WrappedAudioBuffer,
} from 'mediabunny'
import type { Clip } from './model'
import { fadeAt } from './render'
import { audioAvailable, audioBitrate, audioSampleRate } from './export-check-codecs'

export const sampleRate = audioSampleRate

export async function audioEncoder(mp4: boolean) {
  const codec = mp4 ? 'aac' : 'opus'
  const quality = new Quality({ bitrate: audioBitrate })
  if (!await audioAvailable(mp4)) {
    if (!mp4) throw new Error('浏览器无法编码 Opus 音频，请选择 MP4')
    const { registerAacEncoder } = await import('@mediabunny/aac-encoder')
    registerAacEncoder()
  }
  return new AudioBufferSource({ codec, quality })
}

// Fold center dialogue and surround channels into L/R, omitting LFE. These
// are private decoded packets and are never shared with preview or other cuts.
function downmix(buffer: AudioBuffer) {
  const n = buffer.numberOfChannels
  if (n < 3) return
  const channels = Array.from({ length: n }, (_, i) => buffer.getChannelData(i))
  const [left, right] = channels
  const surround = n === 4 ? 2 : n === 5 ? 3 : 4
  for (let i = 0; i < buffer.length; i++) {
    const center = n === 4 ? 0 : channels[2][i]
    left[i] += Math.SQRT1_2 * (center + (channels[surround]?.[i] ?? 0) + (channels[6]?.[i] ?? 0))
    right[i] += Math.SQRT1_2 * (center + (channels[surround + 1]?.[i] ?? 0) + (channels[7]?.[i] ?? 0))
  }
}

// Decode just the packets overlapping an output block. Keeping a cursor per
// clip also handles overlapping cuts made from the very same source file.
export function audioLayer(clip: Clip, track: InputAudioTrack, origin: number, duration: number) {
  const sourceOrigin = origin + clip.offset
  const sourceStart = sourceOrigin + Math.max(0, -clip.start) * clip.speed
  const sourceEnd = sourceOrigin + Math.min(clip.duration, duration - clip.start) * clip.speed
  let packets: ReturnType<AudioBufferSink['buffers']> | undefined
  let packet: WrappedAudioBuffer | undefined
  let done = false
  const clipStart = Math.max(0, Math.round(clip.start * sampleRate))
  const clipEnd = Math.round(Math.min(clip.start + clip.duration, duration) * sampleRate)

  async function close() {
    done = true
    packet = undefined
    await packets?.return()
    packets = undefined
  }

  async function mix(block: AudioBuffer, first: number, signal: AbortSignal) {
    const end = Math.min(clipEnd, first + block.length)
    let cursor = Math.max(first, clipStart)
    if (done || cursor >= end) return
    packets ??= new AudioBufferSink(track).buffers(sourceStart, sourceEnd)
    const left = block.getChannelData(0)
    const right = block.getChannelData(1)
    while (cursor < end) {
      signal.throwIfAborted()
      if (!packet) {
        const next = await packets.next()
        if (next.done) {
          done = true
          return
        }
        packet = next.value
        downmix(packet.buffer)
      }
      const { timestamp, buffer } = packet
      // Map packet bounds to absolute output samples. Rounding the length
      // of each packet independently would accumulate audio drift.
      const start = (clip.start + (timestamp - sourceOrigin) / clip.speed) * sampleRate
      const step = clip.speed * buffer.sampleRate / sampleRate
      const stop = Math.round(start + buffer.length / step)
      cursor = Math.max(cursor, Math.round(start))
      const l = buffer.getChannelData(0)
      const r = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : l
      for (; cursor < Math.min(end, stop); cursor++) {
        const pos = Math.max(0, (cursor - start) * step)
        const i = Math.floor(pos)
        const j = Math.min(i + 1, buffer.length - 1)
        const ratio = pos - i
        const gain = clip.volume * fadeAt(clip, cursor / sampleRate)
        left[cursor - first] += (l[i] + (l[j] - l[i]) * ratio) * gain
        right[cursor - first] += (r[i] + (r[j] - r[i]) * ratio) * gain
      }
      if (stop <= cursor) packet = undefined
    }
    if (end === clipEnd) await close()
  }

  return { mix, close }
}

export async function mixAudio(
  layers: ReturnType<typeof audioLayer>[], first: number, length: number, signal: AbortSignal,
) {
  const block = new AudioBuffer({ sampleRate, numberOfChannels: 2, length })
  for (const layer of layers) await layer.mix(block, first, signal)
  for (let c = 0; c < block.numberOfChannels; c++) {
    const data = block.getChannelData(c)
    for (let i = 0; i < length; i++) data[i] = Math.min(1, Math.max(-1, data[i]))
  }
  return block
}
