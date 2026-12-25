import type { Command, Focus } from './ai-edits.ts'
import type { Clip, Project } from './model.ts'

// Command values use the same units as the inspector, not internal multipliers.
const controls = {
  scale:      {name:'缩放', min:1, max:500},
  rotation:   {name:'旋转', min:-360, max:360},
  opacity:    {name:'不透明度', min:0, max:100},
  brightness: {name:'亮度', min:0, max:200},
  contrast:   {name:'对比度', min:0, max:200},
  saturation: {name:'饱和度', min:0, max:200},
} as const
type Numeric = keyof typeof controls
const properties = [...Object.keys(controls),'flip'] as (Numeric|'flip')[]
export const clipFields = 'index '+properties.join(' ')+' relative selectedOnly'
const fields = new Set(['op',...clipFields.split(' ')])
export const clipContract = 'adjustClip 只调整一个画面，index 可选且为主轨镜头编号（从 1 开始），省略时处理已授权的选中画面或播放头下的主轨镜头，明确要求选中时传 selectedOnly:true。每次仅传一项 scale=1到500、opacity=0到100、brightness/contrast/saturation=0到200（百分数）、rotation=-360到360（度）或 flip:true（水平翻转）。数值默认绝对值，relative:true 表示增加指定百分点或旋转度数，减少或左转用负数。'

function ordinal(value:string){
  if (/^[1-9]\d{0,4}$/.test(value)) return Number(value)
  const digits='零一二三四五六七八九'
  if (/^[一二三四五六七八九]$/.test(value)) return digits.indexOf(value)
  const parts=/^([二三四五六七八九]?)十([一二三四五六七八九]?)$/.exec(value)
  if(parts) return 10*(parts[1]?digits.indexOf(parts[1]):1)+digits.indexOf(parts[2])
}

function validNumber(key:Numeric,value:number,relative:boolean){
  const {min,max}=controls[key]
  return Number.isFinite(value) && value<=max && (relative?value>=-max && value!==0:value>=min)
}

// Each phrase must be consumed completely. In particular, never extract the
// first number from a negation, a range or an instruction with a second verb.
export function parseClipAdjustment(request:string):Command|undefined {
  if (typeof request!=='string' || request.length>160) return
  const input=request.normalize('NFKC').trim()
  if (/[\r\n]|\d\s+\d/.test(input)) return
  let text=input.replace(/[ \t]+/g,'').replace(/[。!]$/,'').replace(/^(?:请(?:帮我)?|帮我|给我)?(?:把|将)?/,'')
  const command:Command={op:'adjustClip'}
  const numbered=/^(?:主轨)?第([一二三四五六七八九十\d]+)(?:个?(?:镜头|片段|画面|视频)|段(?:视频|画面|镜头)?|张(?:照片|图片))的?/.exec(text)
  if(numbered){
    const index=ordinal(numbered[1])
    if(!index || index>10000)return
    command.index=index
    text=text.slice(numbered[0].length).replace(/^画面的?/,'')
  } else {
    const subject=/^(当前|这个|该|选中的?|所选的?)?(?:镜头|视频|片段|画面|图片|照片)的?/.exec(text)
    if(subject){
      if(subject[1]?.includes('选'))command.selectedOnly=true
      text=text.slice(subject[0].length)
    }
  }
  if (/^(?:水平翻转|左右翻转|水平镜像|左右镜像)$/.test(text)) return {...command,flip:true}

  function number(key:Numeric,value:number,relative=false):Command|undefined {
    if (!validNumber(key,value,relative))return
    return {...command,[key]:value,...(relative?{relative:true}:{})}
  }
  const angle=/^(?:旋转(?:角度)?|角度)(?:调到|调至|调整为|设为|设置为|改为|到|至|为)(-?\d{1,3}(?:\.\d{1,2})?)(?:度|°)$/.exec(text)
  if(angle)return number('rotation',Number(angle[1]))
  const turn=/^(顺时针|逆时针|向右|向左|往右|往左|左|右)?(?:旋转|转动|转)(\d{1,3}(?:\.\d{1,2})?)(?:度|°)$/.exec(text)
  if(turn)return number('rotation',Number(turn[2])*(/逆|左/.test(turn[1])?-1:1),true)

  const percent=/^(.+?)(\d{1,3}(?:\.\d{1,2})?)(%|个百分点)$/.exec(text)
  if(!percent)return
  const amount=Number(percent[2])
  const property=/^(缩放比例|缩放|不透明度|亮度|对比度|饱和度)/.exec(percent[1])
  const verb=percent[1].slice(property?.[0].length??0)
  const key=property ? (Object.keys(controls) as Numeric[]).find(k=>controls[k].name===property[1].replace('比例','')) :
    /^(放大|缩小)/.test(verb)?'scale':undefined
  if(!key || (key!=='scale' && /放大|缩小/.test(verb)))return
  if (/^(?:提高|调高|调大|提升|增加|增大|放大|\+)$/.test(verb)) return number(key,amount,true)
  if (/^(?:降低|调低|调小|减少|减小|缩小|-)$/.test(verb)) return number(key,-amount,true)
  if (percent[3]==='%' && /^(?:(?:调|调整|设|设置|改|升|降|提高|调高|降低|调低|提升|增加|减少|放大|缩小)?(?:到|至|为)|改成|调成|设成|调整成)?$/.test(verb))
    return number(key,amount)
}

function check(ok:unknown,reason:string):asserts ok {
  if(!ok)throw new Error(reason)
}

function target(p:Project,index:number|undefined,focus:Focus) {
  // A hidden primary track must not silently redirect the edit to an overlay.
  const populated=new Set(p.clips.map(c=>c.trackId))
  const primary=p.tracks.findLast(t=>t.kind==='video' && populated.has(t.id))
  const lane=p.clips.filter(c=>c.trackId===primary?.id).sort((a,b)=>a.start-b.start)
  let clip:Clip|undefined
  if(index!==undefined)clip=lane[index-1]
  else if(focus.selected!==undefined)clip=p.clips.find(c=>c.id===focus.selected)
  else {
    check(Number.isFinite(focus.time) && focus.time>=0,'播放头位置无效')
    const hits=lane.filter(c=>c.start<=focus.time+1e-7 && focus.time<c.start+c.duration-1e-7)
    check(hits.length===1,'播放头下没有唯一的主轨镜头，请选中要调整的画面')
    clip=hits[0]
  }
  check(clip && (clip.kind==='image'||clip.kind==='video'),'找不到要调整的图片或视频镜头')
  check(focus.selected===undefined || clip.id===focus.selected,'镜头编号超出已授权的选中片段')
  const track=p.tracks.find(t=>t.id===clip.trackId)
  check(track?.kind==='video' && !track.hidden && !track.locked,'目标轨道已隐藏或锁定，无法调整')
  const n=lane.indexOf(clip)
  return {clip,label:n<0?'选中的画面':'主轨第 '+(n+1)+' 个镜头'}
}

export function validateClip(a:Command) {
  check(a && typeof a==='object' && !Array.isArray(a) && Object.hasOwn(a,'op') && a.op==='adjustClip' &&
    (Object.getPrototypeOf(a)===Object.prototype || Object.getPrototypeOf(a)===null) &&
    Reflect.ownKeys(a).every(k=>typeof k==='string' && fields.has(k)),'镜头调整包含不支持的字段')
  const keys=properties.filter(k=>Object.hasOwn(a,k))
  check(keys.length===1,'单条镜头调整只能指定一个画面属性')
  const key=keys[0]
  let index:number|undefined
  if(Object.hasOwn(a,'index')){
    check(typeof a.index==='number' && Number.isSafeInteger(a.index) && a.index>=1 && a.index<=10000,
      '请提供从 1 开始的整数镜头编号')
    index=a.index
  }
  if(Object.hasOwn(a,'relative'))check(typeof a.relative==='boolean' && key!=='flip','相对调整只适用于数值属性')
  const selectedOnly=Object.hasOwn(a,'selectedOnly')
  if(selectedOnly)check(a.selectedOnly===true,'选区限制只接受 selectedOnly:true')
  if(key==='flip'){
    check(a.flip===true,'水平翻转只接受 flip:true')
    return {key,index,selectedOnly} as const
  }
  const value=a[key],relative=Object.hasOwn(a,'relative') && a.relative===true
  check(typeof value==='number' && validNumber(key,value,relative),'请核对'+controls[key].name+'调整值和允许范围')
  return {key,index,selectedOnly,value,relative} as const
}

const display=(n:number)=>Number(n.toFixed(6))
export function adjustClip(p:Project,a:Command,focus:Focus):{project:Project;detail:string} {
  const {key,index,selectedOnly,value,relative}=validateClip(a)
  if(selectedOnly)check(!!focus.selected,'请先选中画面并授权仅调整选中片段')
  const {clip,label}=target(p,index,focus)
  let patch:Partial<Clip>,detail:string
  if(key==='flip'){
    patch={flip:!clip.flip}
    detail=label+' · '+(clip.flip?'取消水平翻转':'水平翻转')
  } else {
    check(!clip.keyframes?.length || !['scale','opacity','rotation'].includes(key),
      '该镜头已有变换关键帧，请在关键帧面板调整，已保留原动画')
    const {name,min,max}=controls[key]
    const factor=key==='rotation'?1:100,unit=key==='rotation'?'°':'%'
    const before=display(clip[key]*factor)
    const sum=relative?before+value:value
    const next=display(relative && key==='rotation'?sum%360:sum)
    check(Number.isFinite(next) && next>=min && next<=max,name+'调整后需要在 '+min+' 至 '+max+unit+' 之间')
    check(before!==next && (key!=='rotation'||(next-before)%360!==0),name+'与当前画面相同')
    patch={[key]:next/factor}
    detail=label+' · '+name+' '+before+unit+' → '+next+unit
  }
  return {project:{...p,clips:p.clips.map(c=>c===clip?{...c,...patch}:c)},detail}
}
