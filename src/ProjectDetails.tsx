import { ArrowRight, ChevronRight, Layers3 } from 'lucide-react'
import {formatTime} from './model'
import { bytes } from './Projects'
import { Ratios, SaveColor } from './ui'
import type {Editor} from './useEditor'

export function ProjectSettings({editor:e}:{editor:Editor}) {
  const p=e.project
  return <div className="project-settings">
    <label className="field">项目名称<input value={p.name} placeholder="未命名项目" maxLength={100} onChange={ev=>e.change({...p,name:ev.target.value},'name')}/></label>
    <h3>画面比例</h3>
    <Ratios project={p} change={e.change}/>
    <label className="row">帧率<select value={p.fps} onChange={ev=>e.change({...p,fps:+ev.target.value})}>
      {[24,25,30,50,60].map(n=><option key={n} value={n}>{n} fps</option>)}</select></label>
    <SaveColor label="画布背景" value={p.background} change={background=>e.change({...p,background},'bg')}/>
    <button className="btn wide" onClick={()=>e.openModal('projects')}>管理本机项目 <ArrowRight/></button>
  </div>
}
export function ProjectDetails({editor:e}:{editor:Editor}) {
  const p=e.project
  return <aside className="panel inspector" aria-label="项目属性">
    <header className="inspector-bar"><h2>项目属性</h2><span>{p.width} × {p.height}</span></header>
    <div className="inspect-scroll">
      <section className="group details-settings">
        <ProjectSettings editor={e}/>
      </section>
      <section className="group overview">
        <h3>项目概览</h3>
        <div className="row">总时长<time>{formatTime(e.duration,p.fps)}</time></div>
        <div className="row">素材<span>{e.assets.length} 个　·　{bytes(e.assets.reduce((n,a)=>n+a.file.size,0))}</span></div>
        <div className="row">时间轴<span>{p.tracks.length} 条轨道　·　{p.clips.length} 个片段</span></div>
      </section>
      <button className="manage-local" onClick={()=>e.openModal('projects')}><Layers3 size={15}/>本机项目<ChevronRight size={14}/></button>
    </div>
  </aside>
}
