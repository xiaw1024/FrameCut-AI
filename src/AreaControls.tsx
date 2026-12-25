import { useRef, type PointerEvent } from 'react'
import { ChevronRight, RotateCcw } from 'lucide-react'
import type { ClipEffect, EffectArea } from './model'
import { clamp } from './editor'
import { Slider } from './Numeric'
import './area.css'

const defaults = { x:.5, y:.5, width:.44, height:.46, invert:false }
const shapeNames = { full:'全画面', rect:'矩形', ellipse:'椭圆' }
const dimensions = [['x','X'], ['y','Y'], ['width','宽度'], ['height','高度']] as const

type AreaProps = {
  fx: ClipEffect
  name: string
  change: (patch: Partial<ClipEffect>, key?: string) => void
}

function point(event: PointerEvent<HTMLDivElement>) {
  const bounds = event.currentTarget.getBoundingClientRect()
  return { x:(event.clientX-bounds.left)/bounds.width, y:(event.clientY-bounds.top)/bounds.height }
}

export function AreaControls({fx, name, change}: AreaProps) {
  const { area } = fx
  const shape = area?.shape ?? 'full'
  const offset = useRef({x:0,y:0})
  function patch(values: Partial<EffectArea>, key?: string) {
    if (area) change({area:{...area, ...values}}, key)
  }
  function drag(event: PointerEvent<HTMLDivElement>) {
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) return
    const p = point(event)
    const position = (v:number) => Math.round(clamp(v,0,1)*1000)/1000
    patch({x:position(p.x-offset.current.x),y:position(p.y-offset.current.y)},'area-position')
  }
  function start(event: PointerEvent<HTMLDivElement>) {
    if (!area || event.button !== 0 || !event.isPrimary) return
    event.currentTarget.setPointerCapture(event.pointerId)
    const p = point(event)
    // Drag inside the selected shape without shifting its anchor. A click on
    // the uncovered grid instead jumps the centre directly to that point.
    const dx = p.x-area.x, dy = p.y-area.y
    const rx = Math.abs(2*dx/area.width), ry = Math.abs(2*dy/area.height)
    const inside = area.shape === 'ellipse' ? rx*rx+ry*ry <= 1 : Math.max(rx,ry) <= 1
    offset.current = inside ? {x:dx,y:dy} : {x:0,y:0}
    if (!inside) drag(event)
  }

  return <details className="fx-window fx-area">
    <summary><ChevronRight size={13}/>局部蒙版
      <span>{shapeNames[shape]}{area?.invert && ' · 反选'}</span>
    </summary>
    <div className="area-modes" role="group" aria-label={name+'蒙版形状'}>
      {(['full','rect','ellipse'] as const).map(key =>
        <button key={key} type="button" aria-pressed={shape === key}
          onClick={() => {
            if (key !== shape) change({area:key === 'full' ? undefined : {...(area ?? defaults),shape:key}})
          }}>{shapeNames[key]}</button>)}
    </div>
    {area && <>
      <div className="area-map" data-invert={area.invert} title="拖动蒙版或点击定位，亮色区域应用特效"
        role="img" aria-label={name+'蒙版位置示意图，亮色区域应用特效'}
        onPointerDown={start} onPointerMove={drag}>
        <span data-shape={shape} style={{
          left:area.x*100+'%', top:area.y*100+'%',
          width:area.width*100+'%', height:area.height*100+'%'
        }}/>
      </div>
      <div className="area-options">
        <label><input type="checkbox" checked={area.invert} onChange={ev => patch({invert:ev.target.checked})}/>反选</label>
        <button type="button" onClick={() => patch(defaults)} aria-label={name+'重置蒙版'}><RotateCcw size={12}/>重置</button>
      </div>
      {dimensions.map(([key,label]) => <Slider key={key} label={label} ariaLabel={name+'蒙版'+label}
        min={key==='x'||key==='y' ? 0 : 1} max={100} step={.1} value={area[key]*100} unit="%"
        change={n => patch({[key]:n/100},'area-'+key)}/>)}
    </>}
  </details>
}
