import { createClip, insertTrack, newTrack } from './editor.ts'
import { durationOf, snapFrame, type Asset, type Clip, type Project } from './model.ts'

export const shapes = {natural:'原比例',circle:'圆形',square:'方形',wide:'横屏',portrait:'竖屏'}
export type Picture = {shape:keyof typeof shapes; radius:number; stroke:number; color:string; shadow:boolean; panX:number; panY:number}
export const defaultPicture:Picture={shape:'natural',radius:8,stroke:3,color:'#ffffff',shadow:true,panX:0,panY:0}
export function validPicture(p:Picture) {
  return !!p && typeof p.shape==='string' && Object.hasOwn(shapes,p.shape) && typeof p.color==='string'
    && /^#[0-9a-f]{6}$/i.test(p.color) && typeof p.shadow==='boolean'
    && [p.radius,p.stroke,p.panX,p.panY].every(Number.isFinite) && p.radius>=0 && p.radius<=50 &&
    p.stroke>=0 && p.stroke<=40 && Math.abs(p.panX)<=1 && Math.abs(p.panY)<=1
}

type Size = {width:number;height:number}
export function pictureSize(p:Size, source:Size, settings?:Picture) {
  const ratio = settings?.shape==='wide'?16/9:settings?.shape==='portrait'?9/16:
    settings?.shape==='circle'||settings?.shape==='square'?1:source.width/source.height
  const width=Math.min(p.width,p.height*ratio)
  return {width,height:width/ratio}
}
export const corners = ['左上','右上','左下','右下','居中'] as const
export function dock(p:Size, a:Size, s:Picture, scale:number, index:number) {
  const {width,height}=pictureSize(p,a,s)
  const x=Math.max(0,.46-width*scale/(2*p.width))
  const y=Math.max(0,.46-height*scale/(2*p.height))
  return index===4?{x:0,y:0}:{x:index%2 ? x:-x,y:index>=2?y:-y}
}

export function addPicture(p:Project,a:Asset,time:number,imageSeconds:number) {
  if (a.kind==='audio' || !a.width || !a.height) return
  const end=durationOf(p)
  const start=time>=end-1e-7 ? 0 : Math.max(0,snapFrame(time,p.fps))
  const duration=Math.max(1/p.fps,snapFrame(Math.min(a.kind==='image'? imageSeconds:a.duration,end-start || Infinity),p.fps))
  const lane=p.tracks.find(t=>t.kind==='video')
  const reuse=lane && !lane.hidden && !lane.locked && p.tracks.filter(t=>t.kind==='video').length>1 &&
    !p.clips.some(c=>c.trackId===lane.id && start+duration>c.start+1e-7 && start<c.start+c.duration-1e-7)
  const {project,track}=reuse ? {project:p,track:lane} : insertTrack(p,'video')
  const picture={...defaultPicture}
  const placed=createClip(project,a,{picture,start,duration,trackId:track.id,scale:.32,volume:a.kind==='video'?0:1,
    ...dock(p,a,picture,.32,3)})
  return {project:{...project,clips:[...p.clips,placed]},placed}
}

export function backgroundLayer(p:Project,c:Clip,asset:Asset) {
  const index=p.tracks.findIndex(t=>t.id===c.trackId)
  if(index<0 || p.tracks[index].locked || asset.kind!=='image') throw new Error('请先选择未锁定的画面片段和背景图片')
  const track=newTrack('video'), tracks=[...p.tracks]
  tracks.splice(index+1,0,track)
  const w=p.width/asset.width, h=p.height/asset.height
  const image=createClip(p,asset,{name:'背景 · '+asset.name,trackId:track.id,start:c.start,duration:c.duration,
    scale:Math.min(100,Math.max(w,h)/Math.min(w,h))})
  return {...p,tracks,clips:[...p.clips,image]}
}

export function drawPicture(ctx:CanvasRenderingContext2D, p:Project, c:Clip, source:CanvasImageSource, w:number,h:number) {
  const s=c.picture!
  const box=pictureSize(p,{width:w,height:h},s)
  const fit=Math.max(box.width/w,box.height/h)
  const x=-box.width/2,y=-box.height/2
  const edge=Math.min(box.width,box.height)
  const radius=s.shape==='circle' ? edge/2 : edge*s.radius/100
  const unit=Math.min(p.width,p.height)/1080/c.scale
  const path=new Path2D()
  path.roundRect(x,y,box.width,box.height,radius)
  if (s.shadow && !c.cutout) {
    ctx.save()
    ctx.filter='none'
    ctx.shadowBlur=18*ctx.canvas.width/p.width
    ctx.shadowOffsetY=6*ctx.canvas.width/p.width
    ctx.shadowColor='#0009'
    ctx.fillStyle='#0008'
    ctx.fill(path)
    ctx.restore()
  }
  ctx.save()
  ctx.clip(path)
  ctx.drawImage(source,x-(w*fit-box.width)*(s.panX+1)/2,y-(h*fit-box.height)*(s.panY+1)/2,w*fit,h*fit)
  ctx.restore()
  if(s.stroke>0){
    ctx.filter='none'
    ctx.lineWidth=s.stroke*unit
    ctx.strokeStyle=s.color
    ctx.stroke(path)
  }
}
