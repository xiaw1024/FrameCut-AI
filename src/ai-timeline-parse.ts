import type {Command} from './ai-edits.ts'

const colors:Record<string,string>={蓝:'#0000ff',红:'#ff0000',黑:'#000000',白:'#ffffff',黄:'#ffff00',绿:'#00ff00',灰:'#808080'}
const kind=(s:string)=>s.startsWith('音')?'audio':s.startsWith('视')?'video':'text'
const digits='零一二三四五六七八九'
function chinese(s:string){
 const t=s.replaceAll('两','二')
 if(t.length===1&&t!=='十')return digits.indexOf(t)
 const [a,b]=t.split('十')
 return (a?digits.indexOf(a):1)*10+(b?digits.indexOf(b):0)
}
const decimals='(\\d+(?:\\.\\d+)?)'
const change='(?:设为|设置为|设成|设置成|改为|改成|调成|调整为|调整到|调到|调为|改到|变成|变为|到|至|为)'
const addAsset='(?:素材库(?:里|中)?的?)?第(\\d+)(?:个|段|条|张)?素材'
const clipNoun='(?:镜头|片段|视频|画面)'
const clipRef=new RegExp('^(?:第(\\d+)(?:个|段|条)?'+clipNoun+'|第(\\d+)段|片段编号(\\d+)|(选中的?|所选的?|当前选中的?)(?:'+clipNoun+'|音频|图片|文字|字幕)|(?:当前|这个|该)'+clipNoun+')的?')
const commands:Record<string,string>={
 波纹删除:'rippleDelete',删除:'delete',移除:'delete',复制:'duplicate',分离音频:'extractAudio',提取音频:'extractAudio',
 恢复视频原声:'restoreAudio',恢复原声:'restoreAudio',取消静音:'unmute',静音:'mute',切开:'split',分割:'split',
}
const tracks:Record<string,string>={
 取消静音:'unmute',静音:'mute',隐藏:'hide',显示:'show',锁定:'lock',上移:'up',下移:'down',
 删除空:'removeEmpty',闭合间隙:'closeGaps',消除空隙:'closeGaps',消除间隙:'closeGaps',
}
function exactVerb(s:string,verbs:Record<string,string>){
 for(const [verb,action] of Object.entries(verbs)){
  if(s.startsWith(verb))return {action,subject:s.slice(verb.length)}
  if(s.endsWith(verb))return {action,subject:s.slice(0,-verb.length)}
 }
}

function clipTarget(subject:string){
 const m=clipRef.exec(subject)
 if(!m)return
 const target=m[1]||m[2]?{index:+(m[1]||m[2])}:m[3]?{clip:+m[3]}:m[4]?{selectedOnly:true}:{}
 return {target,rest:subject.slice(m[0].length)}
}
function clipCommand(s:string):Command|undefined{
 const detach=s.match(/^(?:从)?(.+?)(?:中)?(?:分离|提取)(?:出)?(?:原声|音频)$/)??s.match(/^(?:分离|提取)(.+?)的?(?:原声|音频)$/)
 if(detach){
  const subject=clipTarget(detach[1])
  if(subject&&!subject.rest)return {op:'timelineClip',action:'extractAudio',...subject.target}
 }
 const verb=exactVerb(s.replace(/复制(?:一份|一个|一遍)$/,'复制'),commands)
 if(verb){
  const explicit=clipTarget(verb.subject)
  if(explicit&&!explicit.rest)return {op:'timelineClip',action:verb.action,...explicit.target}
  if(verb.subject===''&&['extractAudio','restoreAudio'].includes(verb.action))
   return {op:'timelineClip',action:verb.action}
 }
 const focused=clipTarget(s)
 const value=focused?.rest??s
 const cmd={op:'timelineClip',...focused?.target}
 let m=value.match(new RegExp('^(?:播放)?(?:速度|倍速|变速|加速|减速)?'+change+'?'+decimals+'(?:倍速?|x)(?:播放)?$','i'))
 if(m&&(focused||/速|播放/.test(value)))return {...cmd,action:'speed',speed:+m[1]}
 m=value.match(new RegExp('^(?:(?:持续)?时长|剪短|延长|缩短|截短)'+change+'?'+decimals+'秒$'))
 if(m)return {...cmd,action:'duration',duration:+m[1]}
 if(!focused)return
 m=value.match(/^(?:裁掉|剪掉|截掉|去掉|移除|删除|裁去|剪去)(前|后|开头|结尾|末尾)(\d+(?:\.\d+)?)秒$/)
 if(m)return {...cmd,action:/前|开头/.test(m[1])?'trimStart':'trimEnd',duration:+m[2]}
 m=value.match(/^(移动|移|挪|复制)(?:到|至)第?(\d+(?:\.\d+)?)秒$/)
 if(m)return {...cmd,action:m[1]==='复制'?'duplicate':'move',time:+m[2]}
 m=value.match(/^(移动|移|挪|复制)(?:到|至)第?(\d+)轨(?:道)?$/)
 if(m)return {...cmd,action:m[1]==='复制'?'duplicate':'move',track:+m[2]}
 m=value.match(/^(?:在|从)第?(\d+(?:\.\d+)?)秒(?:处)?(?:切开|切一刀|分割)$/)
 if(m)return {...cmd,action:'split',time:+m[1]}
 m=value.match(/^(?:裁掉|剪掉|移除)第?(\d+(?:\.\d+)?)秒(?:之)?(前|后)(?:的部分)?$/)
 if(m)return {...cmd,action:m[2]==='前'?'trimStart':'trimEnd',time:+m[1]}
 m=value.match(/^(起点|入点|结束点|终点|出点)(?:裁到|设为|改为|调整到|调到|改到)第?(\d+(?:\.\d+)?)秒$/)
 if(m)return {...cmd,action:/起|入/.test(m[1])?'trimStart':'trimEnd',time:+m[2]}
 m=value.match(/^背景(?:改为|换成|使用|设为)第(\d+)(?:个|张)?素材$/)
 if(m)return {...cmd,action:'background',asset:+m[1]}
}

// Match whole, unambiguous commands only. Advice, questions, negations and
// multi-part instructions must remain available to the conversational path.
export function readTimeline(input:string):Command|undefined{
 if(typeof input!=='string'||input.length>240||/[？?\r\n]/.test(input))return
 const clean=input.normalize('NFKC').trim().replace(/[。!]+$/,'').replace(/^(?:请你|请|帮我|给我|将|把|给)+/,'').trim()
 const rename=clean.match(/^(?:工程|项目)(?:名称|名|名字)?(?:改名为|重命名为|改成|改为|设为|叫)\s*(?:「([^」]+)」|“([^”]+)”|"([^"]+)")$/)
 if(rename)return {op:'timelineProject',name:rename[1]||rename[2]||rename[3]}
 if(/\d\s+\d|不要|不能|禁止|别|不改|除非|如果|是否|如何|建议|怎么|可以|能否|吗|嘛|呢|再来/.test(clean))return
 const s=clean.replace(/\s+/g,'').replace(/第([一二两三四五六七八九]?十[一二三四五六七八九]?|[一二两三四五六七八九])(?=[个段条张轨秒镜片视频音字文])/g,(_,n)=>'第'+chinese(n))
  .replace(/([一二两三四五六七八九]?十[一二三四五六七八九]?|[一二两三四五六七八九])(?=秒|倍)/g,(_,n)=>String(chinese(n)))
 let m=s.match(new RegExp('^(?:工程|项目|画布|视频)?(?:分辨率|尺寸|大小)'+change+'?(\\d+)[xX×*](\\d+)$'))
 if(m)return {op:'timelineProject',width:+m[1],height:+m[2]}
 m=s.match(new RegExp('^(?:工程|项目|视频)?帧率'+change+'?(\\d+)(?:帧|fps)?$','i'))
 if(m)return {op:'timelineProject',fps:+m[1]}
 m=s.match(new RegExp('^(?:工程|项目|画布)背景色?'+change+'?(#[a-fA-F0-9]{6}|[蓝红黑白黄绿灰]色?)$'))
 if(m)return {op:'timelineProject',background:m[1].startsWith('#')?m[1]:colors[m[1][0]]}
 if(/^(?:清除|清空|移除|删除)(?:所有|全部)(?:时间轴)?标记$/.test(s))return {op:'timelineMarker',action:'clear'}
 m=s.match(/^(?:删除|移除|清除)(?:在)?第?(\d+(?:\.\d+)?)秒(?:处|上)?的?标记$/)
 if(m)return {op:'timelineMarker',action:'remove',time:+m[1]}
 if(/^(?:删除|清除|移除)当前标记$/.test(s))return {op:'timelineMarker',action:'remove'}
 if(/^(?:清除|取消|清空)(?:播放|导出)?区间$/.test(s))return {op:'timelineRange',action:'clear'}
 m=s.match(/^(?:设置|选择|设定|调整)?(?:播放|导出)?区间(?:为|到|设为|改为|设置为|调整到)?(?:从)?第?(\d+(?:\.\d+)?)秒?(?:到|至|–|-)第?(\d+(?:\.\d+)?)秒$/)
  ??s.match(/^(?:设置|选取|从)?第?(\d+(?:\.\d+)?)秒?(?:到|至|–|-)第?(\d+(?:\.\d+)?)秒(?:作为|为|设为|设置为)(?:播放|导出)?区间$/)
 if(m)return {op:'timelineRange',action:'set',start:+m[1],end:+m[2]}
 m=s.match(/^(?:设置|设定)?(?:播放|区间)?(入点|出点)(?:(?:改为|设为|为|到|设置在|在)?第?(\d+(?:\.\d+)?)秒)?$/)
 if(m)return {op:'timelineRange',action:m[1]==='入点'?'in':'out',...(m[2]?{time:+m[2]}:{})}
 m=s.match(/^(?:新增|新建|增加|添加|加)(?:一条|一个|一根|个|条)?(视频|音频|文字|文本|字幕|音)轨道?$/)
 if(m)return {op:'timelineTrack',action:'add',kind:kind(m[1])}
 const trackVerb=exactVerb(s,tracks)
 if(trackVerb){
  const {subject,action}=trackVerb
  m=subject.match(/^第(\d+)(?:条|个|段)?(视频|音频|音|文本|字幕|文字)?轨道?$/)
  if(m)return {op:'timelineTrack',action,...(m[2]?{kind:kind(m[2]),index:+m[1]}:{track:+m[1]})}
  m=subject.match(/^(视频|音频|音|文本|字幕|文字)轨道?(\d+)$/)
  if(m)return {op:'timelineTrack',action,kind:kind(m[1]),index:+m[2]}
 }
 m=s.match(new RegExp('^'+addAsset+'(?:用作|做成|作为|加为|设为|设置|设置为)画中画$'))
 if(m)return {op:'timelineAdd',asset:+m[1],picture:true}
 m=s.match(new RegExp('^(?:添加|插入|追加)'+addAsset+'$'))
  ??s.match(new RegExp('^'+addAsset+'(?:添加|插入|追加|加|放)(?:到|至)(?:时间轴|片尾|最后|第?'+decimals+'秒)$'))
 if(m)return {op:'timelineAdd',asset:+m[1],...(m[2]?{time:+m[2]}:{})}
 return clipCommand(s)
}
