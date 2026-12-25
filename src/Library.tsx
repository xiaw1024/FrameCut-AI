import { useRef, useState, type DragEvent } from 'react'
import {
  ArrowDownAZ, ArrowDownToLine, ArrowUpDown, ChevronsRightLeft, Captions, Check, FileUp,
  Folder, AudioLines, Funnel, Image as ImageIcon, PlayCircle, LayoutGrid, List, Music2, Plus,
  Search, Settings, Sparkles, Trash2, Type, Upload, Video, WandSparkles, X, PictureInPicture2,
} from 'lucide-react'
import { formatTime, type Asset, type AssetKind } from './model'
import { examples, sceneUrl } from './examples'
import { TransitionLibrary } from './TransitionPanel'
import { TextLibrary } from './TextTools'
import { Looks, currentVisual } from './Looks'
import { Preferences } from './PreferencesPanel'
import { IconButton } from './ui'
import { download, errorText, type Editor } from './useEditor'
import { captionStyle, exportSrt, importSrt } from './subtitles'
import { SpeechCaptions } from './SpeechCaptions'
import { CaptionProofreadDialog } from './CaptionProofread'

const tools = [
  ['media','素材库',Folder,'素材'],['audio','音频',AudioLines,'音频'],['text','文字',Type,'文字'],['captions','字幕',Captions,'字幕'],
  ['filters','滤镜',WandSparkles,'滤镜'],['effects','特效',Sparkles,'特效'],['transitions','转场',ChevronsRightLeft,'转场'],['settings','偏好设置',Settings,'设置'],
] as const
const types = { all: '全部素材', video: '视频', image: '图片', audio: '音频' }
const kindIcons = { video: Video, image: ImageIcon, audio: Music2 }

function AssetItem({ asset, editor: e }: { asset: Asset; editor: Editor }) {
  const KindIcon = kindIcons[asset.kind]
  const used = e.project.clips.some(c => c.assetId === asset.id)
  function drag(ev: DragEvent) {
    ev.dataTransfer.setData('application/x-editor-asset', asset.id)
    ev.dataTransfer.effectAllowed = 'copy'
  }
  const add = () => e.addAsset(asset.id)
  return <article draggable onDragStart={drag} className="asset" onDoubleClick={add}>
    <button type="button" className="asset-card" aria-label={asset.name + '，双击添加到时间轴'}
      aria-pressed={e.source?.id === asset.id}
      onClick={ev => { if (ev.detail === 0) add(); else if(ev.detail===1) e.inspectSource(asset.id) }}>
      <div className="thumbnail">
        {asset.thumbnail ? <img src={asset.thumbnail} width={160} height={90} alt="" draggable={false} /> : <Music2 size={22} />}
        {used && <span className="in-use"><Check size={10} />已用</span>}
        {asset.kind !== 'image' && <time>{formatTime(asset.duration).slice(asset.duration >= 3600 ? 0 : 3)}</time>}
      </div>
      <span className="filename" data-tip={asset.name + (asset.width ? ' · ' + asset.width + ' × ' + asset.height : '')}><KindIcon size={12}/><span>{asset.name}</span></span>
    </button>
    <div className="asset-tools" onDoubleClick={ev => ev.stopPropagation()}>
      <IconButton label="移除素材" onClick={() => e.removeAsset(asset.id)}><Trash2 /></IconButton>
      <IconButton label="预览素材" onClick={() => { if (e.playing) e.togglePlayback(); e.setPreview(asset) }}><Search /></IconButton>
      {asset.kind!=='audio' && <IconButton label="添加为画中画" onClick={()=>e.overlay(asset)}><PictureInPicture2/></IconButton>}
      <IconButton label="添加到时间轴" onClick={add}><Plus /></IconButton>
    </div>
  </article>
}

function MediaPanel({ editor: e }: { editor: Editor }) {
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<'all' | AssetKind>('all')
  const [list, setList] = useState(false)
  const [sort, setSort] = useState('recent')
  const library = e.tab === 'audio' ? e.assets.filter(a => a.kind === 'audio') : e.assets
  const files = library.filter(a => (filter === 'all' || a.kind === filter) && a.name.toLowerCase().includes(query.trim().toLowerCase()))
  if (sort === 'recent') files.reverse()
  if (sort === 'name') files.sort((a,b) => a.name.localeCompare(b.name,'zh-CN'))
  if (sort === 'duration') files.sort((a,b) => b.duration - a.duration)
  const pick = () => e.filePicker.current?.click()
  const hiddenSource = e.project.tracks.some(t=>t.id===e.clip?.trackId && t.hidden)
  return <>
    <header className="library-bar">
      <h2>{e.tab==='audio'?'音频':'素材库'}</h2>
      <button className="btn import" onClick={pick}><Plus size={16} />导入</button>
    </header>
    {library.length>0 && <div className="search-tools">
      <search className="search"><Search size={13} />
        <input type="search" aria-label="搜索素材" placeholder="搜索素材" value={query} onChange={ev => setQuery(ev.target.value)} />
      </search>
      <label className={'icon choose' + (filter !== 'all' ? ' enabled' : '')} data-tip="筛选素材"><Funnel />
        <select aria-label="筛选素材" value={filter} onChange={ev => setFilter(ev.target.value as typeof filter)}>
          {Object.entries(types).map(([v, name]) => <option key={v} value={v}>{name}</option>)}
        </select>
      </label>
      <IconButton label={list ? '网格视图' : '列表视图'} onClick={() => setList(!list)}>{list ? <LayoutGrid /> : <List />}</IconButton>
      <label className="icon choose" data-tip="素材排序">{sort === 'name' ? <ArrowDownAZ /> : <ArrowUpDown />}
        <select aria-label="素材排序" value={sort} onChange={ev => setSort(ev.target.value)}>
          <option value="recent">最新导入</option><option value="first">最早导入</option><option value="name">按名称</option><option value="duration">按时长</option>
        </select>
      </label>
    </div>}
    <div className="media-scroll">
      {!library.length ? <>
        <button className="upload" onClick={pick}>
          <Upload size={22} />
          <strong>{e.tab==='audio'?'导入音频':'点击或拖拽文件到这里'}</strong>
          <span>{e.tab==='audio'?'支持 MP3、WAV、M4A 等格式':'支持视频、图片和音频'}</span>
        </button>
        {e.tab==='audio'?<div className="extract-card">
          <h3>从视频中提取音频</h3>
          <p className="subtle">{hiddenSource?'请先显示轨道，再处理音频。':'选中时间轴上的视频，将原声变成独立片段。'}</p>
          <button className="btn wide" disabled={e.clip?.kind!=='video'||e.clip.audioDetached||e.locked||hiddenSource} onClick={()=>e.action('extractAudio')}><AudioLines/>分离音频</button>
        </div>:<Examples editor={e}/>}
      </> : <>
        {filter !== 'all' && <button className="chip" onClick={() => setFilter('all')}>{types[filter]} <X size={12} /></button>}
        {!files.length ? <p className="subtle">没有匹配的素材</p> :
          <div className={list ? 'assets list' : 'assets'}>{files.map(a => <AssetItem key={a.id} asset={a} editor={e} />)}</div>}
        <button className="drop-more" onClick={pick}><Plus size={14} />导入更多素材</button>
        {e.tab==='media'&&<details className="sample-disclosure"><summary>更多示例素材</summary><Examples editor={e}/></details>}
      </>}
    </div>
  </>
}

function CaptionPanel({editor: e}: {editor: Editor}) {
  const picker = useRef<HTMLInputElement>(null)
  const p = e.project
  const [includeTitles,setIncludeTitles] = useState(false)
  const [proofreading,setProofreading] = useState(false)
  const [find,setFind] = useState('')
  const [replacement,setReplacement] = useState('')
  const marked = p.clips.some(c=>c.kind==='text' && c.isCaption)
  const only = marked && !includeTitles
  const rows = p.clips.filter(c=>c.kind==='text' && (!only || c.isCaption) && c.text.includes(find)).sort((a,b)=>a.start-b.start)
  const targets = new Set(rows.filter(c=>!p.tracks.find(t=>t.id===c.trackId)?.locked).map(c=>c.id))
  function replace() {
    if (!find || !targets.size) return
    const clips = p.clips.map(c=>{
      if (!targets.has(c.id)) return c
      const text = c.text.replaceAll(find,()=>replacement)
      return {...c,text,name:text.slice(0,32)||'文字'}
    })
    if (clips.some(c=>targets.has(c.id) && c.text.length>4000)) return e.notify('部分替换结果超过 4000 字，请缩短替换内容')
    e.change({...p,clips})
    e.notify('已替换 '+targets.size+' 条文字，可撤销')
    setFind('')
    setReplacement('')
  }
  async function load(file: File) {
    try {
      const revision = e.currentRevision()
      const text = await file.text()
      const count = e.appendCaptions(revision, project => importSrt(project, text))
      e.notify('已添加 ' + count + ' 条字幕')
    } catch (err) { e.notify(errorText(err)) }
  }
  function save() {
    const srt = exportSrt(p,only)
    if (!srt) return e.notify('时间轴上没有可导出的文字')
    download(new Blob(['\uFEFF',srt], { type:'text/plain' }), p.name + '.srt')
  }
  return <>
    <SpeechCaptions editor={e}/>
    <button className="btn wide caption-proofread-btn" disabled={!p.clips.some(c=>c.kind==='text')} onClick={() => setProofreading(true)}><Sparkles />检查与校对字幕</button>
    {proofreading && <CaptionProofreadDialog editor={e} includeTitles={includeTitles} close={() => setProofreading(false)}/>}
    <button className="btn wide" onClick={() => e.addText({ ...captionStyle(p), text:'输入字幕', name:'输入字幕' })}><Plus />添加字幕</button>
    <button className="btn wide" onClick={() => picker.current?.click()}><FileUp />导入 SRT 字幕</button>
    <input type="file" hidden accept=".srt" ref={picker} onChange={ev => { if (ev.target.files?.[0]) void load(ev.target.files[0]); ev.target.value='' }} />
    <button className="btn wide" onClick={save}><ArrowDownToLine />导出 SRT 字幕</button>
    {marked && <label className="row">包含标题和其他文字<input type="checkbox" checked={includeTitles}
      onChange={ev=>setIncludeTitles(ev.target.checked)}/></label>}
    <p className="subtle">{only?'仅导出可见的字幕，忽略标题、角标和其他文字。':'导出所有可见的文字。'}选中一条字幕后可在文字库中更换样式。</p>
    {p.clips.some(c=>c.kind==='text') && <div className="caption-search">
      <search className="search"><Search size={14}/><input type="search" aria-label="查找字幕" placeholder="查找字幕" value={find} onChange={ev=>setFind(ev.target.value)}/></search>
      {find && <>
        <label className="search"><input aria-label="替换为" placeholder="替换为（留空即删除）" value={replacement} onChange={ev=>setReplacement(ev.target.value)}/></label>
        <button className="btn" disabled={!targets.size || find===replacement} onClick={replace}>替换 {targets.size} 条未锁定文字</button>
      </>}
    </div>}
    <div className="captions">{rows.map(c =>
      <button key={c.id} className="caption" aria-pressed={e.selected === c.id} onClick={() => { e.select(c.id); e.seek(c.start) }}>
        <time>{formatTime(c.start)}</time><span>{c.text}</span>
      </button>)}</div>
  </>
}
function Examples({editor:e}:{editor:Editor}) {
  return <section className="samples">
    <header><h3>示例素材</h3><button onClick={e.loadExample}><PlayCircle size={14}/>打开示例工程</button></header>
    <div className="sample-grid">{examples.map(item=>
      <button key={item.file} className="sample" draggable aria-label={'添加示例素材 '+item.name}
        data-tip="点击添加到时间轴，或拖到指定位置"
        onDragStart={ev=>{ev.dataTransfer.setData('application/x-editor-asset','example:'+item.file);ev.dataTransfer.effectAllowed='copy'}}
        onClick={()=>void e.addExample(item.file)}>
        <span><img src={sceneUrl(item.file)} width={224} height={126} alt="" draggable={false}/><i><Plus size={14}/></i></span>
        <small><ImageIcon size={12}/>{item.name}</small>
      </button>)}</div>
    <button className="btn wide picture-example" onClick={e.loadPictureExample}><PictureInPicture2/>画中画与关键帧示例</button>
  </section>
}

export default function Library({ editor: e }: {editor: Editor}) {
  const title = tools.find(t => t[0] === e.tab)![1]
  return <section className="panel library" aria-label="素材与工具">
    <nav aria-label="编辑工具">{tools.map(([key, name, Icon, short]) =>
      <IconButton key={key} label={name} aria-pressed={e.tab===key} onClick={() => {
        if (key === 'transitions') return e.focusJoin()
        if (!e.clip && (key === 'filters' || key === 'effects')) {
          const current = currentVisual(e)
          if (current) e.select(current.id)
        }
        e.setTab(key)
      }}><Icon /><span>{short}</span></IconButton>)}
    </nav>
    <div className="shelf">
      {(e.tab === 'media'||e.tab==='audio') ? <MediaPanel editor={e} key={e.tab}/> :
        e.tab === 'text' ? <TextLibrary editor={e}/> :
        e.tab === 'transitions' ? <TransitionLibrary editor={e}/> :
        e.tab === 'filters' || e.tab === 'effects' ? <Looks editor={e} key={e.tab} /> : <>
        <header className="library-bar"><h2>{title}</h2></header>
        <div className="shelf-content" key={e.tab}>
          {e.tab === 'captions' ? <CaptionPanel editor={e}/> :
            <Preferences editor={e} />}
        </div>
      </>}
    </div>
  </section>
}
