import type { Observations } from './device-check-results.ts'

async function safe<T>(probe:()=>T|Promise<T>):Promise<T|undefined> {
  try { return await probe() } catch { return undefined }
}

// A suspended tab, storage lock or slow driver must not leave the entire
// inspector pending indefinitely. Timeouts stay unknown and trigger cleanup.
async function bounded<T>(probe:(signal:AbortSignal)=>Promise<T>, ms = 5000):Promise<T|undefined> {
  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([safe(() => probe(controller.signal)),new Promise<undefined>(resolve => {
      timer = setTimeout(() => resolve(undefined),ms)
    })])
  } finally {
    clearTimeout(timer)
    controller.abort()
  }
}

function canvas2D():Observations {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 2
  const ctx = canvas.getContext('2d',{willReadFrequently:true})
  if (!ctx) return {canvas:false}
  try {
    ctx.fillStyle = '#00ff00'
    ctx.fillRect(0,0,1,1)
    const bytes = ctx.getImageData(0,0,1,1).data
    return {canvas:true,pixels:bytes[1]>240 && bytes[3]>240}
  } catch { return {canvas:true,pixels:false} }
}

function webGL() {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 2
  const gl = canvas.getContext('webgl2',{antialias:false,depth:false,stencil:false})
  if (!gl) return false
  try {
    const bytes = new Uint8Array(4)
    gl.clearColor(0,1,0,1)
    gl.clear(gl.COLOR_BUFFER_BIT)
    gl.readPixels(0,0,1,1,gl.RGBA,gl.UNSIGNED_BYTE,bytes)
    return !gl.isContextLost() && bytes[1]>240 && bytes[3]>240
  } finally { gl.getExtension('WEBGL_lose_context')?.loseContext() }
}

const header = [0,97,115,109,1,0,0,0]
// () -> () { i32.const 0; i8x16.splat; drop }
const vectorModule = [...header,1,4,1,96,0,0,3,2,1,0,10,9,1,7,0,65,0,253,15,26,11]

async function wasm(bytes:number[]) {
  if (typeof WebAssembly === 'undefined') return false
  try {
    await WebAssembly.instantiate(new Uint8Array(bytes))
    return true
  } catch (e) {
    if (e instanceof WebAssembly.CompileError) return false
    return undefined
  }
}

async function codec(codec:string) {
  const width = 1280, height = 720
  const [encoder,decoder] = await Promise.all([
    bounded(async () => {
      if (typeof VideoEncoder === 'undefined') return false
      return (await VideoEncoder.isConfigSupported({codec,width,height,framerate:30,bitrate:4_000_000})).supported
    }),
    bounded(async () => {
      if (typeof VideoDecoder === 'undefined') return false
      return (await VideoDecoder.isConfigSupported({codec,codedWidth:width,codedHeight:height})).supported
    }),
  ])
  return {encoder,decoder}
}

const decodeAudio = (codec:string) => bounded(async () => {
  if (typeof AudioDecoder === 'undefined') return false
  return (await AudioDecoder.isConfigSupported({codec,sampleRate:48000,numberOfChannels:2})).supported
})

function audioBuffer() {
  if (typeof AudioBuffer === 'undefined') return false
  const buffer = new AudioBuffer({length:8,sampleRate:48000,numberOfChannels:2})
  return buffer.getChannelData(0).length===8 && buffer.getChannelData(1).length===8
}

function offlineAudio() {
  if (typeof OfflineAudioContext === 'undefined') return false
  const ctx = new OfflineAudioContext(1,1,16000)
  return typeof ctx.decodeAudioData==='function'
}

async function worker(signal:AbortSignal):Promise<Observations> {
  if (typeof Worker === 'undefined') return {worker:false}
  let test:Worker
  try {
    test = new Worker(new URL('./device-check-worker.ts',import.meta.url),{type:'module'})
  } catch (e) {
    return {worker:e instanceof DOMException && e.name==='SecurityError' ? false : undefined}
  }
  return new Promise<Observations>(resolve => {
    signal.onabort = () => { test.terminate(); resolve({}) }
    test.onmessage = ({data}) => resolve(data?.marker===37 ?
      {worker:true,workerBlob:data.blob,workerWasm:data.wasm} : {})
    test.onerror = event => { event.preventDefault(); resolve({worker:false}) }
    test.onmessageerror = () => resolve({worker:false})
    const marker = new Uint8Array([37,0,0,19])
    test.postMessage(marker,[marker.buffer])
  })
}

// Use a unique, temporary database and a second transaction for the read.
// Never open, upgrade or clear the editor's real projects or the ASR cache.
async function storage(signal:AbortSignal):Promise<boolean|undefined> {
  let factory: IDBFactory
  try {
    if (typeof indexedDB === 'undefined') return false
    factory = indexedDB
  } catch { return false }
  const name = 'frame-test-'+crypto.getRandomValues(new Uint32Array(3)).join('-')
  return new Promise(resolve => {
    const request = factory.open(name,1)
    let db:IDBDatabase|undefined, owned = false
    function finish(result?:boolean) {
      db?.close()
      if (owned) {
        owned = false
        factory.deleteDatabase(name)
      }
      resolve(result)
    }
    signal.onabort = () => finish()
    request.onblocked = () => finish()
    request.onerror = () => finish(false)
    request.onupgradeneeded = event => {
      if (event.oldVersion!==0 || signal.aborted) { request.transaction?.abort(); return }
      owned = true
      request.result.createObjectStore('probe')
    }
    request.onsuccess = () => {
      db = request.result
      if (!owned || signal.aborted) return finish()
      try {
        const tx = db.transaction('probe','readwrite')
        tx.onabort = () => finish(false)
        tx.oncomplete = () => {
          if (signal.aborted) return finish()
          try {
            const read = db!.transaction('probe','readonly')
            read.onabort = () => finish(false)
            const item = read.objectStore('probe').get(1)
            read.oncomplete = () => finish(item.result instanceof Blob && item.result.size===4)
          } catch { finish(false) }
        }
        tx.objectStore('probe').put(new Blob(['test']),1)
      } catch { finish(false) }
    }
  })
}

export async function probeDevice():Promise<Observations> {
  const [secure,canvas,webgl2,wasmReady,simd,h264,vp9,thread,db,space,memory,threads,buffer,offline,aac,opus] =
    await Promise.all([
      safe(() => globalThis.isSecureContext),safe(canvas2D),safe(webGL),
      bounded(() => wasm(header)),bounded(() => wasm(vectorModule)),codec('avc1.42001f'),codec('vp09.00.31.08'),
      bounded(worker),bounded(storage),bounded(() => navigator.storage.estimate()),
      safe(() => (navigator as Navigator & {deviceMemory?:number}).deviceMemory),
      safe(() => navigator.hardwareConcurrency),safe(audioBuffer),safe(offlineAudio),
      decodeAudio('mp4a.40.2'),decodeAudio('opus'),
    ])
  return {secure,...canvas,webgl2,wasm:wasmReady,simd,h264,vp9,...thread,storage:db,
    usage:space?.usage,quota:space?.quota,memory,threads,audioBuffer:buffer,offlineAudio:offline,aac,opus}
}
