import { AudioLines, LockKeyhole } from 'lucide-react'
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { formatTime } from './model'
import { addSpeechTrack } from './speech-timing'
import type { SpeechProgress, SpeechSource } from './speech-recognition'
import type { TranscriptBatch } from './interview-store'
import { Dialog } from './ui'
import type { Editor } from './useEditor'
import './speech-captions.css'
import { FeatureHint, useFeature } from './FeatureHint'

type Scope = {id:string; label:string; items:SpeechSource[]}
function choices(project:Editor['project'], assets:Editor['assets']) {
  const byId = new Map(assets.map(a => [a.id,a]))
  const byTrack = new Map<string,SpeechSource[]>()
  for (const clip of project.clips) {
    if (clip.audioDetached || !clip.assetId || (clip.kind !== 'audio' && clip.kind !== 'video')) continue
    const asset = byId.get(clip.assetId)
    if (!asset || asset.hasAudio === false) continue
    const sources = byTrack.get(clip.trackId) ?? []
    sources.push({clip,asset})
    byTrack.set(clip.trackId,sources)
  }
  const singles: Scope[] = [], tracks: Scope[] = []
  let audio = 0, video = project.tracks.filter(t => t.kind === 'video').length
  for (const track of project.tracks) {
    if (track.kind === 'text') continue
    const label = track.kind === 'audio' ? '音频 '+(++audio) : '视频 '+(video--)
    const items = byTrack.get(track.id) ?? []
    items.sort((a,b) => a.clip.start-b.clip.start)
    for (const item of items) singles.push({id:item.clip.id,items:[item],
      label:label+' · '+formatTime(item.clip.start)+' · '+item.clip.name})
    if (items.length > 1) tracks.push({id:'track-'+track.id,label:label+' · 全部 '+items.length+' 个片段',items})
  }
  return {singles,tracks}
}

function SpeechDialog({editor:e,close}: {editor:Editor; close:()=>void}) {
  const {singles,tracks} = useMemo(() => choices(e.project,e.assets),[e.project,e.assets])
  const [choice,setChoice] = useState(() => singles.find(s => s.id===e.selected)?.id ?? singles[0]?.id)
  const [limit,setLimit] = useState(16)
  const [error,setError] = useState('')
  const [status,setStatus] = useState<SpeechProgress>()
  const task = useRef<AbortController | null>(null)
  const scope = [...singles,...tracks].find(s => s.id===choice)
  const seconds = scope?.items.reduce((sum,{clip}) => sum+clip.duration,0) ?? 0
  const running = !!status
  const percent = Math.floor((status?.fraction ?? 0)*100)
  // Never commit a result on top of a different document or edits made while
  // the model was running. Opening the dialog pauses timeline playback.
  useLayoutEffect(() => () => { task.current?.abort(); task.current = null }, [])
  function cancel() {
    task.current?.abort()
    task.current = null
    close()
  }
  async function start() {
    if (!scope || task.current) return
    setError('')
    const controller = new AbortController()
    task.current = controller
    const revision = e.currentRevision()
    const {signal} = controller
    setStatus({index:-1,fraction:0,preview:''})
    try {
      const {recognizeSpeech} = await import('./speech-recognition')
      const batches:TranscriptBatch[] = []
      const cues = await recognizeSpeech(scope.items,e.project.fps,limit,signal,v => {
        if (!signal.aborted) setStatus(v)
      },(source,words)=>batches.push({...source,words}))
      signal.throwIfAborted()
      if (!cues.length) return setError('没有识别到普通话，请检查片段中是否有清晰的人声。')
      const {recordInterview}=await import('./interview-store')
      const saved=await recordInterview(e.draft,e.docId,batches,signal,e.sessionOnly)
      signal.throwIfAborted()
      e.appendCaptions(revision, project => addSpeechTrack(project,cues))
      e.notify('已在新轨道生成 '+cues.length+' 条字幕，'+(saved?'可校对或撤销':'逐词文稿仅本次会话可用'))
      close()
    } catch (err) {
      if (!signal.aborted) setError(err instanceof Error && /[\u4e00-\u9fff]/.test(err.message)
        ? err.message : '本机无法解码这段声音，请尝试新版 Chrome 或换成 WAV 音频。')
    } finally {
      if (task.current === controller) {
        task.current = null
        setStatus(undefined)
      }
    }
  }
  return <Dialog title="智能语音转字幕" close={cancel}>
    <div className="speech-captions">
      <div className="speech-local"><LockKeyhole size={15}/>普通话 · 本机识别，音视频不会上传</div>
      {!singles.length ? <p>请先将包含人声的视频或音频放到时间轴。已分离原声的视频，请选择对应的音频片段。</p> : <>
        <label className="field">识别范围
          <select aria-label="识别范围" value={choice} disabled={running} onChange={ev => { setChoice(ev.target.value); setError('') }}>
            <optgroup label="单个片段">{singles.map(s => <option key={s.id} value={s.id}>{s.label}</option>)}</optgroup>
            {!!tracks.length && <optgroup label="整条轨道">{tracks.map(s => <option key={s.id} value={s.id}>{s.label}</option>)}</optgroup>}
          </select>
        </label>
        <div className="speech-info"><span>时间轴时长 {formatTime(seconds,e.project.fps)}</span>
          <label>每条字幕上限<select aria-label="每条字幕上限" value={limit} disabled={running} onChange={ev => setLimit(+ev.target.value)}>
            {[10,12,16,20,24,32].map(n => <option key={n} value={n}>{n} 字</option>)}
          </select></label>
        </div>
        {status ? <div className="speech-progress" role="status">
          <div>{status.index < 0 ? '正在加载中文模型…' : '正在识别 '+(status.index+1)+' / '+scope?.items.length+' 个片段'}
            {status.index >= 0 && <strong>{percent}%</strong>}</div>
          <progress max={1} value={status.index < 0 ? undefined : status.fraction} aria-label="语音识别进度"/>
          <p>{status.preview || (status.index < 0 ? '首次使用需从本站读取约 45 MB 的模型和运行库。' : '正在分析人声和停顿…')}</p>
        </div> : <p className="speech-tip">按裁剪范围读取原声，忽略音量和静音设置。字幕按变速后的位置写入新轨道。逐词时码保存在本机，可在文稿剪辑中清除。首次使用加载约 45 MB。</p>}
        {error && <p role="alert" className="error">{error}</p>}
      </>}
      <div className="buttons">
        <button className="btn" onClick={cancel}>{running?'取消识别':'取消'}</button>
        <button className="btn primary" disabled={running || !scope} onClick={start}>开始识别</button>
      </div>
    </div>
  </Dialog>
}

export function SpeechCaptions({editor:e}: {editor:Editor}) {
  const feature=useFeature('captions')
  const [open,setOpen] = useState(false)
  useLayoutEffect(() => { setOpen(false) },[e.project,e.docId])
  return <>
    <button disabled={feature.status==='unsupported'} className="btn wide speech-start" onClick={() => {
      if (e.playing) e.togglePlayback()
      setOpen(true)
    }}><AudioLines/>智能语音转字幕</button>
    <FeatureHint item={feature} editor={e}/>
    {open && <SpeechDialog editor={e} close={() => setOpen(false)}/>}
  </>
}
