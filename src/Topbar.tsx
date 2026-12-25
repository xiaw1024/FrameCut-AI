import { useRef, useState } from 'react'
import { ArrowUpFromLine, BadgeAlert, CheckCheck, ChevronDown, FolderOpen, HardDrive, Keyboard, LoaderCircle, Pencil, Redo2, RotateCcw, Undo2, X } from 'lucide-react'
import { IconButton } from './ui'
import type { ExportDraftSettings } from './ExportDialog'
import type {Editor} from './useEditor'
import { MonitorCheck, MonitorCog, Sparkles } from 'lucide-react'
import { useDeviceCheck } from './device-check'
import './processing.css'

export function Topbar({editor:e,assistant,toggle,paired,exportReturn,clearExportReturn}:{
  editor:Editor;assistant:boolean;toggle:()=>void;paired:boolean;
  exportReturn?:ExportDraftSettings|null;clearExportReturn?:()=>void
}) {
  const [editing,setEditing]=useState(false)
  const {items,ready}=useDeviceCheck()
  const issue=items.find(item=>item.status==='unsupported' && !['disk','memory'].includes(item.id))
  const original = useRef('')
  const name=e.project.name || '未命名项目'
  const failed=e.sessionOnly || /失败|冲突/.test(e.saveStatus)
  const openProjects=()=>e.openModal('projects')
  return <header className="topbar">
    <div className="brand">
      <img src={import.meta.env.BASE_URL+'icon.svg'} width={29} height={29} alt=""/>
      <h1>帧序</h1>
    </div>
    <span className="header-rule"/>
    <button className="project-hub-toggle" aria-label="项目管理" data-tip="项目管理" onClick={openProjects}>
      <FolderOpen size={16}/><span>项目</span><ChevronDown size={13}/>
    </button>
    <div className="title-group">
      {editing ? <input autoFocus aria-label="编辑项目名称" maxLength={100} defaultValue={name}
        onFocus={ev=>ev.target.select()} onKeyDown={ev=>{
          if (ev.nativeEvent.isComposing) return
          if (ev.key==='Escape') ev.currentTarget.value=original.current
          if (ev.key==='Escape'||ev.key==='Enter') ev.currentTarget.blur()
        }} onBlur={ev=>{
          const next=ev.target.value.trim()||'未命名项目'
          if(next!==name) e.change({...e.project,name:next})
          setEditing(false)
        }}/> :
        <button className="edit-name" aria-label="重命名项目" data-tip="重命名项目" onClick={()=>{original.current=name;setEditing(true)}}>
          <span>{name}</span><Pencil size={13}/>
        </button>}
      <button className={'save-state'+(failed?' failed':'')} data-tip={e.saveStatus+' · 管理项目'} onClick={openProjects}>
        {failed?<BadgeAlert size={15}/>:e.saveStatus==='保存中…'?<LoaderCircle size={14} className="rotate"/>:
          e.saveStatus.includes('自动')?<CheckCheck size={15}/>:<HardDrive size={15}/>}
        <span>{e.saveStatus}</span>
      </button>
    </div>
    <div className="header-actions">
      <button className="ai-launch" aria-label="AI 剪辑助手" aria-pressed={assistant} onClick={toggle} data-tip={paired?'MCP 已配对 · 打开助手':'剪辑助手 · 文稿与工作流'}>
        <Sparkles size={15}/><span>{paired?'MCP 已连接':'AI 助手'}</span>{paired&&<i/>}
      </button>
      <button className={'device-hub'+(issue?' attention':'')} aria-label="设备与处理" data-tip={issue?issue.name+' · '+issue.detail:'查看本机能力与处理方式'}
        onClick={()=>e.openModal('device')}>
        {issue?<MonitorCog/>:<MonitorCheck/>}<span>{!ready?'检测设备':issue?'设备受限':'本机优先'}</span>
      </button>
      <IconButton label="撤销 (Ctrl+Z)" disabled={!e.canUndo} onClick={()=>e.action('undo')}><Undo2/></IconButton>
      <IconButton label="重做 (Ctrl+Shift+Z)" disabled={!e.canRedo} onClick={()=>e.action('redo')}><Redo2/></IconButton>
      <span className="header-rule"/>
      <IconButton label="快捷键" onClick={()=>e.openModal('shortcuts')}><Keyboard/></IconButton>
      {exportReturn && <span className="hd-export-return">
        <button type="button" className="btn" data-tip={exportReturn.issueLabel ? '修完后返回导出 · ' + exportReturn.issueLabel : '恢复之前的导出参数并重新检查'}
          onClick={() => e.openModal('export')}><RotateCcw size={13}/>返回导出</button>
        {clearExportReturn && <IconButton label="忽略返回导出提示" onClick={clearExportReturn}><X size={13}/></IconButton>}
      </span>}
      <button className="btn primary hd-export" aria-label="导出视频 (Ctrl+E)" onClick={()=>e.openModal('export')}><ArrowUpFromLine/>导出</button>
    </div>
  </header>
}
