import { useEffect, useState } from 'react'
import { Check, Clapperboard, CopyPlus, Download, FolderOpen, Plus, Search, Trash2 } from 'lucide-react'
import { Dialog, IconButton, Ratios } from './ui'
import { blank } from './editor'
import { formatTime } from './model'
import { deleteProject, listProjects, type ProjectInfo } from './storage'
import { errorText, type Editor } from './useEditor'

export function bytes(n:number) {
  if (n < 1024) return n + ' B'
  if (n < 1024*1024) return Math.ceil(n/1024)+' KB'
  if (n < 1024**3) return (n/1024**2).toFixed(1)+' MB'
  return (n/1024**3).toFixed(2)+' GB'
}
export function Projects({editor:e}:{editor:Editor}) {
  const [query,setQuery]=useState('')
  const [items,setItems]=useState<ProjectInfo[]>([])
  const [removing,setRemoving]=useState<ProjectInfo>()
  const [error,setError]=useState('')
  const [usage,setUsage]=useState('')
  const close=()=>e.openModal(null)
  async function update() {
    try {
      setItems(await listProjects())
      const stats=await navigator.storage?.estimate()
      if (stats?.usage) setUsage('占用 ' + bytes(stats.usage))
    } catch(err) {setError(errorText(err))}
  }
  useEffect(()=>{if(!e.sessionOnly) void update()},[e.saveStatus,e.sessionOnly])
  async function remove(item:ProjectInfo) {
    try {
      await deleteProject(item.id,item.revision)
      await import('./interview-store').then(m=>m.forgetInterview(item.id)).catch(()=>{})
      setRemoving(undefined)
      await update()
    } catch(err) {setError(errorText(err))}
  }
  const visible=items.filter(item=>item.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()))
  return <Dialog title="项目管理" close={close}>
    <div className="project-hub">
      <section className="project-actions">
        <button className="btn primary" onClick={()=>e.openModal('create')}><Plus/>新建项目</button>
        <button className="btn" onClick={()=>e.projectPicker.current?.click()}><FolderOpen/>打开工程</button>
        {!e.sessionOnly && <button className="btn" onClick={e.copyProject}><CopyPlus/>另存副本</button>}
        <button className="btn" onClick={e.backup}><Download/>下载工程</button>
      </section>
      {e.sessionOnly?<p className="device-note issue">当前为临时编辑，请下载工程并确认文件已保存。浏览器不会告知下载结果，切换项目或离开页面时仍会提醒。请检查浏览器的站点存储权限。</p>:<>
      <div className="local-heading"><h2>本机项目 <small>{items.length}</small></h2>
        <search className="search"><Search size={14}/><input type="search" placeholder="搜索项目" aria-label="搜索项目" value={query} onChange={ev=>setQuery(ev.target.value)}/></search>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="project-list">
        {!visible.length && <p className="subtle">{query?'没有匹配的项目':'开始编辑后，草稿会自动保存在这里。'}</p>}
        {visible.map(item=>{
          const active=item.id===e.docId
          return <div className={'project-line'+(active?' active':'')} key={item.id}>
            <button className="project-item" aria-label={'打开项目 '+item.name} onClick={()=>active?close():e.switchProject(async()=>item.id)}>
              <span className="project-thumb">{item.cover?<img src={item.cover} width={80} height={45} alt=""/>:<Clapperboard size={21}/>}</span>
              <span className="project-name"><span>{item.name || '未命名项目'}</span>
                <small>{item.width} × {item.height}　·　{formatTime(item.duration)}　·　{item.count} 个素材</small>
              </span>
              {active?<span className="current-badge"><Check size={13}/>当前</span>:<time>{new Date(item.modified).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'})}</time>}
            </button>
            {!active && <IconButton label={'删除项目 '+item.name} onClick={()=>setRemoving(item)}><Trash2/></IconButton>}
            {removing?.id===item.id && <div className="project-delete">
              <span>确认删除「{item.name}」及其独占素材？此操作无法撤销。</span>
              <button className="btn" autoFocus onClick={()=>setRemoving(undefined)}>取消</button>
              <button className="btn danger" onClick={()=>remove(item)}>确认删除</button>
            </div>}
          </div>
        })}
      </div>
      <footer>项目仅保存在此浏览器，下载 .vedit 工程可跨设备剪辑。<span>{usage}</span></footer></>}
    </div>
  </Dialog>
}

export function CreateProject({editor:e}:{editor:Editor}) {
  const [p,set]=useState(()=>blank().project)
  return <Dialog title="新建项目" close={()=>e.openModal(null)}>
    <form onSubmit={ev=>{ev.preventDefault();e.createProject(p.name,p.width,p.height)}}>
      <label className="field">项目名称<input autoFocus onFocus={ev=>ev.target.select()} value={p.name}
        onChange={ev=>set({...p,name:ev.target.value})} maxLength={100} placeholder="未命名项目"/></label>
      <h3>画面比例</h3>
      <Ratios project={p} change={set}/>
      <p className="subtle">{e.sessionOnly?'本机草稿不可用，请先下载当前工程。':'当前项目将保留在本机项目列表中。'}</p>
      <div className="buttons">
        <button type="button" className="btn" onClick={()=>e.openModal(null)}>取消</button>
        <button type="submit" className="btn primary">创建项目</button>
      </div>
    </form>
  </Dialog>
}
