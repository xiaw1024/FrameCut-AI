import { lightLeak, flare, rays, sparkle, bokeh, bloom, vignette, prism, streak } from './atmosphere-light.ts'
import { rain, snow, fog, dust, fireflies, sakura, confetti, bubbles, embers } from './atmosphere-particles.ts'
import { grain, scratches, crt, vhs, dv, lines, super8, scope, filmstrip, instant, finder, rounded, neon, postcard } from './atmosphere-film.ts'
import type { Painter } from './atmosphere-utils.ts'

type Category = '光影' | '氛围' | '复古' | '边框'
type Preset = {
  id:string;name:string;category:Category;tags:string;strength:number;animated:boolean;featured:boolean
}

const painters = new Map<string, Painter>()
function preset(category: Category, key: string, name: string, tags: string, paint: Painter,
  strength = .8, animated = true, featured = false): Preset {
  const id = 'atm-' + key
  painters.set(id, paint)
  return { id, category, name, tags, strength, animated, featured }
}

export const atmospheres = [
  preset('光影','leak','胶片漏光','暖光 光晕 过曝 film light leak',lightLeak,.8,true,true),
  preset('光影','flare','镜头光晕','太阳 炫光 眩光 lens flare',flare,.78,true,true),
  preset('光影','rays','逆光光束','丁达尔 阳光 光线 耶稣光 sun rays',rays,.8),
  preset('光影','stars','十字星芒','闪闪发光 闪耀 星光 闪亮 sparkle glint',sparkle,.9,true,true),
  preset('光影','bokeh','散景光斑','梦幻 背景 虚化 气氛 光圈 bokeh',bokeh,.75),
  preset('光影','bloom','柔光泛光','柔焦 梦幻 朦胧 晕染 亮部 bloom glow',bloom,.75,false),
  preset('光影','vignette','暗角','暗边 聚焦 镜头 四角 vignette',vignette,.7,false,true),
  preset('光影','prism','棱镜彩虹','彩色 折射 色散 幻彩 prism rainbow',prism,.8),
  preset('光影','streak','蓝色光轨','电影 变形宽银幕 高光 拉丝 anamorphic flare streak',streak,.85),

  preset('氛围','rain','雨幕','下雨 雨丝 天气 rain',rain,.88,true,true),
  preset('氛围','snow','飘雪','雪花 下雪 冬天 天气 snow',snow,.9,true,true),
  preset('氛围','fog','云雾','烟雾 山雾 薄雾 雾气 天气 mist fog',fog,.8),
  preset('氛围','dust','浮尘','微尘 光尘 浮光 粒子 dust',dust,.86),
  preset('氛围','fireflies','萤火虫','发光 粒子 森林 夜景 firefly glow',fireflies,.93),
  preset('氛围','blossom','樱花飘落','落花 飘花 花瓣 春天 sakura petals',sakura,.95),
  preset('氛围','confetti','礼花彩纸','庆祝 彩带 派对 节日 confetti',confetti,.95),
  preset('氛围','bubbles','梦幻气泡','泡泡 水下 肥皂泡 bubbles',bubbles,.9),
  preset('氛围','embers','火花余烬','火星 燃烧 粒子 sparks embers',embers,.95),

  preset('复古','grain','胶片颗粒','噪点 电影质感 颗粒感 film grain noise',grain,.65,true,true),
  preset('复古','scratch','老电影划痕','旧胶片 怀旧 黑白 尘点 film scratch',scratches,.82),
  preset('复古','crt','老电视','显像管 电视机 复古 暗角 CRT television',crt,.86),
  preset('复古','vhs','VHS 录像带','模拟 信号 磁带 播放 录像机 tracking VHS tape',vhs,.85,true,true),
  preset('复古','dv','DV 摄像机','录制 屏显 数码 手持 录像 REC camcorder',dv,.95),
  preset('复古','scan','扫描线','条纹 像素屏 赛博 监控 scanlines',lines,.83),
  preset('复古','super8','8 毫米胶片','旧电影 胶片机 方孔 Super 8 film burn',super8,.93),

  preset('边框','scope','电影宽银幕','上下黑边 宽屏 电影感 遮幅 letterbox cinemascope',scope,.8,false,true),
  preset('边框','strip','胶卷边框','胶片 相机 负片 电影 打孔 filmstrip 35mm',filmstrip,.97,false),
  preset('边框','instant','拍立得','相纸 照片 白边 一次成像 instant polaroid',instant,1,false),
  preset('边框','finder','相机取景框','摄影 对焦 镜头 辅助线 viewfinder focus',finder,.94,false),
  preset('边框','round','圆角遮罩','圆角边缘 圆润 黑边 rounded matte',rounded,.62,false),
  preset('边框','neon','霓虹灯框','渐变 变色 发光 流光 neon border',neon,.89),
  preset('边框','postcard','电影明信片','明信片 极简 卡片 双线 标题框 postcard frame',postcard,.92,false),
]

/** Geometry uses a 1000-unit short side so portrait, landscape, proxy and
 * production renders share the same composition, phase and particle positions. */
export function drawAtmosphere(ctx:CanvasRenderingContext2D,source:HTMLCanvasElement,id:string,
  strength:number,time:number,_progress:number):void {
  const {width,height}=ctx.canvas
  if (!width || !height) return
  ctx.drawImage(source,0,0,width,height)
  const paint=painters.get(id)
  if (!paint || !(strength>0)) return
  const scale = Math.min(width,height)/1000
  const scene = {ctx,source,w:width/scale,h:height/scale,k:Math.min(1,strength),t:Number.isFinite(time)?time:0,scale}
  ctx.save()
  try {
    ctx.scale(scale,scale)
    // Source-atop preserves all alpha values of cutouts and transparent PNGs.
    ctx.globalCompositeOperation='source-atop'
    ctx.globalAlpha=scene.k
    paint(scene)
  } finally {
    ctx.restore()
    ctx.beginPath()
  }
}
