import { FlipHorizontal2, LockKeyhole, RotateCcw, RotateCw, Sparkles, X } from 'lucide-react'
import { type ReactNode } from 'react'
import { useAiSession } from './ai-session'
import { colorDefaults, transformDefaults } from './editor'
import { formatTime } from './model'
import { TextControls } from './TextTools'
import { MotionControls } from './MotionControls'
import { AudioEnhance } from './AudioEnhance'
import { CutoutControls } from './CutoutControls'
import { pose, localFrame } from './keyframes'
import { TransitionInspector } from './TransitionPanel'
import { LookControls } from './LookControls'
import { Slider, Value } from './Numeric'
import { ProjectDetails } from './ProjectDetails'
import { SourceDetails } from './PreferencesPanel'
import { IconButton } from './ui'
import type { Editor } from './useEditor'

function Group({label, reset, children}: {label:string;reset?:()=>void;children:ReactNode}) {
  return <section className="group">
    <header><h3>{label}</h3>{reset && <IconButton label={'重置' + label} onClick={reset}><RotateCcw /></IconButton>}</header>
    {children}
  </section>
}
const labels = { text:'文字', audio:'音频', image:'图片', video:'视频' }

export default function Inspector({ editor: e }: {editor:Editor}) {
  const ai = useAiSession()
  const { clip:original, project:p, edit } = e
  if (e.join) return <TransitionInspector editor={e} pair={e.join}/>
  if (e.source) return <SourceDetails editor={e}/>
  if (!original) return <ProjectDetails editor={e}/>
  const c=pose(original,localFrame(original,e.time,p.fps))
  const hasSound = c.kind === 'audio' || c.kind === 'video'
  const a = e.assets.find(a => a.id === c.assetId)
  const maxDuration = a && hasSound ? (a.duration - c.offset) / c.speed : 3600
  const transformPanel = c.kind !== 'audio' && <Group label="变换" reset={() => edit(transformDefaults)}>
          <Slider label="缩放" min={1} max={500} value={c.scale * 100} unit="%" change={n => edit({scale:n / 100}, 'scale')} />
          {a && c.kind!=='text' && <div className="row fill-row">画面适配<div className="button-set">
            <button className="btn" onClick={()=>edit({scale:1,x:0,y:0})}>适应</button>
            <button className="btn" onClick={()=>edit({scale:Math.max(p.width/a.width,p.height/a.height)/Math.min(p.width/a.width,p.height/a.height),x:0,y:0})}>填满</button>
          </div></div>}
          <div className="row position-row">位置
            <div>X<Value label="水平位置" min={-p.width} max={p.width} value={Math.round(c.x*p.width)} change={x => edit({x:x/p.width})} />
              Y<Value label="垂直位置" min={-p.height} max={p.height} value={Math.round(c.y*p.height)} change={y => edit({y:y/p.height})} /></div>
          </div>
          <div className="row">旋转<div className="button-set">
            <IconButton label="水平翻转" aria-pressed={c.flip} onClick={() => edit({flip: !c.flip})}><FlipHorizontal2 /></IconButton>
            <IconButton label="顺时针旋转 90°" onClick={() => edit({rotation:(c.rotation + 90) % 360})}><RotateCw /></IconButton>
            <Value label="旋转" min={-360} max={360} value={c.rotation} unit="°" change={rotation => edit({rotation})} />
          </div></div>
          <Slider label="不透明度" min={0} max={100} value={c.opacity * 100} unit="%" change={n => edit({opacity:n/100},'opacity')} />
        </Group>
  return <aside aria-label="片段属性" className="panel inspector">
    <header className="inspector-bar">
      <h2>{labels[c.kind]}属性</h2><span>{c.name}</span>
      <IconButton label={'AI 处理此'+(c.kind==='text'?(c.isCaption?'字幕':'文字'):'片段')} disabled={!!e.locked}
        onClick={() => ai.openAssistant({ tab: 'chat', clipId: original.id, lockSelection: true })}><Sparkles /></IconButton>
      <IconButton label="取消选择" onClick={() => e.select(null)}><X /></IconButton>
    </header>
    <div className="inspect-scroll" key={c.id}>
      {e.locked && <div className="lock-note"><LockKeyhole size={14}/>轨道已锁定</div>}
      <fieldset disabled={e.locked} key={c.id}>
        {c.kind!=='audio' && <MotionControls editor={e} clip={original} cutout={<CutoutControls editor={e}/>}/>}
        {!!c.keyframes?.length && transformPanel}
        {(c.grade || !!c.effects?.length) && <LookControls editor={e} clip={c}/> }
        {c.kind === 'text' && <TextControls editor={e} clip={c}/>}
        <Group label="片段">
          <div className="row">开始时间<time>{formatTime(c.start, p.fps)}</time></div>
          <div className="row">时长<Value label="时长" min={1/p.fps} max={maxDuration} step={.1} unit="秒" value={c.duration} change={n => e.length(n)} /></div>
          {hasSound && <label className="row">变速<select value={c.speed} onChange={event => {
            const speed = +event.target.value
            e.length(c.duration * c.speed / speed, speed)
          }}>{[.25,.5,.75,1,1.25,1.5,2,3,4].map(n => <option key={n} value={n}>{n} ×</option>)}</select></label>}
          {hasSound && !c.audioDetached && a?.hasAudio !== false && <Slider label="音量" min={0} max={100} value={c.volume*100} unit="%" change={n => edit({volume:n/100},'volume')} />}
          {hasSound && <AudioEnhance editor={e}/>}
          {c.kind==='video' && a?.hasAudio !== false && <div className="audio-split-row">{c.audioDetached?
            <button className="btn" onClick={()=>edit({audioDetached:false,volume:1})}>恢复视频原声</button>:
            <button className="btn" disabled={p.tracks.find(t=>t.id===c.trackId)?.hidden}
              onClick={()=>e.action('extractAudio')}>分离音频</button>}</div>}
        </Group>
        {!c.keyframes?.length && transformPanel}
        {c.kind !== 'text' && c.kind !== 'audio' && <Group label="调整" reset={() => edit(colorDefaults)}>
          {([['brightness','亮度'],['contrast','对比度'],['saturation','饱和度']] as const).map(([key, label]) =>
            <Slider key={key} label={label} min={0} max={200} value={c[key]*100} unit="%" change={n => edit({[key]:n/100}, key)} />)}
        </Group>}
        <Group label="淡入淡出" reset={() => edit({fadeIn:0,fadeOut:0})}>
          {([['fadeIn','淡入'],['fadeOut','淡出']] as const).map(([key,label]) =>
            <Slider key={key} label={label} min={0} max={c.duration} step={.05} value={c[key]} unit="秒" change={n => edit({[key]:n},key)} />)}
        </Group>
      </fieldset>
    </div>
  </aside>
}
