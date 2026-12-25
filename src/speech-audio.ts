import type { Asset, Clip } from './model.ts'

export const speechRate = 16000
type Packet = {timestamp:number; buffer:Pick<AudioBuffer,'sampleRate'|'length'|'numberOfChannels'|'getChannelData'>}

// Render half-second mono blocks. Absolute source timestamps avoid cumulative
// drift from packet rounding. Missing packets contribute silence, not a jump.
export async function* pcmBlocks(packets: AsyncIterable<Packet> | Packet[], from:number, seconds:number, signal:AbortSignal) {
  const total = Math.round(seconds*speechRate)
  const size = speechRate/2
  let block = new Float32Array(size)
  let cursor = 0
  for await (const {timestamp,buffer} of packets) {
    signal.throwIfAborted()
    const offset = (timestamp-from)*speechRate
    const ratio = buffer.sampleRate/speechRate
    const stop = Math.min(total,Math.round(offset+buffer.length/ratio))
    if (stop <= cursor) continue
    const channels = Array.from({length:buffer.numberOfChannels},(_,n) => buffer.getChannelData(n))
    // Skip the subwoofer channel in 5.1 and 7.1 layouts.
    if (channels.length >= 6) channels.splice(3,1)
    const scale = 32768/channels.length
    while (cursor < stop) {
      const i = cursor%size
      if (cursor >= Math.round(offset)) {
        const pos = Math.max(0,(cursor-offset)*ratio)
        const first = Math.floor(pos)
        const last = Math.min(buffer.length,pos+ratio)
        let sum = 0
        // Integrate the source interval to attenuate aliasing at 44.1/48 kHz.
        for (let j=first; j<last; j++) {
          const weight = Math.min(last,j+1)-Math.max(pos,j)
          for (const channel of channels) sum += channel[j]*weight
        }
        if (last>pos) block[i] = Math.max(-32768,Math.min(32767,sum*scale/(last-pos)))
      }
      if (++cursor%size === 0) {
        yield block
        signal.throwIfAborted()
        block = new Float32Array(size)
      }
    }
    if (cursor >= total) break
  }
  if (cursor%size) yield block.slice(0,cursor%size)
}

export async function* speechAudio(clip: Clip, asset: Asset, signal:AbortSignal) {
  const {Input,ALL_FORMATS,HLS,BlobSource,AudioBufferSink} = await import('mediabunny')
  signal.throwIfAborted()
  const input = new Input({source:new BlobSource(asset.file),formats:ALL_FORMATS.filter(f => f !== HLS)})
  const seconds = clip.speed*clip.duration
  const close = () => input.dispose()
  signal.addEventListener('abort',close,{once:true})
  let started = false
  try {
    const track = await input.getPrimaryAudioTrack()
    if (track && await track.canDecode()) {
      const origin = Math.max(0,await input.getFirstTimestamp())+clip.offset
      const packets = new AudioBufferSink(track).buffers(origin,origin+seconds)
      for await (const block of pcmBlocks(packets,origin,seconds,signal)) {
        started = true
        yield block
      }
      return
    }
  } catch (err) {
    signal.throwIfAborted()
    if (started) throw err
  } finally {
    signal.removeEventListener('abort',close)
    input.dispose()
  }

  // Some browsers support compressed files in Web Audio but not WebCodecs.
  // Limit whole-file decoding to short assets, exactly as for waveform previews.
  signal.throwIfAborted()
  if (asset.duration > 300 || asset.file.size > 32*1024*1024) {
    throw new Error('浏览器不支持此音轨的分段解码，请使用新版 Chrome 或将声音转成 WAV。')
  }
  const context = new OfflineAudioContext(1,1,speechRate)
  const bytes = await asset.file.arrayBuffer()
  signal.throwIfAborted()
  const buffer = await context.decodeAudioData(bytes)
  signal.throwIfAborted()
  yield* pcmBlocks([{timestamp:0,buffer}],clip.offset,seconds,signal)
}
