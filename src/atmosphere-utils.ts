export type Scene = {ctx:CanvasRenderingContext2D;source:HTMLCanvasElement;w:number;h:number;k:number;t:number;scale:number}
export type Painter = (scene: Scene) => void
export const tau = 2 * Math.PI
export const fract = (n:number) => n - Math.floor(n)
export const wave = (n:number) => .5 + .5 * Math.sin(n)
export const smooth = (n:number) => {
  const x=Math.max(0,Math.min(1,n))
  return x*x*(3-2*x)
}

// Counter-based noise; seeking, changing resolution or switching projects never
// advances a shared random stream. Each particle keeps stable per-lane depth.
export function hash(n:number) {
  let m = Math.imul((n|0) ^ 0x3f9ad21, 0x21f0aaad)
  m = Math.imul(m ^ (m >>> 16), 0x735a2d97)
  return ((m ^ (m >>> 15)) >>> 0) / 4294967296
}

export function rect(s:Scene, color:string|CanvasGradient|CanvasPattern, opacity:number,
  x=0,y=0,w=s.w,h=s.h) {
  const {ctx,k}=s
  ctx.globalAlpha=k*opacity
  ctx.fillStyle=color
  ctx.fillRect(x,y,w,h)
}

export function glow(s:Scene,x:number,y:number,rx:number,ry:number,color:string,opacity:number,
  core=.4) {
  const {ctx}=s
  ctx.save()
  ctx.translate(x,y)
  ctx.scale(rx,ry)
  const g=ctx.createRadialGradient(0,0,0,0,0,1)
  g.addColorStop(0,color)
  g.addColorStop(core,color+'7f')
  g.addColorStop(1,color+'00')
  rect(s,g,opacity,-1,-1,2,2)
  ctx.restore()
}

export function oval(s:Scene,x:number,y:number,rx:number,ry:number,color:string|CanvasGradient,opacity:number) {
  const {ctx,k}=s
  ctx.fillStyle=color
  ctx.globalAlpha=opacity*k
  ctx.beginPath()
  ctx.ellipse(x,y,rx,ry,0,0,tau)
  ctx.fill()
}

export function rim(s:Scene,padX:number,padY:number,r:number,color:string,opacity:number) {
  const {ctx,w,h,k}=s
  ctx.globalAlpha=k*opacity
  ctx.fillStyle=color
  ctx.beginPath()
  ctx.rect(0,0,w,h)
  ctx.roundRect(padX,padY,w-2*padX,h-2*padY,r)
  ctx.fill('evenodd')
}
