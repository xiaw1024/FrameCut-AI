import { Quality, canEncodeAudio, getFirstEncodableVideoCodec } from 'mediabunny'

// MP4 uses H.264 by default or H.265 on request; WebM uses VP9, then VP8.
export type VideoKind = 'avc'|'hevc'|'webm'
export const videoKind = (format:'mp4'|'webm', codec?:'avc'|'hevc'):VideoKind =>
  format==='webm' ? 'webm' : codec==='hevc' ? 'hevc' : 'avc'
export const videoKindLabel:Record<VideoKind,string> = {avc:'MP4 · H.264', hevc:'MP4 · H.265', webm:'WebM'}

// Keep the exact format preference, dimensions, frame rate and rate control
// shared by the export pipeline and its read-only capability check.
// Chrome only has hardware H.265 encoders, so 'hevc' fails without one.
export function videoCodec(kind:VideoKind, width:number, height:number, quality:Quality, fps:number) {
  return getFirstEncodableVideoCodec(kind==='webm' ? ['vp9','vp8'] : [kind], {
    width, height, quality, frameRate:fps,
  })
}

export const audioBitrate = 128_000
export const audioSampleRate = 48_000

export function audioAvailable(mp4:boolean) {
  return canEncodeAudio(mp4 ? 'aac' : 'opus', {
    quality:new Quality({bitrate:audioBitrate}), sampleRate:audioSampleRate, numberOfChannels:2,
  })
}
