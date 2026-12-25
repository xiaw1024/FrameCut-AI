import { speechAudio, speechRate } from './speech-audio.ts'
import { timeSpeech, type Word, type Cue } from './speech-timing.ts'
import type { Clip, Asset } from './model.ts'

export type SpeechSource = { clip:Clip; asset:Asset }
export type SpeechProgress = { index:number; fraction:number; preview:string }
type Response =
  | { event:'load'; result:boolean }
  | { event:'error'; error:string }
  | { event:'partialresult'; result:{partial?:string} }
  | { event:'result'; result:{result?:Word[];text?:string} }

function engine(signal:AbortSignal) {
  const dir = new URL('asr/',document.baseURI)
  const script = new URL('vosk.worker.js',dir)
  const worker = new Worker(script,{type:'module',name:'普通话字幕识别'})
  const sampleRate = speechRate
  const initError = '本地识别模型未能加载，请检查 asr 资源是否完整、浏览器存储权限和可用空间。'
  const failed = '语音识别中断，请检查浏览器是否支持 WebAssembly，或尝试较短的片段。'
  // One outstanding block keeps peak memory bounded even if decoding is much
  // faster than recognition. The upstream worker sends empty acks for settings.
  function send(message:object, transfer:Transferable[] = []) {
    signal.throwIfAborted()
    return new Promise<Response>((resolve,reject) => {
      function finish(result?:Response) {
        worker.onmessage = worker.onerror = worker.onmessageerror = null
        signal.removeEventListener('abort',aborted)
        if (signal.aborted) reject(signal.reason)
        else if (!result || result.event === 'error') reject(new Error('modelUrl' in message ? initError : failed))
        else resolve(result)
      }
      function aborted() { finish() }
      signal.addEventListener('abort',aborted,{once:true})
      worker.onmessage = ({data}:MessageEvent<Response>) => { if (data?.event) finish(data) }
      worker.onmessageerror = worker.onerror = () => finish()
      worker.postMessage(message,transfer)
    })
  }

  async function load() {
    worker.postMessage({action:'set',key:'logLevel',value:-2})
    const reply = await send({action:'load',wasmUrl:new URL('vosk.wasm',dir).href,modelUrl:'./vosk-model-small-cn-0.22.tar.gz'})
    if (reply.event !== 'load' || !reply.result) throw new Error(initError)
  }
  async function recognize({clip,asset}:SpeechSource,show:(seconds:number,text:string)=>void) {
    const recognizerId = clip.id
    worker.postMessage({action:'create',recognizerId,sampleRate})
    worker.postMessage({action:'set',recognizerId,key:'words',value:true})
    const words:Word[] = []
    let consumed = 0
    let preview = ''
    const blocks = speechAudio(clip,asset,signal)
    for await (const data of blocks) {
      consumed += data.length
      const reply = await send({action:'audioChunk',recognizerId,sampleRate,data},[data.buffer])
      if (reply.event === 'result') {
        words.push(...(reply.result.result ?? []))
        preview = reply.result.text ?? preview
      } else if (reply.event === 'partialresult' && reply.result.partial) preview = reply.result.partial
      show(consumed/speechRate,preview.replaceAll(' ','').slice(-54))
    }
    // Removing the recognizer also flushes the tail, even without a silence.
    const final = await send({action:'remove',recognizerId})
    if (final.event === 'result') words.push(...(final.result.result ?? []))
    return words
  }
  return {load,recognize,dispose:() => worker.terminate()}
}

export async function recognizeSpeech(sources:SpeechSource[], fps:number, limit:number, signal:AbortSignal,
  progress:(value:SpeechProgress) => void,
  collect?:(source:SpeechSource,words:Word[])=>void) {
  signal.throwIfAborted()
  const runtime = engine(signal)
  signal.addEventListener('abort',runtime.dispose,{once:true})
  const total = sources.reduce((sum,{clip}) => sum + clip.duration*clip.speed,0)
  const cues:Cue[] = []
  let done = 0
  try {
    await runtime.load()
    for (const [index,source] of sources.entries()) {
      signal.throwIfAborted()
      const {clip} = source
      const show = (seconds:number,preview:string) => progress({index,preview,fraction:Math.min(1,(seconds+done)/total)})
      show(0,'')
      const words = await runtime.recognize(source,show)
      signal.throwIfAborted()
      collect?.(source,words)
      cues.push(...timeSpeech(words,clip,fps,limit))
      done += clip.duration*clip.speed
    }
    signal.throwIfAborted()
    return cues
  } finally {
    signal.removeEventListener('abort',runtime.dispose)
    runtime.dispose()
  }
}
