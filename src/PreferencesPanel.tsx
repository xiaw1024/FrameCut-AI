import { Keyboard, PanelsTopLeft, Plus, Search, X, PictureInPicture2, MonitorCog } from 'lucide-react'
import { IconButton } from './ui'
import { bytes } from './Projects'
import { formatTime } from './model'
import type { Editor } from './useEditor'

export function Preferences({editor:e}:{editor:Editor}) {
  return <div className="preferences">
    <h3>剪辑偏好</h3>
    {([['imageSeconds','图片默认时长'],['textSeconds','文字默认时长']] as const).map(([key,name])=>
      <label className="row" key={key}>{name}
        <select value={e.preferences[key]} onChange={ev=>e.setPreferences({[key]:+ev.target.value})}>
          {[1,2,3,4,5,6,8,10,15,20,30,60].map(n=><option value={n} key={n}>{n} 秒</option>)}
        </select>
      </label>)}
    <label className="row">导入后追加到时间轴<input type="checkbox" checked={e.preferences.append}
      onChange={ev=>e.setPreferences({append:ev.target.checked})}/></label>
    <p className="subtle">仅影响之后添加的片段。直接拖动到时间轴时，以放置位置为准。</p>
    <h3>工作区</h3>
    <button className="btn wide" onClick={()=>e.openModal('device')}><MonitorCog/>设备与处理</button>
    <button className="btn wide" onClick={()=>{window.dispatchEvent(new Event('editor:reset-layout'));e.notify('已恢复默认面板布局')}}><PanelsTopLeft/>恢复默认布局</button>
    <button className="btn wide" onClick={()=>e.openModal('shortcuts')}><Keyboard/>快捷键</button>
    <p className="subtle">拖动面板分隔线可以调整大小，双击可恢复默认。布局和偏好会保留在此浏览器。</p>
  </div>
}

export function SourceDetails({editor:e}:{editor:Editor}) {
  const asset=e.source!
  const clips=e.project.clips.filter(c=>c.assetId===asset.id)
  return <aside className="panel inspector source-detail" aria-label="素材信息">
    <header className="inspector-bar"><h2>素材信息</h2>
      <IconButton label="关闭素材信息" onClick={()=>e.select(null)}><X/></IconButton>
    </header>
    <div className="inspect-scroll">
      <section className="group">
        <button className="source-image" onClick={()=>e.setPreview(asset)} aria-label="查看原始素材">
          {asset.thumbnail && <img width={300} height={169} src={asset.thumbnail} alt=""/>}
          <span><Search size={14}/>预览素材</span>
        </button>
        <h3>{asset.name}</h3>
        <div className="row">类型<span>{{image:'图片',audio:'音频',video:'视频'}[asset.kind]}</span></div>
        {asset.width>0 && <div className="row">分辨率<span>{asset.width} × {asset.height}</span></div>}
        {asset.kind!=='image' && <div className="row">素材时长<time>{formatTime(asset.duration,e.project.fps)}</time></div>}
        <div className="row">文件大小<span>{bytes(asset.file.size)}</span></div>
        <button className="btn primary wide" onClick={()=>e.addAsset(asset.id)}><Plus/>追加到时间轴</button>
        <button className="btn wide" onClick={()=>e.addAsset(asset.id,e.time)}>添加到播放头位置</button>
        {asset.kind!=='audio' && <button className="btn wide" onClick={()=>e.overlay(asset)}><PictureInPicture2/>添加为画中画</button>}
      </section>
      <section className="group">
        <h3>使用位置 · {clips.length}</h3>
        {clips.length===0 && <p className="subtle">此素材尚未添加到时间轴。</p>}
        {clips.sort((a,b)=>a.start-b.start).map((clip,i)=>
          <button key={clip.id} className="row source-cut" onClick={()=>{e.select(clip.id);e.seek(clip.start)}}>
            片段 {i+1}<time>{formatTime(clip.start,e.project.fps)}</time>
          </button>)}
      </section>
    </div>
  </aside>
}
