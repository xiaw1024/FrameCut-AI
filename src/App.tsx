import { lazy, Suspense, useEffect, useRef, useState, type CSSProperties, type PointerEvent } from 'react'
import './style.css'
import './project.css'
import {Topbar} from './Topbar'
import Library from './Library'
import { Viewer } from './Viewer'
import Inspector from './Inspector'
import Timeline from './Timeline'
import { Dialogs } from './Dialogs'
import type { ExportDraftSettings } from './ExportDialog'
import { AiSessionContext, useAiSessionState, type OpenAssistantOptions } from './ai-session'
import { useEditor } from './useEditor'
import { clamp } from './editor'
const Assistant=lazy(()=>import('./Assistant'))

function Tooltips() {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    let timer = 0
    const tip = ref.current!
    let current: HTMLElement | null = null
    const hide = () => {
      clearTimeout(timer)
      tip.hidden = true
      current = null
    }
    const over = (event: Event) => {
      const el = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-tip]') : null
      if (el === current) return
      hide()
      if (!el || (event.type === 'focusin' && !el.matches(':focus-visible'))) return
      current = el
      timer = window.setTimeout(() => {
        if (!el.isConnected || !el.matches(':hover, :focus-visible')) return
        tip.textContent = el.dataset.tip || ''
        tip.hidden = false
        const rect = el.getBoundingClientRect()
        tip.style.left = clamp(rect.x + (rect.width-tip.offsetWidth)/2, 6, innerWidth-tip.offsetWidth-6) + 'px'
        tip.style.top = (rect.y > 50 ? rect.y - tip.offsetHeight - 6 : rect.bottom + 6) + 'px'
      }, 480)
    }
    const events = ['pointerover','focusin','focusout','pointerdown','keydown','wheel']
    events.forEach((key,i) => document.addEventListener(key,i<2 ? over : hide))
    return () => { hide(); events.forEach((key,i) => document.removeEventListener(key,i<2 ? over : hide)) }
  }, [])
  return <div hidden ref={ref} className="tooltip" aria-hidden="true"/>
}

function readLayout(key:string,fallback:number,min:number,max:number) {
  try {
    const value = Number(localStorage.getItem('frame-layout-'+key))
    return Number.isFinite(value) && value>=min && value<=max ? value : fallback
  } catch { return fallback }
}

export default function App() {
  const e = useEditor()
  const [assistant,setAssistant]=useState(false)
  const [mounted,setMounted]=useState(false)
  const [paired,setPaired]=useState(false)
  const [exportReturn,setExportReturn]=useState<ExportDraftSettings|null>(null)
  useEffect(()=>{ setExportReturn(null) },[e.docId])
  function showAssistant(show:boolean){
    setAssistant(show)
    if(show){setMounted(true);setSide('inspector');e.setTrial(null)}
  }
  function openAssistantUi(options?:OpenAssistantOptions){
    if(options?.clipId) e.select(options.clipId)
    showAssistant(true)
  }
  const ai = useAiSessionState(e.docId, openAssistantUi)
  const [height, setHeight] = useState(()=>readLayout('height',.325,.20,.55))
  const [side, setSide] = useState<'library'|'inspector'>('library')
  const [dragging,setDragging] = useState(false)
  const [left,setLeft] = useState(()=>readLayout('left',27,17,37))
  const [right,setRight] = useState(()=>readLayout('right',22,17,34))
  const root = useRef<HTMLElement>(null)
  const editingLook = e.tab === 'filters' || e.tab === 'effects' || e.tab === 'transitions'
  useEffect(() => {
    if(!assistant) setSide(e.selected || e.source ? 'inspector' : 'library')
  }, [e.selected,e.source])
  // Opening an effect tab can also select the visual at the playhead. Keep
  // the browser visible in the single-panel layout until the user switches.
  useEffect(() => {
    if (editingLook && !assistant) setSide('library')
  }, [editingLook, e.selected, assistant])
  useEffect(() => {
    const reset = () => { setLeft(27);setRight(22);setHeight(.325) }
    window.addEventListener('editor:reset-layout',reset)
    return ()=>window.removeEventListener('editor:reset-layout',reset)
  },[])
  useEffect(()=>{
    const timer=setTimeout(()=>{
      try {
        localStorage.setItem('frame-layout-left',String(left))
        localStorage.setItem('frame-layout-right',String(right))
        localStorage.setItem('frame-layout-height',String(height))
      } catch { /* layout preferences are optional */ }
    },180)
    return ()=>clearTimeout(timer)
  },[height,left,right])
  const sizes = {'--bottom':height*100+'%', '--left':left+'%', '--right':right+'%'} as CSSProperties
  function resize(ev: PointerEvent, panel: string) {
    if (!ev.currentTarget.hasPointerCapture(ev.pointerId)) return
    const r = root.current!.getBoundingClientRect()
    if (panel === 'bottom') setHeight(clamp((r.bottom-ev.clientY)/r.height,.20,.55))
    if (panel === 'left') setLeft(clamp((ev.clientX-r.left)/r.width*100,17,37))
    if (panel === 'right') setRight(clamp((r.right-ev.clientX)/r.width*100,17,34))
  }
  function splitter(panel: string) {
    return <div aria-hidden="true" className={'splitter ' + panel} onDoubleClick={() => {
      if (panel === 'left') setLeft(27)
      if (panel === 'right') setRight(22)
      if (panel === 'bottom') setHeight(.325)
    }} onPointerDown={ev => ev.currentTarget.setPointerCapture(ev.pointerId)} onPointerMove={ev => resize(ev,panel)} />
  }
  return <AiSessionContext.Provider value={ai}>
    <div className="studio" inert={!e.ready || e.pending}
      onClickCapture={ev => {
        // Keep Space available for playback after a mouse action, without taking away keyboard focus.
        const button = (ev.target as Element).closest('button')
        if (ev.detail > 0 && button && button === document.activeElement) button.blur()
      }}>
    <Topbar editor={e} assistant={assistant} paired={paired} toggle={()=>showAssistant(!assistant)}
      exportReturn={exportReturn} clearExportReturn={()=>setExportReturn(null)}/>
    <main ref={root} style={sizes} className={'workspace show-' + side + (dragging ? ' dropping' : '')+(assistant?' with-assistant':'')}
      onDragOver={ev => {
        ev.preventDefault()
        if (ev.dataTransfer.types.includes('Files')) setDragging(true)
      }} onDragLeave={ev => { if (!ev.currentTarget.contains(ev.relatedTarget as Node | null)) setDragging(false) }}
      onDropCapture={() => setDragging(false)}
      onDrop={ev => {
        ev.preventDefault()
        if (e.pending) return
        const id = ev.dataTransfer.getData('application/x-editor-asset')
        if (id) e.addAsset(id, e.time)
        else void e.importFiles(Array.from(ev.dataTransfer.files))
      }}>

      <input hidden type="file" multiple accept={e.tab==='audio'?'audio/*,.m4a':'video/*,image/*,audio/*,.mkv,.mov,.m4v,.m4a'} ref={e.filePicker}
        onChange={ev => { void e.importFiles(Array.from(ev.target.files || [])); ev.target.value='' }} />
      <input hidden type="file" accept=".vedit" ref={e.projectPicker}
        onChange={ev => { if (ev.target.files?.[0]) e.requestOpen(ev.target.files[0]); ev.target.value='' }} />
      <div className="desk">
        <div className="panel-switch">
          <button aria-pressed={side==='library'} onClick={() => setSide('library')}>素材与工具</button>
          <button aria-pressed={side==='inspector'} onClick={() => { if (editingLook) e.setTrial(null); setSide('inspector') }}>{assistant?'剪辑助手':e.join ? '转场属性' : '片段属性'}</button>
        </div>
        <Library key={e.docId} editor={e}/>{splitter('left')}
        <Viewer key={"player"+e.docId} editor={e} onEditText={()=>setSide('inspector')}/>{splitter('right')}
        {!assistant && <Inspector editor={e}/>}
        {mounted && <Suspense fallback={assistant?<aside className="panel inspector">正在打开助手…</aside>:null}>
          <Assistant key={e.docId} editor={e} visible={assistant} show={showAssistant} setPaired={setPaired}/>
        </Suspense>}
      </div>
      {splitter('bottom')}
      <div className="panel timeline"><Timeline key={e.docId} range={e.range} onRange={e.onRange} draft={e.draft} selected={e.selected} playing={e.playing}
        time={e.time} seek={e.seek} select={e.select} change={e.change} action={e.action}
        activeJoin={e.join?.left.id} focusJoin={e.focusJoin} editJoin={e.editJoin}
        addAsset={e.addAsset} importFiles={e.importFiles} canUndo={e.canUndo} canRedo={e.canRedo}
        onAiClip={clipId => ai.openAssistant({ tab: 'chat', clipId, lockSelection: true })}/></div>
    </main>
    </div>
    <Dialogs editor={e} exportReturn={exportReturn} onSaveExportReturn={setExportReturn}/>
    <Tooltips/>
    <div role="status" className="toast">{e.busy || e.toast}</div>
  </AiSessionContext.Provider>
}
