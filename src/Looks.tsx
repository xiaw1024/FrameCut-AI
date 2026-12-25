import { Blend, Bookmark, Check, CircleSlash, History, Layers, Play, RotateCcw, Search, Star, X } from 'lucide-react'
import { useEffect, useEffectEvent, useMemo, useRef, useState } from 'react'
import type { Clip } from './model'
import { previewTime } from './editor'
import { sceneUrl } from './examples'
import { IconButton } from './ui'
import type { Editor } from './useEditor'
import { applyCard, cardIndex, effectCards, filterCards, type Card } from './look-library'
import { effectCount } from './look-render'
import { LookThumb, useSwatch } from './LookThumb'
import './looks.css'

if (!('interestForElement' in HTMLButtonElement.prototype)) void import('interestfor')

function useList(key: string) {
  const [list, setList] = useState<string[]>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(key) ?? '[]')
      if (Array.isArray(saved)) return saved.filter(id => cardIndex.has(id))
    } catch { /* private browsing */ }
    return []
  })
  function store(value: string[]) {
    setList(value)
    try { localStorage.setItem(key, JSON.stringify(value)) } catch { /* in-memory list */ }
  }
  return [list, store] as const
}

function FadeCards({editor: e}: {editor: Editor}) {
  const c = e.clip
  return <>
    <p className="subtle">淡入淡出时，原声和画面同步变化。可在片段属性中微调时长。</p>
    <div className="templates">{['无效果', '淡入', '淡出', '淡入淡出'].map((name,i) =>
      <button key={name} disabled={!c || e.locked} aria-pressed={!!c && (Number(!!c.fadeIn) + 2 * Number(!!c.fadeOut) === i)}
        onClick={() => {
          if (!c) return
          const d = Math.min(1, c.duration / 2)
          e.edit({fadeIn:i % 2 ? d : 0, fadeOut:i > 1 ? d : 0})
        }}><i className={'fade-icon fade-' + i} />{name}</button>)}</div>
  </>
}

export function visual(c?: Clip) { return c?.kind === 'video' || c?.kind === 'image' }

export function currentVisual(e: Editor) {
  const time = previewTime(e.project, e.time)
  for (const t of e.project.tracks) {
    if (t.hidden || t.locked || t.kind !== 'video') continue
    const c = e.project.clips.find(c => c.trackId === t.id && time >= c.start && time < c.start + c.duration)
    if (c) return c
  }
}

function active(item: Card, c?: Clip) {
  if (item.recipe) return item.recipe.grade?.id === c?.grade?.id && !c?.grade?.disabled &&
    c?.effects?.length === item.recipe.effects?.length &&
    item.recipe.effects!.every((fx, i) => c?.effects?.[i]?.id === fx.id && !c.effects[i].disabled)
  return c?.grade?.id === item.id ? !c.grade.disabled : !!c?.effects?.some(fx => fx.id === item.id && !fx.disabled)
}

const textCards = effectCards.filter(item => item.id.startsWith('rev-'))
const labelOf = (item:Card) => item.id.startsWith('rev-') ? item.category + ' · ' + item.name : item.name

export function Looks({editor: e}: {editor: Editor}) {
  const isFilter = e.tab === 'filters', title = isFilter ? '滤镜' : '特效'
  const c = e.clip
  const text = !isFilter && c?.kind === 'text'
  const valid = (visual(c) || text) && !e.locked
  const time = previewTime(e.project, e.time)
  const visible = c && time >= c.start && time < c.start + c.duration && !e.project.tracks.find(t => t.id === c.trackId)?.hidden
  const [choice, setCategory] = useState('精选')
  const [query, setQuery] = useState('')
  const [stars, saveStars] = useList('frame.stars.' + e.tab)
  const [recent, saveRecent] = useList('frame.recent.' + e.tab)
  const [hover, setHover] = useState('')
  const scroll = useRef<HTMLDivElement>(null)
  const cards = isFilter ? filterCards : text ? textCards : effectCards
  const categories = text ? ['全部','入场','出场','淡化'] :
    ['精选', '全部', ...new Set(cards.map(f => f.category)), ...(isFilter ? [] : ['淡化'])]
  const category = !isFilter && c?.kind === 'audio' && choice === '精选' ? '淡化' :
    text && ![...categories,'最近','收藏'].includes(choice) ? '入场' : choice
  const url = e.assets.find(a => a.id === c?.assetId)?.thumbnail
  const source = useSwatch(url || sceneUrl('peaks'))
  const terms = useMemo(() => query.trim().toLowerCase().split(/\s+/).filter(Boolean), [query])
  const list = useMemo(() => terms.length ? cards.filter(f => terms.every(word =>
    [f.name, f.category, f.tags, f.id].join(' ').toLowerCase().includes(word))) :
    category === '收藏' || category === '最近' ? (category === '收藏' ? stars : recent).map(id => cardIndex.get(id)!).filter(f => cards.includes(f)) :
    cards.filter(f => category === '全部' || (category === '精选' ? f.featured : f.category === category)), [cards,category,stars,recent,terms])
  const fade = category === '淡化' && !terms.length
  const hasLooks = !!c?.grade || !!c?.effects?.length
  const canClear = isFilter ? !!c?.grade : !!c?.effects?.length
  const stop = () => { e.setTrial(null); setHover('') }
  const startPreview = useEffectEvent((id: string) => {
    const item = cardIndex.get(id)
    if (!item || !list.includes(item) || e.modal || e.busy) return
    setHover(id)
    if (c && valid && visible && !active(item, c)) {
      const patch = applyCard(item, c, true)
      // Show a representative frame of the transition even if the playhead
      // lies outside it. Do not seek the actual project on hover.
      if (!e.playing && item.id.startsWith('rev-')) {
        const start = time - c.start - (item.category === '入场' ? .34 : .66)
        patch.effects = patch.effects?.map(f => f.id === item.id ? {...f,start,end:start+1} : f)
      }
      e.setTrial({clip:c, patch, label:labelOf(item)})
    }
  })
  const endPreview = useEffectEvent((id?: string) => {
    if (!id || id === hover) stop()
  })
  const {setTrial} = e
  useEffect(() => {
    const target = document.getElementById('look-stage')!
    const sourceId = (event: Event) => (event as Event & {source?: HTMLElement}).source?.dataset.look
    function enter(event: Event) { startPreview(sourceId(event) ?? '') }
    function exit(event: Event) { endPreview(sourceId(event)) }
    function cancel() { endPreview() }
    const shelf = scroll.current?.closest('.shelf')
    shelf?.addEventListener('scroll', cancel)
    target.addEventListener('interest', enter)
    target.addEventListener('loseinterest', exit)
    window.addEventListener('blur', cancel)
    return () => {
      shelf?.removeEventListener('scroll', cancel)
      target.removeEventListener('interest', enter)
      target.removeEventListener('loseinterest', exit)
      window.removeEventListener('blur', cancel)
      setTrial(null)
    }
  }, [setTrial])
  function visit(value: string) {
    stop()
    setQuery('')
    setCategory(value)
    scroll.current?.scrollTo(0, 0)
    scroll.current?.closest('.shelf')?.scrollTo(0, 0)
  }
  function commit(item: Card) {
    stop()
    if (!valid || !c) return
    const remove = !isFilter && !item.recipe && active(item, c)
    if (isFilter && active(item, c)) return
    const patch = applyCard(item, c)
    const edge = item.id.startsWith('rev-') && patch.effects?.find(f => f.id === item.id)
    if (!e.playing) {
      if (edge) {
        const start = edge.start ?? 0, end = edge.end ?? c.duration
        e.seek(c.start + Math.min(c.duration - 1 / e.project.fps, Math.max(0,start + (end-start) * (item.category === '入场' ? .34 : .66))))
      } else if (!visible) e.seek(c.start)
    }
    e.edit(patch)
    if (!remove) saveRecent([item.id, ...recent.filter(id => id !== item.id)].slice(0, 24))
    if (item.recipe) e.notify('已替换为「' + item.name + '」，可在片段属性中逐层调整')
  }
  function compare() {
    if (c && hasLooks && visible) {
      setHover('')
      e.setTrial({clip:c, patch:{grade:undefined, effects:[]}, label:'关闭滤镜和特效'})
    }
  }
  // Keep the card tree stable while the playhead moves. A delegated click
  // below still uses the latest selected clip and playback position.
  const tiles = useMemo(() => list.map(item => {
    const picked = active(item, c)
    const marked = stars.includes(item.id)
    const action = item.recipe ? '替换为组合' : isFilter ? '应用滤镜' : picked ? '移除特效' : '添加特效'
    const label = labelOf(item)
    return <div key={item.id} className="look-card">
      <button className="look-tile" aria-label={action + ' ' + label} aria-pressed={picked} disabled={!valid}
        {...{interestfor:'look-stage'}} data-look={item.id}
        title={item.recipe ? '替换当前滤镜和特效 · ' + item.tags : action + ' · ' + label}
        data-preview={hover === item.id}>
        <span className="look-pic">
          <LookThumb card={item} image={source} play={hover === item.id && !e.playing}/>
          {picked && <i className="look-applied"><Check size={12}/></i>}
          {(item.animated || item.recipe) && <i className="look-motion">{item.recipe ? <Layers size={12}/> :
            item.id.startsWith('rev-') ? item.category[0] : <Play size={9} fill="currentColor"/>}</i>}
        </span>
        <span className="look-name">{item.name}</span>
      </button>
      <button className="look-star" aria-label={(marked ? '取消收藏 ' : '收藏 ') + label} aria-pressed={marked}
        data-star={item.id}>
        <Star size={13} fill={marked ? 'currentColor' : 'none'}/>
      </button>
    </div>
  }), [list, c, stars, isFilter, valid, source, hover, e.playing])

  const target = valid ? null : currentVisual(e)
  const empty = !e.project.clips.some(visual)
  return <>
    <header className="library-bar look-bar">
      <h2>{title}<small>{isFilter ? cards.length : text ? textCards.length/2 : effectCount}</small></h2>
      <IconButton label="最近使用" aria-pressed={category === '最近' && !terms.length} onClick={() => visit(category === '最近' ? '精选' : '最近')}><History /></IconButton>
      <IconButton label="我的收藏" aria-pressed={category === '收藏' && !terms.length} onClick={() => visit(category === '收藏' ? '精选' : '收藏')}><Star /></IconButton>
      <i />
      <IconButton label="按住对比原画面" disabled={!hasLooks || !visible}
        onPointerDown={ev => { ev.currentTarget.setPointerCapture(ev.pointerId); compare() }}
        onPointerUp={stop} onPointerCancel={stop} onLostPointerCapture={stop} onBlur={stop}
        onKeyDown={ev => { if (ev.key === ' ' || ev.key === 'Enter') { ev.preventDefault(); if (!ev.repeat) compare() } }}
        onKeyUp={stop}><Blend /></IconButton>
      <IconButton label={isFilter ? '恢复原图（移除滤镜）' : '清空特效'} disabled={!valid || !canClear}
        onClick={() => { stop(); e.edit(isFilter ? {grade:undefined} : {effects:[]}) }}>{isFilter ? <CircleSlash /> : <RotateCcw />}</IconButton>
    </header>
    <div className="look-tools">
      <search className="search"><Search size={14}/>
        <input type="search" aria-label={'搜索' + title} placeholder={isFilter ? '搜索滤镜、风格或场景' : '搜索特效或组合'} value={query}
          onChange={ev => { stop(); setQuery(ev.target.value); scroll.current?.scrollTo(0, 0) }}/>
      </search>
      {!terms.length && <div className={'look-categories ' + (text ? 'text' : e.tab)}>{categories.map(cat =>
        <button key={cat} aria-pressed={category === cat} onClick={() => visit(cat)}>{cat}</button>)}</div>}
    </div>
    <div className="look-scroll" ref={scroll} onScroll={() => { if (hover) stop() }}>
      {!valid && !fade && <div className="look-help">
        {e.locked ? '轨道已锁定' : empty ? '添加画面后试用' : '请选中视频或图片'}
        {target ? <button onClick={() => e.select(target.id)}>选中当前画面</button> :
          empty && <button onClick={() => void e.addExample('peaks')}>添加示例</button>}
      </div>}
      {valid && !visible && !fade && !e.playing && <div className="look-help">
        {e.project.tracks.find(t => t.id === c?.trackId)?.hidden ? '请先显示当前轨道' :
          <button onClick={() => e.seek(c!.start)}>定位到选中片段预览</button>}
      </div>}
      {fade ? <FadeCards editor={e} /> : <>
        {(terms.length > 0 || ['收藏','最近'].includes(category)) &&
          <div className="look-results">{terms.length ? '搜索结果' : category} · {list.length}<IconButton label="返回精选" onClick={() => visit('精选')}><X /></IconButton></div>}
        {(category === '组合' || (category !== '全部' && list.some(item => item.recipe))) && <p className="recipe-hint">点击组合会替换当前滤镜和特效，可逐层调整。</p>}
        <div className="look-grid" onClick={event => {
          const button = (event.target as HTMLElement).closest('button')
          if (!button || button.disabled) return
          const {look,star} = button.dataset
          if (look) commit(cardIndex.get(look)!)
          if (star) {
            stop()
            saveStars(stars.includes(star) ? stars.filter(s => s !== star) : [star, ...stars])
          }
        }}>{tiles}</div>
        {!list.length && <div className="no-looks">
          {terms.length ? <Search /> : category === '最近' ? <History /> : <Bookmark />}
          <p>{terms.length ? '没有匹配的' + title : category === '最近' ? '还没有使用过' + title : '点击预设右上角的星标即可收藏'}</p>
          <button onClick={() => visit('全部')}>查看全部{title}</button>
        </div>}
      </>}
    </div>
  </>
}
