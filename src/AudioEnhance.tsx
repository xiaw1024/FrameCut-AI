import { useEffect, useMemo, useRef, useState } from 'react'
import { AudioLines, ChevronRight, Pause, Play, ShieldCheck } from 'lucide-react'
import { Dialog } from './ui'
import { Slider } from './Numeric'
import type { Asset, Clip } from './model'
import type { Editor } from './useEditor'
import { otherAudibleClips } from './audio-enhance-edit'
import { commitEnhancedAudio, type BatchProgress } from './audio-enhance-batch'
import { enhanceAudio } from './audio-enhance'
import type { EnhancedAudio } from './audio-enhance-job'
import type { Enhancement } from './audio-enhance-dsp'
import './audio-enhance.css'
import { FeatureHint, useFeature } from './FeatureHint'

const db = (n: number | null) => n == null || !Number.isFinite(n) ? '−∞' : n.toFixed(1)

function Compare({ audio, duration }: { audio:EnhancedAudio; duration:number }) {
  const [active,setActive] = useState<'original'|'preview'>()
  const [at,setAt] = useState(0)
  const player = useRef<HTMLAudioElement>(null)
  const [error,setError] = useState(false)
  const length = Math.min(12,duration)
  const urls = useRef({original:'',preview:''})
  useEffect(() => {
    const a = player.current!
    const sources = {original:URL.createObjectURL(audio.original),preview:URL.createObjectURL(audio.preview)}
    urls.current = sources
    return () => {
      a.pause()
      a.removeAttribute('src')
      a.load()
      Object.values(sources).forEach(url => URL.revokeObjectURL(url))
    }
  },[audio])

  function toggle(which:'original'|'preview') {
    const a = player.current!
    if (active === which) { a.pause(); setActive(undefined); return }
    const offset = active ? a.currentTime : at
    a.pause()
    a.src = urls.current[which]
    a.currentTime = offset >= length-.01 ? 0 : offset
    setActive(which)
    setError(false)
    a.play().catch(err => {
      if (err.name !== 'AbortError') { setError(true); setActive(undefined) }
    })
  }
  return <div className="enhance-compare">
    <audio ref={player} onTimeUpdate={ev => setAt(ev.currentTarget.currentTime)}
      onEnded={() => { setAt(0); setActive(undefined) }} />
    <div className="enhance-stats">
      <span>原始响度<b>{db(audio.input)} <small>LUFS</small></b></span>
      <span>处理后<b>{db(audio.output)} <small>LUFS</small></b></span>
      <span>输出峰值<b>{db(20*Math.log10(audio.peak))} <small>dBFS</small></b></span>
    </div>
    <div className="enhance-seek">
      <input aria-label="对比试听进度" type="range" min={0} max={length} step={.01} value={at}
        onChange={ev => {
          const time = +ev.target.value
          if (player.current?.getAttribute('src')) player.current.currentTime = time
          setAt(time)
        }} />
      <time>{at.toFixed(1)} / {length.toFixed(1)} s</time>
    </div>
    <div className="enhance-listen">
      {(['original','preview'] as const).map(which =>
        <button className="btn" key={which} aria-pressed={active === which} onClick={() => toggle(which)}>
          {active === which ? <Pause/> : <Play/>}{which==='original'?'原声试听':'增强试听'}
        </button>)}
    </div>
    {error && <p className="error">暂时无法试听，请重试</p>}
  </div>
}

export function EnhancementPanel({editor:e,clip,asset,close}:{editor:Editor;clip:Clip;asset:Asset;close:()=>void}) {
  const [options,setOptions] = useState<Enhancement>({strength:45,target:-16})
  const [progress,setProgress] = useState(0)
  const [error,setError] = useState('')
  const [audio,setAudio] = useState<EnhancedAudio>()
  const [snapshot] = useState(e.draft)
  const [offset] = useState(() => e.time >= clip.start && e.time < clip.start+clip.duration ? e.time-clip.start : 0)
  const others = useMemo(() => otherAudibleClips(snapshot,clip),[snapshot,clip])
  const [includeTrack,setIncludeTrack] = useState(false)
  const [batch,setBatch] = useState<BatchProgress>()
  const operation = useRef<AbortController | null>(null)
  useEffect(() => () => operation.current?.abort(),[])
  function cancel() {
    operation.current?.abort()
    close()
  }
  function update(patch:Partial<Enhancement>) {
    setOptions({...options,...patch})
    setProgress(0)
    setAudio(undefined)
    setError('')
  }
  useEffect(() => {
    const controller = new AbortController()
    const {signal} = controller
    const timer = window.setTimeout(async () => {
      try {
        const result = await enhanceAudio(asset.file,clip,options,offset,signal,
          fraction => { if (!signal.aborted) setProgress(fraction) })
        if (!signal.aborted) setAudio(result)
      } catch (err) {
        if (!signal.aborted) setError(err instanceof Error ? err.message : '无法处理这段音频')
      }
    },220)
    return () => { window.clearTimeout(timer); controller.abort() }
  }, [asset.file,clip,options,offset])

  async function apply() {
    if (!audio || operation.current) return
    const controller = operation.current = new AbortController()
    const clips = includeTrack ? [clip,...others] : [clip]
    setError('')
    try {
      await commitEnhancedAudio({
        snapshot,clips,preview:audio,options,signal:controller.signal,progress:setBatch,
        render:enhanceAudio,commit:e.commitAudio,
      })
    } catch (err) {
      if (!controller.signal.aborted) {
        setBatch(undefined)
        setError(err instanceof Error ? err.message : '保存失败，请重试')
      }
      return
    } finally {
      operation.current = null
    }
    close()
    e.notify(includeTrack ? `已增强同轨 ${clips.length} 个片段，可一次撤销` :
      clip.kind==='video' ? '增强音轨已分离，视频原声已静音，可撤销' : '已替换当前片段，原始素材仍在素材库，可撤销')
  }

  return <Dialog title="降噪与响度统一" close={cancel}>
    <div className="enhance-panel">
      <div className="enhance-file"><AudioLines size={16}/><span>{clip.name}</span><time>{clip.duration.toFixed(2)} s</time></div>
      <fieldset disabled={!!batch}>
      <Slider label="降噪强度" min={0} max={100} unit="%" value={options.strength}
        change={strength => update({strength})}/>
      <label className="row">目标响度<select aria-label="目标响度" value={options.target ?? 'off'}
        onChange={ev => update({target:ev.target.value==='off' ? null : +ev.target.value})}>
        <option value="-14">−14 LUFS · 短视频</option>
        <option value="-16">−16 LUFS · 人声</option>
        <option value="-18">−18 LUFS · 访谈</option>
        <option value="-23">−23 LUFS · 节目</option>
        <option value="off">不统一响度</option>
      </select></label>
      <div className="enhance-limit"><ShieldCheck size={14}/>峰值保护 −1 dBFS
        {audio?.limited && <span>已限幅</span>}</div>
      </fieldset>
      {batch ? <div className="enhance-working" role="status">
        <span>正在处理第 {batch.index} / {others.length+1} 个片段 · {Math.floor(batch.fraction*100)}%</span>
        <small title={batch.name}>{batch.name}</small>
        <progress max={1} value={batch.fraction} aria-label="同轨增强进度"/>
      </div> : audio ? <Compare audio={audio} duration={clip.duration}/> : !error &&
        <div role="status" className="enhance-working">
          <span>{progress < .72 ? '正在分析与降噪' : '正在调整响度'} · {Math.round(progress * 100)}%</span>
          <progress max={1} value={progress}/>
        </div>}
      {others.length>0 && <label className="enhance-scope">
        <input type="checkbox" disabled={!!batch} checked={includeTrack}
          onChange={ev => {setIncludeTrack(ev.target.checked);if (audio) setError('')}}/>
        同时处理同轨其他 {others.length} 个有声片段
      </label>}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="enhance-hint">
        {batch ? <div>全部完成后一次应用。取消处理将保留时间轴原样。</div> : <>
          {audio && audio.input === null && <div>未测到有效响度，静音段不会被放大。</div>}
          {includeTrack ? <div>仅试听当前片段。其他片段将逐段分析，跳过静音和已分离的片段。</div> :
            options.strength > 0 && <div>适合持续底噪。若人声变薄，可降低降噪强度。</div>}
          <div>{includeTrack?'保留各段音量和淡入淡出。':'试听和读数不含时间轴音量与淡入淡出。'}
            {(clip.speed!==1 || includeTrack && others.some(c=>c.speed!==1)) && '变速写入新素材。'}</div>
          <div>{clip.kind==='video' ? '将分离增强音轨并静音视频原声' : includeTrack ? '将替换同轨有声片段' : '仅替换所选音频片段'}，保留原素材。</div>
        </>}
      </div>
      <div className="buttons"><button className="btn" onClick={cancel}>{batch?'取消处理':'取消'}</button>
        {!batch && <button className="btn primary" disabled={!audio || !!e.busy} onClick={apply}>
          {includeTrack ? `应用到 ${others.length+1} 个片段` : '应用到片段'}
        </button>}
      </div>
    </div>
  </Dialog>
}

export function AudioEnhance({editor:e}:{editor:Editor}) {
  const feature=useFeature('audio')
  const [open,setOpen] = useState(false)
  const clip = e.clip
  const asset = e.assets.find(a => a.id===clip?.assetId)
  if (!clip || !asset || asset.hasAudio===false || clip.audioDetached ||
    (clip.kind!=='video' && clip.kind!=='audio')) return null
  const hidden = e.project.tracks.find(t => t.id === clip.trackId)?.hidden
  return <>
    <button className="btn enhance-open" disabled={!!e.busy || e.locked || hidden || feature.status==='unsupported'}
      onClick={() => {e.seek(e.time);setOpen(true)}}>
      <AudioLines/>降噪与响度统一<ChevronRight/>
    </button>
    {hidden ? <p className="device-note issue" role="status">请先显示轨道，再处理音频</p> : <FeatureHint item={feature} editor={e}/>}
    {open && <EnhancementPanel editor={e} clip={clip} asset={asset} close={() => setOpen(false)}/>}
  </>
}
