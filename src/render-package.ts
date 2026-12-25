import { createClip, newTrack } from './editor.ts'
import { durationOf, type Asset, type Clip, type Draft, type Project } from './model.ts'
import { visualBounds } from './junctions.ts'
import { packDraft } from './storage.ts'
import type { ExportRange } from './export-window.ts'

const suffixes = new Set('mp4 mov webm m4v mkv avi ogv wav mp3 m4a aac ogg opus flac oga png jpg jpeg webp gif svg avif bmp'.split(' '))
function alias(source:Asset,i:number):Asset {
  const ext=source.name.split('.').at(-1)?.toLowerCase()
  const id='a'+i, name=id+(ext && suffixes.has(ext)?'.'+ext:'')
  const type=source.file.type.startsWith(source.kind+'/') ? source.file.type : source.kind+'/unknown'
  // Keep the original bytes intact but do not forward the local name, date,
  // URL, poster, peak cache or any other library records.
  return {id,name,kind:source.kind,width:0,height:0,duration:0,url:'',
    file:new File([source.file],name,{type,lastModified:0})}
}

export async function renderPackage({project:p,assets}:Draft, range?:ExportRange|null) {
  const start=range?.start ?? 0, end=range?.end ?? durationOf(p)
  const lanes=new Map(p.tracks.map(t=>[t.id,t]))
  const library=new Map(assets.map(a=>[a.id,a]))
  const selected=p.clips.filter(c=>{
    const lane=lanes.get(c.trackId)
    if(!lane || lane.hidden) return false
    const span=visualBounds(p,c)
    if(span.start+1e-7>=end || span.end<=start+1e-7) return false
    if(c.kind==='audio') return !lane.muted && c.volume>0 && library.get(c.assetId!)?.hasAudio!==false
    return true
  })
  const sources=new Set(selected.map(c=>c.assetId))
  const originals=assets.filter(a=>sources.has(a.id))
  const files=originals.map(alias)
  const ids=new Map(originals.map((a,i)=>[a.id,files[i].id]))
  const tracks=new Map(selected.map(c=>[c.trackId,lanes.get(c.trackId)!]))
  const trackIds=new Map([...tracks.keys()].map((id,i)=>[id,'lane'+i]))
  const clipIds=new Map(selected.map((c,i)=>[c.id,'clip'+i]))
  const clips:Clip[]=selected.map(c=>({
    ...c,id:clipIds.get(c.id)!,trackId:trackIds.get(c.trackId)!,assetId:ids.get(c.assetId!),
    name:'',text:c.kind==='text'?c.text:'',
  }))
  // If one neighbour is entirely outside the window, retain only its timing.
  // The renderer uses the junction to suppress fades at touching edges. No
  // media from that neighbour is needed, so reference the visible side.
  const all=new Map(p.clips.map(c=>[c.id,c]))
  const connections=(p.transitions??[]).filter(t=>clipIds.has(t.from)||clipIds.has(t.to))
  for(const t of connections){
    const omitted=!clipIds.has(t.from)?t.from:!clipIds.has(t.to)?t.to:undefined
    if(!omitted) continue
    const other=all.get(omitted)!, seen=all.get(omitted===t.from?t.to:t.from)!
    const id='stub'+clipIds.size
    clipIds.set(omitted,id)
    clips.push(createClip(p,library.get(seen.assetId!),{id,name:'',text:'',trackId:trackIds.get(seen.trackId)!,
      start:other.start,duration:other.duration,volume:0,assetId:ids.get(seen.assetId!)}))
  }
  const project:Project={
    name:'',width:p.width,height:p.height,fps:p.fps,background:p.background,markers:[],clips,
    tracks:p.tracks.filter(t=>tracks.has(t.id)).map(t=>({...t,id:trackIds.get(t.id)!})),
    transitions:connections.map(t=>({...t,from:clipIds.get(t.from)!,to:clipIds.get(t.to)!})),
  }
  // Preserve an intentional blank tail, including an entirely blank range.
  if(durationOf(project)<end-1e-7){
    const track={...newTrack('text'),id:'blank',hidden:true}
    project.tracks.push(track)
    clips.push(createClip(p,undefined,{id:'padding',name:'',text:'',trackId:track.id,duration:end}))
  }
  const body=await packDraft({project,assets:files})
  return {body,originals,project}
}
export type Upload=Awaited<ReturnType<typeof renderPackage>>
