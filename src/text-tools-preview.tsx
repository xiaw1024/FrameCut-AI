import { memo, useEffect, useRef, useState } from 'react'
import { Play, Plus, Trash2 } from 'lucide-react'
import { drawTextTemplate } from './typography'
import { textAnimations, type TextTemplate } from './typography-types'
import { IconButton } from './ui'

export const TextSample = memo(function TextSample({item, play = false, replay = 0}: {
  item: TextTemplate; play?: boolean; replay?: number
}) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const canvas = ref.current!, ctx = canvas.getContext('2d')!
    const style = item.style.typography
    const motion = textAnimations.find(m => m.id === style.animation)
    const animate = (replay || (play && !matchMedia('(prefers-reduced-motion: reduce)').matches)) && motion && motion.id !== 'none'
    let next = 0, last = 0, start = 0
    function draw(now: number) {
      if (!start) start = now
      if (!last || now-last >= 1000/30-1) {
        const cycle = (style.animationDuration ?? 1.2) + (motion?.loop ? 0 : .48)
        const seconds = (now-start)/1000
        const finished = replay && seconds >= cycle
        ctx.clearRect(0,0,canvas.width,canvas.height)
        drawTextTemplate(ctx,item,animate && !finished ? seconds % cycle : undefined)
        if (!animate || finished) return
        last = now
      }
      next = requestAnimationFrame(draw)
    }
    const observer = new IntersectionObserver(([entry]) => {
      cancelAnimationFrame(next)
      if (entry.isIntersecting) next = requestAnimationFrame(draw)
    })
    observer.observe(canvas)
    return () => { observer.disconnect(); cancelAnimationFrame(next) }
  }, [item,play,replay])
  return <canvas ref={ref} width={320} height={138} aria-hidden="true"/>
})

export const TemplateTile = memo(function TemplateTile({item, apply, chosen, use, remove}: {
  item: TextTemplate; apply: boolean; chosen: boolean
  use: (item:TextTemplate, add:boolean) => void; remove: (item:TextTemplate) => void
}) {
  const [play,setPlay] = useState(false)
  const motion = item.style.typography.animation
  const animated = !!motion && motion !== 'none'
  const label = (apply ? '应用文字样式 ' : '新建文字 ')+item.name
  return <article className="text-tile">
    <button type="button" className="text-template" aria-label={label} data-tip={label}
      aria-pressed={chosen} onClick={() => use(item,!apply)}
      onPointerEnter={ev => ev.pointerType === 'mouse' && setPlay(true)}
      onPointerLeave={() => setPlay(false)} onFocus={ev => ev.currentTarget.matches(':focus-visible') && setPlay(true)}
      onBlur={() => setPlay(false)}>
      <span className="text-sample"><TextSample item={item} play={play && animated}/></span>
      <span className="text-tile-label">{animated && <Play size={10} fill="currentColor"/>}
        <span>{item.name}</span>
      </span>
    </button>
    {apply && <IconButton className="text-tile-plus" label={'新建文字 '+item.name} onClick={() => use(item,true)}><Plus/></IconButton>}
    {item.category === '我的' && <IconButton className="text-tile-trash" label={'删除样式 '+item.name} onClick={() => remove(item)}><Trash2/></IconButton>}
  </article>
})
