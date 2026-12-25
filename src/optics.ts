import { drawOpticShader } from './optics-shader.ts'
import { drawWarpFallback } from './optics-fallback.ts'

type Context = CanvasRenderingContext2D
type Optic = {
  id:string; name:string; category:string; tags:string
  featured?:boolean; animated?:boolean; strength?:number
}

function preset(key:string, name:string, category:string, tags:string, strength:number, animated=false, featured=false): Optic {
  return {id:'op-'+key, name, category, tags, strength, animated, featured}
}

export const optics: Optic[] = [
  preset('push', '缓慢推进', '运镜', '镜头 推近 放大 拉近 zoom in ken burns', .65, true, true),
  preset('pull', '镜头拉远', '运镜', '缩小 远离 后退 zoom out', .65, true),
  preset('pan', '横向摇镜', '运镜', '左右 平移 运镜 平滑 pan slide', .7, true),
  preset('orbit', '环绕漂移', '运镜', '悬浮 环绕 平移 漂浮 drift orbit', .56, true),
  preset('shake', '手持抖动', '运镜', '手持 震动 颤抖 相机 震屏 handheld shake', .48, true, true),
  preset('beat', '节奏变焦', '运镜', '卡点 心跳 脉冲 节拍 放大 zoom pulse beat', .6, true, true),
  preset('roll', '旋转摇摆', '运镜', '旋转 倾斜 晃动 旋镜 roll rotate', .45, true),
  preset('blur', '高斯模糊', '模糊', '朦胧 虚化 失焦 gaussian blur', .5, false, true),
  preset('soft', '梦幻柔焦', '模糊', '朦胧 柔光 梦境 柔化 soft focus diffusion', .68),
  preset('motion', '动感模糊', '模糊', '运动 拖影 横向 速度 motion blur', .55),
  preset('zoomblur', '径向模糊', '模糊', '变焦 推拉 放射 冲击 zoom radial blur', .52),
  preset('mini', '移轴微缩', '模糊', '玩具城市 景深 模型 tilt shift miniature', .7),
  preset('spinblur', '旋转模糊', '模糊', '旋焦 旋涡 镜头 spin blur', .47),
  preset('mosaic', '像素马赛克', '模糊', '打码 像素化 低分辨率 pixelate mosaic', .45, false, true),
  preset('frost', '磨砂玻璃', '扭曲', '结霜 玻璃 毛玻璃 扰动 frosted glass', .5),
  preset('rgb', 'RGB 色差', '故障', '色散 红蓝分离 色彩偏移 故障风 chromatic aberration split', .56, true, true),
  preset('signal', '信号故障', '故障', '故障风 信号干扰 数字 错位 glitch distortion', .64, true, true),
  preset('tear', '画面撕裂', '故障', '横纹 波动 撕裂 错层 tracking tearing scan', .59, true),
  preset('echo', '灵魂出窍', '故障', '残影 分身 重影 幽灵 ghost echo', .68, true),
  preset('blocks', '数据错乱', '故障', '数码 残块 压缩 破碎 色块 block glitch datamosh', .72, true),
  preset('dual', '左右双屏', '分屏', '双格 竖切 二分屏 split dual', 1),
  preset('triple', '横向三屏', '分屏', '三格 上中下 三分屏 triptych split', 1),
  preset('quad', '四宫格', '分屏', '四屏 四格 画中画 grid 2x2', 1),
  preset('nine', '九宫格', '分屏', '九格 九屏 平铺 grid 3x3', 1),
  preset('mirror', '左右镜像', '分屏', '反射 对称 折叠 mirror symmetry', 1),
  preset('reflection', '水面倒影', '分屏', '湖面 波光 反射 上下镜像 water reflection', .85, true),
  preset('kaleido', '万花筒', '分屏', '多重镜像 几何 kaleidoscope kaleido', .95, true),
  preset('wave', '波浪扭曲', '扭曲', '扭动 液化 波形 水波 宽幅 sine wave', .58, true),
  preset('fish', '鱼眼镜头', '扭曲', '广角 凸透镜 变形 鱼眼 fisheye bulge', .69),
  preset('swirl', '旋涡', '扭曲', '漩涡 旋转 扭转 扭动 swirl vortex', .6, true),
  preset('ripple', '水波涟漪', '扭曲', '水面 波纹 波动 震波 ripple water', .68, true),
  preset('comic', '漫画描边', '艺术', '描线 动漫 卡通 二次元 插画 comic cartoon anime', .84, false, true),
  preset('sketch', '铅笔素描', '艺术', '手绘 黑白 线稿 白描 pencil sketch drawing', .98),
  preset('emboss', '浮雕', '艺术', '雕刻 凹凸 立体 金属 emboss relief', .88),
  preset('dots', '印刷网点', '艺术', '报纸 漫画 半调 波普 网格 halftone pop art dots', .86),
  preset('poster', '色阶海报', '艺术', '版画 海报化 色调分离 插画 posterize stencil', .95),
  preset('neon', '霓虹轮廓', '艺术', '电光 边缘 发光 赛博 neon edges', .96),
  preset('invert', '负片反转', '艺术', '反色 反相 底片 胶片 negative invert', 1),
]

const names = new Set(optics.map(item=>item.id))
const tau = Math.PI*2
const unit = (n:number) => Math.min(1,Math.max(0,n))

// Fill the destination even at the largest roll angle, accounting for tall frames.
function camera(ctx:Context, src:HTMLCanvasElement, zoom:number, dx=0, dy=0, angle=0) {
  const {width:w,height:h} = src
  const cos = Math.abs(Math.cos(angle)), sin = Math.abs(Math.sin(angle))
  const ax = 1 + 2 * Math.abs(dx), ay = 1 + 2 * Math.abs(dy)
  const scale = Math.max(zoom,ax*cos + ay*h/w*sin,ay*cos + ax*w/h*sin)
  ctx.save()
  ctx.translate(w*(.5+dx),h*(.5+dy))
  ctx.rotate(angle)
  ctx.scale(scale,scale)
  ctx.drawImage(src,-w/2,-h/2)
  ctx.restore()
}

function move(ctx:Context, src:HTMLCanvasElement, id:string, k:number, t:number, p:number) {
  const ease = .5-.5*Math.cos(Math.PI*p)
  switch (id) {
    case 'op-push': camera(ctx,src,1 + k*(.035 + .48*ease)); break
    case 'op-pull': camera(ctx,src,1 + k*(.035 + .48*(1-ease))); break
    case 'op-pan': camera(ctx,src,1 + k*.48,k*.23*(1-2*ease)); break
    case 'op-orbit': camera(ctx,src,1+k*.23,k*.085*Math.cos(t*1.24),k*.073*Math.sin(t*1.24),k*.025*Math.sin(t*1.24)); break
    case 'op-shake': {
      const x=.022*Math.sin(14.2*t+1.2)+.009*Math.cos(32*t)+.005*Math.sin(46.4*t)
      const y=.025*Math.sin(18.3*t)+.011*Math.cos(34.2*t)
      const r=.017*Math.sin(15.1*t+.4)+.012*Math.cos(23.9*t)
      camera(ctx,src,1+k*.15,k*x,k*y,k*r)
      break
    }
    case 'op-beat': camera(ctx,src,1+k*(.045+.37*(.5+.5*Math.cos(1.8*tau*t))**3)); break
    case 'op-roll': {
      const ratio = src.width / src.height
      const a = .24 * k
      const z = Math.cos(a)+Math.max(ratio,1/ratio)*Math.sin(a)
      camera(ctx,src,z,0,0,a*Math.sin(t*2+.25))
      break
    }
  }
}

// Weighted premultiplied composition keeps a semi-transparent input translucent.
function mix(ctx:Context, src:HTMLCanvasElement, ratio:number, paint:()=>void) {
  ctx.save()
  if (ratio<1) {
    ctx.globalAlpha=1-ratio
    ctx.drawImage(src,0,0)
    ctx.globalCompositeOperation='lighter'
  }
  ctx.globalAlpha=ratio
  paint()
  ctx.restore()
}

let focusLayer: Context | undefined
function blur(ctx:Context,src:HTMLCanvasElement,id:string,k:number) {
  const {width:w,height:h} = src
  const radius=Math.min(w,h)*k*(id==='op-blur'?.034:.018)
  const soft=id==='op-soft'
  const mini=id==='op-mini'
  if (!focusLayer) focusLayer=document.createElement('canvas').getContext('2d')!
  const layer=focusLayer
  // Pad using mirrored source edges so blur does not expose transparent borders.
  const small = Math.max(.035, Math.min(1, 5 / radius))
  const pad=Math.ceil(radius*small*3)+1
  const sw=Math.max(1,Math.round(w*small)),sh=Math.max(1,Math.round(h*small))
  const ww=sw+2*pad,hh=sh+2*pad
  if (layer.canvas.width!==ww || layer.canvas.height!==hh) {layer.canvas.width=ww;layer.canvas.height=hh}
  layer.clearRect(0,0,ww,hh)
  layer.save()
  const back=scratch(ww,hh)
  back.save()
  back.translate(pad,pad)
  for(let x=-1;x<=1;x++) for(let y=-1;y<=1;y++) {
    back.save()
    back.translate(x===1?2*sw:0,y===1?2*sh:0)
    back.scale(x?-1:1,y?-1:1)
    back.drawImage(src,0,0,sw,sh)
    back.restore()
  }
  back.restore()
  layer.filter='blur('+(radius*small)+'px)'+(soft?' brightness(1.15) saturate(1.14)':'')
  layer.drawImage(back.canvas,0,0)
  layer.restore()
  mix(ctx,src,soft?k*.62:1,()=>ctx.drawImage(layer.canvas,pad,pad,sw,sh,0,0,w,h))
  if (mini) {
    const detail=scratch(w,h)
    detail.save()
    detail.filter='saturate('+(1+k*.4)+')'
    detail.drawImage(src,0,0)
    detail.filter='none'
    const mask=detail.createLinearGradient(0,0,0,h)
    mask.addColorStop(.2,'transparent')
    mask.addColorStop(.45,'black')
    mask.addColorStop(.64,'black')
    mask.addColorStop(.91,'transparent')
    detail.globalCompositeOperation='destination-in'
    detail.fillStyle=mask
    detail.fillRect(0,0,w,h)
    detail.restore()
    ctx.globalCompositeOperation='destination-out'
    ctx.fillStyle=mask
    ctx.fillRect(0,0,w,h)
    ctx.globalCompositeOperation='lighter'
    ctx.drawImage(detail.canvas,0,0)
  }
}

let buffer: Context | undefined
function scratch(w:number,h:number) {
  if (!buffer) buffer = document.createElement('canvas').getContext('2d')!
  if (buffer.canvas.width!==w || buffer.canvas.height!==h) {buffer.canvas.width=w;buffer.canvas.height=h}
  else buffer.clearRect(0,0,w,h)
  return buffer
}

function mosaic(ctx:Context,src:HTMLCanvasElement,k:number) {
  const size=Math.max(1,Math.min(src.width,src.height)*(.004+.087*k*k))
  const w=Math.max(1,Math.round(src.width/size)),h=Math.max(1,Math.round(src.height/size))
  const small=scratch(w,h)
  small.imageSmoothingQuality='high'
  small.drawImage(src,0,0,w,h)
  ctx.imageSmoothingEnabled=false
  ctx.drawImage(small.canvas,0,0,src.width,src.height)
}

function tile(ctx:Context,src:HTMLCanvasElement,id:string,k:number) {
  const {width:w,height:h}=src
  mix(ctx,src,k,()=>{
    if (id==='op-quad'||id==='op-nine') {
      const n=id==='op-quad'?2:3
      const tile=scratch(Math.ceil(w/n),Math.ceil(h/n))
      tile.imageSmoothingQuality='high'
      tile.drawImage(src,0,0,tile.canvas.width,tile.canvas.height)
      const pattern=ctx.createPattern(tile.canvas,'repeat')
      if(pattern){
        ctx.fillStyle=pattern
        ctx.fillRect(0,0,w,h)
      }
      return
    }
    const nx=id==='op-triple'?1:2
    const ny=id==='op-triple'?3:1
    const sw=w/nx,sh=h/ny
    for(let y=0;y<ny;y++) for(let x=0;x<nx;x++) {
      const x0=Math.round(w*x/nx),x1=Math.round(w*(x+1)/nx)
      const y0=Math.round(h*y/ny),y1=Math.round(h*(y+1)/ny)
      if (x0===x1||y0===y1) continue
      const mirror=id==='op-mirror'
      ctx.save()
      if (mirror && x===1) {ctx.translate(x0+x1,0);ctx.scale(-1,1)}
      ctx.drawImage(src,mirror?0:(w-sw)/2,(h-sh)/2,sw,sh,x0,y0,x1-x0,y1-y0)
      ctx.restore()
    }
  })
}

export function drawOptic(ctx:Context, source:HTMLCanvasElement, id:string, strength:number,time:number,progress:number):void {
  const k=unit(strength)
  if (!k || !names.has(id)) {
    ctx.drawImage(source,0,0)
    return
  }
  const t=Number.isFinite(time)?time:0
  ctx.save()
  try {
    switch(id){
      case 'op-push': case 'op-pull': case 'op-pan': case 'op-orbit': case 'op-shake': case 'op-beat': case 'op-roll':
        move(ctx,source,id,k,t,unit(progress))
        break
      case 'op-blur': case 'op-soft': case 'op-mini':
        blur(ctx,source,id,k)
        break
      case 'op-mosaic': mosaic(ctx,source,k); break
      case 'op-dual': case 'op-triple': case 'op-quad': case 'op-nine': case 'op-mirror':
        tile(ctx,source,id,k)
        break
      case 'op-echo':
        mix(ctx,source,k*.52,()=>camera(ctx,source,1.19+.14*Math.sin(t*3),.034*Math.sin(t*2.2),.019*Math.cos(t*2.6)))
        break
      case 'op-invert':
        ctx.filter='invert('+k+')'
        ctx.drawImage(source,0,0)
        break
      default:
        if (!drawOpticShader(ctx,source,id,k,t)) drawWarpFallback(ctx,source,id,k,t)
    }
  } finally { ctx.restore() }
}
