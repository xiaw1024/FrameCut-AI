import { Loudness, NoiseReduction, PeakLimiter, levelGain, pcm16, rate, wavHeader,
  type Enhancement, type Stereo } from './audio-enhance-dsp.ts'

export interface EnhancedAudio {
  wav: Blob
  original: Blob
  preview: Blob
  input: number | null
  output: number | null
  peak: number
  limited: boolean
  peaks: number[]
}
export interface Plan {
  options: Enhancement
  frames: number
  previewStart: number
}
export type Command = { type:'start'; plan:Plan } | { type:'block'; samples:Stereo } | { type:'finish' }
export type Reply = { type:'ready' } | { type:'progress'; fraction:number } |
  { type:'error'; message:string } | { type:'complete'; result:EnhancedAudio }

const wav = (frames:number, parts:BlobPart[]) =>
  new Blob([wavHeader(frames),...parts],{type:'audio/wav'})

// Stage the first pass in per-block immutable blobs. No single decoded PCM
// array spans the whole file. The second pass consumes and releases each
// block once the integrated gain is known. The A/B cut comes from that WAV.
export function enhancementJob({options,frames,previewStart}: Plan) {
  wavHeader(frames)
  const input = new Loudness(), cleaned = new Loudness(), output = new Loudness()
  const gate = new NoiseReduction(), limiter = new PeakLimiter()
  const previewLength = Math.min(rate * 12, frames)
  const from = Math.max(0, Math.min(frames - previewLength, previewStart))
  const original: BlobPart[] = []
  const blocks: (Blob | null)[] = []
  let cursor = 0

  function add(samples: Stereo) {
    const length = samples[0].length
    if (length !== samples[1].length || length + cursor > frames) throw new Error('音频采样长度不一致')
    for (const channel of samples) {
      for (let i=0; i<length; i++) if (!Number.isFinite(channel[i])) channel[i] = 0
    }
    input.add(samples)
    const start = Math.max(0, from-cursor)
    const end = Math.min(length, from+previewLength-cursor)
    if (start < end) original.push(pcm16(samples,start,end))
    gate.process(samples, options.strength)
    cleaned.add(samples)
    blocks.push(new Blob(samples))
    cursor += length
  }

  async function finish(progress:(fraction:number) => void): Promise<EnhancedAudio> {
    if (cursor !== frames) throw new Error('音频未完整解码，请重试')
    const gain = levelGain(cleaned.integrated(), options.target)
    const peaks: number[] = Array(384).fill(0)
    const parts: Blob[] = []
    cursor = 0
    for (let n=0; n<blocks.length; n++) {
      const data = new Float32Array(await blocks[n]!.arrayBuffer())
      blocks[n] = null
      const length = data.length/2
      const channels: Stereo = [data.subarray(0,length),data.subarray(length)]
      limiter.process(channels,gain)
      output.add(channels)
      for (let i=0; i<length; i++) {
        const bin = Math.floor((cursor+i) * peaks.length / frames)
        peaks[bin] = Math.max(peaks[bin],Math.abs(data[i]),Math.abs(data[length+i]))
      }
      parts.push(new Blob([pcm16(channels)]))
      cursor += length
      progress(cursor / frames)
    }
    const file = wav(frames, parts)
    return {
      wav:file, original:wav(previewLength,original),
      preview:wav(previewLength,[file.slice(44+4*from,44+4*(from+previewLength))]),
      input:input.integrated(),output:output.integrated(),peak:output.peak,
      limited:limiter.limited,peaks,
    }
  }
  return {add,finish}
}
