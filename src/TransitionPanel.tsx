import { memo, useEffect, useRef, useState } from 'react'
import { ArrowRight, ChevronLeft, ChevronRight, ChevronsRightLeft, History, Play, Plus, Search, Star, Square, Trash2, X } from 'lucide-react'
import { closeGaps, closestCut, junctions, type Junction } from './junctions'
import { drawTransition, transitions } from './transitions'
import { formatTime } from './model'
import type { Editor } from './useEditor'
import { useSwatch } from './LookThumb'
import { sceneUrl, sceneFile } from './examples'
import { IconButton } from './ui'
import { Slider } from './Numeric'
import './transition-panel.css'

const entries = new Map(transitions.map(t=>[t.id,t]))
const tabs = ['精选','全部',...new Set(transitions.map(t=>t.category))]
const nameOf = (id:string) => entries.get(id)?.name ?? '交叉溶解'

function useHistory(key:string) {
  const [ids, set] = useState<string[]>(()=>{
    try {
      const parsed = JSON.parse(localStorage.getItem(key) ?? '[]')
      if (Array.isArray(parsed)) return parsed.filter(id => entries.has(id))
    } catch { /* optional preference */ }
    return []
  })
  const store = (v:string[]) => {
    set(v)
    try { localStorage.setItem(key,JSON.stringify(v)) } catch { /* limited storage */ }
  }
  return [ids, store] as const
}

const Swatch = memo(function Swatch({a,b,id,play}:{
  a?:HTMLCanvasElement; b?:HTMLCanvasElement; id:string; play:boolean
}) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(()=>{
    if (!a || !b) return
    const el = ref.current!
    const ctx = el.getContext('2d')!
    const left = a, right = b
    const animate = play && !matchMedia('(prefers-reduced-motion:reduce)').matches
    let raf = 0, last = -Infinity
    const start = performance.now()
    function draw(now:number) {
      if (now-last >= 50) {
        ctx.clearRect(0,0,el.width,el.height)
        const elapsed = (now-start)%1650
        const t = animate ? Math.min(1,Math.max(0,(elapsed-160)/1150)) : .36
        drawTransition(ctx,left,right,id,t)
        last = now
      }
      if (animate) raf = requestAnimationFrame(draw)
    }
    const observer = new IntersectionObserver(([entry])=>{
      cancelAnimationFrame(raf)
      if (entry.isIntersecting) raf = requestAnimationFrame(draw)
    })
    observer.observe(el)
    return () => { cancelAnimationFrame(raf); observer.disconnect() }
  },[a,b,id,play])
  return <canvas aria-hidden="true" ref={ref} width={192} height={120}/>
})

function CompactGaps({editor:e}: {editor:Editor}) {
  const {gaps} = junctions(e.project)
  const tracks = e.project.tracks.filter(t=>t.kind==='video').reverse()
  return <>{tracks.map((track,i)=>{
    const count = gaps.get(track.id)
    if (!count || track.locked || track.hidden) return null
    return <button key={track.id} className="tr-close-gap" data-tip="只将本轨道片段向前合拢，其他轨道保持不动" onClick={()=>{
      const p = closeGaps(e.project,track.id)
      e.change(p)
      e.focusJoin(junctions(p).pairs.find(j => j.left.trackId===track.id && !j.effect))
      e.notify('已合拢视频 ' + (i+1) + ' 的空隙，其他轨道未移动，可撤销')
    }}><ChevronsRightLeft size={14}/>合拢视频 {i+1} 的 {count} 处空隙</button>
  })}</>
}

export function TransitionLibrary({editor:e}:{editor:Editor}) {
  const [category, setCategory] = useState('精选')
  const [query, setQuery] = useState('')
  const [stars, star] = useHistory('frame.transition.stars')
  const [recent, remember] = useHistory('frame.transition.recent')
  const [hover,setHover] = useState('')
  const pane = useRef<HTMLDivElement>(null)
  const {pairs} = junctions(e.project)
  const pair = e.join ?? closestCut(e.project,e.time,e.selected)
  const index = pair ? pairs.indexOf(pair) : -1
  const left = e.assets.find(a=>a.id===pair?.left.assetId)
  const right = e.assets.find(a=>a.id===pair?.right.assetId)
  const a = useSwatch(left?.thumbnail || sceneUrl('peaks'))
  const b = useSwatch(right?.thumbnail || sceneUrl('ocean'))
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  const list = terms.length ? transitions.filter(t=>terms.every(q=>
    [t.id,t.name,t.tags,t.category].join(' ').toLowerCase().includes(q))) :
    category === '收藏' || category === '最近' ? (category==='收藏'?stars:recent).map(id=>entries.get(id)!) :
    transitions.filter(t=>category==='全部'||(category==='精选'?t.featured:t.category===category))
  function visit(key:string) {
    setCategory(key)
    setQuery('')
    pane.current?.scrollTo(0,0)
  }
  function apply(id:string) {
    if (!pair) return e.notify('请在同一条视频轨道上紧接放置两个片段')
    e.editJoin(pair,{...pair.effect,id,duration:pair.effect?.duration ?? .8})
    remember([id,...recent.filter(item=>item!==id)].slice(0,18))
  }
  async function example() {
    try {
      const files = await Promise.all([sceneFile('peaks'),sceneFile('ocean')])
      await e.importFiles(files,e.duration)
    } catch { e.notify('无法加载示例图片') }
  }
  return <>
    <header className="library-bar look-bar">
      <h2>转场<small>{transitions.length}</small></h2>
      <IconButton label="最近使用的转场" aria-pressed={category==='最近'} onClick={()=>visit(category==='最近'?'精选':'最近')}><History /></IconButton>
      <IconButton label="收藏的转场" aria-pressed={category==='收藏'} onClick={()=>visit(category==='收藏'?'精选':'收藏')}><Star /></IconButton>
      <i/>
      <IconButton label="移除当前转场" disabled={!pair?.effect || pair.locked || pair.hidden} onClick={()=>pair && e.editJoin(pair,null)}><Trash2 /></IconButton>
    </header>
    <div className="look-tools tr-tools">
      <search className="search"><Search size={14}/><input aria-label="搜索转场" type="search" placeholder="搜索转场名称或风格" value={query}
        onChange={ev=>{setQuery(ev.target.value);pane.current?.scrollTo(0,0)}}/></search>
      {!terms.length && <div className="look-categories tr-categories">{tabs.map(cat=>
        <button key={cat} aria-pressed={category===cat} onClick={()=>visit(cat)}>{cat}</button>)}</div>}
    </div>
    <div className="look-scroll tr-scroll" ref={pane}>
      {pair ? <div className="tr-target">
        <IconButton label="上一个接缝" disabled={index<=0} onClick={()=>e.focusJoin(pairs[index-1])}><ChevronLeft /></IconButton>
        <button className="tr-point" data-tip={pair.left.name+' → '+pair.right.name} onClick={()=>e.focusJoin(pair)}>
          <span>接缝 {index+1}/{pairs.length}</span><time>{formatTime(pair.time,e.project.fps)}</time>
        </button>
        <IconButton label="下一个接缝" disabled={index>=pairs.length-1} onClick={()=>e.focusJoin(pairs[index+1])}><ChevronRight /></IconButton>
      </div> : <div className="tr-help">把两段视频或图片紧挨放在同一轨道，再点击接缝处的加号。
        {!e.project.clips.some(c=>c.kind==='video'||c.kind==='image') &&
          <button className="btn" disabled={!!e.busy} onClick={()=>void example()}><Plus/>添加两段示例</button>}
      </div>}
      {pair && (pair.locked||pair.hidden) && <p className="subtle">请先解锁并显示目标轨道</p>}
      <CompactGaps editor={e}/>
      {(terms.length>0 || category==='最近' || category==='收藏') && <div className="look-results">
        {terms.length?'搜索结果':category} · {list.length}<IconButton label="返回精选" onClick={()=>visit('精选')}><X/></IconButton>
      </div>}
      <div className="look-grid">{list.map(item=>{
        const selected = pair?.effect?.id === item.id
        const marked = stars.includes(item.id)
        return <div className="look-card" key={item.id}>
          <button className="look-tile" draggable aria-label={'应用转场 '+item.name} aria-pressed={selected}
            title={item.name+' · 点击应用或拖到时间轴接缝'}
            onMouseEnter={()=>setHover(item.id)} onMouseLeave={()=>setHover('')}
            onFocus={()=>setHover(item.id)} onBlur={()=>setHover('')}
            onDragStart={ev=>{
              ev.dataTransfer.setData('application/x-editor-transition',item.id)
              ev.dataTransfer.effectAllowed='copy'
              setHover('')
            }}
            onClick={()=>apply(item.id)}>
            <span className="look-pic">
              <Swatch a={a} b={b} id={item.id} play={hover===item.id && !e.playing}/>
              {selected && <i className="look-applied"><ChevronsRightLeft size={13}/></i>}
            </span>
            <span className="look-name">{item.name}</span>
          </button>
          <button className="look-star" aria-label={(marked?'取消收藏转场 ':'收藏转场 ')+item.name} aria-pressed={marked}
            onClick={()=>star(marked?stars.filter(id=>id!==item.id):[item.id,...stars])}><Star size={13} fill={marked?'currentColor':'none'}/></button>
        </div>
      })}</div>
      {!list.length && <div className="no-looks"><ChevronsRightLeft/><p>{terms.length?'没有匹配的转场':'此处暂无转场'}</p>
        <button onClick={()=>visit('全部')}>查看全部转场</button></div>}
    </div>
  </>
}

export function TransitionInspector({editor:e,pair}: {editor:Editor;pair:Junction}) {
  const fx = pair.effect
  const count = junctions(e.project).pairs.filter(j=>!j.hidden && !j.locked).length
  const from = e.assets.find(a=>a.id===pair.left.assetId)
  const to = e.assets.find(a=>a.id===pair.right.assetId)
  const handles = fx && ((from?.kind==='video' && pair.left.offset+(pair.left.duration+fx.duration/2)*pair.left.speed>from.duration)
    || (to?.kind==='video' && pair.right.offset < fx.duration * pair.right.speed/2))
  const locked = pair.locked || pair.hidden
  const thumb = (name:string,src?:string) => <div><img src={src} alt=""/><span>{name}</span></div>
  return <aside className="panel inspector" aria-label="转场属性">
    <header className="inspector-bar"><h2>转场属性</h2><span>{formatTime(pair.time,e.project.fps)}</span>
      <IconButton label="退出转场编辑" onClick={()=>e.select(pair.left.id)}><X/></IconButton>
    </header>
    <div className="inspect-scroll tr-inspector">
      <div className="tr-pair">{thumb(pair.left.name,from?.thumbnail)}<ArrowRight size={15}/>{thumb(pair.right.name,to?.thumbnail)}</div>
      {locked && <p className="lock-note">轨道已锁定或隐藏</p>}
      <fieldset disabled={locked}>
        {fx ? <>
          <div className="tr-heading"><h3>{nameOf(fx.id)}</h3>
            <IconButton label="删除转场" onClick={()=>e.editJoin(pair,null)}><Trash2/></IconButton>
          </div>
          <Slider label="转场时长" min={2/e.project.fps} max={pair.max} step={1/e.project.fps} unit="秒"
            value={fx.duration} change={duration=>e.editJoin(pair,{...fx,duration},{merge:true})}/>
          <label className="row">速度曲线<select aria-label="转场速度曲线" value={fx.easing ?? 'linear'}
            onChange={ev=>e.editJoin(pair,{...fx,easing:ev.target.value as typeof fx.easing})}>
            <option value="linear">匀速</option><option value="smooth">缓入缓出</option>
            <option value="in">先慢后快</option><option value="out">先快后慢</option>
          </select></label>
          {([from,to].some(a=>a?.kind==='video' && a.hasAudio!==false)) &&
            <label className="row" data-tip="前段原声淡出，后段原声淡入，不移动独立音轨">原声淡出淡入
              <input type="checkbox" checked={!!fx.smoothAudio} onChange={ev=>e.editJoin(pair,{...fx,smoothAudio:ev.target.checked})}/>
            </label>}
          {handles && <p className="subtle">源视频没有足够的前后余量，超出部分使用边界帧。</p>}
          <button className="btn primary wide tr-replay" onClick={()=>e.runningTransition?e.seek(pair.time):e.replayJoin(pair)}>
            {e.runningTransition ? <><Square/>停止试播</> : <><Play/>试播转场</>}
          </button>
          {count>1 && <button className="btn wide" data-tip="替换全部可见、未锁定视频轨道的转场，自动适配短片段"
            onClick={()=>e.editJoin(pair,fx,{all:true})}>应用到全部接缝（{count}）</button>}
          <p className="subtle">时长上限 {+pair.max.toFixed(3)} 秒。转场以接缝为中心，保持工程总长。</p>
        </> : <>
          <h3>选择一种转场</h3>
          <p className="subtle">点击左侧卡片，或将转场拖到时间轴上两个片段之间的加号。</p>
          <button className="btn primary wide" onClick={()=>e.editJoin(pair,{id:'dissolve',duration:.8})}><Plus/>添加交叉溶解</button>
        </>}
      </fieldset>
    </div>
  </aside>
}
