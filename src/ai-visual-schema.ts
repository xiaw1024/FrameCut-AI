import type { Command } from './ai-edits.ts'
import { filterCards, effectCards } from './look-library.ts'
import { transitions } from './transitions.ts'
import { motions } from './keyframes.ts'
import { textTemplates } from './typography-templates.ts'
import { textAnimations } from './typography-types.ts'

type Named = {id:string; name:string; category?:string}
export function check(ok:unknown,msg='请检查调整参数或数值范围'):asserts ok {
  if (!ok) throw Error(msg)
}

const normalize=(s:string)=>s.trim().toLowerCase().replace(/\s/g,'')
export function displayName(item:Named) {
  // Several entrances and exits have the same Chinese label.
  return item.id.startsWith('rev-') ? item.category+item.name : item.name
}
export function findItem<T extends Named>(items:readonly T[],name:unknown):T|undefined {
  if(typeof name!=='string'||!name.trim())return
  const key=normalize(name)
  return items.find(x=>x.id===key||normalize(displayName(x))===key||normalize(x.name)===key)
}
export const visualCatalog:Record<string,string[]>={
  filter:filterCards.map(displayName),effect:effectCards.map(displayName),
  junction:transitions.map(displayName),template:textTemplates.map(displayName),
  animation:textAnimations.map(displayName),motion:[...motions],
}
export const visualContract=[
  '以下画面和声音动作（不含 textStyle）按clip或主轨index定位，未指定则按选中或播放头，明确要求选中可用selectedOnly:true。明确批量用all:true（画面为主轨全部），不可与序号或选区混用。名称可用目录全名或id。数值强度、音量、位置、缩放和透明度为百分数，时间单位秒。',
  'filter(name,strength,disabled) 设置滤镜。effect(name,strength,speed=0.25~4,start,end,area=rect|ellipse|full,x,y,width,height,invert,order,disabled) 叠加或更新特效，时间相对片段，区域中心与宽高0~100，order从1起。两者可remove:true移除指定或省略名称清空。组合特效会替换滤镜和特效。',
  'junction(name,duration,easing=linear|smooth|in|out,smoothAudio,remove) 设置或移除转场，index或clip指定左侧镜头，默认最近接缝，不可仅限选中片段。',
  'compose(fit=contain|cover,x,y,scale,rotation,opacity,flip,shape=natural|circle|square|wide|portrait|none,radius,stroke,color,shadow,panX,panY,dock=左上|左下|右上|右下|居中) 位置以画面中心为原点，右下为正。keyframe(time,curve=linear|smooth|in|out|hold,x,y,scale,rotation,opacity) 在时间线绝对时间写入变换，或remove:true删除该帧、clear:true清空、motion指定预设。',
  'cutout(mode=chroma|person|none,color,tolerance,softness,spill,invert) 色键或人像抠图，颜色#RRGGBB。mix(volume=0~200,fadeIn,fadeOut,restoreAudio) 音量和片段淡入淡出，恢复原声才设restoreAudio:true。',
  '文字排版用 textStyle。template 与 animation 用目录名称，align=left|center|right，透明度为百分数，animationDuration 单位为秒。'
].join('\n')

export const fonts:Record<string,string>={
  'Microsoft YaHei':'微软雅黑',SimSun:'宋体',KaiTi:'楷体',SimHei:'黑体',FangSong:'仿宋',
  'Microsoft JhengHei':'微软正黑',Arial:'Arial',Georgia:'Georgia',Impact:'Impact',
  'Times New Roman':'Times New Roman','Courier New':'Courier New',Verdana:'Verdana',
}
export const lookupFont=(name:unknown)=>Object.keys(fonts).find(k=>k===name||fonts[k]===name)
type Spec = 'boolean'|'true'|'color'|readonly [number,number,boolean?]|readonly string[]|((v:unknown)=>boolean)
const amount=[0,100] as const, offset=[-100,100] as const, index=[1,100000,true] as const
const seconds=[0,86400] as const
const target={index,clip:index,all:'true'} as const
const layer={...target,selectedOnly:'true'} as const
const look={...layer,strength:amount,disabled:'boolean',remove:'true'} as const
const position={x:offset,y:offset,scale:[1,500],opacity:amount,rotation:[-360,360]} as const
const area={x:amount,y:amount,width:[1,100],height:[1,100],invert:'boolean'} as const
export const textSpecs={
  italic:'boolean',underline:'boolean',letterSpacing:[-200,1000],lineHeight:[.7,4],wrapWidth:[0,32768],
  strokeWidth:[0,512],shadowOpacity:amount,shadowBlur:[0,1024],shadowX:[-2048,2048],shadowY:[-2048,2048],
  backgroundOpacity:amount,radius:[0,2048],paddingX:[0,2048],paddingY:[0,2048],gradient:'boolean',
  gradientColor:'color',gradientAngle:[-360,360],glow:[0,1024],glowColor:'color',highlightColor:'color',
  animationDuration:[.05,3600],
} as const
const schema:Record<string,Record<string,Spec>>={
  filter:{...look,name:v=>!!findItem(filterCards,v)},
  effect:{...look,name:v=>!!findItem(effectCards,v),speed:[.25,4],start:seconds,end:seconds,area:['rect','ellipse','full'],...area,order:index},
  junction:{...target,name:v=>!!findItem(transitions,v),duration:[.01,5],easing:['linear','smooth','in','out'],smoothAudio:'boolean',remove:'true'},
  compose:{...layer,...position,fit:['contain','cover'],flip:'boolean',shape:['natural','circle','square','wide','portrait','none'],
    radius:[0,50],stroke:[0,40],color:'color',shadow:'boolean',panX:offset,panY:offset,dock:['左上','右上','左下','右下','居中']},
  keyframe:{...layer,...position,time:seconds,curve:['linear','smooth','in','out','hold'],remove:'true',clear:'true',motion:motions},
  cutout:{...layer,mode:['person','chroma','none'],color:'color',tolerance:amount,softness:amount,spill:amount,invert:'boolean'},
  mix:{...layer,volume:[0,200],fadeIn:seconds,fadeOut:seconds,restoreAudio:'true'},
  typography:{...layer,target:['title','caption','text'],template:v=>!!findItem(textTemplates,v),animation:v=>!!findItem(textAnimations,v),
    font:v=>!!lookupFont(v),align:['left','center','right'],...textSpecs},
}
export const visualFields:Record<string,string>=Object.fromEntries(
  Object.entries(schema).map(([op,fields])=>[op,Object.keys(fields).join(' ')]))
function fieldType(rule:Spec) {
  return rule==='true'||rule==='boolean'?'boolean':Array.isArray(rule)&&typeof rule[0]==='number'?'number':'string'
}
export const visualMcpFields:Record<string,Record<string,string>>=Object.fromEntries(
  Object.entries(schema).map(([op,fields])=>[op,Object.fromEntries(Object.entries(fields).map(([k,v])=>[k,fieldType(v)]))]))
function valid(rule:Spec,v:unknown) {
  if(rule==='true')return v===true
  if(rule==='boolean')return typeof v==='boolean'
  if(typeof rule!=='string'&&typeof rule!=='function'&&typeof rule[0]==='number')
    return typeof v==='number'&&Number.isFinite(v)&&v>=rule[0]&&v<=Number(rule[1])&&(!rule[2]||Number.isInteger(v))
  if(typeof v!=='string'||v.length>80||/[\u0000-\u001f]/.test(v))return false
  if(rule==='color')return /^#[0-9a-f]{6}$/i.test(v)
  if(typeof rule==='function')return rule(v)
  return rule.some(s=>s===v)
}
export function validateVisual(a:Command) {
  check(a&&typeof a==='object'&&(Object.getPrototypeOf(a)===null||Object.getPrototypeOf(a)===Object.prototype)&&
    Object.hasOwn(a,'op')&&typeof a.op==='string'&&Object.hasOwn(schema,a.op),'未知画面或声音工具')
  const fields=schema[a.op]
  for(const key of Reflect.ownKeys(a)){
    if(key==='op')continue
    check(typeof key==='string'&&Object.hasOwn(fields,key),'含有不支持的工具参数')
    check(valid(fields[key],a[key]),'请核对 '+a.op+' 的 '+key+' 参数、素材名称或允许范围')
  }
  const supplied=(...keys:string[])=>keys.some(k=>Object.hasOwn(a,k))
  const only=(...keys:string[])=>check(Object.keys(a).every(k=>k==='op'||Object.hasOwn(layer,k)||keys.includes(k)),'请分开执行存在冲突的调整')
  check(!(a.clip&&a.index)&&!(a.all&&(a.clip||a.index||a.selectedOnly)),'请指定唯一的调整范围')
  check(a.op==='keyframe'||Object.keys(a).some(k=>k!=='op'&&k!=='target'&&!Object.hasOwn(layer,k)),'请提供要修改的属性')
  if(a.remove)only(...(a.op==='keyframe'?['time']:['name']),'remove')
  switch(a.op){
    case 'effect': {
      check(a.name||a.remove,'请提供特效名称')
      if(findItem(effectCards,a.name)?.recipe)only('name')
      if(supplied(...Object.keys(area)))check(a.area==='rect'||a.area==='ellipse','请指定矩形或椭圆区域')
      if(a.area)check(!findItem(effectCards,a.name)?.id.startsWith('rev-'),'出入场动画不支持局部区域')
      if(a.end!==undefined)check(Number(a.end)>Number(a.start??0),'特效结束时间必须晚于开始时间')
      break
    }
    case 'compose':
      if(a.shape==='none')check(!supplied('radius','stroke','color','shadow','panX','panY','dock'),'请先启用画中画形状')
      if(a.dock)check(!supplied('x','y'),'停靠与自定义位置只能选择一种')
      if(a.fit)check(!supplied('scale','shape','dock'),'适配模式不能与缩放或画中画位置同时设置')
      break
    case 'keyframe':
      if(a.clear)only('clear')
      if(a.motion)only('motion')
      break
    case 'cutout':
      if(a.mode==='none')only('mode')
      if(a.mode==='person')check(!supplied('color','spill'),'人像抠图没有色键颜色和溢色参数')
      break
    case 'typography':
      check(!a.index,'index 是主轨镜头序号，请用 clip 指定文字片段，或用 textStyle 的 index 指定文字序号')
      check(!(a.gradient===false&&supplied('gradientColor','gradientAngle')),'设置渐变颜色或方向时不能关闭渐变')
  }
}
