import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Bookmark, Plus, Search, SearchX } from 'lucide-react'
import { textTemplates, templatePatch } from './typography-templates'
import { textAnimations, type TextTemplate } from './typography-types'
import { Dialog } from './ui'
import { TemplateTile } from './text-tools-preview'
import { fitEntrance, reveal, styleOnly, useTextStyles, writeCustom } from './text-tools-style'
import type { Editor } from './useEditor'
import './text-tools.css'

export { TextControls } from './text-tools-controls'

const categories = ['精选','全部',...new Set(textTemplates.map(t => t.category)), '我的']
function styleFor(item: TextTemplate, project: Editor['project'], duration:number) {
  const patch = templatePatch(item,project)
  patch.typography = fitEntrance(patch.typography,duration,project.fps)
  return patch
}
const keywords = (item: TextTemplate) => [
  item.name,item.category,item.tags,item.sample,item.style.fontFamily,
  textAnimations.find(m => m.id === item.style.typography.animation)?.name,
].join(' ').toLowerCase()

export function TextLibrary({editor: e}: {editor: Editor}) {
  const { custom } = useTextStyles()
  const [category,setCategory] = useState('精选')
  const [search,setSearch] = useState('')
  const [remove,setRemove] = useState<TextTemplate>()
  const scroll = useRef<HTMLDivElement>(null)
  // The playhead advances every frame. Retain a stable tile handler while
  // always inserting at the latest committed cursor position.
  const editor = useRef(e)
  useLayoutEffect(() => { editor.current = e }, [e])
  const apply = e.clip?.kind === 'text' && !e.locked
  const terms = search.trim().toLowerCase()
  const list = useMemo(() => {
    if (terms) {
      const words = terms.split(/\s+/)
      return [...custom,...textTemplates].filter(t => words.every(w => keywords(t).includes(w)))
    }
    if (category === '我的') return custom
    return textTemplates.filter(t => category === '全部' || (category === '精选' ? t.featured : t.category === category))
  }, [category,terms,custom])
  const active = useMemo(() => {
    if (!apply || !e.clip) return
    const style = JSON.stringify(styleOnly(e.clip)), duration = e.clip.duration
    return list.find(item => JSON.stringify(styleOnly(styleFor(item,e.project,duration))) === style)?.id
  }, [apply,e.clip,e.project,list])
  useEffect(() => { scroll.current?.scrollTo(0,0) }, [category,terms])
  function choose(key: string) { setCategory(key); setSearch('') }
  const useTemplate = useCallback((item: TextTemplate, add: boolean) => {
    const e = editor.current
    const patch = styleFor(item,e.project,!add && e.clip ? e.clip.duration : e.preferences.textSeconds)
    if (add) {
      e.addText({...patch,name:item.sample.slice(0,32),text:item.sample,isCaption:item.category === '字幕'})
      reveal(e,patch.typography)
    } else if (e.clip?.kind === 'text' && !e.locked) {
      e.edit({...styleOnly(patch),textOffset:undefined})
      reveal(e,patch.typography,e.clip)
    }
  }, [])
  return <>
    <header className="library-bar text-library-bar">
      <h2>文字<small>{textTemplates.length+custom.length}</small></h2>
      <button className="btn import" onClick={() => e.addText({})}><Plus/>添加文字</button>
    </header>
    <div className="text-library-tools">
      <search className="search"><Search size={13}/>
        <input type="search" aria-label="搜索文字模板" placeholder="搜索文字模板" value={search} onChange={ev => setSearch(ev.target.value)}/>
      </search>
      <div className="text-categories" role="group" aria-label="按文字类型筛选">
        {categories.map(key => <button key={key} aria-pressed={!terms && key === category}
          onClick={() => choose(key)}>{key}</button>)}
      </div>
      <select className="text-category-select" aria-label="文字模板分类" value={category} onChange={ev => choose(ev.target.value)}>
        {categories.map(key => <option key={key}>{key}</option>)}
      </select>
    </div>
    <div className="text-template-scroll" ref={scroll}>
      <div className="text-library-note">
        <span>{apply ? '点击套用样式，保留原文' : '点击模板新建文字'}</span>
        <span>{list.length} 款</span>
      </div>
      {!list.length ? <div className="text-library-empty">
        {terms ? <><SearchX/><span>没有匹配的文字模板</span><button onClick={() => setSearch('')}>清空搜索</button></> :
          <><Bookmark/><span>在文字属性中点击书签图标，保存自己的样式。</span></>}
      </div> :
        <div className="text-template-grid">{list.map(item => <TemplateTile key={item.id} item={item}
          chosen={active===item.id} apply={apply} use={useTemplate} remove={setRemove}/>)}</div>}
    </div>
    {remove && <Dialog title="删除自定义样式" close={() => setRemove(undefined)}>
      <p>删除「{remove.name}」后，已使用它的文字保持不变。</p>
      <div className="buttons">
        <button className="btn" onClick={() => setRemove(undefined)}>取消</button>
        <button className="btn primary" onClick={() => {
          if (!writeCustom(custom.filter(t => t.id !== remove.id))) e.notify('无法删除，请检查浏览器存储权限')
          setRemove(undefined)
        }}>删除</button>
      </div>
    </Dialog>}
  </>
}
