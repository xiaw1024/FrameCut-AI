import { useEffect, useRef, useState } from 'react'
import { ImagePlus, LoaderCircle, Pipette, RotateCcw, ScanFace } from 'lucide-react'
import type { Editor } from './useEditor'
import { cutoutReady, ensureCutout } from './cutout'
import { defaultCutout, type Cutout } from './cutout-types'
import { Slider } from './Numeric'
import { Dialog, IconButton } from './ui'
import { examples, sceneUrl } from './examples'
import './cutout.css'
import { FeatureHint, useFeature } from './FeatureHint'

type Picker = { new(): { open(): Promise<{sRGBHex: string}> } }
type Status = 'idle' | 'loading' | 'failed'

function Backdrop({editor:e}:{editor:Editor}) {
  const [open,setOpen]=useState(false)
  const [working,setWorking]=useState(false)
  const [error,setError]=useState('')
  const file=useRef<HTMLInputElement>(null)
  const choices=e.assets.filter(a=>a.kind==='image' && a.id!==e.clip?.assetId)
  async function choose(source:Parameters<Editor['addBackdrop']>[0]) {
    setWorking(true)
    try { await e.addBackdrop(source);setOpen(false) }
    catch (err) {setError(err instanceof Error ? err.message : '无法添加背景图')}
    finally {setWorking(false)}
  }
  return <>
    <button className="btn wide" onClick={()=>{setError('');setOpen(true)}}><ImagePlus/>添加背景图层</button>
    {open && <Dialog title="添加背景图层" busy={working} close={()=>setOpen(false)}>
      <p className="subtle">背景会铺满画布，放在当前片段下方的独立轨道，与片段起止时间对齐。</p>
      <fieldset disabled={working}>
        <button className="btn wide" onClick={()=>file.current?.click()}><ImagePlus/>导入背景图片</button>
        <input hidden type="file" ref={file} accept="image/*" onChange={ev=>{
          const src=ev.target.files?.[0]
          if(src) void choose(src)
          ev.target.value=''
        }}/>
        {choices.length>0 && <div className="pip-library">{choices.map(a=>
          <button key={a.id} onClick={()=>void choose(a)}><img src={a.thumbnail} alt=""/><span>{a.name}</span></button>)}</div>}
        <div className="pip-library backdrops">{examples.map(a=><button key={a.file} onClick={()=>void choose(a.file)}>
          <img src={sceneUrl(a.file)} alt=""/><span>{a.name}</span>
        </button>)}</div>
      </fieldset>
      {working && <p role="status" className="subtle">正在添加背景…</p>}
      {error && <p role="alert" className="error">{error}</p>}
    </Dialog>}
  </>
}

export function CutoutControls({ editor: e }: {editor: Editor}) {
  const feature=useFeature('portrait')
  const clip = e.clip
  const c = clip?.cutout
  const mode = c?.mode
  const [status, setStatus] = useState<Status>('idle')
  const current = useRef(e)
  current.current = e
  const request = useRef(0)

  // An initialization can finish after a selection change, undo, or even
  // closing the inspector. Never apply the old selection's edit in that case.
  function prepare(activate: boolean) {
    const id = ++request.current
    const selected = clip?.id
    setStatus('loading')
    ensureCutout().then(() => {
      if (request.current !== id || current.current.clip?.id !== selected) return
      setStatus('idle')
      if (activate && !current.current.locked) current.current.edit({cutout: defaultCutout('person')})
    }).catch(() => {
      if (request.current === id) setStatus('failed')
    })
  }

  useEffect(() => {
    if (mode === 'person' && !cutoutReady()) prepare(false)
    else setStatus('idle')
    return () => { request.current++ }
  }, [clip?.id, mode])

  if (!clip || (clip.kind !== 'image' && clip.kind !== 'video')) return null
  const Picker = (window as Window & { EyeDropper?: Picker }).EyeDropper
  const waiting = status === 'loading'
  const cancel = () => { request.current++; setStatus('idle') }
  const reset = () => {
    cancel()
    if (mode) e.edit({cutout: defaultCutout(mode)})
  }
  function update(patch: Partial<Cutout>, merge?: string) {
    if (c) e.edit({cutout: {...c, ...patch}}, merge && 'cutout-' + merge)
  }
  function select(next?: Cutout['mode']) {
    cancel()
    if (next === mode) return
    if (next === 'person' && !cutoutReady()) return prepare(true)
    e.edit({cutout: next ? defaultCutout(next) : undefined})
  }
  async function pick() {
    if (!Picker) return
    const id = ++request.current
    try {
      const {sRGBHex} = await new Picker().open()
      const editor = current.current
      if (id !== request.current || editor.clip?.id !== clip?.id || editor.clip?.cutout?.mode !== 'chroma') return
      editor.edit({cutout: {...editor.clip.cutout, color: sRGBHex.toLowerCase()}})
    } catch (error) {
      if (!(error instanceof DOMException && error.name === 'AbortError')) {
        current.current.notify('无法拾取屏幕颜色，请点击色块选择颜色')
      }
    }
  }

  return <section className="group cutout-controls" aria-label="抠像设置">
    <header>
      <h3>背景抠像</h3>
      {c && <IconButton label="重置抠像参数" onClick={reset}><RotateCcw /></IconButton>}
    </header>
    <div className="cutout-switch">
      <button type="button" aria-pressed={!mode} onClick={() => select()}>关闭</button>
      <button type="button" aria-pressed={mode === 'person'} disabled={waiting || feature.status==='unsupported'} onClick={() => select('person')}>
        {waiting ? <LoaderCircle className="cutout-spinner"/> : <ScanFace/>}智能人像
      </button>
      <button type="button" aria-pressed={mode === 'chroma'} onClick={() => select('chroma')}>
        <Pipette/>色度抠像
      </button>
    </div>
    {mode!=='chroma' && <FeatureHint item={feature} editor={e}/>}
    {waiting && <p className="cutout-hint" role="status">正在本机加载人像模型…</p>}
    {status === 'failed' && <div className="cutout-failure" role="alert">
      <span>模型加载失败，请检查浏览器图形加速和本地模型。</span>
      <button className="btn" type="button" onClick={() => prepare(mode !== 'person')}>重试</button>
    </div>}
    {!c && status === 'idle' && <p className="cutout-hint">保留画面中的人物，或按颜色去除背景。</p>}
    {c?.mode === 'chroma' && <div className="cutout-keys">
      {(['#00ff00','#0000ff'] as const).map((color, i) =>
        <button key={color} type="button" className="btn" aria-pressed={c.color.toLowerCase() === color}
          onClick={() => update({color})}>
          <i style={{backgroundColor: color}}/>{i ? '蓝幕' : '绿幕'}
        </button>)}
      <label className="cutout-swatch" title="选择要去除的颜色">
        <input type="color" value={c.color} aria-label="抠像颜色" onChange={ev => update({color: ev.target.value}, 'color')} />
      </label>
      {Picker && <IconButton label="吸取屏幕颜色" onClick={pick}><Pipette/></IconButton>}
    </div>}
    {c && <>
      <Slider label={mode === 'person' ? '识别阈值' : '颜色容差'} min={0} max={100} unit="%"
        value={c.tolerance * 100} change={v => update({tolerance: v / 100}, 'tolerance')}/>
      <Slider label="边缘柔化" min={0} max={100} unit="%" value={c.softness * 100}
        change={v => update({softness: v / 100}, 'softness')}/>
      {mode === 'chroma' && !c.invert && <Slider label="溢色抑制" min={0} max={100} unit="%"
        value={c.spill * 100} change={v => update({spill: v / 100}, 'spill')}/>}
      <label className="row cutout-invert">反选蒙版
        <input type="checkbox" checked={c.invert} onChange={ev => update({invert: ev.target.checked})}/>
      </label>
      {mode === 'person' && status === 'idle' && <p className="cutout-hint">在本机处理。人物清晰、靠近镜头时效果更好。</p>}
      <Backdrop editor={e}/>
    </>}
  </section>
}
