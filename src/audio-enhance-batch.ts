import { uid, type Clip, type Draft } from './model.ts'
import { rate, type Enhancement } from './audio-enhance-dsp.ts'
import type { EnhancedAudio } from './audio-enhance-job.ts'
import { attachEnhancedAudio, enhancementTrack } from './audio-enhance-edit.ts'

export interface BatchProgress {
  index: number
  name: string
  fraction: number
}
type Prepared = Pick<EnhancedAudio,'wav'|'peaks'>
type Batch = {
  snapshot: Draft
  clips: Clip[]
  preview: Prepared
  options: Enhancement
  signal: AbortSignal
  progress: (state:BatchProgress) => void
  render: (file: File, clip: Clip, options: Enhancement, previewOffset: number, signal: AbortSignal,
    progress:(fraction:number)=>void) => Promise<Prepared>
  commit: (expected:Draft, next:Draft, id:string) => boolean
}

// The preview is the complete render of the selected cut. Process each other
// cut independently, even if several come from different parts of one file.
export async function commitEnhancedAudio({snapshot,clips,preview,options,signal,progress,render,commit}:Batch) {
  signal.throwIfAborted()
  enhancementTrack(snapshot,clips[0])
  const originals = new Map(snapshot.assets.map(a=>[a.id,a]))
  const duration = clips.reduce((sum,c)=>sum+c.duration,0)
  const names = new Set(snapshot.assets.map(a=>a.name))
  const pending: {clip:Clip;file:File;peaks:number[]}[] = []
  let finished = 0
  for (const [index,clip] of clips.entries()) {
    signal.throwIfAborted()
    const report = (fraction:number) => {
      if (!signal.aborted) progress({index:index+1, name:clip.name, fraction:(finished+clip.duration*fraction)/duration})
    }
    try {
      const original = originals.get(clip.assetId ?? '')
      if (!original) throw new Error('找不到原始素材')
      if (index) report(0)
      const result = index ? await render(original.file,clip,options,0,signal,report) : preview
      signal.throwIfAborted()
      const stem = original.name.replace(/\.[^.]+$/,'') + ' · 增强'
      let name = stem + '.wav'
      for (let n=2; names.has(name); n++) name = stem + ' ' + n + '.wav'
      names.add(name)
      const file = new File([result.wav],name,{type:'audio/wav'})
      pending.push({clip,file,peaks:result.peaks})
      finished += clip.duration
    } catch (err) {
      signal.throwIfAborted()
      const reason = err instanceof Error ? err.message : '处理失败'
      throw new Error('「'+clip.name+'」'+reason+'，未应用任何更改')
    }
  }

  // URL ownership passes to editor history only on a successful atomic commit.
  // Cancelling a render never exposes intermediate files to the media library.
  signal.throwIfAborted()
  const urls:string[] = []
  try {
    const items = pending.map(({clip,file,peaks}) => {
      const url = URL.createObjectURL(file)
      urls.push(url)
      return {clip,asset:{id:uid(),name:file.name,kind:'audio' as const,url,file,
        duration:(file.size-44)/(4*rate),width:0,height:0,hasAudio:true,peaks}}
    })
    const next = attachEnhancedAudio(snapshot,items)
    if (!commit(snapshot,next.draft,next.id)) throw new Error('项目已变化，请关闭后重新处理')
  } catch (err) {
    urls.forEach(url => URL.revokeObjectURL(url))
    throw err
  }
}
