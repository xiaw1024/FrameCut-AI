import type { EffectArea } from './model.ts'

// Restore pixels from the preceding layer only where the effect is excluded.
// Clear + additive source gives effect*(1-coverage) + source*coverage in
// premultiplied RGBA. Using 'copy' would apply clip AA twice in Chromium,
// leaving a dark translucent seam even between two fully opaque layers.
export function applyArea(ctx: CanvasRenderingContext2D, source: HTMLCanvasElement, area: EffectArea) {
  const {width:w, height:h} = ctx.canvas
  if (!w || !h) return
  const x = area.x*w, y = area.y*h, rx = area.width*w/2, ry = area.height*h/2
  const restore = new Path2D()
  if (!area.invert) restore.rect(0,0,w,h)
  if (area.shape === 'ellipse') {
    restore.moveTo(x+rx,y)
    restore.ellipse(x,y,rx,ry,0,0,2*Math.PI)
  } else restore.rect(x-rx,y-ry,2*rx,2*ry)
  ctx.save()
  try {
    ctx.resetTransform()
    ctx.globalAlpha = 1
    ctx.filter = 'none'
    ctx.shadowColor = 'transparent'
    ctx.clip(restore,'evenodd')
    ctx.clearRect(0,0,w,h)
    ctx.globalCompositeOperation = 'lighter'
    ctx.drawImage(source,0,0,w,h)
  } finally {
    ctx.restore()
  }
}
