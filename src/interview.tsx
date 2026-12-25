import { useEffect, useMemo, useState } from 'react'
import { ArrowDown, ArrowUp, Check, ChevronDown, FileText, Search, Scissors, X } from 'lucide-react'
import { formatTime, type Draft } from './model'
import type { Editor } from './useEditor'
import { prepareInterview, interviewIndex } from './interview-store'
import { assembleInterview, interviewRuns, listEvidence, normalized, reviewFlags, trimEvidence, uncertainWords, type InterviewSpan, type Trim } from './interview-engine'
import { matchScript, reviewCandidates, timedSelection, type MatchLine } from './interview-match'
import { Listen, TranscriptSource, useSourceAudio } from './interview-source'
import './interview.css'

type Props={editor:Editor;onPropose:(draft:Draft,title:string,details:string[])=>void}
type ReadyProps=Props & {spans:InterviewSpan[]}
function Confidence({span}:{span:InterviewSpan}) {
  const words=uncertainWords(span)
  return words.length?<strong className="iv-warning" title="词级识别置信度低于 75%，请回听原声">
    低置信度 · {words.map(w=>w.word+' '+Math.floor(w.conf!*100)+'%').join('、')} · 请回听
  </strong>:null
}
const fail=(err:unknown)=>err instanceof Error?err.message:'暂时无法生成，请核对所选语句。'

// A separate sample can be opened even when the current project is empty.
// Caption-only examples are labelled as such throughout this panel.
async function demo() {
  const {sampleDraft}=await import('./examples')
  const {createClip,insertTrack}=await import('./editor')
  const {captionStyle}=await import('./subtitles')
  const {project,assets}=await sampleDraft()
  const {track,project:p}=insertTrack({...project,name:'山海夜话 · 无声文稿示例',clips:project.clips.filter(c=>!c.isCaption)},'text')
  const script:[number,number,string][]=[
    [0,2.4,'天亮前，我们走到了山脚。'],[2.65,2.95,'嗯'],[3.3,5.6,'山谷里，雾还没有散。'],
    [6,7.2,'然后我们去了海边。'],[7.5,8.9,'然后我们去了海边。'],[9.25,11.9,'夜里，第一颗星星亮了。'],
  ]
  for(const [start,end,text] of script) p.clips.push(createClip(p,undefined,{
    ...captionStyle(p),trackId:track.id,start:Math.round(start*p.fps)/p.fps,
    duration:(Math.round(end*p.fps)-Math.round(start*p.fps))/p.fps,text,name:text,
  }))
  return {project:p,assets}
}

export function Interview(props:Props) {
  const e=props.editor
  const [loaded,setLoaded]=useState<Draft>()
  const [key,bump]=useState(0)
  useEffect(()=>{
    let active=true
    void prepareInterview(e.draft,e.docId).then(()=>{if(active)setLoaded(e.draft)})
    return ()=>{active=false}
  },[e.draft,e.docId])
  const spans=useMemo(()=>loaded===e.draft?listEvidence(e.draft):[],[e.draft,loaded,key])
  const hasIndex=loaded===e.draft && e.assets.some(a=>interviewIndex(e.draft,a))
  if(loaded!==e.draft) return <div className="iv"><p>正在读取本机文稿…</p></div>
  return <div className="iv">
    <TranscriptSource editor={e} count={spans.length} hasIndex={hasIndex} onReady={()=>bump(v=>v+1)}/>
    {!spans.length?<div className="iv-empty">
      <FileText size={24}/>
      <h3>从一句原话开始</h3>
      <p>将带人声的素材加入时间轴并识别，或在「字幕」中导入 SRT。选句、调序、按稿匹配都能生成可编辑的候选时间线。</p>
      <button className="btn" disabled={!!e.busy} onClick={()=>e.switchProject(demo)}>新建无声文稿示例</button>
    </div>:<DocumentView key={key} {...props} spans={spans}/>}
  </div>
}

function DocumentView({editor:e,onPropose,spans}:ReadyProps) {
  const [scriptMode,mode]=useState(false)
  const [query,search]=useState('')
  const [order,arrange]=useState(()=>spans.map(s=>s.id))
  const [chosen,choose]=useState(()=>new Set(order))
  const [expanded,expand]=useState('')
  const [trims,trim]=useState(()=>new Map<string,Trim>())
  const [pauses,preserve]=useState(false)
  const [reviewOnly,review]=useState(false)
  const [limit,more]=useState(60)
  const [seconds,budget]=useState(30)
  const [error,setError]=useState('')
  const [script,type]=useState('')
  const [lines,replace]=useState<MatchLine[]>([])
  const player=useSourceAudio(e)
  const clips=useMemo(()=>new Map(e.project.clips.map(c=>[c.id,c])),[e.project])
  const original=useMemo(()=>new Map(spans.map(s=>[s.id,s])),[spans])
  const risks=useMemo(()=>reviewCandidates(spans),[spans])
  const flags=useMemo(()=>reviewFlags(spans,risks),[spans,risks])
  const visible=useMemo(()=>order.map(id=>original.get(id)!).filter(s=>
    (!reviewOnly || flags.review.has(s.id)) && normalized(s.text).includes(normalized(query))),[order,original,flags,query,reviewOnly])
  const plan=useMemo(()=>{
    const ids=scriptMode?lines.flatMap(l=>l.options[l.choice]?.ids??[]):order.filter(id=>chosen.has(id))
    try {
      if(!ids.length) return {ids,duration:0,problem:''}
      const selected=ids.map(id=>{
        const span=original.get(id)!
        return scriptMode ? span : trimEvidence(span,clips.get(span.clipId)!,e.project.fps,trims.get(id))
      })
      const {duration}=interviewRuns(spans,selected,e.project.fps,!scriptMode && pauses)
      return {ids,duration,problem:''}
    } catch (err) {return {ids,duration:0,problem:fail(err)}}
  },[scriptMode,lines,order,chosen,trims,pauses,clips,spans,e.project.fps,original])
  const blocked=scriptMode && lines.some(l=>(!l.options[l.choice] || l.options[l.choice].alert) && !l.reviewed)
  const locked=e.project.tracks.some(t=>!t.hidden && t.locked && e.project.clips.some(c=>c.trackId===t.id))
  const hasWords=spans.some(s=>s.kind==='words')
  function move(id:string,delta:number) {
    arrange(prev=>{
      const pos=prev.indexOf(id),list=[...prev]
      if(pos+delta>=0 && pos+delta<list.length) list.splice(pos+delta,0,...list.splice(pos,1))
      return list
    })
  }
  function toggle(id:string){
    const next=new Set(chosen)
    if(chosen.has(id))next.delete(id)
    else next.add(id)
    choose(next)
  }
  function range(s:InterviewSpan,first:number,last:number){
    const c=clips.get(s.clipId)!
    try {
      trimEvidence(s,c,e.project.fps,{first,last})
      trim(new Map(trims).set(s.id,{first,last}))
      setError('')
    }catch(err){setError(fail(err))}
  }
  function submit(){
    player.stop()
    setError('')
    try {
      const {draft,details}=assembleInterview(e.draft,plan.ids,{trims:scriptMode?undefined:trims,preservePauses:!scriptMode && pauses})
      const skipped=lines.filter(l=>l.choice===-1).length
      if(scriptMode) details.unshift('审定稿共 '+lines.length+' 句，跳过 '+skipped+' 句，字幕使用原始文稿。')
      if(e.playing)e.seek(e.time)
      onPropose(draft,scriptMode?'按审定稿组接':'文稿精剪',details)
    }catch(err){setError(fail(err))}
  }
  function patchLine(i:number,patch:Partial<MatchLine>) {
    replace(lines.map((line,n)=>i===n?{...line,...patch}:line))
  }
  function match(){
    try{ replace(matchScript(script,spans));setError('') }
    catch(err){replace([]);setError(fail(err))}
  }
  return <>
    <div className="iv-modes">
      <button aria-pressed={!scriptMode} onClick={()=>{mode(false);setError('')}}>按句剪辑</button>
      <button aria-pressed={scriptMode} onClick={()=>{mode(true);setError('')}}>审定稿匹配</button>
    </div>
    <p>{hasWords?'逐词时码来自本机识别，可回听原声并调整首尾词。':'依据已有字幕和时间轴组接。字幕可能与原声有出入，请核对切点。'}</p>
    {scriptMode?<div className="iv-stack">
      <textarea rows={3} value={script} maxLength={12000} placeholder="粘贴审定稿，每行一句。按稿件顺序寻找原话…" aria-label="审定稿原文"
        onChange={ev=>{type(ev.target.value);replace([]);setError('')}}/>
      <div className="iv-line">
        <button className="iv-link" onClick={()=>{type(spans.slice(0,40).map(s=>s.text).join('\n'));replace([]);setError('')}}>填入当前文稿{spans.length>40?'前 40 句':''}</button>
        <button className="btn" onClick={match} disabled={!script.trim()}>匹配原话</button>
      </div>
      {lines.length>0 && <p>共 {lines.length} 句，已选 {lines.filter(l=>l.choice!==-1).length} 句。相似度仅供定位，字幕使用原话。</p>}
    </div>:<>
      <label className="search iv-search"><Search size={14}/><input type="search" aria-label="搜索文稿" value={query}
        onChange={ev=>{search(ev.target.value);more(60)}} placeholder="搜索原话或优先保留的关键词"/></label>
      <div className="iv-line">
        <button className="iv-link" onClick={()=>choose(new Set(visible.map(s=>s.id)))}>{query||reviewOnly?'仅保留结果':'全选'}</button>
        <button className="iv-link" onClick={()=>choose(new Set())}>清空</button>
        <button className="iv-link" aria-pressed={reviewOnly} onClick={()=>review(!reviewOnly)}>复核 {flags.review.size}</button>
        <span className="iv-grow"/>
        <select aria-label="精剪目标时长" value={seconds} onChange={ev=>budget(+ev.target.value)}>
          {[15,30,60,90,180].map(t=><option key={t} value={t}>{t} 秒</option>)}
        </select>
        <button className="btn" title="按目标时长和关键词选取完整语句，保留原顺序" onClick={()=>{
          const picked=timedSelection(spans,seconds,query)
          if(!picked.length)return setError('没有合适的完整语句，请增加目标时长或手动选择。')
          choose(new Set(picked));arrange(spans.map(s=>s.id));review(false);search('');trim(new Map());preserve(false)
          setError('');e.notify('已按原顺序选取 '+picked.length+' 段完整语句，请检查上下文。')
        }}>速选</button>
      </div>
      {flags.review.size>flags.exclude.size && <p className="iv-warning">低置信度原话需回听，批量排除时会保留。</p>}
      {flags.exclude.size>0 && <div className="iv-line"><span className="iv-note">语气词、重复和口误候选</span>
        <button className="iv-link" onClick={()=>{choose(new Set([...chosen].filter(id=>!flags.exclude.has(id))));review(false)}}>排除候选</button></div>}
      {hasWords && <label className="iv-check"><input type="checkbox" checked={pauses} onChange={ev=>preserve(ev.target.checked)}/>保留同一原片相邻原话之间的停顿</label>}
    </>}
    <div className="iv-summary">
      <div className="iv-line">
        <strong>{plan.ids.length} 段{!plan.problem?' · '+plan.duration.toFixed(2)+' 秒':''}</strong>
        <button className="btn primary" disabled={!plan.ids.length||!!plan.problem||blocked||locked||!!e.busy} onClick={submit}>
          <Scissors size={13}/>预览组接提案</button>
      </div>
      {(error || plan.problem || locked || blocked) && <p role="alert" className="iv-warning">{error||plan.problem||
        (locked?'含锁定轨，组接前请先核对并解锁。':'请核对差异，并明确是否跳过未匹配句。')}</p>}
    </div>
    {!scriptMode && <>
      <div className="iv-line"><span className="iv-note">显示 {visible.length} / {spans.length} 句 · 时间轴时码</span>
        <button className="iv-link" onClick={()=>{
          arrange(spans.map(s=>s.id));choose(new Set(order));trim(new Map());setError('');search('');review(false);preserve(false)
        }}>恢复原序并全选</button></div>
      {!visible.length && <p>未找到对应语句，请更换关键词或关闭复核筛选。</p>}
      {visible.slice(0,limit).map(item=>{
        const id=item.id, c=clips.get(item.clipId)!
        const risk=risks.get(id), pos=order.indexOf(id)
        const cut=trims.get(id)
        const s=trimEvidence(item,c,e.project.fps,cut)
        const words=item.words
        const first=cut?.first??0,last=cut?.last??(words?.length??1)-1
        return <article className="iv-take" data-chosen={chosen.has(id)} key={id}>
          <div className="iv-line">
            <input type="checkbox" aria-label={'保留 '+s.text} checked={chosen.has(id)} onChange={()=>toggle(id)}/>
            <button className="iv-clock" title="在原工程定位" onClick={()=>{player.stop();e.seek(s.start)}}>{formatTime(s.start,e.project.fps)}</button>
            <span className="iv-note">{s.kind==='words'?'原话':'字幕'}</span>
            <span className="iv-grow"/>
            <Listen editor={e} player={player} span={s}/>
          </div>
          <button className="iv-text" onClick={()=>{player.stop();e.seek(s.start)}}>{s.text}</button>
          <Confidence span={s}/>
          <div className="iv-line">
            <span className={risk?'iv-warning':'iv-note'}>{risk??((s.end-s.start).toFixed(2)+' 秒')}</span>
            {words && <button className="iv-link" onClick={()=>expand(expanded===id?'':id)} aria-expanded={expanded===id}>
              {cut?'已裁词':'逐词'}<ChevronDown size={12}/></button>}
            <span className="iv-grow"/>
            <button className="iv-link" aria-label={'上移 '+s.text} disabled={pos===0||!!query||reviewOnly} onClick={()=>move(id,-1)}><ArrowUp size={14}/></button>
            <button className="iv-link" aria-label={'下移 '+s.text} disabled={pos===order.length-1||!!query||reviewOnly} onClick={()=>move(id,1)}><ArrowDown size={14}/></button>
          </div>
          {expanded===id && words && <div className="iv-stack iv-words">
            <p>{c.name} · 原片 {formatTime(s.sourceStart,e.project.fps)} 至 {formatTime(s.sourceEnd,e.project.fps)}</p>
            <div className="iv-line">
              <label>首词<select aria-label="开始原词" value={first} onChange={ev=>range(item,+ev.target.value,last)}>
                {words.map((w,i)=><option key={i} value={i} disabled={i>last}>{i+1} · {w.word}</option>)}</select></label>
              <label>尾词<select aria-label="结束原词" value={last} onChange={ev=>range(item,first,+ev.target.value)}>
                {words.map((w,i)=><option key={i} value={i} disabled={i<first}>{i+1} · {w.word}</option>)}</select></label>
            </div>
            <p>仅裁切句首或句尾，调整后请回听语义和断字。</p>
          </div>}
        </article>
      })}
      {visible.length>limit && <button className="btn" onClick={()=>more(n=>n+60)}>再显示 60 句</button>}
    </>}
    {scriptMode && lines.map(({line,options,choice,reviewed},i)=>{
      const best=options[choice]
      return <article className="iv-take" key={i}>
        <div className="iv-line"><strong>稿件 {i+1}</strong>
          <span className={(best?.alert || !best)?'iv-warning':'iv-exact'}>
            {best?best.score===1?'原句匹配':Math.round(best.score*100)+'% 相似':options.length?'已跳过或重复':'未匹配'}
          </span></div>
        <p className="iv-script">{line}</p>
        {!!options.length && <select aria-label={'稿件 '+(i+1)+' 选择原话'} value={choice} onChange={ev=>patchLine(i,{choice:+ev.target.value,reviewed:false})}>
          <option value={-1}>跳过本句</option>
          {options.map((take,j)=><option value={j} key={j}>候选 {j+1} · {formatTime(original.get(take.ids[0])!.start)} · {take.text.slice(0,22)}</option>)}
        </select>}
        {best?.ids.map(id=>{
          const span=original.get(id)!
          return <div key={id} className="iv-proof">
            <div className="iv-line"><button className="iv-clock" onClick={()=>{player.stop();e.seek(span.start)}}>{formatTime(span.start,e.project.fps)}</button>
              <Listen editor={e} player={player} span={span}/></div>
            <p>{span.text}</p>
            <Confidence span={span}/>
          </div>
        })}
        {best?.alert && <p className="iv-warning">{best.alert}</p>}
        {(!best||best.alert) && <label className="iv-check"><input type="checkbox" checked={reviewed} onChange={ev=>patchLine(i,{reviewed:ev.target.checked})}/>
          {best?<><Check size={12}/>已核对，保留原句</>:<><X size={12}/>确认跳过本句</>}</label>}
      </article>
    })}
  </>
}
