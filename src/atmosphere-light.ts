import { fract, glow, hash, oval, rect, tau, wave, type Scene } from './atmosphere-utils.ts'

export function lightLeak(s:Scene) {
  const {w,h,t}=s
  const y=h*(.3+.27*Math.sin(.7*t))
  glow(s,-.05*w,y,.63*w,h,'#fa3624',.72,.34)
  glow(s,0,y+.14*h,.32*w,.88*h,'#ffb139',.9,.32)
  glow(s,-.015*w,y,.14*w,.61*h,'#ffecad',.72)
  glow(s,w*1.04,h-.15*h*wave(1.8*t),.4*w,.65*h,'#ee296a',.54)
}

export function flare(s:Scene) {
  const {w,h,t}=s
  const x = w*(.77+.11*Math.sin(t*.42)), y=h*(.2+.075*Math.cos(t*.59))
  const dx=w/2-x,dy=h/2-y
  glow(s,x,y,550,550,'#ffc565',.38)
  glow(s,x,y,215,215,'#ffdfac',.71,.18)
  glow(s,x,y,380,4,'#fff2c3',.8)
  glow(s,x,y,48,48,'#ffffe8',1,.62)
  // Lens ghosts are collinear with the optical centre.
  const colors=['#fff3da','#ffd091','#81f5c8','#f5ac6e','#6ed6ff','#ffc186']
  for (let i=0;i<6;i++) {
    const a=[.42,.74,1.23,1.55,1.84,2.12][i]
    const r=[75,19,34,14,82,140][i]
    const u=x+dx*a,v=y+dy*a
    const g=s.ctx.createRadialGradient(u,v,0,u,v,r)
    g.addColorStop(0, colors[i]+'25')
    g.addColorStop(.84, colors[i]+'33')
    g.addColorStop(.96, colors[i]+'7a')
    g.addColorStop(1, colors[i]+'00')
    rect(s,g,.65,u-r,v-r,2*r,2*r)
  }
}

export function rays(s:Scene) {
  const {ctx,w,h,t,k}=s
  const x=.19*w+.08*w*Math.sin(.39*t)
  const y=-.17*h
  glow(s,x,y,w*.55,h*.82,'#fff5bd',.62)
  ctx.translate(x,y)
  const length=Math.hypot(w,h)
  for(let i=0;i<14;i++) {
    const angle=hash(i)*1.3-.27+.075*Math.sin(t*.25+i*.04)
    const radius=length*(.4+.54*hash(i+35)),half=radius*(.013+.085*hash(i+80))
    ctx.save()
    ctx.rotate(-angle)
    const band=ctx.createLinearGradient(0,0,0,radius)
    band.addColorStop(0,'#fff9dd')
    band.addColorStop(.62,'#ffeabe4d')
    band.addColorStop(1,'#fff7e200')
    ctx.fillStyle=band
    // Nested wedges feather the shaft instead of drawing hard-edged triangles.
    ctx.globalAlpha=k*(.035+.03*hash(i+4))
    for(let j=1;j<=4;j++) {
      ctx.beginPath()
      ctx.moveTo(0,0)
      ctx.lineTo(-j*half/4,radius)
      ctx.lineTo(j*half/4,radius)
      ctx.fill()
    }
    ctx.restore()
  }
}

export function sparkle(s:Scene) {
  const {ctx,w,h,t,k}=s
  for(let i=0;i<30;i++) {
    const p=i*7
    const x=hash(p+3)*w,y=hash(p+1)*h
    const phase=wave(t*(1.5+hash(p+4))+tau*hash(p))
    const life=.07+.93*phase**3
    const r=(16+40*hash(p+2))*Math.sqrt(life)
    if (r<7) continue
    ctx.save()
    ctx.translate(x,y)
    ctx.rotate((hash(p+5)-.5)*.7+.08*Math.sin(t+i))
    glow(s,0,0,r,r,'#fff3be',life*.6,.25)
    ctx.globalAlpha=k*life
    ctx.fillStyle='#fffdef'
    ctx.beginPath()
    ctx.moveTo(-r*.82,0)
    for(let j=0;j<4;j++) {
      const a=(j-1)*Math.PI/2
      ctx.quadraticCurveTo(0,0,r*.82*Math.cos(a),r*Math.sin(a))
    }
    ctx.fill()
    ctx.restore()
  }
}

export function bokeh(s:Scene) {
  const {w,h,t,ctx}=s
  const palette=['#fff3bb','#ffa580','#78bfff','#f3dbff','#f49ba9']
  for(let i=0;i<24;i++){
    const p=i*11
    const side=i%2,depth=hash(p+1),r=35+depth*98
    const x=(side+(side?-1:1)*hash(p+2)**1.5*.47)*w+30*Math.sin(t*.42+i)
    const y=(h+2*r)*fract(hash(p+3)-t*(.016+depth*.036))-r
    const color=palette[i%palette.length]
    const g=ctx.createRadialGradient(x,y,0,x,y,r)
    g.addColorStop(0,color+'63')
    g.addColorStop(.76,color+'84')
    g.addColorStop(.86,color+'af')
    g.addColorStop(1,color+'00')
    rect(s,g,.35+.4*wave(t+i),x-r,y-r,r*2,r*2)
  }
}

// Diffuse highlights using a small defocused copy. The temporary canvas is
// reused and always fully overwritten, including transparent image regions.
let halo: CanvasRenderingContext2D | null
export function bloom(s:Scene) {
  const {ctx,w,h,k,source}=s
  // Keep the small blur pass on one backend. A GPU → CPU switch on repeated
  // thumbnail readback otherwise changes the browser's blur kernel slightly.
  if (!halo) halo=document.createElement('canvas').getContext('2d',{willReadFrequently:true})
  if (!halo) return
  const width=Math.min(640,Math.ceil(w*.128)),height=Math.min(640,Math.ceil(h*.128))
  const scratch=halo.canvas
  if (scratch.width!==width || scratch.height!==height) {
    scratch.width=width
    scratch.height=height
  }
  halo.clearRect(0,0,width,height)
  halo.filter='blur(2px) brightness(1.7) saturate(1.24)'
  halo.drawImage(source,0,0,width,height)
  ctx.globalAlpha=.66*k
  ctx.drawImage(scratch,0,0,w,h)
}

export function vignette(s:Scene) {
  const {ctx,w,h}=s
  ctx.save()
  ctx.translate(w/2,h/2)
  ctx.scale(w,h)
  const g=ctx.createRadialGradient(0,0,.18,0,0,.69)
  g.addColorStop(0,'#06091300')
  g.addColorStop(.43,'#0608132c')
  g.addColorStop(.74,'#05071491')
  g.addColorStop(1,'#030410fa')
  rect(s,g,1,-.5,-.5,1,1)
  ctx.restore()
}

export function prism(s:Scene) {
  const {ctx,w,h,t}=s
  const colors=['#ff416b00','#ff685a','#ffc367','#b1fd6a','#64ffeb','#65afff','#a857ff','#f094ff00']
  const length=Math.hypot(w,h)
  ctx.translate(w/2,h/2)
  ctx.rotate(.4+.18*Math.sin(t*.3))
  for (const side of [-1,1]) {
    const x=side*(w*.33+w*.105*Math.sin(t*.61+side))
    const r=.095*w
    const g=ctx.createLinearGradient(x-r,0,x+r,0)
    colors.forEach((c,j)=>g.addColorStop(j/(colors.length-1),c))
    rect(s,g,side>0?.32:.45,x-r,-length/2,r*2,length)
    glow(s,x-r*.36,side*h*.16,r*1.8,h*.61,'#fbf9fe',.32)
  }
}

export function streak(s:Scene) {
  const {w,h,t}=s
  const y=h*(.39+.12*Math.sin(t*.56)),x=w*(.52+.32*Math.sin(t*.72))
  glow(s,x,y,w,125,'#3376ff',.42,.27)
  glow(s,x,y,w*.74,26,'#599dff',.75,.2)
  glow(s,x,y,w*.55,4,'#defdff',.96,.12)
  glow(s,x,y,108,40,'#a0e7ff',.84,.42)
  oval(s,x,y,27,6,'#f1ffff',.95)
  for (let i=0;i<3;i++) {
    const offset=(i+1)*.18*(w*.5-x)
    glow(s,x+offset*.4,y+(i+1)*15,w*(.28-i*.06),1.8,'#9ed8ff',.59)
  }
}
