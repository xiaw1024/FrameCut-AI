import { useEffect, useState } from 'react'
import { clamp } from './editor'

type Numeric = {
  label: string; ariaLabel?: string; min: number; max: number; value: number; step?: number; unit?: string; change: (n:number) => void
}
export function Value({ label, ariaLabel, min, max, value, step=1, change, unit }: Numeric) {
  const [text, setText] = useState(String(+value.toFixed(3)))
  useEffect(() => setText(String(+value.toFixed(3))), [value])
  function update() {
    if (!text || !isFinite(Number(text))) return setText(String(+value.toFixed(3)))
    const v = clamp(Number(text), min, max)
    if (Math.abs(v - value) > .0005) change(v)
    setText(String(+v.toFixed(3)))
  }
  return <span className="value"><input aria-label={(ariaLabel ?? label) + '数值'} type="number" value={text} step={step} min={min} max={max}
    onChange={event => setText(event.target.value)} onBlur={update}
    onKeyDown={ev => { if (ev.key === 'Enter') ev.currentTarget.blur() }} />{unit}</span>
}
export function Slider(props: Numeric) {
  const { label, min, max, step, value, change } = props
  return <div className="slider"><span>{label}</span>
    <input type="range" aria-label={props.ariaLabel ?? label} min={min} max={max} step={step} value={value} onChange={ev => change(+ev.target.value)} />
    <Value {...props} />
  </div>
}
