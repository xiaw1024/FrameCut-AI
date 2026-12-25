import type { Clip, Project } from './model'
import { clamp } from './editor'
import { processedSource, renderLooks } from './look-render'
import { drawTransition } from './transitions'
import { junctions, transitionProgress, type Span } from './junctions'
import { drawStyledText } from './typography'
import { effectTime } from './look-state'
import { pose } from './keyframes'
import { drawPicture } from './picture'
import { applyCutout } from './cutout'

export const fadeAt = (c: Clip, time: number) => {
  const local = time - c.start
  return clamp(Math.min(c.fadeIn ? local / c.fadeIn : 1, c.fadeOut ? (c.duration - local) / c.fadeOut : 1), 0, 1)
}

const textLayers = new WeakMap<CanvasRenderingContext2D, CanvasRenderingContext2D>()
function animatedText(ctx: CanvasRenderingContext2D, p: Project, c: Clip, local: number) {
  const zoom = ctx.canvas.width / p.width
  if (!c.effects?.some(fx => effectTime(fx, local, c.duration))) return drawStyledText(ctx,c,local,zoom*c.scale)
  // Render text with transparency and its original scale and anchor. The
  // reveal can then use the same shader/2D code as a full-frame visual.
  let layer = textLayers.get(ctx)
  if (!layer) {
    layer = document.createElement('canvas').getContext('2d')!
    textLayers.set(ctx, layer)
  }
  const {width, height} = ctx.canvas
  if (layer.canvas.width !== width || layer.canvas.height !== height) {
    layer.canvas.width = width
    layer.canvas.height = height
  } else layer.clearRect(0,0,width,height)
  layer.save()
  layer.translate(width/2, height/2)
  layer.scale(width / p.width, height / p.height)
  drawStyledText(layer,c,local,zoom)
  layer.restore()
  const image = renderLooks(ctx, layer.canvas, c, width, height, local)
  ctx.drawImage(image, -p.width/2, -p.height/2, p.width, p.height)
}

type Surface = CanvasRenderingContext2D
type Sources = Map<string, CanvasImageSource>
type FadeEdges = Pick<ReturnType<typeof junctions>, 'incoming' | 'leaving'>
const buffers = new WeakMap<Surface,Surface[]>()

function buffer(output:Surface, id:number) {
  let pool = buffers.get(output)
  if (!pool) {
    pool = []
    buffers.set(output,pool)
  }
  const surface = pool[id] ??= document.createElement('canvas').getContext('2d')!
  const {width,height} = output.canvas
  if (surface.canvas.width !== width || surface.canvas.height !== height) {
    surface.canvas.width = width
    surface.canvas.height = height
  } else surface.clearRect(0,0,width,height)
  return surface
}

function drawClip(ctx:Surface, p:Project, c:Clip, time:number, sources:Sources, edges:FadeEdges) {
  const source = sources.get(c.id)
  if (!source && c.kind !== 'text') return
  const {width,height} = p
  const local = clamp(time-c.start,0,Math.max(0,c.duration-1/p.fps))
  c=pose(c,local)
  const {incoming,leaving} = edges
  // The transition owns the visual fade on its two touching edges. Keep the
  // user's original fades in the model so removing it restores the hard edit.
  const enter = !incoming.has(c.id) && c.fadeIn ? local/c.fadeIn : 1
  const exit = !leaving.has(c.id) && c.fadeOut ? (c.duration-local)/c.fadeOut : 1
  ctx.save()
  ctx.setTransform(ctx.canvas.width/width,0,0,ctx.canvas.height/height,0,0)
  ctx.globalAlpha = c.opacity * clamp(Math.min(enter,exit),0,1)
  ctx.translate((.5+c.x)*width, (.5+c.y)*height)
  ctx.rotate(c.rotation*Math.PI/180)
  ctx.scale(c.flip ? -c.scale : c.scale,c.scale)
  if (c.kind === 'text') animatedText(ctx,p,c,local)
  else if (source) {
    const s = source as HTMLVideoElement & HTMLImageElement & VideoFrame
    const w = s.videoWidth || s.naturalWidth || s.displayWidth || s.width
    const h = s.videoHeight || s.naturalHeight || s.displayHeight || s.height
    if (w && h) {
      const fit = Math.min(width/w,height/h)
      if (c.brightness !== 1 || c.contrast !== 1 || c.saturation !== 1)
        ctx.filter = 'brightness(' + c.brightness + ') contrast(' + c.contrast + ') saturate(' + c.saturation + ')'
      const subject=c.cutout ? applyCutout(source,c.cutout) : source
      const image = processedSource(ctx,subject,c,w*fit*ctx.canvas.width/width,h*fit*ctx.canvas.height/height,local)
      if(c.picture) drawPicture(ctx,p,c,image,w,h)
      else ctx.drawImage(image,-w*fit/2,-h*fit/2,w*fit,h*fit)
    }
  }
  ctx.restore()
}

function drawJunction(ctx:Surface,p:Project,span:Span,time:number,sources:Sources,edges:FadeEdges) {
  const a=buffer(ctx,0), b=buffer(ctx,1), mix=buffer(ctx,2)
  drawClip(a,p,span.left,time,sources,edges)
  drawClip(b,p,span.right,time,sources,edges)
  drawTransition(mix,a.canvas,b.canvas,span.effect.id,transitionProgress(span,time))
  ctx.drawImage(mix.canvas,0,0)
}

export function drawFrame(ctx:Surface,p:Project,time:number,sources:Sources,edges:FadeEdges = junctions(p)) {
  ctx.save()
  ctx.resetTransform()
  ctx.fillStyle = p.background
  ctx.fillRect(0,0,ctx.canvas.width,ctx.canvas.height)
  const {incoming,leaving} = junctions(p)
  for (let i=p.tracks.length-1; i>=0; i--) {
    const track = p.tracks[i]
    if (track.hidden || track.kind === 'audio') continue
    for (const c of p.clips) {
      if (c.trackId !== track.id || time+1e-7 < c.start || time+1e-7 >= c.start+c.duration) continue
      const before=incoming.get(c.id), after=leaving.get(c.id)
      const span = before && time+1e-7 < before.end ? before : after && time+1e-7 >= after.start ? after : null
      if (span && sources.has(span.left.id) && sources.has(span.right.id)) drawJunction(ctx,p,span,time,sources,edges)
      else drawClip(ctx,p,c,time,sources,edges)
    }
  }
  ctx.restore()
}
