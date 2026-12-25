import type { Command } from './ai-edits.ts'
import { effectCards,filterCards } from './look-library.ts'
import { transitions } from './transitions.ts'
import { textTemplates } from './typography-templates.ts'
import { textAnimations } from './typography-types.ts'
import { motions } from './keyframes.ts'
import { findItem,lookupFont,validateVisual } from './ai-visual-schema.ts'

const ordinal=(s:string)=>/^\d+$/.test(s)?Number(s):'零一二三四五六七八九十'.indexOf(s)
const alias:Record<string,string>={下雪:'飘雪',雪花:'飘雪',下雨:'雨幕',马赛克:'像素马赛克',模糊:'高斯模糊',
  叠化:'交叉溶解',溶解:'交叉溶解',黑场:'淡入黑场',白场:'淡入白场',翻页:'书页翻转',甩镜:'快速甩镜',故障:'数字故障'}

// Only fully understood statements use the local shortcut. Advice, questions,
// combined instructions and references to other clips stay on the chat path.
export function parseVisual(input:string):Command|undefined {
  if(typeof input!=='string'||input.length>180||/[\n?？]|不要|不想|不加|不改|不做|别|禁止|保持|如果|是否|怎么|如何|能否|可以|想问|请问|\d\s+\d/.test(input))return
  let s=input.normalize('NFKC').replace(/\s/g,'').replace(/[。!]$/,'').replace(/^(?:请你|请|帮我|再|把|给|将|为|对)+/,'')
    .replace(/[「“"]([^」”"]+)[」”"]/g,'$1')
  const target:Record<string,number|boolean>={}
  const pair=/^(?:在)?第([一二三四五六七八九十\d]+)(?:个)?(?:镜头|片段|视频)?(?:与|和|跟)第?([一二三四五六七八九十\d]+)(?:个)?(?:镜头|片段|视频)(?:之间|中间)/.exec(s)
  const numbered=/^(?:主轨)?第([一二三四五六七八九十\d]+)个?(?:镜头|片段|视频|画面)(?:后面|之后|后)?的?/.exec(s)
  if(pair){
    if(ordinal(pair[1])+1!==ordinal(pair[2]))return
    target.index=ordinal(pair[1]);s=s.slice(pair[0].length)
  }else if(numbered){
    target.index=ordinal(numbered[1]);s=s.slice(numbered[0].length)
  }else{
    const scope=/^(全部|所有|全片|选中的?|所选的?|当前|这个)?(?:的)?(?:镜头|画面|片段|视频)?(?:的)?/.exec(s)!
    if(/全|所有/.test(scope[1]))target.all=true
    if(/选/.test(scope[1]))target.selectedOnly=true
    s=s.slice(scope[0].length)
  }
  const build=(op:string,fields:Record<string,unknown>):Command|undefined=>{
    if(pair&&op!=='junction')return
    const a={op,...target,...fields}
    try{validateVisual(a);return a}catch{return}
  }
  const del=/^(?:删除|移除|清空|去掉|取消|关掉|关闭)(全部|所有)?(?:的)?(.{0,48}?)(滤镜|特效|转场|抠图|抠像|关键帧)$/.exec(s)
  if(del){
    const [,all,name,kind]=del
    if(kind==='关键帧')return name?undefined:build('keyframe',all?{clear:true}:{remove:true})
    if(all&&kind==='转场')target.all=true
    if(kind==='抠图'||kind==='抠像')return name?undefined:build('cutout',{mode:'none'})
    return build(kind==='滤镜'?'filter':kind==='特效'?'effect':'junction',{remove:true,...name?{name}:{}})
  }
  const title=/^(标题|字幕|文字|文本)(?:的)?(?:字体|动画|模板|样式)?(?:套用|换成|改为|改成|用|设为|使用|加上|加个|加|添加|开启)(.+?)(?:字体|文字模板|文字动画|模板|样式|动画|效果)?$/.exec(s)
  if(title){
    const target=title[1]==='标题'?'title':title[1]==='字幕'?'caption':'text'
    const name=title[2]
    if(findItem(textAnimations,name))return build('typography',{target,animation:name})
    if(findItem(textTemplates,name))return build('typography',{target,template:name})
    if(lookupFont(name))return build('typography',{target,font:name})
    return
  }
  const add=/^(?:都|统一)?(?:加上|加入|添加|加个|加|应用|使用|套用|改成|改为|换成|设为|开启|打开|设置|用|做个)(?:一个|个)?/
  const original=s
  s=s.replace(add,'')
  let m=/^(?:在)?(?:第?(\d+(?:\.\d+)?)秒)?(?:处)?(?:加上|加|打|添加|插入|设置)?(?:一个|个)?关键帧$/.exec(s)
  if(m&&(m[1]||original!==s||/打|加|插入|设置/.test(s)))return build('keyframe',m[1]?{time:+m[1]}:{})
  if(/^(?:绿幕|蓝幕|人像|人物|智能)(?:抠像|抠图|去背景)$/.test(s))
    return build('cutout',/幕/.test(s)?{mode:'chroma',color:s.startsWith('蓝')?'#0000ff':'#00ff00'}:{mode:'person'})
  if(/^(?:恢复视频原声|恢复原声)$/.test(s))return build('mix',{restoreAudio:true})
  if(/^(?:适应|填满|铺满)(?:画面|画布|屏幕)?$/.test(s))return build('compose',{fit:s.startsWith('适应')?'contain':'cover'})
  m=/^(左上|右上|左下|右下|居中)?(?:角)?(圆形|方形|横屏|竖屏)?画中画$/.exec(s)
  if(m&&(m[1]||m[2]))return build('compose',{dock:m[1]||'右下',shape:m[2]==='圆形'?'circle':m[2]==='方形'?'square':m[2]==='横屏'?'wide':m[2]==='竖屏'?'portrait':'natural',scale:32})
  if(motions.some(v=>v===s.replace(/运镜$/,''))&&(s.endsWith('运镜')||target.index))return build('keyframe',{motion:s.replace(/运镜$/,'')})
  m=/^(?:音量(?:改为|设为|调到|调整为|调成|改成|为)?)(\d+(?:\.\d+)?)%$/.exec(s)
  if(m&&Object.keys(target).length)return build('mix',{volume:+m[1]})
  if(s==='静音'&&Object.keys(target).length)return build('mix',{volume:0})
  const strength=/^滤镜强度(?:设为|调到|调整到|改成|改为|为)?(\d+(?:\.\d+)?)%$/.exec(s)
  if(strength)return build('filter',{strength:+strength[1]})
  const modify=/^(滤镜|特效|转场)(?:设为|换成|改为|改成|调成|用|设置为|:)(.{1,40})$/.exec(s)
  if(modify)s=modify[2]+modify[1]
  const prefix=/^(\d+(?:\.\d+)?)秒的?(.{1,40}转场)$/.exec(s)
  if(prefix)s=prefix[2]+prefix[1]+'秒'
  m=/^(.{1,40}?)(滤镜|特效|转场)(?:,?(?:强度|时长|持续)?(?:设为|调到|为)?(\d+(?:\.\d+)?)(%|秒))?$/.exec(s)
  if(!m)return
  const name=Object.hasOwn(alias,m[1])?alias[m[1]]:m[1],kind=m[2]
  if(kind==='转场'){
    if(m[4]==='%'||!findItem(transitions,name))return
    return build('junction',{name,...m[3]?{duration:+m[3]}:{}})
  }
  if(m[4]==='秒'||!findItem(kind==='特效'?effectCards:filterCards,name))return
  return build(kind==='特效'?'effect':'filter',{name,...m[3]?{strength:+m[3]}:{}})
}
