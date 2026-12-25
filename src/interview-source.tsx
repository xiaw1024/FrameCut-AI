import { useEffect, useMemo, useRef, useState } from 'react'
import { AudioLines, ChevronDown, Pause, Play, Trash2 } from 'lucide-react'
import { formatTime } from './model'
import { forgetInterview, recordInterview, type TranscriptBatch } from './interview-store'
import { useFeature } from './FeatureHint'
import type { Editor } from './useEditor'
import type { SpeechProgress, SpeechSource } from './speech-recognition'
import type { InterviewSpan } from './interview-engine'

export function TranscriptSource({editor:e,count,hasIndex,onReady}:{
  editor:Editor;count:number;hasIndex:boolean;onReady:()=>void
}) {
  const feature=useFeature('captions')
  const sources=useMemo(()=>{
    const tracks=e.project.tracks.filter(t=>!t.hidden && !t.muted)
    const assets=new Map(e.assets.map(a=>[a.id,a]))
    const out:SpeechSource[]=[]
    for (const clip of e.project.clips) {
      if (!clip.assetId || clip.audioDetached || !clip.volume || (clip.kind!=='video' && clip.kind!=='audio')) continue
      if (!tracks.some(t=>t.id===clip.trackId)) continue
      const asset=assets.get(clip.assetId)
      if(asset && asset.hasAudio!==false) out.push({clip,asset})
    }
    return out.sort((a,b)=>a.clip.start-b.clip.start)
  },[e.project,e.assets])
  const [selected,choose]=useState(sources.some(s=>s.clip.id===e.selected)?e.selected!:'*')
  const [progress,setProgress]=useState<SpeechProgress>()
  const [note,setNote]=useState('')
  const [open,toggle]=useState(!count)
  const task=useRef<AbortController|null>(null)
  useEffect(()=>()=>{task.current?.abort();task.current=null},[])
  const scope=selected==='*'?sources:sources.filter(s=>s.clip.id===selected)
  async function start() {
    if(task.current || !scope.length) return
    if(e.playing) e.togglePlayback()
    const controller=new AbortController()
    const {signal}=controller
    task.current=controller
    const batches:TranscriptBatch[]=[]
    setProgress({fraction:0,index:-1,preview:''})
    setNote('')
    try {
      const {recognizeSpeech}=await import('./speech-recognition')
      signal.throwIfAborted()
      await recognizeSpeech(scope,e.project.fps,24,signal,value=>{
        if(!signal.aborted) setProgress(value)
      },(source,words)=>batches.push({...source,words}))
      signal.throwIfAborted()
      if(!batches.some(b=>b.words.length)) return setNote('未识别出普通话，请检查人声，或在字幕面板导入 SRT。')
      const saved=await recordInterview(e.draft,e.docId,batches,signal,e.sessionOnly)
      signal.throwIfAborted()
      e.notify(saved?'已更新本机文稿，原时间线未改动':'逐词文稿仅本次会话可用，请保留字幕')
      onReady()
      toggle(false)
    } catch (err) {
      if(!signal.aborted) setNote(err instanceof Error && /[\u4e00-\u9fff]/.test(err.message)
        ?err.message:'无法读取音轨，请使用支持该格式的浏览器，或尝试 WAV 音频。')
    } finally {
      if(task.current===controller){task.current=null;setProgress(undefined)}
    }
  }
  async function clear(){
    if(!window.confirm('清除此工程在本机保存的逐词文稿？已生成的字幕会保留。')) return
    try{ await forgetInterview(e.docId,e.draft);setNote('已清除本机逐词文稿。') }
    catch { setNote('已清除本次会话的文稿。请检查浏览器的站点存储权限。') }
    onReady()
  }
  if (!sources.length && !hasIndex) return null
  return <div className="iv-source">
    <button className="iv-top" aria-expanded={open} onClick={()=>toggle(!open)}><AudioLines size={14}/>
      <span>{progress?'本机识别中':hasIndex?'本机逐词文稿':'识别时间轴人声'}</span>
      <ChevronDown size={14}/></button>
    {open && <div className="iv-stack">
      {!!sources.length && <>
        <select disabled={!!progress} value={selected} onChange={ev=>choose(ev.target.value)} aria-label="文稿识别范围">
          <option value="*">所有可听片段（{sources.length}）</option>
          {sources.map(({clip})=><option key={clip.id} value={clip.id}>{formatTime(clip.start)} · {clip.name}</option>)}
        </select>
        {progress?<><progress aria-label="本机文稿识别进度" max="1" value={progress.index<0?undefined:progress.fraction}/>
          <p>{progress.index<0?'正在加载本地模型…':(progress.index+1)+' / '+scope.length+'　'+Math.floor(progress.fraction*100)+'% '+progress.preview}</p>
          <button className="btn" onClick={()=>task.current?.abort()}>取消识别</button>
        </>:<>
          <p>普通话 · 仅在本机识别，首次需加载约 45 MB。只更新文稿索引，不改动已有字幕。</p>
          {feature.status==='unsupported' && <p className="iv-warning">{feature.advice||feature.detail}</p>}
          <button className="btn" onClick={start} disabled={!scope.length || !!e.busy || feature.status==='unsupported'}>
            {hasIndex?'重新识别文稿':'开始识别文稿'}</button>
        </>}
      </>}
      {hasIndex && !progress && <button className="iv-link" onClick={clear}><Trash2 size={12}/>清除本机逐词文稿</button>}
      {note && <p role="status">{note}</p>}
    </div>}
  </div>
}

// The original source is auditioned at 1×. This bypasses speed and mix on
// the timeline; the normal "试播" control plays the complete edited stack.
export function useSourceAudio(editor:Editor) {
  const audio=useRef<HTMLAudioElement|null>(null)
  const [playing,setPlaying]=useState('')
  function stop(){
    const el=audio.current
    audio.current=null
    if(el) {
      el.onended=el.onpause=el.onerror=el.ontimeupdate=null
      el.pause()
      el.removeAttribute('src')
      el.load()
    }
    setPlaying('')
  }
  useEffect(()=>()=>stop(),[editor.draft])
  useEffect(()=>{if(editor.playing || editor.modal) stop()},[editor.playing,editor.modal])
  function play(span:InterviewSpan) {
    const a=editor.assets.find(asset=>asset.id===span.assetId)
    if(!a) return
    stop()
    if(playing===span.id) return
    editor.seek(span.start)
    const el=new Audio(a.url)
    audio.current=el
    setPlaying(span.id)
    el.currentTime=span.sourceStart
    const failed=()=>{
      if(audio.current!==el) return
      stop()
      editor.notify('浏览器无法单独播放这段原声，请用时间线试播。')
    }
    el.onerror=failed
    el.onended=stop
    el.ontimeupdate=()=>{if(el.currentTime>=span.sourceEnd)stop()}
    el.play().catch(failed)
  }
  return {play,stop,playing}
}

export function Listen({editor:e,span,player}:{editor:Editor;span:InterviewSpan;player:ReturnType<typeof useSourceAudio>}) {
  const active=e.playing && e.time>=span.start && e.time<span.end
  const raw=player.playing===span.id
  return <span className="iv-listen">
    {span.kind==='words' && <button className="iv-link" onClick={()=>player.play(span)}>{raw?'停止回听':'原声'}</button>}
    <button className="iv-link" aria-label={(active?'停止试播 ':'试播 ')+span.text} title="试播当前时间轴画面和混音"
      onClick={()=>{player.stop();if(active)e.seek(span.start);else e.replaySpan(span.start,span.end)}}>
      {active?<Pause size={12}/>:<Play size={12}/>}{active?'停止':'试播'}</button>
  </span>
}
