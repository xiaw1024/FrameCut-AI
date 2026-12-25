import { useMemo, useState, type ReactNode } from 'react'
import {
  AlignCenter, AlignLeft, AlignRight, BookmarkPlus, ChevronRight, ClipboardPaste, Copy, Layers,
  Play, RotateCcw, Sparkles,
} from 'lucide-react'
import { createClip } from './editor'
import type { Clip } from './model'
import { Slider, Value } from './Numeric'
import { TextRewriteDialog } from './TextRewrite'
import { Dialog, IconButton } from './ui'
import type { Editor } from './useEditor'
import { textAnimations, type TextAnimation, type TextStyle, type TextTemplate } from './typography-types'
import { copyStyle, fitEntrance, reveal, saveTemplate, styleOnly, useTextStyles, writeCustom } from './text-tools-style'
import { TextSample } from './text-tools-preview'

const alignments = [['left','左对齐',AlignLeft], ['center','居中对齐',AlignCenter], ['right','右对齐',AlignRight]] as const
const fonts: Record<string,string> = {
  'Microsoft YaHei':'微软雅黑', SimSun:'宋体', KaiTi:'楷体', SimHei:'黑体', FangSong:'仿宋',
  'Microsoft JhengHei':'微软正黑', Arial:'Arial', Georgia:'Georgia', Impact:'Impact', 'Times New Roman':'Times New Roman',
  'Courier New':'Courier New', Verdana:'Verdana',
}
type Props = { editor: Editor; clip: Clip }

function TextActions({editor:e, clip:c}: Props) {
  const {custom,clipboard} = useTextStyles()
  const [saving,setSaving] = useState(false)
  const [name,setName] = useState('')
  function save() {
    const label = name.trim()
    if (!label || custom.some(item => item.name === label)) return
    if (!writeCustom([saveTemplate(c,e.project,label),...custom])) {
      e.notify('无法保存，请检查浏览器存储空间和权限')
    } else e.notify('已保存到「文字 · 我的」')
    setSaving(false)
  }
  return <header className="text-actions">
    <h3>文本</h3>
    <IconButton label="复制文字样式" onClick={() => { copyStyle(c); e.notify('已复制文字样式') }}><Copy/></IconButton>
    <IconButton label="粘贴文字样式" disabled={!clipboard} onClick={() => {
      if (!clipboard) return
      const typography = fitEntrance(clipboard.typography,c.duration,e.project.fps)
      e.edit({...clipboard,typography,textOffset:undefined})
      reveal(e,typography,c)
    }}><ClipboardPaste/></IconButton>
    <IconButton label="保存为自定义样式" onClick={() => { setName(''); setSaving(true) }}><BookmarkPlus/></IconButton>
    <IconButton label="重置文字样式" onClick={() => e.edit({...styleOnly(createClip(e.project)),textOffset:undefined})}>
      <RotateCcw/>
    </IconButton>
    {saving && <Dialog title="保存为自定义样式" close={() => setSaving(false)}>
      <form onSubmit={ev => { ev.preventDefault(); save() }}>
        <label className="field">样式名称
          <input autoFocus maxLength={24} placeholder="输入样式名称" value={name} onChange={ev => setName(ev.target.value)}/>
        </label>
        {custom.some(item => item.name === name.trim()) ?
          <p className="error" role="alert">名称已存在，请换一个名称。</p> :
          <p>保存排版、装饰和文字动画，可在本机「文字 · 我的」中使用。</p>}
        <div className="buttons">
          <button type="button" className="btn" onClick={() => setSaving(false)}>取消</button>
          <button type="submit" className="btn primary" disabled={!name.trim() || custom.some(item => item.name === name.trim())}>保存</button>
        </div>
      </form>
    </Dialog>}
  </header>
}

function BatchCaptions({editor:e, clip:c}: Props) {
  const targets = useMemo(() => e.project.clips.filter(other => other.kind === 'text' &&
    other.isCaption && other.trackId === c.trackId && other.id !== c.id), [c.trackId,c.id,e.project.clips])
  if (!targets.length || e.locked) return null
  function sync() {
    const ids = new Set(targets.map(t => t.id))
    const style = styleOnly(c)
    e.change({...e.project,clips:e.project.clips.map(t => ids.has(t.id) ?
      {...t,...style,typography:fitEntrance(style.typography,t.duration,e.project.fps),textOffset:undefined} : t)})
    e.notify('已同步同轨另外 '+ids.size+' 条字幕，可撤销')
  }
  return <button className="btn text-batch" onClick={sync}><Layers/>同步至同轨另 {targets.length} 条字幕</button>
}

function Group({name,enabled,toggle,children}: {
  name:string; enabled?:boolean; toggle?:() => void; children:ReactNode
}) {
  const [open,setOpen] = useState(false)
  const expanded = open && enabled !== false
  function expand() {
    if (enabled === false) toggle?.()
    setOpen(!expanded)
  }
  return <section className="text-section">
    <div>
      <button aria-expanded={expanded} aria-label={name+'参数'} onClick={expand}><ChevronRight size={13}/>{name}</button>
      {toggle && <button className="text-switch" aria-pressed={enabled} aria-label={name}
        onClick={() => { setOpen(!enabled); toggle() }}><span/></button>}
    </div>
    {expanded && <div className="text-section-body">{children}</div>}
  </section>
}

function Color({label,value,change}: {label:string; value:string; change:(value:string) => void}) {
  const [draft,setDraft] = useState<string>()
  const hex = value.length <= 5 ? '#' + [...value.slice(1,4)].map(v => v+v).join('') : value.slice(0,7)
  function commit() {
    if (draft && /^#?[0-9a-f]{6}$/i.test(draft)) change('#'+draft.replace('#','').toLowerCase())
    setDraft(undefined)
  }
  return <div className="row text-color">{label}
    <span className="swatch">
      <input aria-label={label.replace(/颜色$/, '')+'色值'} maxLength={7} spellCheck={false} value={draft ?? hex.toUpperCase()}
        onChange={ev => setDraft(ev.target.value)} onBlur={commit}
        onKeyDown={ev => { if (ev.key === 'Enter') ev.currentTarget.blur(); if (ev.key === 'Escape') setDraft(undefined) }}/>
      <input type="color" aria-label={label} value={hex} onChange={ev => change(ev.target.value)}/>
    </span>
  </div>
}

function Animation({editor:e,clip:c}: Props) {
  const [request,setRequest] = useState<{clip:Clip; replay:number}>()
  const t = c.typography ?? {}
  const motion = textAnimations.find(a => a.id === t.animation) ?? textAnimations[0]
  const change = (patch:TextStyle,merge?:string) => {
    const typography = fitEntrance({...t,...patch},c.duration,e.project.fps)
    if (patch.animation && patch.animation !== typography.animation) {
      e.notify('片段过短，延长时长后再添加入场动画')
      return
    }
    e.edit({typography,textOffset:undefined},merge)
    reveal(e,typography,c)
  }
  const preview = useMemo<TextTemplate>(() => ({
    id:'preview',name:'预览',tags:'',featured:false,category:'',
    sample:c.text.trim().split('\n').slice(0,2).map(line => [...line].slice(0,14).join('')).join('\n') || '文字动画',
    style:{...styleOnly(c),x:0,y:0},
  }), [c])
  const duration = t.animationDuration ?? 1.2
  return <section className="text-animation">
    <label className="row">文字动画
      <select aria-label="文字动画" value={motion.id} onChange={ev => {
        change({animation:ev.target.value as TextAnimation})
      }}>
        <option value="none">无动画</option>
        {[false,true].map(loop => <optgroup key={String(loop)} label={loop?'循环':'入场'}>
          {textAnimations.filter(a => a.id !== 'none' && a.loop===loop).map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
        </optgroup>)}
      </select>
    </label>
    {motion.id !== 'none' && <>
      <button className="text-motion-preview text-sample" aria-label="预览文字动画" data-tip="预览文字动画"
        onClick={() => setRequest({clip:c,replay:(request?.replay ?? 0)+1})}>
        <TextSample item={preview} replay={request?.clip === c ? request.replay : 0}/><Play size={13} fill="currentColor"/>
      </button>
      <Slider label={motion.loop?'周期':'时长'} ariaLabel="动画时长" unit="秒" min={.05}
        max={Math.min(3600,Math.max(motion.loop ? 5 : .05,c.duration-(motion.loop ? 0 : 1/e.project.fps),duration))} step={.05} value={duration}
        change={animationDuration => change({animationDuration},'text-duration')}/>
      {motion.id === 'highlight' && <Color label="高亮颜色" value={t.highlightColor ?? '#ffdb45'}
        change={highlightColor => e.edit({typography:{...t,highlightColor}},'highlight-color')}/>}
    </>}
  </section>
}

type Numeric = {[K in keyof TextStyle]-?: NonNullable<TextStyle[K]> extends number ? K : never}[keyof TextStyle]

export function TextControls({editor:e, clip:c}: Props) {
  const [rewriting, setRewriting] = useState(false)
  const t = c.typography ?? {}
  const size = c.fontSize
  const edit = e.edit
  function patch(p:TextStyle,key?:string) { edit({typography:{...t,...p}},key) }
  function range(key: Numeric,label: string,fallback:number,min:number,max:number,unit='',step=1,factor=1) {
    const value = (t[key] ?? fallback)*factor
    return <Slider label={label} unit={unit} min={Math.min(min,value)} max={Math.max(max,value)} value={value} step={step}
      change={n => patch({[key]:n/factor},'text-'+key)}/>
  }
  const thick = t.strokeWidth ?? 0, glow = t.glow ?? 0
  return <section className="group text-controls">
    <TextActions editor={e} clip={c}/>
    <textarea value={c.text} placeholder="输入文字" aria-label="文本内容" maxLength={4000} rows={3}
      onChange={ev => edit({text:ev.target.value,name:ev.target.value.slice(0,32) || '文字'},'text')}/>
    <div className="text-rewrite-row">
      <button type="button" className="btn text-rewrite-btn" disabled={!c.text.trim() || !!e.locked}
        onClick={() => setRewriting(true)}><Sparkles size={13}/>AI 改写文案</button>
    </div>
    {rewriting && <TextRewriteDialog editor={e} clip={c} close={() => setRewriting(false)}/>}
    <div className="row text-family">
      <select aria-label="字体" value={c.fontFamily} onChange={ev => edit({fontFamily:ev.target.value})}>
        {!Object.hasOwn(fonts,c.fontFamily) && <option>{c.fontFamily}</option>}
        {Object.entries(fonts).map(([value,label]) => <option key={value} value={value} style={{fontFamily:value}}>{label}</option>)}
      </select>
      <div className="button-set">{alignments.map(([align,label,Icon]) =>
        <IconButton key={align} label={label} aria-pressed={c.align===align} onClick={() => edit({align})}><Icon/></IconButton>)}</div>
    </div>
    <Slider label="字号" min={Math.min(8,size)} max={Math.max(480,size)} value={size} change={fontSize => edit({fontSize},'size')}/>
    <Color label="文字颜色" value={c.color} change={color => edit({color},'color')}/>
    <div className="toggle-row">
      <button className="btn" aria-pressed={c.bold} onClick={() => edit({bold:!c.bold})}>加粗</button>
      <button className="btn" aria-pressed={!!t.italic} onClick={() => patch({italic:!t.italic})}>斜体</button>
      <button className="btn" aria-pressed={!!t.underline} onClick={() => patch({underline:!t.underline})}>下划线</button>
    </div>
    <label className="row" data-tip="用于筛选字幕、同步样式和导出 SRT">标记为字幕
      <input type="checkbox" checked={!!c.isCaption} onChange={ev => edit({isCaption:ev.target.checked})}/>
    </label>
    {c.isCaption && <BatchCaptions editor={e} clip={c}/>}
    <Animation editor={e} clip={c}/>
    <Group name="间距与换行">
      {range('letterSpacing','字距',0,-Math.min(200,Math.round(size*.35)),Math.min(1000,Math.max(50,size)))}
      {range('lineHeight','行高',1.3,.7,4,'×',.05)}
      <label className="text-wrap"><input type="checkbox" checked={!!t.wrapWidth}
        onChange={ev => patch({wrapWidth:ev.target.checked ? Math.round(e.project.width*.9) : 0})}/>自动换行</label>
      {!!t.wrapWidth && <div className="row">换行宽度<Value label="换行宽度" min={1} max={32768} value={t.wrapWidth}
        change={wrapWidth => patch({wrapWidth},'wrap-width')}/></div>}
    </Group>
    <Group name="描边" enabled={thick>0} toggle={() => patch({strokeWidth:thick ? 0 : Math.max(1,Math.round(size*.06))})}>
      <Color label="描边颜色" value={t.strokeColor ?? '#000000'} change={strokeColor => patch({strokeColor},'stroke-color')}/>
      {range('strokeWidth','描边宽度',0,1,Math.min(512,Math.max(32,Math.round(size*.6))))}
    </Group>
    <Group name="渐变" enabled={!!t.gradient} toggle={() => patch({gradient:!t.gradient})}>
      <Color label="终点颜色" value={t.gradientColor ?? '#60a5fa'} change={gradientColor => patch({gradientColor},'gradient-color')}/>
      {range('gradientAngle','渐变角度',90,-180,180,'°')}
    </Group>
    <Group name="阴影" enabled={c.shadow} toggle={() => edit({shadow:!c.shadow})}>
      <Color label="阴影颜色" value={t.shadowColor ?? '#000000'} change={shadowColor => patch({shadowColor},'shadow-color')}/>
      {range('shadowOpacity','阴影浓度',.9,0,100,'%',1,100)}
      {range('shadowBlur','模糊',size*.09,0,100)}
      {range('shadowX','水平偏移',0,-100,100)}
      {range('shadowY','垂直偏移',size*.04,-100,100)}
    </Group>
    <Group name="底色" enabled={c.background} toggle={() => edit({background:!c.background})}>
      <Color label="底色颜色" value={t.backgroundColor ?? '#000000'} change={backgroundColor => patch({backgroundColor},'bg-color')}/>
      {range('backgroundOpacity','底色浓度',.68,0,100,'%',1,100)}
      {range('radius','圆角',size*.12,0,200)}
      {range('paddingX','左右留白',size*.32,0,256)}
      {range('paddingY','上下留白',size*.10,0,256)}
    </Group>
    <Group name="发光" enabled={glow>0} toggle={() => patch({glow:glow ? 0 : Math.max(3,Math.round(size*.2))})}>
      <Color label="发光颜色" value={t.glowColor ?? '#ffffff'} change={glowColor => patch({glowColor},'glow-color')}/>
      {range('glow','发光半径',0,1,160)}
    </Group>
  </section>
}
