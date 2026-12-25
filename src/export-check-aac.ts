import { AudioSample, AudioSampleSource, BufferTarget, Mp4OutputFormat, Output, Quality } from 'mediabunny'
import { registerAacEncoder } from '@mediabunny/aac-encoder'
import { audioBitrate, audioSampleRate } from './export-check-codecs.ts'

// Register only in this disposable worker. A support query after registration
// checks the extension's configuration predicate, not whether its own worker
// and WASM can actually start. Flush a silent test buffer to memory instead.
self.onmessage = async () => {
  registerAacEncoder()
  const target = new BufferTarget()
  const output = new Output({target, format:new Mp4OutputFormat()})
  const sample = new AudioSample({
    data:new Float32Array(4096), format:'f32-planar', numberOfChannels:2,
    sampleRate:audioSampleRate, timestamp:0,
  })
  try {
    const source = new AudioSampleSource({codec:'aac', quality:new Quality({bitrate:audioBitrate})})
    output.addAudioTrack(source)
    await output.start()
    await source.add(sample)
    await output.finalize()
    self.postMessage(!!target.buffer?.byteLength)
  } catch {
    self.postMessage(false)
  } finally {
    sample.close()
  }
}
