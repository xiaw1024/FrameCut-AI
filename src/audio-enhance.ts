import type { Clip } from './model'
import type { Enhancement, Stereo } from './audio-enhance-dsp'
import type { Command, EnhancedAudio, Reply } from './audio-enhance-job'

export async function enhanceAudio(
  file: File, clip: Clip, options: Enhancement, previewOffset: number,
  signal: AbortSignal, progress: (fraction:number) => void,
): Promise<EnhancedAudio> {
  const [{ Input, ALL_FORMATS, BlobSource, HLS }, { audioLayer, sampleRate }] = await Promise.all([
    import('mediabunny'), import('./export-audio'),
  ])
  signal.throwIfAborted()
  const input = new Input({source:new BlobSource(file),formats:ALL_FORMATS.filter(f=>f!==HLS)})
  const frames = Math.max(1, Math.round(clip.duration * sampleRate))
  let layer: ReturnType<typeof audioLayer> | undefined
  let worker: Worker | undefined
  const abort = () => input.dispose()
  signal.addEventListener('abort',abort,{once:true})
  try {
    const track = await input.getPrimaryAudioTrack()
    if (!track) throw new Error('所选素材中没有音轨')
    if (!await track.canDecode()) throw new Error('浏览器不支持解码此音轨，请改用 WAV 或 AAC')
    const origin = Math.max(0, await input.getFirstTimestamp())
    signal.throwIfAborted()
    layer = audioLayer({...clip,start:0,fadeIn:0,fadeOut:0,volume:1},track,origin,clip.duration)
    const channel = worker = new Worker(new URL('./audio-enhance-worker.ts',import.meta.url),{type:'module'})
    // Wait for each block before decoding another one so a long file cannot
    // queue hundreds of unprocessed AudioBuffers while the UI stays active.
    const send = async (cmd:Command):Promise<EnhancedAudio | undefined> => {
      signal.throwIfAborted()
      let cancel: () => void
      try {
        return await new Promise((resolve,reject) => {
          cancel = () => reject(signal.reason)
          signal.addEventListener('abort',cancel,{once:true})
          channel.onerror = () => reject(new Error('无法启动本地音频处理，请刷新页面后重试'))
          channel.onmessage = ({data}:MessageEvent<Reply>) => {
            if (data.type === 'progress') progress(.72 + data.fraction * .28)
            else if (data.type === 'error') reject(new Error(data.message))
            else resolve(data.type === 'complete' ? data.result : undefined)
          }
          channel.postMessage(cmd,cmd.type === 'block' ? cmd.samples.map(c => c.buffer) : [])
        })
      } finally {
        signal.removeEventListener('abort',cancel!)
      }
    }
    await send({type:'start',plan:{options,frames,previewStart:Math.round(previewOffset * sampleRate)}})
    for (let first = 0; first < frames; first += sampleRate) {
      const length = Math.min(sampleRate,frames-first)
      const block = new AudioBuffer({length, sampleRate, numberOfChannels:2})
      await layer.mix(block,first,signal)
      const samples:Stereo = [block.getChannelData(0).slice(),block.getChannelData(1).slice()]
      await send({type:'block',samples})
      progress((first+length)/frames * .72)
    }
    const result = await send({type:'finish'})
    if (!result) throw new Error('音频处理未完成')
    return result
  } finally {
    signal.removeEventListener('abort',abort)
    worker?.terminate()
    await layer?.close().catch(() => undefined)
    input.dispose()
  }
}
