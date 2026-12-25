import type {Draft} from './model.ts'
import {addSpeechTrack,type Cue} from './speech-timing.ts'
import type {SpeechSource} from './speech-recognition.ts'

type SpeechPlan={answer:string;draft?:Draft;details?:string[]}

// The worker runs against local, trimmed media. Never return its partial words
// to the chat or write a transcript index before the proposal is accepted.
export async function runSpeech(draft:Draft,signal:AbortSignal,progress:(s:string)=>void):Promise<SpeechPlan>{
 signal.throwIfAborted()
 const {project}=draft
 const assets=new Map(draft.assets.map(a=>[a.id,a]))
 const audible=new Set(project.tracks.filter(t=>!t.hidden&&!t.muted).map(t=>t.id))
 const sources:SpeechSource[]=[]
 for(const clip of project.clips){
  if((clip.kind!=='video'&&clip.kind!=='audio')||clip.audioDetached||clip.volume<=0||!audible.has(clip.trackId))continue
  const asset=clip.assetId&&assets.get(clip.assetId)
  if(asset&&asset.hasAudio!==false)sources.push({asset,clip})
 }
 if(!sources.length)return {answer:'时间线上没有可听的音视频片段。请添加一段带人声的视频或音频，检查音量、轨道静音和可见状态。'}
 sources.sort((a,b)=>a.clip.start-b.clip.start)
 progress('正在加载本机普通话识别模型，首次使用需从本站读取约 45 MB')
 const {recognizeSpeech}=await import('./speech-recognition.ts')
 signal.throwIfAborted()
 let last='',cues:Cue[]
 try{
  cues=await recognizeSpeech(sources,project.fps,16,signal,({index,fraction})=>{
   const message='本机识别普通话 · 片段 '+(index+1)+' / '+sources.length+' · '+Math.floor(fraction*100)+'%'
   if(!signal.aborted&&message!==last){progress(message);last=message}
  })
 }catch(error){
  signal.throwIfAborted()
  const msg=error instanceof Error?error.message:''
  return {answer:/^(本地识别模型未能加载|语音识别中断|浏览器不支持此音轨)/.test(msg)?msg:
   '本机无法识别这段音频。请尝试新版 Chrome，或换用 WAV 音频。原工程未改动。'}
 }
 signal.throwIfAborted()
 if(!cues.length)return {answer:'没有识别到普通话，请检查所用片段中是否有清晰的人声。没有新增字幕。'}

 // Keep overlapping speech on different lanes, and never overwrite an
 // existing caption when users rerun speech recognition.
 const existing=project.clips.filter(c=>c.isCaption)
 const key=(start:number,end:number,text:string)=>[Math.round(start*project.fps),Math.round(end*project.fps),text].join(':')
 const known=new Set(existing.map(c=>key(c.start,c.start+c.duration,c.text)))
 const lanes:Cue[][]=[]
 for(const cue of cues.sort((a,b)=>a.start-b.start)){
  const id=key(cue.start,cue.end,cue.text)
  if(known.has(id))continue
  known.add(id)
  const lane=lanes.find(items=>items.at(-1)!.end<=cue.start+1e-7)
  if(lane)lane.push(cue)
  else lanes.push([cue])
 }
 if(!lanes.length)return {answer:'这些字幕在时间线上已存在，本次没有新增字幕。'}
 let next=project
 const visible=new Set(project.tracks.filter(t=>!t.hidden).map(t=>t.id))
 const reserve=existing.some(c=>visible.has(c.trackId))?1:0
 const step=Math.min(.15,.72/Math.max(1,lanes.length-1+reserve))
 for(const [index,lane] of lanes.entries()){
  const first=next.clips.length
  const updated=addSpeechTrack(next,lane)
  const dy=step*(index+reserve)
  next=dy?{...updated,clips:updated.clips.map((c,i)=>i<first?c:{...c,y:c.y-dy})}:updated
 }
 const count=next.clips.length-project.clips.length
 return {answer:'已在本机识别出 '+count+' 条新字幕。请回听人名、数字和重叠语音，核对断句。',draft:{...draft,project:next},
  details:['识别 '+sources.length+' 个可听片段，新增 '+lanes.length+' 条字幕轨，共 '+count+' 条字幕。已有字幕保留。',
   '按剪辑位置和倍速对齐时间码，识别过程中音视频与字幕文字均在浏览器中处理。']}
}
