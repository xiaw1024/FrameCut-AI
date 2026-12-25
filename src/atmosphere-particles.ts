import { fract, glow, hash, oval, rect, smooth, tau, wave, type Scene } from './atmosphere-utils.ts'

// Depth buckets share style and stroke calls. Wind and speed depend on depth,
// and particles wrap only after they clear the visible bounds.
export function rain(s:Scene) {
  const {ctx,w,h,t,k}=s
  rect(s,'#284766',.14)
  const slope=.19+.024*Math.sin(t*.77)
  ctx.lineCap='round'
  ctx.strokeStyle='#ddf4ff'
  for(let z=0;z<3;z++) {
    ctx.lineWidth=1.34+z*1.18
    ctx.globalAlpha=(.29+.15*z)*k
    ctx.beginPath()
    for(let i=0;i<[270,134,52][z];i++){
      const n=i*7+z*2800
      const speed=940+z*720+hash(n+3)*390
      const travel=h+186
      const y=fract(hash(n+1)+t*speed/travel)*travel-93
      const x=fract(hash(n+2)-slope*(y-h*.5)/(w+48))*(w+48)-24
      const len=(24+z*20)*(.72+.8*hash(n+4))
      ctx.moveTo(x,y)
      ctx.lineTo(x-len*slope,y+len)
    }
    ctx.stroke()
  }
}

export function snow(s:Scene) {
  const {w,h,ctx,t,k}=s
  rect(s,'#dce8fe',.09)
  ctx.fillStyle='#fff'
  for(let z=0;z<3;z++){
    ctx.globalAlpha=k*(.54+z*.17)
    ctx.beginPath()
    for(let i=0;i<[190,114,34][z];i++) {
      const n=i*9+z*3000+200
      const r=(1.6+z*2.4)*(.56+hash(n+2))
      const v=82+z*64+hash(n+3)*61
      const y=fract(hash(n)+t*v/(h+56))*(h+56)-28
      const x=fract(hash(n+1)+(t*v*.22+39*Math.sin(t*(.8+hash(n+4)*.42)+i))/(w+56))*(w+56)-28
      if (z===2 && i%3===0) glow(s,x,y,r*2.8,r*2.8,'#ffffff',.65)
      else {
        ctx.moveTo(x+r,y)
        ctx.arc(x,y,r,0,tau)
      }
    }
    ctx.fill()
  }
}

export function fog(s:Scene) {
  const {w,h,t,ctx}=s
  const base=ctx.createLinearGradient(0,0,0,h)
  base.addColorStop(0,'#9cafc334')
  base.addColorStop(.54,'#ccdaea29')
  base.addColorStop(1,'#eef6fdbf')
  rect(s,base,.91)
  for(let i=0;i<12;i++) {
    const n=i*5
    const rx=(.24+.35*hash(n))*w
    const x=fract(hash(n+2)+t*(.025+.017*hash(n+1)))*(w+rx*2)-rx
    const y=h*(.48+.48*hash(n+3)+.047*Math.sin(t*.6+i))
    glow(s,x,y,rx,(.063+.15*hash(n+4))*h,'#e5f2f9',.44)
  }
}

export function dust(s:Scene) {
  const {w,h,t}=s
  glow(s,.25*w,0,.67*w,.84*h,'#f9ca87',.28)
  for(let i=0;i<137;i++) {
    const n=i*8
    const life=fract(hash(n)+t*.11)
    const fade=Math.sin(life*Math.PI)
    const z=hash(n+1)**3
    const x=hash(n+2)*w+32*Math.sin(hash(n+4)*tau+t*.7)+(life-.5)*80
    const y=hash(n+3)*h+42*Math.cos(hash(n+6)*tau+t*.63)-life*64
    if (z>.62) glow(s,x,y,z*25,z*25,'#ffe3ab',fade*.84)
    else oval(s,x,y,2+z*7,2+z*7,'#fff7dd',fade*.91)
  }
}

export function fireflies(s:Scene) {
  const {w,h,t}=s
  rect(s,'#062331',.27)
  for(let i=0;i<36;i++) {
    const n=i*9+2000
    const brightness=.15+.85*wave(t*(1.3+hash(n+4))+hash(n+6)*tau)**1.5
    const x=hash(n)*w+70*Math.cos(t*.9+i)+28*Math.sin(t*1.83+i)
    const y=h*(.15+hash(n+1)*.85)+44*Math.sin(t*1.2+i)+15*Math.cos(t*2.12+i)
    const r=2.2+4*hash(n+2)
    glow(s,x,y,r*10,r*10,'#abff45',brightness*.6,.25)
    glow(s,x,y,r*3,r*3,'#f6ff7c',brightness*.97)
    oval(s,x,y,r,r*.72,'#ffffe9',brightness)
  }
}

export function sakura(s:Scene) {
  const {w,h,t,ctx,k}=s
  glow(s,.87*w,.08*h,.6*w,.59*h,'#fbb4cc',.25)
  const colors=['#fee1ec','#fbbacc','#ffeefa','#ff9bb9']
  for(let i=0;i<78;i++){
    const n=i*11+400
    const z=hash(n+5)
    const r=6+z*23
    const phase=t*(1.6+hash(n+2))+hash(n+7)*tau
    const x=fract(hash(n)+(t*(44+z*90)+56*Math.sin(phase*.75))/(w+80))*(w+80)-40
    const y=fract(hash(n+1)+(t*(73+z*92)+18*Math.cos(phase))/(h+80))*(h+80)-40
    ctx.save()
    ctx.translate(x,y)
    ctx.rotate(phase*.8+hash(n+4))
    ctx.scale(r,r*(.18+.82*Math.abs(Math.cos(phase*.63))))
    ctx.fillStyle=colors[i%4]
    ctx.globalAlpha=k*(.63+.37*z)
    ctx.beginPath()
    ctx.moveTo(-.95,0)
    ctx.bezierCurveTo(-.2,-.94,.9,-.9,1,-.24)
    ctx.lineTo(.72,-.03)
    ctx.lineTo(1,.25)
    ctx.bezierCurveTo(.6,.96,-.36,.64,-.95,0)
    ctx.fill()
    ctx.fillStyle='#ce467372'
    ctx.beginPath()
    ctx.moveTo(-.93,0)
    ctx.quadraticCurveTo(-.43,-.34,.46,-.13)
    ctx.closePath()
    ctx.fill()
    ctx.restore()
  }
}

export function confetti(s:Scene) {
  const {w,h,t,ctx}=s
  const colors=['#ff557a','#ffe85c','#33eed2','#67acff','#fe9d51','#b989ff']
  for(let i=0;i<133;i++){
    const n=i*8
    const size=10+hash(n)*29
    const a=t*(2.3+hash(n+2)*2)+hash(n+1)*tau
    const x=hash(n+3)*w+55*Math.sin(.54*a)-20*Math.cos(.97*a)
    const y=fract(hash(n+4)+t*(146+8*size)/(h+120))*(h+120)-60
    ctx.save()
    ctx.translate(x,y)
    ctx.rotate(a*.56)
    const width=size*.5*(.11+.89*Math.abs(Math.sin(a)))
    rect(s,Math.cos(a)>.87?'#fff4d8':colors[i%6],.99,-width/2,-size/2,width,size)
    ctx.restore()
  }
}

export function bubbles(s:Scene) {
  const {w,h,t,ctx,k}=s
  for(let i=0;i<21;i++) {
    const p=i*13
    const r=19+hash(p+2)**2*74
    const x=w*hash(p+1)+36*Math.sin(.85*t+i)
    const y=fract(hash(p+3)-t*(57+r*.8)/(h+r*2))*(h+2*r)-r
    const iridescent=ctx.createRadialGradient(x,y,0,x,y,r)
    iridescent.addColorStop(0,'#d1f8ff09')
    iridescent.addColorStop(.72,'#d6fff523')
    iridescent.addColorStop(.9,'#c2e1ff75')
    iridescent.addColorStop(.97,'#ffc1f5ad')
    iridescent.addColorStop(1,'#ffffffdf')
    oval(s,x,y,r,r,iridescent,.87)
    ctx.lineCap='round'
    ctx.globalAlpha=.95*k
    ctx.strokeStyle='#fff'
    ctx.lineWidth=r*.064
    ctx.beginPath()
    ctx.arc(x,y,r*.81,3.7,4.38)
    ctx.stroke()
    ctx.strokeStyle='#87fff2'
    ctx.beginPath()
    ctx.arc(x,y,r*.88,.6,1.32)
    ctx.stroke()
    oval(s,x-r*.68,y-r*.23,r*.062,r*.073,'#ffffff',.94)
  }
}

export function embers(s:Scene) {
  const {w,h,t,ctx}=s
  glow(s,.42*w,h*1.07,w,.54*h,'#f24f15',.56)
  for(let i=0;i<86;i++){
    const n=i*10+123
    const z=hash(n+3)
    const age=fract(hash(n)+t*(.19+.16*z))
    const y=h*(1.04-age*(.48+.62*hash(n+2)))
    const x=w*hash(n+1)+99*age+42*Math.sin(1.8*t+i+age*3)
    const power=smooth((1-age)*2)*(.67+.33*wave(i+t*3))
    const r=1.6+z*z*4.35
    ctx.save()
    ctx.translate(x,y)
    ctx.rotate(.16+.38*Math.sin(.74*t+i))
    glow(s,0,0,r*4,r*6,'#ff5e1d',power*.78,.28)
    oval(s,0,0,r*.74,r*2.4,'#ffb448',power)
    oval(s,0,0,r*.36,r*1.38,'#fff6a4',power)
    ctx.restore()
  }
}
