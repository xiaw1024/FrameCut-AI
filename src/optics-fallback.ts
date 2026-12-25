// Compatibility path for devices without WebGL 2. Bound the working set so a
// 4K source cannot stall the UI on every frame. All offsets use canvas units.
let work:CanvasRenderingContext2D|null=null
let result:ImageData|undefined
const {min,max,sin,cos,floor,abs,sqrt,PI}=Math
const fract=(v:number)=>v-floor(v)
const fold=(v:number)=>1-abs(fract(.5*v)*2-1)
const noise=(x:number,y:number)=>fract(sin(x*127.1+y*311.7)*43758.5453)
function smooth(a:number,b:number,v:number){
  const u=min(1,max(0,(v-a)/(b-a)))
  return u*u*(3-2*u)
}

export function drawWarpFallback(ctx:CanvasRenderingContext2D,src:HTMLCanvasElement,id:string,k:number,t:number){
  const scale=min(1,640/max(src.width,src.height))
  const w=max(1,Math.round(src.width*scale)),h=max(1,Math.round(src.height*scale))
  const size=min(w,h),cx=w/2,cy=h/2
  if(!work)work=document.createElement('canvas').getContext('2d',{willReadFrequently:true})!
  if(work.canvas.width!==w||work.canvas.height!==h){
    work.canvas.width=w
    work.canvas.height=h
  }
  work.clearRect(0,0,w,h)
  work.drawImage(src,0,0,w,h)
  let data:Uint8ClampedArray
  try {data=work.getImageData(0,0,w,h).data}
  catch {
    // A cross-origin source may be drawable but inaccessible to pixel reads.
    work=null
    ctx.drawImage(src,0,0)
    return
  }
  if(!result||result.width!==w||result.height!==h)result=work.createImageData(w,h)
  const out=result.data
  const at=(x:number,y:number)=>4*(min(h-1,floor(fold(y/h)*h))*w+min(w-1,floor(fold(x/w)*w)))
  const luma=(i:number)=>(.299*data[i]+.587*data[i+1]+.114*data[i+2])/255
  const paint=(i:number,r:number,g:number,b:number)=>{
    out[i]=data[i]*(1-k)+min(1,max(0,r))*255*k
    out[i+1]=data[i+1]*(1-k)+min(1,max(0,g))*255*k
    out[i+2]=data[i+2]*(1-k)+min(1,max(0,b))*255*k
    out[i+3]=data[i+3]
  }
  const dotSize=min(88/size,.25)
  const spin=Array.from({length:9},(_,i)=>[cos((i-4)*k*.0325),sin((i-4)*k*.0325)])
  for(let y=.5,i=0;y<h;y++){
    const ny=y/h,dy=y-cy
    const n=noise(floor(ny*29),floor(t*5))-.5
    const shift=abs(n)>.24?n:0
    for(let x=.5;x<w;x++,i+=4){
      const dx=x-cx
      let u=x,v=y
      switch(id){
        case 'op-motion': case 'op-zoomblur': case 'op-spinblur': {
          let a=0,r=0,g=0,b=0
          for(let s=0;s<9;s++){
            const f=(s-4)*k/4
            const j=id==='op-motion'?at(x+size*.06*f,y+size*.012*f):
              id==='op-zoomblur'?at(x-dx*.14*(f+k),y-dy*.14*(f+k)):
              at(cx+dx*spin[s][0]-dy*spin[s][1],cy+dx*spin[s][1]+dy*spin[s][0])
            const alpha=data[j+3]
            a+=alpha;r+=data[j]*alpha;g+=data[j+1]*alpha;b+=data[j+2]*alpha
          }
          out[i]=r/max(1,a);out[i+1]=g/max(1,a);out[i+2]=b/max(1,a);out[i+3]=a/9
          continue
        }
        case 'op-frost':
          u+=(noise(x,y)-.5)*size*k*.074
          v+=(noise(y,x)-.5)*size*k*.074
          break
        case 'op-rgb': case 'op-signal': {
          const signal=id==='op-signal'
          if(signal)u+=k*w*(.23*shift+.002*sin(ny*450+t*16))
          const du=signal?k*w*(.009+.03*abs(shift)):size*k*(.019+.008*sin(t*3.2))
          const dv=signal?0:.35*du*cos(2*t)
          const j=at(u,v)
          out[i]=data[at(u-du,v-dv)]
          out[i+1]=data[j+1]
          out[i+2]=data[at(u+du,v+dv)+2]
          out[i+3]=data[j+3]
          continue
        }
        case 'op-tear': {
          const row=fract(ny-.28*t)
          u+=k*w*((row<.18?.24*Math.exp(-row*16):0)+.012*sin(39*row))
          break
        }
        case 'op-blocks': {
          const a=floor(x*11/size),b=floor(y*16/size),step=floor(t*3)
          if(noise(a+step,b+step)>=.67){
            u+=size*k*.37*(noise(a+9,b+9)-.5)
            v+=size*k*.37*(noise(a-7,b-7)-.5)
          }
          break
        }
        case 'op-wave':
          u+=size*.042*k*sin(17*dy/size+2.7*t)
          v+=size*.042*k*cos(13*dx/size+2.2*t)
          break
        case 'op-reflection': {
          const depth=ny-.58
          const wave=depth<0?0:(.0008+.009*depth)*(sin(119*depth+t*4)+cos(226*depth-t*2.3))
          const j=at(x+w*wave,h*(.7-abs(depth)))
          const a0=data[i+3]*(1-k),a1=data[j+3]*k,lum=luma(j)*255
          for(let c=0;c<3;c++){
            const reflection=depth>0?(.25*lum+.75*data[j+c])*(.8-.68*depth):data[j+c]
            out[i+c]=(a0*data[i+c]+a1*reflection)/max(1,a0+a1)
          }
          out[i+3]=a0+a1
          continue
        }
        case 'op-kaleido': case 'op-fish': case 'op-swirl': case 'op-ripple': {
          const r=sqrt(dx*dx+dy*dy)/size
          if(id==='op-kaleido'){
            const a=abs(fract((Math.atan2(dy,dx)+t*.22)*3/PI)*PI/3-PI/6)+.6*sin(t*.6)+.21
            const j=at(cx+r*size*cos(a),cy+r*size*sin(a))
            const a0=data[i+3]*(1-k),a1=data[j+3]*k
            for(let c=0;c<3;c++)out[i+c]=(a0*data[i+c]+a1*data[j+c])/max(1,a0+a1)
            out[i+3]=a0+a1
            continue
          }
          if(id==='op-swirl'){
            const a=k*(3.3+sin(t*1.9))*max(0,1-r*1.7)**2
            u=cx+dx*cos(a)-dy*sin(a);v=cy+dx*sin(a)+dy*cos(a)
          }else{
            const f=id==='op-fish'?-.91*k*max(0,1-r*1.62):sin(54*r-5*t)*k*.037*smooth(0,.1,r)/max(.0001,r)
            u+=dx*f;v+=dy*f
          }
          break
        }
        default:{
          const lum=luma(i)
          const gx=luma(at(x+1,y))-luma(at(x-1,y)),gy=luma(at(x,y+1))-luma(at(x,y-1))
          const edge=sqrt(gx*gx+gy*gy)
          if(id==='op-sketch'){
            const f=.84+.16*lum-2.9*edge
            paint(i,f,f*.99,f*.963)
          }else if(id==='op-emboss'){
            const f=.5+(gx+gy)*1.75
            paint(i,f,f,f)
          }else if(id==='op-dots'){
            const rx=fract((dx*.858-dy*.514)*dotSize)-.5,ry=fract((dx*.514+dy*.858)*dotSize)-.5
            const s=smooth(-.05,.05,sqrt(rx*rx+ry*ry)-.61*sqrt(max(0,1-lum)))
            paint(i,.06+.94*s,.08+.86*s,.16+.64*s)
          }else{
            for(let c=0;c<3;c++){
              const v=data[i+c]/255
              let value=floor(v*3+.5)/3
              if(id==='op-comic'){
                const quant=floor(min(1,max(0,lum+1.38*(v-lum)))*6+.5)/6
                value=quant+(.045-quant)*smooth(.09,.32,edge)
              }else if(id==='op-neon'){
                const tint=.56+.44*cos(2*PI*(lum+(c===0?.12:c===1?.64:.81)))
                value=.02*v+tint*smooth(.02,.32,edge)+.66*smooth(.3,.75,edge)
              }
              out[i+c]=(v*(1-k)+min(1,max(0,value))*k)*255
            }
            out[i+3]=data[i+3]
          }
          continue
        }
      }
      const j=at(u,v)
      out[i]=data[j];out[i+1]=data[j+1];out[i+2]=data[j+2];out[i+3]=data[j+3]
    }
  }
  work.putImageData(result,0,0)
  ctx.drawImage(work.canvas,0,0,src.width,src.height)
}
