import { useEffect, useId, useRef, type ButtonHTMLAttributes, type ReactNode } from 'react'
import { X } from 'lucide-react'
import { reflowText } from './typography-types'
import type { Project } from './model'

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & { label: string }
export function IconButton({ label, className = '', children, ...props }: ButtonProps) {
  return <button type="button" className={'icon ' + className} aria-label={label} data-tip={label} {...props}>{children}</button>
}

export function Dialog({ title, children, close, busy = false }: {
  title: string; children: ReactNode; close: () => void; busy?: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const id = useId()
  useEffect(() => {
    const node = ref.current!
    node.showModal()
    return () => node.close()
  }, [])
  return <dialog ref={ref} aria-labelledby={id}
    onCancel={event => {
      // Clear modal state on Escape itself. The native close event can
      // arrive a frame later, after the next editor shortcut.
      event.preventDefault()
      if (!busy) { event.currentTarget.close(); close() }
    }} onClose={close}>
    <header className="modal-title"><h1 id={id}>{title}</h1>
      <IconButton label="关闭" onClick={() => ref.current?.close()} disabled={busy}><X /></IconButton>
    </header>
    <div className="modal-body">{children}</div>
  </dialog>
}

export const ratios = [
  [1920, 1080, '16:9', '横屏'], [1080, 1920, '9:16', '竖屏'], [1080, 1080, '1:1', '方形'],
  [1440, 1080, '4:3', '横屏'], [1080, 1440, '3:4', '竖屏'], [2520, 1080, '21:9', '宽屏'],
] as const
export function Ratios({ project, change }: {project: Project; change: (p: Project) => void}) {
  return <div className="ratio-grid">{ratios.map(([w,h,label,desc]) =>
    <button type="button" key={label} aria-pressed={project.width === w && project.height === h} onClick={() => change({
      ...project, width: w, height: h, clips: project.clips.map(c => c.kind === 'text' ?
        { ...c, ...reflowText({...c,typography:c.typography ?? {}},project,{width:w,height:h}) } : c),
    })}>
      <span><i style={{aspectRatio:w/h, width:24 * Math.min(1, w/h)}} /></span>{label}<small>{desc}</small>
    </button>)}</div>
}

export function SaveColor({label, value, change}: {label:string;value:string;change:(v:string)=>void}) {
  return <label className="row">{label}<span className="swatch">{value.toUpperCase()}
    <input type="color" value={value} onChange={e => change(e.target.value)} /></span></label>
}
