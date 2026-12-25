import {useEffect,useRef} from 'react'
import {ArrowDownLeft,AudioLines,BookOpen,Check,ChevronDown,ClipboardCheck,NotebookPen,Palette,Scissors,Type,X,type LucideIcon} from 'lucide-react'
import {skills} from './ai-skills'
import './skills.css'

const icons:Record<string,LucideIcon>={
 'framecut-text':Type,'framecut-cut':Scissors,'framecut-look':Palette,'framecut-audio':AudioLines,'framecut-story':NotebookPen,'framecut-review':ClipboardCheck,
}
type Props={
 mode:string;offline:boolean;hasDraft:boolean
 choose:(mode:string,example?:string)=>void;close:()=>void;connect:()=>void
}
export function SkillLibrary({mode,offline,hasDraft,choose,close,connect}:Props){
 const back=useRef<HTMLButtonElement>(null)
 useEffect(()=>{back.current?.focus({preventScroll:true})},[])
 return <section className="ai-body ai-skills" aria-label="剪辑技能库" onKeyDown={ev=>{
  if(ev.key==='Escape'){ev.stopPropagation();ev.preventDefault();close()}
 }}>
  <div className="ai-row">
   <h3><BookOpen size={16}/>剪辑技能 <small>Skills</small></h3>
   <button ref={back} className="ai-icon" aria-label="返回对话" onClick={close}><X/></button>
  </div>
  <div className="ai-segments" role="group" aria-label="技能模式">
   <button aria-pressed={mode==='auto'} onClick={()=>choose('auto')}>自动选择</button>
   <button aria-pressed={mode==='off'} onClick={()=>choose('off')}>不使用技能</button>
  </div>
  {offline?<div className="ai-row ai-skill-hint"><small>本机规则不调用技能，连接模型后即可使用。</small>
   <button className="ai-link" onClick={connect}>去连接</button></div>:
   <small>自动模式由模型按需组合技能。也可以为当前对话指定一项，新对话将恢复自动选择。</small>}
  <div className="ai-skill-list">
   {skills.map(s=>{
    const Icon=icons[s.id]??BookOpen,active=mode===s.id
    return <div className="ai-skill-card" key={s.id} data-active={active}>
     <button className="ai-skill-pick" aria-label={'选择'+s.title} aria-pressed={active} onClick={()=>choose(s.id)}>
      <span className="ai-skill-icon"><Icon size={17}/></span>
      <span><strong>{s.title}</strong><small>{s.description.replace(/^在帧序中/,'')}</small></span>
      {active?<Check size={15}/>:<ArrowDownLeft size={15}/>}
     </button>
     <details>
      <summary><ChevronDown size={12}/>查看方法与示例</summary>
      <p>{s.advice}</p>
      <div className="ai-skill-example">{s.example}</div>
      <div className="ai-row">
       {hasDraft?<small>保留输入框中的草稿</small>:<button className="ai-link" onClick={()=>choose(s.id,s.example)}>填入示例</button>}
       <button className="btn" onClick={()=>choose(s.id)}>使用此技能</button>
      </div>
     </details>
    </div>
   })}
  </div>
  <small>技能提供剪辑方法，不改变文稿授权或应用权限。示例只填入输入框，发送后才会调用模型。</small>
 </section>
}
