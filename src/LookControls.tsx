import { ArrowDown, ArrowUp, ChevronRight, Eye, EyeOff, Layers, Sparkles, Trash2, WandSparkles } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { Clip, ClipEffect, Grade } from './model'
import { clamp } from './editor'
import { gradeIndex, effectIndex } from './look-render'
import { IconButton } from './ui'
import { Slider, Value } from './Numeric'
import { AreaControls } from './AreaControls'
import type { Editor } from './useEditor'

function WindowControls({fx, e, clip, name, change}: {
  fx: ClipEffect; e: Editor; clip: Clip; name: string; change: (patch: Partial<ClipEffect>) => void
}) {
  const duration = clip.duration, frame = 1 / e.project.fps
  const start = Math.max(0, fx.start ?? 0), end = Math.min(duration, fx.end ?? duration)
  const time = e.time - clip.start
  const limited = start > 0 || end < duration - 1e-7
  return <details className="fx-window">
    <summary><ChevronRight size={13}/>生效范围
      <span>{limited ? +start.toFixed(2) + ' – ' + +end.toFixed(2) + ' 秒' : '整个片段'}</span>
    </summary>
    <div className="fx-bounds">
      <label>起点<Value label={name+'起点'} min={0} max={Math.max(0,end-frame)} value={start} step={.1}
        change={value => change({start:value})}/></label>
      <label>终点<Value label={name+'终点'} min={Math.min(duration,start+frame)} max={duration} value={end} step={.1}
        change={value => change({end:value})}/></label>
    </div>
    <div className="fx-at">
      <button disabled={time < 0 || time > end - frame + 1e-7} onClick={() => change({start:clamp(time,0,end-frame)})}>从此处</button>
      <button disabled={time < start + frame - 1e-7 || time > duration} onClick={() => change({end:time})}>到此处</button>
      <button onClick={() => change({start:undefined,end:undefined})}>全片段</button>
    </div>
  </details>
}

function LayerActions({layer, name, toggle, remove}: {
  layer: Grade; name: string; toggle: () => void; remove: () => void
}) {
  return <>
    <IconButton label={(layer.disabled ? '启用 ' : '停用 ') + name} onClick={toggle}>{layer.disabled ? <EyeOff/> : <Eye/>}</IconButton>
    <IconButton label={'移除 ' + name} onClick={remove}><Trash2 /></IconButton>
  </>
}

export function LookControls({editor: e, clip}: {editor: Editor; clip: Clip}) {
  const {grade, effects = []} = clip
  const gradeName = grade && (gradeIndex.get(grade.id)?.name ?? '未知滤镜')
  const last = effects.at(-1)?.id
  const [open, setOpen] = useState<string | undefined>(last)
  const panel = useRef<HTMLElement>(null)
  const ids = effects.map(f => f.id).join(',')
  const prev = useRef(ids)
  useEffect(() => {
    const added = ids.split(',').filter(id => id && !prev.current.split(',').includes(id))
    prev.current = ids
    if (added.length) setOpen(added.at(-1))
    else if (open && !ids.split(',').includes(open)) setOpen(last)
  }, [ids, open, last])
  useEffect(() => {
    if (panel.current && (e.tab === 'filters' || e.tab === 'effects')) panel.current.closest('.inspect-scroll')?.scrollTo(0,0)
  }, [ids, grade?.id, e.tab])
  function move(i: number, by: number) {
    const stack = [...effects]
    stack.splice(i + by, 0, ...stack.splice(i, 1))
    e.edit({effects:stack})
  }
  const eligible = new Set(e.project.tracks.filter(t => !t.locked && t.kind === 'video').map(t => t.id))
  const others = e.project.clips.filter(c => c.id !== clip.id && eligible.has(c.trackId))
  function batch() {
    e.change({...e.project, clips:e.project.clips.map(c => eligible.has(c.trackId) ? {...c,grade} : c)})
    e.notify('已同步滤镜到另外 ' + others.length + ' 个片段，可撤销')
  }
  return <section className="group look-controls" ref={panel}>
    {grade && gradeName && <div className="grade-control">
      <header>
        <WandSparkles className="look-type" size={14}/>
        <h3 className={grade.disabled ? 'fx-off' : ''}>{gradeName}</h3>
        {!!others.length && <IconButton label={'同步滤镜到另外 ' + others.length + ' 个未锁定画面'} onClick={batch}><Layers /></IconButton>}
        <LayerActions name={gradeName} layer={grade} toggle={() => e.edit({grade:{...grade, disabled:!grade.disabled}})}
          remove={() => e.edit({grade:undefined})}/>
      </header>
      <Slider label="滤镜强度" min={0} max={100} unit="%" value={Math.round(grade.strength*100)}
        change={v => e.edit({grade:{...grade,strength:v/100}},'grade-strength')}/>
    </div>}
    {!!effects.length && <>
      <header className="stack-caption"><Sparkles className="look-type" size={14}/><h3>特效 · {effects.length}</h3><small>从上到下依次生效</small></header>
      {effects.map((fx,i) => {
        const look = effectIndex.get(fx.id)
        const reveal = fx.id.startsWith('rev-')
        const name = look ? (reveal ? look.category + ' · ' : '') + look.name : '未知特效'
        const update = (patch: Partial<ClipEffect>, key?:string) =>
          e.edit({effects:effects.map(f => f.id === fx.id ? {...fx,...patch} : f)}, key && fx.id + key)
        const expanded = open === fx.id
        const loop = look?.animated && !reveal && !['op-push','op-pull','op-pan'].includes(fx.id)
        return <div key={fx.id} className="fx-row">
          <div className="fx-head">
            <button aria-expanded={expanded} className={fx.disabled ? 'fx-off' : ''} onClick={() => setOpen(expanded ? undefined : fx.id)}>
              <ChevronRight size={13}/><span>{name}</span>
            </button>
            {effects.length > 1 && <>
              <IconButton label={'上移 ' + name} disabled={!i} onClick={() => move(i,-1)}><ArrowUp /></IconButton>
              <IconButton label={'下移 ' + name} disabled={i === effects.length-1} onClick={() => move(i,1)}><ArrowDown /></IconButton>
            </>}
            <LayerActions name={name} layer={fx} toggle={() => update({disabled:!fx.disabled})}
              remove={() => e.edit({effects:effects.filter(layer => layer.id !== fx.id)})}/>
          </div>
          {expanded && <div className="fx-body">
            <Slider label="强度" ariaLabel={name+'强度'} min={0} max={100} value={Math.round(fx.strength * 100)} unit="%"
              change={v => update({strength:v/100},'strength')}/>
            {loop && <Slider label="速度" ariaLabel={name+'速度'} min={.25} max={4} step={.05} unit="×" value={fx.speed}
              change={speed => update({speed},'speed')}/>}
            <WindowControls {...{name, e, fx, clip}} change={update}/>
            {!reveal && <AreaControls {...{name,fx}} change={update}/>}
          </div>}
        </div>
      })}
    </>}
  </section>
}
