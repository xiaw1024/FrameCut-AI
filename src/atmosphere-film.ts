import { fract, glow, hash, oval, rect, rim, wave, type Scene } from './atmosphere-utils.ts'
import { vignette } from './atmosphere-light.ts'

// The texture tile is immutable. Frame number changes only its sample origin.
let grainTile:HTMLCanvasElement|undefined
function noise(s:Scene,opacity:number) {
  const {ctx,w,h,t,scale}=s
  const size=211
  if (!grainTile) {
    const tile=document.createElement('canvas')
    tile.width=tile.height=size
    const tc=tile.getContext('2d')
    if(!tc) return
    const pixels=tc.createImageData(size,size)
    for(let i=0;i<size*size;i++){
      const n=hash(i)-.5
      const value=n>0?255:0
      pixels.data[4*i]=pixels.data[4*i+1]=pixels.data[4*i+2]=value
      pixels.data[4*i+3]=Math.abs(n)*510
    }
    tc.putImageData(pixels,0,0)
    grainTile=tile
  }
  const pattern=ctx.createPattern(grainTile,'repeat')
  if (!pattern) return
  const tick=Math.floor(t*18)
  const dx=Math.floor(size*hash(tick)),dy=Math.floor(size*hash(tick+109))
  const unit=Math.max(1.6,1/scale)
  ctx.save()
  ctx.scale(unit,unit)
  ctx.translate(-dx,-dy)
  rect(s,pattern,opacity,dx,dy,w/unit,h/unit)
  ctx.restore()
}

function tint(s:Scene,filter:string,opacity:number) {
  const {ctx,source,k,w,h}=s
  ctx.save()
  ctx.globalAlpha=k*opacity
  ctx.filter=filter
  ctx.drawImage(source,0,0,w,h)
  ctx.restore()
}

export function grain(s:Scene) {
  noise(s,.21)
}

export function scratches(s:Scene) {
  const {ctx,w,h,t,k}=s
  tint(s,'grayscale(1) sepia(.35) contrast(1.15)',1)
  vignette(s)
  noise(s,.09)
  const frame=Math.floor(t*12)
  for(let i=0;i<8;i++) {
    const cycle=hash(i)+t*(.7+.3*hash(i+54))
    const life=fract(cycle)
    const x=w*hash(i*967+Math.floor(cycle))+3*Math.sin(i+t*13)
    ctx.strokeStyle=i%3===2?'#351f0d':'#fff7dc'
    ctx.globalAlpha=k*.52*Math.sin(Math.PI*life)
    ctx.lineWidth=1+hash(i)*2
    ctx.beginPath()
    ctx.moveTo(x,0)
    ctx.lineTo(x+hash(i+80)*5-2,h)
    ctx.stroke()
  }
  for(let i=0;i<26;i++){
    const n=frame*300+i*6
    const r=1.5+hash(n+3)**3*7
    oval(s,hash(n+2)*w,hash(n+1)*h,r,r*.75,i%3?'#fff3d8':'#30261a',.56)
  }
}

function scan(s:Scene,alpha:number) {
  const {ctx,w,h,t,k,scale}=s
  const pitch=Math.max(6,2.5/scale)
  ctx.globalAlpha=alpha*k
  ctx.fillStyle='#080d1c'
  ctx.beginPath()
  for(let y=(fract(t*.64)-1)*pitch;y<h;y+=pitch) ctx.rect(0,y,w,.39*pitch)
  ctx.fill()
  const y=(fract(.16*t+.2)*1.5-.25)*h
  const bar=ctx.createLinearGradient(0,y-.22*h,0,y+.22*h)
  bar.addColorStop(0,'#b1eeff00')
  bar.addColorStop(.5,'#b1eeff80')
  bar.addColorStop(1,'#b1eeff00')
  rect(s,bar,alpha,0,y-.22*h,w,.44*h)
}

export function crt(s:Scene) {
  const {w,h,t}=s
  tint(s,'saturate(.72) contrast(1.25)',.87)
  rect(s,'#79f9cd',.07)
  scan(s,.43)
  noise(s,.066)
  vignette(s)
  glow(s,.36*w+23*Math.sin(.5*t),0,.48*w,h*.26,'#d6faff',.25)
  rim(s,39,36,170,'#1b2525',.75)
  rim(s,31,28,162,'#020607',1)
}

export function vhs(s:Scene) {
  const {ctx,source,w,h,t,scale,k}=s
  rect(s,'#6653a1',.2)
  scan(s,.22)
  const frame=Math.floor(t*14)
  const tracking=h*(1-fract(t*.15+.14))
  for(let i=0;i<13;i++) {
    const n=i*4+frame*60
    const y=tracking+hash(n)*56-28
    const band=hash(n+2)*8+1
    ctx.globalAlpha=k*.77
    ctx.drawImage(source,0,y*scale,w*scale,band*scale,(hash(n+1)-.5)*51,y,w,band)
    rect(s,'#efe5ff',hash(n+3)*.34,0,y,w,1.6)
  }
  noise(s,.085)
  ctx.font='bold 64px monospace'
  ctx.globalAlpha=k
  ctx.fillStyle='#fff'
  ctx.shadowColor='#11142f'
  ctx.shadowOffsetX=3*scale
  ctx.shadowOffsetY=3*scale
  ctx.fillText('PLAY ▶',.082*w,.15*h)
  ctx.font='bold 48px monospace'
  ctx.fillText('SP  ' + clock(t),.082*w,.903*h)
}

function clock(t:number) {
  return [3600,60,1].map((divisor,i)=>String(Math.floor(t/divisor)%(i?60:100)).padStart(2,'0')).join(':')
}

function corners(s:Scene,x:number,y:number,w:number,h:number,len:number,line:number) {
  const {ctx,k}=s
  ctx.lineWidth=line
  ctx.globalAlpha=k
  ctx.strokeStyle='#fcfffd'
  ctx.beginPath()
  for(const i of [1,-1]) for(const j of [1,-1]) {
    const xx=x+(i>0?0:w),yy=y+(j>0?0:h)
    ctx.moveTo(xx+i*len,yy)
    ctx.lineTo(xx,yy)
    ctx.lineTo(xx,yy+j*len)
  }
  ctx.stroke()
}

export function dv(s:Scene) {
  const {w,h,ctx,k,t}=s
  corners(s,50,50,w-100,h-100,97,7)
  oval(s,116,121,18,18,'#ff2525',.78+.22*wave(t*3.8))
  ctx.globalAlpha=k
  ctx.fillStyle='#fff'
  ctx.font='bold 49px monospace'
  ctx.fillText('REC',150,137)
  ctx.font='bold 41px monospace'
  ctx.fillText(clock(t),98,h-104)
  ctx.textAlign='right'
  ctx.fillText('HD   16BIT',w-98,h-104)
  ctx.lineWidth=4
  ctx.strokeRect(w-197,100,91,40)
  for(let i=0;i<3;i++) ctx.fillRect(w-191+28*i,106,23,28)
  ctx.fillRect(w-103,110,7,20)
  corners(s,w/2-64,h/2-46,128,92,19,4)
}

export function lines(s:Scene) {
  scan(s,.63)
}

export function super8(s:Scene) {
  const {w,h,t,ctx,k}=s
  tint(s,'sepia(.54) saturate(1.24) contrast(1.14)',.86)
  vignette(s)
  noise(s,.105)
  glow(s,54,h*(.27+.16*Math.cos(t)),.3*w,h*.72,'#ff7134',.56)
  rim(s,97,44,53,'#110e0a',1)
  ctx.globalAlpha=k
  ctx.fillStyle='#ffdfac'
  ctx.beginPath()
  ctx.roundRect(13,h*.5-64+3*Math.sin(t*13),62,128,9)
  ctx.fill()
}

export function scope(s:Scene) {
  const {w,h,k}=s
  const height=h*k*.16
  s.ctx.globalAlpha=1
  s.ctx.fillStyle='#000'
  s.ctx.fillRect(0,0,w,height)
  s.ctx.fillRect(0,h-height,w,height)
}

export function filmstrip(s:Scene) {
  const {w,h,ctx,k}=s
  rim(s,15,97,16,'#10100e',1)
  const step=w/Math.round(w/102)
  ctx.globalAlpha=k
  ctx.fillStyle='#f8ebd7'
  ctx.beginPath()
  for(let x=step/2;x<w;x+=step) {
    ctx.roundRect(x-24,19,48,52,9)
    ctx.roundRect(x-24,h-71,48,52,9)
  }
  ctx.fill()
}

export function instant(s:Scene) {
  const {ctx,k,w,h}=s
  ctx.globalAlpha=k
  ctx.fillStyle='#fffdf7'
  ctx.beginPath()
  ctx.rect(0,0,w,h)
  ctx.rect(54,54,w-108,h-218)
  ctx.fill('evenodd')
  ctx.strokeStyle='#45362561'
  ctx.lineWidth=3
  ctx.strokeRect(54,54,w-108,h-218)
}

export function finder(s:Scene) {
  const {ctx,w,h,k}=s
  corners(s,53,53,w-106,h-106,119,6)
  corners(s,w/2-135,h/2-92,270,184,47,4)
  ctx.globalAlpha=k
  ctx.fillStyle='#fff'
  ctx.fillRect(w/2-21,h/2-2,42,4)
  ctx.fillRect(w/2-2,h/2-21,4,42)
  for(let i=-20;i<=20;i++) {
    const len=i%5===0?27:13
    ctx.fillRect(w/2+i*11,h-82,3,len)
  }
  ctx.fillStyle='#ffbd42'
  ctx.fillRect(w/2-3,h-90,8,42)
}

export function rounded(s:Scene) {
  rim(s,18*s.k,18*s.k,255*s.k,'#000',1)
}

export function neon(s:Scene) {
  const {ctx,t,w,h,k}=s
  const a=t*.57,dx=Math.cos(a)*w*.5,dy=Math.sin(a)*h*.5
  const g=ctx.createLinearGradient(w/2-dx,h/2-dy,w/2+dx,h/2+dy)
  ;['#02fcfb','#387bff','#e13fff','#ff4098','#ffd473'].forEach((c,i)=>g.addColorStop(i/4,c))
  ctx.strokeStyle=g
  ctx.beginPath()
  ctx.roundRect(31,31,w-62,h-62,25)
  for(const width of [84,48,24,10,3]){
    if (width===3) ctx.strokeStyle='#fff'
    ctx.lineWidth=width
    ctx.globalAlpha=k*Math.min(.95,9/width)
    ctx.stroke()
  }
}

export function postcard(s:Scene) {
  const {ctx,w,h,k}=s
  rim(s,82,82,0,'#251b16',.23)
  ctx.globalAlpha=k
  ctx.strokeStyle='#fff7eb'
  ctx.lineWidth=7
  ctx.strokeRect(67,67,w-134,h-134)
  ctx.lineWidth=2.5
  ctx.strokeRect(82,82,w-164,h-164)
  ctx.fillStyle='#fff7eb'
  for (const x of [108,w-108]) for(const y of [108,h-108]){
    ctx.save()
    ctx.translate(x,y)
    ctx.rotate(Math.PI/4)
    ctx.fillRect(-8,-8,16,16)
    ctx.restore()
  }
}
