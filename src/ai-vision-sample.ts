import type { Asset, Draft } from './model.ts'
import { mainLane,visual } from './ai-edits.ts'
import { locateSubject,pixels,sampleTimes,stableSubject,type Sample,type Shot,type VisionReport } from './ai-vision-engine.ts'
import type { PersonMask } from './cutout-person.ts'

export type VisionOptions={portrait:boolean;scope:'main'|'all';spacing:number}
type Progress={current:number;total:number;label:string}
type Source=HTMLVideoElement|HTMLImageElement

function waitFor(source:Source,event:'load'|'loadeddata'|'seeked',signal:AbortSignal,request:()=>void) {
  return new Promise<void>((resolve,reject)=>{
    signal.throwIfAborted()
    const timer=window.setTimeout(failed,8000)
    function clear(){
      clearTimeout(timer)
      source.removeEventListener(event,finish)
      source.removeEventListener('error',failed)
      signal.removeEventListener('abort',cancelled)
    }
    function finish(){ clear();resolve() }
    function failed(){ clear();reject(new Error('读取画面失败')) }
    function cancelled(){ clear();reject(signal.reason) }
    source.addEventListener(event,finish)
    source.addEventListener('error',failed)
    signal.addEventListener('abort',cancelled,{once:true})
    try { request() }catch{failed()}
  })
}

function dispose(source:Source) {
  source.removeAttribute('src')
  if(source instanceof HTMLVideoElement)source.load()
}

async function decoder(asset:Asset,signal:AbortSignal) {
  // Only use the in-memory File owned by the current editor. An arbitrary
  // URL in an imported descriptor never becomes a network request.
  const url=URL.createObjectURL(asset.file)
  const source=asset.kind==='image'?new Image():document.createElement('video')
  const isVideo=source instanceof HTMLVideoElement
  if(isVideo) {
    source.muted=true
    source.preload='auto'
    source.playsInline=true
  }
  function close(){dispose(source);URL.revokeObjectURL(url)}
  try{ await waitFor(source,isVideo?'loadeddata':'load',signal,()=>source.src=url) }
  catch(err){close();throw err}
  const frame=async (seconds:number)=>{
    signal.throwIfAborted()
    if(isVideo && Math.abs(source.currentTime-seconds)>.0005)
      await waitFor(source,'seeked',signal,()=>source.currentTime=seconds)
    return source
  }
  return {frame,close}
}

export async function scanVision(draft:Draft,options:VisionOptions,signal:AbortSignal,
    notify:(progress:Progress)=>void):Promise<VisionReport>{
  signal.throwIfAborted()
  const {project:p}=draft
  const visible=new Set(p.tracks.filter(t=>!t.hidden).map(t=>t.id))
  const clips=options.scope==='main'?mainLane(p):
    p.clips.filter(c=>visible.has(c.trackId)&&visual(c)).sort((a,b)=>a.start-b.start)
  if(!clips.length)throw new Error('请先将图片或视频加入可见轨道。')
  if(clips.length>1200) throw new Error('可见片段超过 1,200 个，请缩小分析范围或选择主轨。')
  const canvas=document.createElement('canvas')
  const ctx=canvas.getContext('2d',{willReadFrequently:true})
  if(!ctx)throw new Error('当前浏览器无法读取画面，请检查 Canvas 权限。')
  const budget=Math.max(2,Math.floor(1200/clips.length))
  const tasks=clips.map(c=>({clip:c,times:sampleTimes(c,p.fps,options.spacing,Math.min(budget,72))}))
  const total=tasks.reduce((sum,t)=>sum+t.times.length,0)
  const shots:Shot[]=[],skipped:string[]=[]
  const assets=new Map(draft.assets.map(a=>[a.id,a]))
  let current=0, warning:string|undefined
  let portrait:typeof import('./cutout-person.ts')|undefined,mask:PersonMask|undefined
  let flipped:CanvasRenderingContext2D|null|undefined,second:PersonMask|undefined
  if(options.portrait){
    notify({current,total,label:'加载本机人像模型…'})
    try{
      const model=await import('./cutout-person.ts')
      signal.throwIfAborted()
      await model.ensureCutout()
      portrait=model
    }catch{
      signal.throwIfAborted()
      warning='人像模型不可用，本次仅分析光线和色彩。'
    }
  }
  for(const {clip,times} of tasks){
    signal.throwIfAborted()
    const asset=assets.get(clip.assetId!)
    const label=asset?.name || clip.name
    const end=current+times.length
    let input:Awaited<ReturnType<typeof decoder>>|undefined
    try{
      if(!asset?.width||!asset.height)throw new Error('缺少源图像')
      const size=240/Math.max(asset.width,asset.height)
      canvas.width=Math.max(1,Math.round(asset.width*size))
      canvas.height=Math.max(1,Math.round(asset.height*size))
      notify({current,total,label})
      input=await decoder(asset,signal)
      const samples:Sample[]=[]
      for(const local of times){
        signal.throwIfAborted()
        const original=asset.kind==='image'?0:Math.min(Math.max(0,asset.duration-.001),clip.offset+local*clip.speed)
        const src=await input.frame(original)
        signal.throwIfAborted()
        ctx.clearRect(0,0,canvas.width,canvas.height)
        ctx.drawImage(src,0,0,canvas.width,canvas.height)
        const stats=pixels(ctx.getImageData(0,0,canvas.width,canvas.height).data)
        let subject
        if (portrait && !stats.black) {
          try {
            mask=portrait.segmentPerson(canvas,canvas.width,canvas.height,mask)
            subject=locateSubject(mask)
            if(subject && subject.coverage<.17){
              flipped??=document.createElement('canvas').getContext('2d')
              if (!flipped) throw new Error('画面读取受限')
              const other=flipped.canvas
              other.width=canvas.width
              other.height=canvas.height
              flipped.scale(-1,1)
              flipped.drawImage(canvas,-canvas.width,0)
              second=portrait.segmentPerson(other,canvas.width,canvas.height,second)
              if(!stableSubject(mask,second))subject=undefined
            }
          } catch {
            portrait=undefined
            warning='人像推理中断。已保留颜色、亮度和黑帧分析，本次不做人像跟随。'
          }
        }
        samples.push({...stats,subject,local,original,time:clip.start+local,image:canvas.toDataURL('image/jpeg',.68)})
        notify({current:++current,total,label})
        // Yield between expensive segmentation calls so cancel stays useful.
        if(portrait || current%5===0)await new Promise(resolve=>window.setTimeout(resolve,0))
      }
      shots.push({clipId:clip.id,label,samples})
    }catch{
      signal.throwIfAborted()
      skipped.push(label)
      notify({current:end,total,label})
      current=end
    }finally{input?.close()}
  }
  signal.throwIfAborted()
  if(!shots.length)throw new Error('所有镜头均无法抽帧。请检查素材解码和浏览器的画布读取权限。')
  return {draft,shots,skipped,portrait:!!portrait,warning}
}
