import { ChevronLeft, ChevronRight, Diamond, DiamondMinus, DiamondPlus, PictureInPicture2, RotateCcw, ScanFace } from 'lucide-react'
import { useState, useEffect, type PointerEvent } from 'react'
import { clearFrames, curves, keyIndex, localFrame, motionKeys, motions, pose, type Curve, type Keyframe } from './keyframes'
import { corners, defaultPicture, dock, shapes, type Picture } from './picture'
import { clamp, transformDefaults } from './editor'
import { formatTime, snapFrame, type Clip } from './model'
import type { Editor } from './useEditor'
import { Slider } from './Numeric'
import { IconButton, SaveColor } from './ui'
import './motion.css'

type Props={editor:Editor; clip:Clip}

function KeyStrip({editor:e,clip:c}:Props) {
  const fps=e.project.fps
  const last=Math.max(0,c.duration-1/fps)
  const local=localFrame(c,e.time,fps)
  const [drag,setDrag]=useState<{key:Keyframe;time:number}>()
  function position(ev:PointerEvent<HTMLElement>) {
    const rect=ev.currentTarget.getBoundingClientRect()
    return clamp(snapFrame((ev.clientX-rect.left)/rect.width*last,fps),0,last)
  }
  const percent=(time:number)=>100*time/(last||1)+'%'
  return <div className="key-strip" onPointerDown={ev=>{
    if(ev.button || e.locked) return
    const target=(ev.target as HTMLElement).closest<HTMLElement>('[data-point]')
    const key=target && c.keyframes?.[Number(target.dataset.point)]
    ev.currentTarget.setPointerCapture(ev.pointerId)
    if(key) setDrag({key,time:key.time})
    e.seek(c.start+(key ? key.time : position(ev)))
  }} onPointerMove={ev=>{
    if(!ev.currentTarget.hasPointerCapture(ev.pointerId)) return
    let time=position(ev)
    if(drag && c.keyframes){
      const i=c.keyframes.indexOf(drag.key)
      const left=c.keyframes[i-1]?.time ?? -1/fps
      const right=c.keyframes[i+1]?.time ?? last+1/fps
      const min=Math.max(0,snapFrame(left,fps)+1/fps)
      const max=Math.min(last,snapFrame(right,fps)-1/fps)
      time=min>max ? drag.key.time : clamp(time,min,max)
      setDrag({...drag,time})
    }
    e.seek(c.start+time)
  }} onPointerUp={()=>{
    if (drag && drag.key.time!==drag.time)
      e.edit({keyframes:c.keyframes?.map(k=>k===drag.key ? {...k,time:drag.time} : k)})
    setDrag(undefined)
  }} onLostPointerCapture={()=>setDrag(undefined)}>
    <span className="key-head" style={{left:percent(local)}} />
    {c.keyframes?.map((k,i)=>{
      if (k.time< -1e-7 || k.time>=c.duration-1e-7) return null
      const time=drag?.key===k?drag.time:k.time
      return <button key={i} data-point={i} data-tip="拖动调整关键帧时间" aria-label={'定位关键帧 '+formatTime(c.start+k.time,fps)}
        aria-pressed={Math.abs(time-local)<.5/fps} style={{left:percent(time)}}
        onClick={ev=>{if(!ev.detail)e.seek(c.start+time)}}><Diamond size={11} fill="currentColor"/></button>
    })}
  </div>
}

function KeyEditor({editor:e,clip:c}:Props) {
  const {fps}=e.project
  const local=localFrame(c,e.time,fps)
  const points=c.keyframes ?? []
  const active=keyIndex(c,local,fps)
  const key=points[active]
  const visible=points.filter(k=>k.time>=-1e-7 && k.time<c.duration-1e-7)
  const previous=visible.findLast(k=>k.time<local-.5/fps), next=visible.find(k=>k.time>local+.5/fps)
  const curveKey=key ?? previous
  return <section className="group key-editor">
    <header><h3>关键帧 <small>{visible.length}</small></h3>
      <div className="button-set">
        <IconButton label="上一个关键帧" disabled={!previous} onClick={()=>previous && e.seek(c.start+previous.time)}><ChevronLeft/></IconButton>
        <IconButton label={key?'移除关键帧':'添加关键帧'} aria-pressed={!!key} onClick={()=>e.action('keyframe')}>
          {key?<DiamondMinus/>:<DiamondPlus/>}
        </IconButton>
        <IconButton label="下一个关键帧" disabled={!next} onClick={()=>next && e.seek(c.start+next.time)}><ChevronRight/></IconButton>
        <IconButton label="清空关键帧并保留当前画面" disabled={!points.length} onClick={()=>e.edit(clearFrames(c,local))}><RotateCcw/></IconButton>
      </div>
    </header>
    <KeyStrip editor={e} clip={c}/>
    {points.length ? <>
      <label className="row" data-tip="从当前关键帧过渡到下一关键帧">关键帧曲线<select aria-label="关键帧曲线" value={curveKey?.curve ?? 'linear'}
        disabled={!curveKey || points.at(-1)===curveKey} onChange={ev=>e.edit({keyframes:points.map(k=>k===curveKey?{...k,curve:ev.target.value as Curve}:k)})}>
        {Object.entries(curves).map(([id,label])=><option key={id} value={id}>{label}</option>)}
      </select></label>
      <p>移动播放头后拖动画面或修改变换参数，自动记录新关键帧。拖动菱形可调整时间。</p>
    </> : <>
      <p>按 K 记录位置、缩放、旋转和不透明度，或直接选择动作。</p>
      <div className="key-presets">{motions.map(name=><button className="btn" disabled={c.duration<2/fps-1e-7} key={name}
        onClick={()=>{e.edit({keyframes:motionKeys(c,name,fps)});e.seek(c.start)}}>{name}</button>)}</div>
    </>}
  </section>
}

function PictureEditor({editor:e,clip:c}:Props) {
  const a=e.assets.find(a=>a.id===c.assetId)
  if(!a) return null
  const p=e.project, s=c.picture
  const local=localFrame(c,e.time,p.fps)
  const current=pose(c,local)
  function patch(values:Partial<Picture>,key?:string) {
    e.edit({picture:{...defaultPicture,...s,...values}},key)
  }
  if(!s){
    return <section className="group picture-settings">
      <p>将当前片段缩到右下角，或从素材库叠加新画面。视频叠加时默认静音。</p>
      <button className="btn wide" onClick={()=>e.edit({picture:{...defaultPicture},scale:.32,
        ...dock(p,a,defaultPicture,.32,3)})}>当前片段设为小窗</button>
      <div className="pip-library">{e.assets.filter(item=>item.kind!=='audio').map(item=>
        <button key={item.id} title={item.name} aria-label={'叠加画中画 '+item.name} onClick={()=>e.overlay(item)}>
          <img src={item.thumbnail} alt=""/><span>{item.name}</span>
        </button>)}</div>
    </section>
  }
  const r=s.shape==='wide'?16/9:s.shape==='portrait'?9/16:1
  const wider=a.width/a.height>r
  const anchor=corners.findIndex((_,i)=>{
    const pos=dock(p,a,s,current.scale,i)
    return Math.abs(pos.x-current.x)+Math.abs(pos.y-current.y)<.002
  })
  return <section className="group picture-settings">
    <header><h3>画中画</h3>
      <IconButton label="恢复全幅画面" onClick={()=>e.edit({...transformDefaults,picture:undefined})}><RotateCcw/></IconButton>
    </header>
    <label className="row">窗口形状<select aria-label="画中画形状" value={s.shape} onChange={ev=>{
      const picture={...s,shape:ev.target.value as Picture['shape'],panX:0,panY:0}
      e.edit({picture,...(anchor>=0?dock(p,a,picture,current.scale,anchor):{})})
    }}>{Object.entries(shapes).map(([v,label])=><option value={v} key={v}>{label}</option>)}</select></label>
    <div className="pip-docks">{corners.map((label,i)=>{
      const pos=dock(p,a,s,current.scale,i)
      return <button key={label} className="btn" aria-pressed={Math.abs(pos.x-current.x)+Math.abs(pos.y-current.y)<.002}
        onClick={()=>e.edit(pos)}>{label}</button>
    })}</div>
    <Slider label="小窗大小" min={5} max={Math.max(100,current.scale*100)} unit="%" value={current.scale*100} change={value=>{
      const scale=value/100
      e.edit({scale,...(anchor>=0?dock(p,a,s,scale,anchor):{})},'pip-size')
    }}/>
    {s.shape!=='natural' && Math.abs(a.width/a.height-r)>.001 &&
      <Slider label={wider?'横向取景':'纵向取景'} min={-100} max={100} unit="%" value={(wider?s.panX:s.panY)*100}
        change={n=>patch(wider?{panX:n/100}:{panY:n/100},'pip-pan')}/>}
    {s.shape!=='circle' && <Slider label="圆角" min={0} max={50} unit="%" value={s.radius} change={radius=>patch({radius},'pip-radius')}/>}
    <Slider label="边框" min={0} max={40} unit="px" value={s.stroke} change={stroke=>patch({stroke},'pip-stroke')}/>
    {s.stroke>0 && <SaveColor label="边框颜色" value={s.color} change={color=>patch({color},'pip-color')}/>}
    {!c.cutout && <label className="row">投影<input type="checkbox" checked={s.shadow} onChange={ev=>patch({shadow:ev.target.checked})}/></label>}
    <button className="btn wide" onClick={()=>e.edit({picture:undefined})}>移除小窗样式，保留位置</button>
  </section>
}

export function MotionControls({editor:e,clip:c,cutout}:Props & {cutout?: React.ReactNode}) {
  const [open,setOpen]=useState(c.picture?'picture':c.cutout?'cutout':c.keyframes?.length?'keys':'')
  const hasKeys=!!c.keyframes?.length
  useEffect(()=>{if(hasKeys) setOpen('keys')},[hasKeys])
  const choices=[['keys','关键帧',Diamond,hasKeys],['picture','画中画',PictureInPicture2,!!c.picture],['cutout','抠像',ScanFace,!!c.cutout]] as const
  return <div className="motion-tools">
    <div className="motion-tabs">{choices.map(([id,label,Icon,active])=>{
      if(c.kind==='text' && id!=='keys' || id==='cutout' && !cutout) return null
      return <button key={id} aria-label={label} className={active?'is-used':''} aria-expanded={open===id}
        onClick={()=>setOpen(open===id?'':id)}><Icon/>{label}</button>
    })}</div>
    {open==='keys' && <KeyEditor editor={e} clip={c}/>}
    {open==='picture' && <PictureEditor editor={e} clip={c}/>}
    {open==='cutout' && cutout}
  </div>
}
