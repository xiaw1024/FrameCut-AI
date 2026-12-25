import { useEffect, useMemo, useRef, useState } from 'react'
import { Clapperboard, ScanLine, Search, SlidersHorizontal, Smartphone, TriangleAlert } from 'lucide-react'
import { formatTime,type Draft } from './model'
import type { Editor } from './useEditor'
import { useFeature } from './FeatureHint'
import { adjustPictures,blackMarkers,findPictures,labels,makePortrait,type VisionReport } from './ai-vision-engine'
import type { VisionOptions } from './ai-vision-sample'
import './ai-vision.css'
import {SearchShots} from './ai-search'
import type {Policy} from './ai-connect'

type Props={editor:Editor;onPropose:(draft:Draft,title:string,details:string[])=>void;policy?:Policy}
type Result={report:VisionReport;revision:number}
type Progress={current:number;total:number;label:string}

export function Vision({editor:e,onPropose,policy}:Props) {
  const portrait=useFeature('portrait')
  const [scope,setScope]=useState<VisionOptions['scope']>('main')
  const [people,setPeople]=useState(false)
  const [spacing,setSpacing]=useState(1)
  const [progress,update]=useState<Progress>()
  const [result,setResult]=useState<Result>()
  const [error,setError]=useState('')
  const [filter,tag]=useState('')
  const [query,find]=useState('')
  const [amount,adjust]=useState(70)
  const [limit,more]=useState(12)
  const task=useRef<AbortController|null>(null)
  const revision=e.currentRevision()
  const stale=result && (result.revision!==revision || result.report.draft!==e.draft)
  const report=stale?undefined:result?.report
  const all=useMemo(()=>report?findPictures(report,'',''):[],[report])
  const rows=useMemo(()=>report?findPictures(report,query,filter):[],[report,filter,query])
  const black=all.filter(s=>s.sample.black).length
  const hasPeople=all.some(s=>s.sample.subject) && !!report?.portrait
  useEffect(()=>{
    return ()=>{task.current?.abort();task.current=null}
  },[revision,e.draft])
  useEffect(()=>{update(undefined);setError('')},[revision,e.draft])
  function choose(name:string) { tag(name);more(12) }
  function cancel(){
    task.current?.abort()
    task.current=null
    update(undefined)
    e.notify('已取消画面分析')
  }
  async function start() {
    if(task.current) return
    const controller=new AbortController()
    task.current=controller
    const {signal}=controller
    if(e.playing)e.seek(e.time)
    setError('')
    update({current:0,total:0,label:'准备抽帧…'})
    try{
      const {scanVision}=await import('./ai-vision-sample')
      signal.throwIfAborted()
      const report=await scanVision(e.draft,{scope,portrait:people&&portrait.status!=='unsupported',spacing},signal,progress=>{
        if(!signal.aborted)update(progress)
      })
      signal.throwIfAborted()
      if(revision!==e.currentRevision())throw new Error('工程已变化，请重新抽帧。')
      setResult({report,revision})
      choose('');find('')
    }catch(err){
      if(!signal.aborted)setError(err instanceof Error?err.message:'无法分析画面。')
    }finally{
      if(task.current===controller) {update(undefined);task.current=null}
    }
  }
  function propose(mode:'light'|'crop'|'black') {
    if(!report||e.currentRevision()!==revision)return setError('工程已变化，请重新抽帧。')
    try{
      setError('')
      const plan=mode==='light'?adjustPictures(e.draft,report,amount/100):
        mode==='crop'?makePortrait(e.draft,report):blackMarkers(e.draft,report)
      const title=mode==='light'?'自动调色':mode==='crop'?hasPeople?'人物跟随竖版':'居中取景竖版':'疑似黑帧标记'
      if(report.skipped.length)plan.details.push(report.skipped.length+' 个片段未能解码，未用于画面分析。')
      onPropose(plan.draft,title,plan.details)
    }catch(err){setError(err instanceof Error?err.message:'请重新分析画面。')}
  }
  return <section className="vision-panel" aria-label="本机画面分析">
    {policy&&<SearchShots editor={e} report={report} policy={policy}/>}
    <div className="vs-heading"><ScanLine size={16}/><strong>本机画面分析</strong><span>本机采样</span></div>
    <div className="vs-row">
      <select aria-label="选择画面轨道" value={scope} disabled={!!progress} onChange={ev=>{setScope(ev.target.value as VisionOptions['scope']);setResult(undefined)}}>
        <option value="main">主轨画面</option><option value="all">全部可见画面</option>
      </select>
      <select aria-label="抽帧频率" value={spacing} disabled={!!progress} onChange={ev=>{setSpacing(+ev.target.value);setResult(undefined)}}>
        <option value={2}>每 2 秒</option><option value={1}>每秒</option><option value={.5}>每 0.5 秒</option><option value={.25}>每 0.25 秒</option>
      </select>
    </div>
    <label className="vs-check">
      <input type="checkbox" checked={people && portrait.status!=='unsupported'} disabled={!!progress||portrait.status==='unsupported'}
        onChange={ev=>{setPeople(ev.target.checked);setResult(undefined)}}/>
      识别人像位置<span>首次加载约 10 MB</span>
    </label>
    {portrait.status==='unsupported' && <p>{portrait.advice||portrait.detail}</p>}
    {progress?<div className="vs-stack" role="status">
      <p className="vs-ellipsis">{progress.label}</p>
      <div className="vs-row"><progress max={progress.total||1} value={progress.total?progress.current:undefined}/>
        <span>{progress.current} / {progress.total||'…'}</span><button className="btn" onClick={cancel}>取消</button></div>
    </div>:<button className={'btn'+(report?'':' primary')} onClick={start} disabled={!e.duration||!!e.busy}>
      <ScanLine size={14}/>{report?'重新分析画面':'开始分析画面'}</button>}
    {!e.duration && <p>先把图片或视频加入时间轴，或在素材库打开示例工程。</p>}
    <p>分析源素材，每段视频最多取 72 帧，长片会降低密度。抽样仅用于初筛，可能漏检短黑帧或误判人像。</p>
    {stale && <p className="vs-warn">工程已修改，原分析失效。请重新分析。</p>}
    {error && <p className="vs-warn" role="alert">{error}</p>}
    {report && !progress && <>
      {report.warning&&<p className="vs-warn">{report.warning}</p>}
      {!!report.skipped.length&&<p className="vs-warn">{report.skipped.length} 个片段无法抽帧 · {report.skipped.slice(0,3).join('、')}</p>}
      <div className="vs-stats"><strong>{report.shots.length} 个镜头</strong><span>{all.length} 帧样本</span>
        <button className={black?'vs-warn':''} onClick={()=>{choose('黑帧');find('')}}>疑似黑帧 {black}</button></div>
      <div className="vs-stack vs-tools">
        <label className="vs-row"><SlidersHorizontal size={14}/>调色强度<input type="range" value={amount} min={5} step={5} max={100}
          aria-label="自动调色强度" onChange={ev=>adjust(Number(ev.target.value))}/><span>{amount}%</span></label>
        <div className="vs-row">
          <button className="btn" onClick={()=>propose('light')}><SlidersHorizontal size={14}/>自动调色</button>
          <button className="btn" onClick={()=>propose('crop')}><Smartphone size={14}/>{hasPeople?'人物跟随竖版':'居中竖版'}</button>
        </div>
        {!!black && <button className="btn" onClick={()=>propose('black')}><TriangleAlert size={13}/>标记疑似黑帧</button>}
        <p>调色应用于已分析的可编辑镜头。竖版会重排文字，只调整主轨普通镜头。均先生成提案。</p>
      </div>
      <label className="search"><Search size={13}/><input type="search" placeholder="搜索文件名、暖色、夜景、人物…" aria-label="搜索画面"
        value={query} onChange={ev=>{find(ev.target.value);more(12)}}/></label>
      <div className="vs-tags">{['',...labels].map(name=>
        <button key={name} aria-pressed={filter===name} onClick={()=>choose(name)}>{name||'全部'}</button>)}</div>
      {filter==='人像' && !report.portrait?<p>勾选「识别人像位置」并重新分析，可按人物搜索。</p>:
        !rows.length?<p>没有匹配的抽帧。可更换搜索词或使用更密集的抽帧。</p>:<>
        <div className="vs-heading"><Clapperboard size={14}/><strong>{rows.length} 帧匹配</strong><span>点击定位原镜头</span></div>
        <div className="vs-results">
          {rows.slice(0,limit).map(({shot,sample,tags})=>
            <button key={shot.clipId+'-'+sample.local} className="vs-item" title={shot.label+' · 源时码 '+formatTime(sample.original,e.project.fps)}
              onClick={()=>{e.select(shot.clipId);e.seek(sample.time)}}>
              <img src={sample.image} width={92} height={54} alt=""/>
              <span><strong>{shot.label}</strong><time>{formatTime(sample.time,e.project.fps)}</time>
                <small>{tags.join(' · ')}{sample.subject?.multiple?' · 可能多人':''}</small></span>
            </button>)}
        </div>
        {rows.length>limit && <button className="btn" onClick={()=>more(n=>n+24)}>更多画面</button>}
      </>}
    </>}
  </section>
}
