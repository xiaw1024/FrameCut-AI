import type {Command,Focus} from './ai-edits.ts'
import {localFrame,pose} from './keyframes.ts'
import type {Clip,Project} from './model.ts'
import {isValidTextStyle,textAnimations,textSafeWidth} from './typography-types.ts'
import {templatePatch,textTemplates} from './typography-templates.ts'
import {findItem,lookupFont,textSpecs,validateVisual} from './ai-visual-schema.ts'

const positions={
 'top-left':['左上角',-.23,-.32],top:['上方',0,-.32],'top-right':['右上角',.23,-.32],
 left:['左侧',-.23,0],center:['居中',0,0],right:['右侧',.23,0],
 'bottom-left':['左下角',-.23,.32],bottom:['下方',0,.32],'bottom-right':['右下角',.23,.32],
} as const
const labels={title:'标题',caption:'字幕',text:'文字'}
const effects={bold:'粗体',stroke:'描边',shadow:'阴影',background:'背景'}
type TextEdit=Command & {
 op:'textStyle'; target?:keyof typeof labels; scope?:'auto'|'selected'|'current'|'index'|'all'; index?:number; clip?:number
 gradient?:boolean; gradientColor?:string; gradientAngle?:number
 text?:string; color?:string; fontSize?:number; sizeDelta?:number; position?:keyof typeof positions
 bold?:boolean; stroke?:boolean; strokeColor?:string; shadow?:boolean; shadowColor?:string; background?:boolean; backgroundColor?:string
}
const advanced=['template','animation','font','align',...Object.keys(textSpecs)]
const changes='text color fontSize sizeDelta position bold stroke strokeColor shadow shadowColor background backgroundColor '+advanced.join(' ')
export const textFields='target scope index clip '+changes
const allowed=new Set(['op',...textFields.split(' ')])

function requireText(ok:unknown,message='文字样式参数无效'):asserts ok {
 if(!ok)throw Error(message)
}
function hex(value:unknown){return typeof value==='string'&&/^#[a-f0-9]{6}$/i.test(value)}
function integer(n:unknown,min:number,max:number){
 return typeof n==='number'&&Number.isInteger(n)&&n>=min&&n<=max
}
export function validateText(a:Command):asserts a is TextEdit {
 requireText(a.op==='textStyle'&&(Object.getPrototypeOf(a)===Object.prototype||Object.getPrototypeOf(a)===null)&&
  Reflect.ownKeys(a).every(k=>typeof k==='string'&&allowed.has(k)&&a[k]!==undefined),'文字调整包含不支持的字段')
 requireText(changes.split(' ').some(k=>a[k]!==undefined),'请指明文字需要修改的内容或样式')
 if(a.target!==undefined)requireText(typeof a.target==='string'&&Object.hasOwn(labels,a.target))
 if(a.scope!==undefined)requireText(typeof a.scope==='string'&&['auto','selected','current','index','all'].includes(a.scope))
 if(a.index!==undefined||a.scope==='index')requireText(integer(a.index,1,10000)&&(a.scope===undefined||a.scope==='index'),'请给出唯一的文字序号，从 1 开始')
 if(a.clip!==undefined)requireText(integer(a.clip,1,100000)&&a.index===undefined&&(a.scope===undefined||a.scope==='auto'),'请仅指定一个片段编号，不能与其他文字范围混用')
 if(a.text!==undefined){
  // A single target may carry a full corrected caption, matching the editor's
  // 4000-character text field. Batch replacement across all layers stays short.
  const max=a.scope==='all'?160:4000
  requireText(typeof a.text==='string'&&a.text.trim()&&a.text.length<=max&&!a.text.includes('\0'),'新文案须为 1 至 '+max+' 字')
 }
 if(a.color!==undefined)requireText(a.color==='next'||hex(a.color),'文字颜色仅支持 #RRGGBB 或 next')
 if(a.fontSize!==undefined)requireText(integer(a.fontSize,8,480)&&a.sizeDelta===undefined,'请指定 8 至 480 的整数字号，不能同时指定增量')
 if(a.sizeDelta!==undefined)requireText(integer(a.sizeDelta,-240,240)&&a.sizeDelta!==0,'字号调整量须为非零整数，最大 240')
 if(a.position!==undefined)requireText(typeof a.position==='string'&&Object.hasOwn(positions,a.position))
 for(const k of Object.keys(effects))if(a[k]!==undefined)requireText(typeof a[k]==='boolean')
 for(const k of ['stroke','shadow','background'])if(a[k+'Color']!==undefined)requireText(hex(a[k+'Color'])&&a[k]!==false,'效果颜色应为 #RRGGBB，不能同时关闭效果')
 const fields=advanced.filter(k=>a[k]!==undefined)
 if(fields.length)validateVisual({op:'typography',...Object.fromEntries(fields.map(k=>[k,a[k]]))})
 if(a.strokeWidth!==undefined&&a.stroke!==undefined)requireText(a.stroke===(a.strokeWidth!==0),'描边开关与宽度不一致')
}

const prominent=(a:Clip,b:Clip)=>Number(!!a.isCaption)-Number(!!b.isCaption)||b.fontSize*b.scale-a.fontSize*a.scale||Number(b.bold)-Number(a.bold)
function targets(p:Project,a:TextEdit,focus:Focus,base:Project){
 const target=a.target??'text',name=labels[target],scope=a.scope??(a.index?'index':'auto')
 const tracks=new Map(p.tracks.map(t=>[t.id,t]))
 const visible=(c:Clip)=>{const t=tracks.get(c.trackId);return t&&!t.hidden}
 const editable=(c:Clip)=>visible(c)&&!tracks.get(c.trackId)?.locked
 const matches=p.clips.filter(c=>c.kind==='text'&&(target==='text'||!!c.isCaption===(target==='caption')))
   .sort((a,b)=>a.start-b.start||prominent(a,b))
 // Count locked and hidden layers for explicit ordinals. Skipping one would
 // silently redirect the edit to another clip.
 const at=focus.time,near=1/p.fps+1e-7
 requireText(Number.isFinite(at)&&at>=0,'播放头位置无效')
 const needsGradient=a.gradientAngle!==undefined&&a.gradient!==true&&a.gradientColor===undefined&&!a.template
 const eligible=(c:Clip)=>!needsGradient||c.typography?.gradient===true
 const noGradient='目标'+name+'尚未开启渐变，请先添加渐变或同时指定渐变色'
 if(scope==='all'){
  requireText(focus.selected===undefined,'当前仅限选中片段，若要修改所有'+name+'，请先取消局部选区')
  const available=matches.filter(editable)
  requireText(available.length,'没有可编辑的'+name+'，请检查锁定和隐藏状态')
  const clips=available.filter(eligible)
  requireText(clips.length,noGradient)
  return {clips,skipped:matches.length-available.length,plain:available.length-clips.length}
 }
 const selected=matches.find(c=>c.id===focus.selected)
 if(focus.selected!==undefined||scope==='selected')requireText(selected,'请选中一个匹配的'+name+'片段')
 let clip:Clip|undefined
 if(a.clip){
  const id=base.clips[a.clip-1]?.id
  clip=matches.find(c=>c.id===id)
 }else if(scope==='index')clip=matches[a.index!-1]
 else if(scope!=='current'&&selected)clip=selected
 else{
  // Prefer an existing gradient among concurrent layers. Do not jump from a
  // solid title at the playhead to an unrelated gradient later in the film.
  const shown=matches.filter(visible)
  const preferred=(list:Clip[])=>list.find(eligible)??list[0]
  clip=preferred(shown.filter(c=>c.start<=at+1e-7&&c.start+c.duration>at+1e-7).sort(prominent))
   ??preferred(shown.filter(c=>c.start<=at+near&&c.start+c.duration>=at-near)
    .sort((a,b)=>Math.max(0,a.start-at,at-a.start-a.duration)-Math.max(0,b.start-at,at-b.start-b.duration)||prominent(a,b)))
  if(!clip&&scope!=='current')clip=shown.find(c=>!c.isCaption&&eligible(c))??preferred(shown)
 }
 requireText(clip,scope==='current'?'播放头附近没有可见的'+name:'没有找到对应的'+name+'，请检查序号和轨道可见状态')
 requireText(!focus.selected||clip===selected,'指定的'+name+'不在当前选区内')
 requireText(editable(clip),'目标'+name+'已锁定或隐藏，请先检查轨道')
 requireText(eligible(clip),noGradient)
 return {clips:[clip],skipped:0,plain:0}
}

const bright=['#ffda42','#47e6ff','#ff689d','#67f59d','#ff9652','#c8a5ff']
const dark=['#462098','#006641','#b00944','#0746a2','#9b3700','#780873']
const solid=(color:string)=>color.toLowerCase().replace(/^#(.)(.)(.).?$/,'#$1$1$2$2$3$3').slice(0,7)
const channels=(hex:string)=>[1,3,5].map(n=>parseInt(hex.slice(n,n+2),16))
function nextColor(c:Clip,a:TextEdit){
 const rgb=solid(c.color),old=channels(rgb)
 const [r,g,b]=channels(solid(a.backgroundColor??c.typography?.backgroundColor??'#000000'))
 const backdrop=a.background??(a.backgroundColor?true:c.background)
 const palette=backdrop&&r*.299+g*.587+b*.114>160?dark:bright
 const offset=palette.indexOf(rgb)+1
 for(let i=0;i<palette.length;i++){
  const color=palette[(offset+i)%palette.length]
  if(channels(color).some((v,n)=>Math.abs(v-old[n])>=80))return color
 }
 return palette[offset%palette.length]
}
function patch(c:Clip,a:TextEdit,p:Project,time:number){
 const out={...c},template=findItem(textTemplates,a.template)
 if(template){
  const {x:_x,y:_y,...style}=templatePatch(template,p)
  Object.assign(out,style)
 }
 if(a.font)out.fontFamily=lookupFont(a.font)!
 if(a.align)out.align=a.align as Clip['align']
 const t={...out.typography}
 if(a.animation)t.animation=findItem(textAnimations,a.animation)!.id
 if(template||a.animation)out.textOffset=0
 if(a.gradientColor)t.gradient=true
 for(const k of Object.keys(textSpecs))if(a[k]!==undefined){
  const v=k==='shadowOpacity'||k==='backgroundOpacity'?Number(a[k])/100:a[k]
  Object.assign(t,{[k]:v})
 }
 if(a.gradientAngle!==undefined)requireText(t.gradient,'此文字模板未开启渐变，请同时指定渐变色')
 if(a.text!==undefined){out.text=a.text.trim();out.name=out.text.slice(0,36)}
 if(a.color){
  out.color=a.color==='next'?nextColor(c,a):a.color
  if(t.gradient&&!a.gradient&&!a.gradientColor&&a.gradientAngle===undefined&&!template)t.gradient=false
 }
 if(a.fontSize!==undefined)out.fontSize=a.fontSize
 if(a.sizeDelta!==undefined){
  out.fontSize+=a.sizeDelta
  requireText(out.fontSize>=1&&out.fontSize<=8192,'调整后超出字号范围，请直接指定目标字号')
 }
 if(a.bold!==undefined)out.bold=a.bold
 if(a.strokeColor)t.strokeColor=a.strokeColor
 if(a.stroke===false)t.strokeWidth=0
 if((a.stroke||a.strokeColor)&&!t.strokeWidth)t.strokeWidth=Math.max(1,Math.round(out.fontSize*.05))
 for(const key of ['shadow','background'] as const){
  const color=key==='shadow'?'shadowColor':'backgroundColor',opacity=key==='shadow'?'shadowOpacity':'backgroundOpacity'
  if(a[color])t[color]=a[color]
  if(a[key]!==undefined||a[color])out[key]=a[key]??true
  if((a[key]||a[color])&&t[opacity]===0&&a[opacity]===undefined)delete t[opacity]
 }
 if(a.position){
  const [,x,y]=positions[a.position]
  out.x=x;out.y=y
  if(c.keyframes?.length){
   const anchor=pose(c,localFrame(c,time,p.fps))
   out.keyframes=c.keyframes.map(k=>({...k,x:k.x+(x-anchor.x),y:k.y+(y-anchor.y)}))
   requireText(out.keyframes.every(k=>Math.abs(k.x)<=100&&Math.abs(k.y)<=100),'位置超出关键帧允许范围')
  }
  if(x!==0)t.wrapWidth=Math.min(t.wrapWidth||p.width,textSafeWidth({...out,typography:t},p.width))
 }
 if(advanced.some(k=>a[k]!==undefined))requireText(isValidTextStyle(t),'文字动画或样式参数有误')
 if(out.typography||Object.keys(t).length||a.font||a.align)out.typography=t
 return out
}
export function editText(p:Project,a:Command,focus:Focus,base:Project=p){
 validateText(a)
 const {clips,skipped,plain}=targets(p,a,focus,base),wanted=new Set(clips)
 const output=p.clips.map(c=>{
  if(!wanted.has(c))return c
  const next=patch(c,a,p,focus.time)
  return JSON.stringify(next)===JSON.stringify(c)?c:next
 })
 const single=clips.length===1?clips[0]:undefined
 const applied=single?output[p.clips.indexOf(single)]:undefined
 const name=single?(single.isCaption?'字幕':'标题')+' · '+Number(single.start.toFixed(3))+' 秒':clips.length+' 处'+labels[a.target??'text']
 const info:string[]=[]
 if(a.template)info.push('文字样式 '+findItem(textTemplates,a.template)!.name)
 if(a.animation)info.push('文字动画 '+findItem(textAnimations,a.animation)!.name)
 if(a.gradient!==undefined||a.gradientColor)info.push(a.gradient===false?'关闭渐变':'开启渐变'+(a.gradientColor?' · 终点色 '+a.gradientColor:''))
 if(a.gradientAngle!==undefined){
  const angle=a.gradientAngle,direction=angle%180===0?'水平':angle%90===0?'垂直':''
  info.push('渐变方向 '+direction+angle+'°')
 }
 if(advanced.some(k=>a[k]!==undefined&&!['gradient','gradientColor','gradientAngle','template','animation'].includes(k)))info.push('调整文字排版')
 if(a.text)info.push('改为「'+a.text.trim()+'」')
 if(a.color)info.push('字色 '+(applied?.color??(a.color==='next'?'更换亮色':a.color)))
 if(a.fontSize||a.sizeDelta)info.push('字号 '+(applied?.fontSize??a.fontSize??((a.sizeDelta!>0?'+':'')+a.sizeDelta)))
 for(const [k,label] of Object.entries(effects)){
  const color=a[k+'Color']
  if(a[k]!==undefined||color)info.push((a[k]===false?'关闭':'开启')+label+(color?' '+color:''))
 }
 if(a.position)info.push('移到'+positions[a.position][0])
 if(plain)info.push('跳过 '+plain+' 处纯色文字')
 if(skipped)info.push('跳过 '+skipped+' 处锁定或隐藏的文字')
 requireText(output.some((c,i)=>c!==p.clips[i]),'目标文字已是此样式或内容')
 return {project:{...p,clips:output},detail:name+' · '+info.join('，')}
}

const colors:Record<string,string>={
 红:'#ff0000',大红:'#ff0000',正红:'#ff0000',橙红:'#ff5722',深红:'#b91c1c',酒红:'#8b1538',朱红:'#e34234',玫红:'#f72585',
 黄:'#ffff00',明黄:'#ffdf00',亮黄:'#ffea00',柠檬黄:'#fff44f',金黄:'#ffcc00',金:'#ffd700',橙:'#ff8800',橘:'#ff8800',橘黄:'#ffad00',橙黄:'#ffad00',
 蓝:'#0000ff',深蓝:'#173b80',天蓝:'#38bdf8',浅蓝:'#93c5fd',亮蓝:'#2796ff',宝蓝:'#2563eb',湖蓝:'#06b6d4',海蓝:'#0077be',藏青:'#14213d',
 青:'#00ffff',青蓝:'#22d3ee',青绿:'#14b8a6',绿:'#00ff00',深绿:'#166534',浅绿:'#86efac',墨绿:'#065f46',翠绿:'#10b981',草绿:'#65a30d',荧光绿:'#adff2f',
 紫:'#9333ea',淡紫:'#c4b5fd',浅紫:'#c4b5fd',深紫:'#6b21a8',蓝紫:'#7c3aed',粉:'#ff69b4',粉红:'#ff69b4',浅粉:'#ffb6c1',
 白:'#ffffff',纯白:'#ffffff',米白:'#fff8e7',暖白:'#fff5df',黑:'#000000',纯黑:'#000000',灰:'#808080',银:'#c0c0c0',浅灰:'#d1d5db',深灰:'#374151',棕:'#954535',咖啡:'#6f4e37',
}
const ink='(#[a-f0-9]{6}|#[a-f0-9]{3}|(?:'+Object.keys(colors).sort((a,b)=>b.length-a.length).join('|')+')色?)'
function inkValue(token:string){
 return token.startsWith('#')?token.replace(/^#(.)(.)(.)$/,'#$1$1$2$2$3$3').toLowerCase():colors[token.replace(/色$/,'')]
}
const effectNames:Record<string,string>={粗体:'bold',加粗:'bold',加粗体:'bold',粗字:'bold',描边:'stroke',边框:'stroke',边:'stroke',描边效果:'stroke',阴影:'shadow',投影:'shadow',背景:'background',底色:'background',背景色:'background',背景框:'background',底:'background'}
const effectsPattern='(描边效果|描边|边框|阴影|投影|背景框|背景色|背景|底色|粗体|加粗体|加粗|粗字)'
const change='(?:调整为|调整成|调整到|调整至|设置为|设置成|设置到|修改为|修改成|更换成|更换为|设为|设成|设到|调为|调成|调到|调至|改成|改为|改到|变为|变成|换成|换为|改|为|用|变|换)'
const opening='(?:添加|加上|加个|加一个|加点|加入|带上|增加|开启|打开|加|带)'
const placement:Record<string,keyof typeof positions>={
 左上角:'top-left',左上方:'top-left',左上:'top-left',右上角:'top-right',右上方:'top-right',右上:'top-right',
 左下角:'bottom-left',左下方:'bottom-left',左下:'bottom-left',右下角:'bottom-right',右下方:'bottom-right',右下:'bottom-right',
 顶部居中:'top',上方居中:'top',上方:'top',顶部:'top',上面:'top',最上方:'top',上边:'top',居上:'top',靠上:'top',置顶:'top',
 底部居中:'bottom',下方居中:'bottom',下方:'bottom',底部:'bottom',下面:'bottom',最下方:'bottom',下边:'bottom',居下:'bottom',靠下:'bottom',置底:'bottom',
 左侧:'left',左边:'left',左方:'left',靠左:'left',居左:'left',右侧:'right',右边:'right',右方:'right',靠右:'right',居右:'right',
 正中间:'center',正中央:'center',中间:'center',正中:'center',中央:'center',居中:'center',置中:'center',中心:'center',
}
const move=new RegExp('^(?:位置)?(?:'+change+'|移动到|移至|移到|挪到|挪至|放在|放到|放至|放|摆在|置于|置到)?(?:画面|屏幕|视频|画布)?(?:的)?('+Object.keys(placement).join('|')+')(?:位置)?')
const cn='[零〇一二两三四五六七八九十百]'
const count='(\\d{1,5}|'+cn+'{1,5})'
function valueOf(token:string){
 if(/^\d+$/.test(token))return Number(token)
 const digits='零一二三四五六七八九'
 const match=token.replace(/两/g,'二').replace(/〇/g,'零').match(/^(?:([一二三四五六七八九])百零?)?(?:(一|二|三|四|五|六|七|八|九)?(十))?([一二三四五六七八九])?$/)
 if(!match)return NaN
 return (match[1]?digits.indexOf(match[1])*100:0)+(match[3]?(match[2]?digits.indexOf(match[2]):1)*10:0)+(match[4]?digits.indexOf(match[4]):0)
}
const ordinal=new RegExp('^第'+count+'(?:个|条|段|句|行|处|层)?(?:的)?')
const absolute=new RegExp('^(?:(?:字号|大小|尺寸)(?:'+change+'|放大到|缩小到|调大到|调小到)?|(?:放大到|缩小到|调大到|调小到)|'+change+'(?=.+(?:号|像素|px)))[:：]?'+count+'(?:号(?:字体?)?|像素|px|磅)?','i')
const relative=new RegExp('^(?:字号|大小|尺寸)?(?:再|更)?(放大|增大|调大|加大|变大|改大|弄大|增加|大|缩小|调小|变小|减小|改小|弄小|减少|小)(?:(?:一?点点?|一些|些|一丢丢)|'+count+'(?:号|像素|px|磅|个字号)?)?','i')
const paintEffect=new RegExp('^(?:'+opening+'|'+change+')?'+ink+'(?:的)?(描边|边框|边|阴影|投影|背景框|背景色|背景|底色|底(?!部))','i')
const effectPaint=new RegExp('^'+effectsPattern+'(?:的)?(?:颜色|色)?'+change+'[:：]?'+ink,'i')
const switchEffect=new RegExp('^(取消|去掉|移除|去除|关闭|关掉|清除|'+opening+'|'+change+')?(?:一下|一点)?'+effectsPattern+'(?:一下|一点)?')
const paint=new RegExp('^(?:(?:颜色|字色|色彩|颜色值|色号)(?:'+change+')?|'+change+'(?:颜色|字色)?|换个|换一个)?[:：]?'+ink+'(?:的)?(?:字体|文字|字(?!号))?','i')
const rotateColor=/^(?:(?:颜色|色彩|字色)再?(?:换换|换|改|调整|更换|变)(?:个|一个|一下|下|一换|一改)?|(?:更换|换|改|变)(?:成|为)?(?:个|一个|一下|下|一种|一款|种|一换)?(?:更?(?:好看|亮眼|鲜艳|醒目|鲜亮|亮丽|亮|显眼|明亮)(?:点|一点)?的?|别的|其他|其它|不同的)?(?:颜色|色彩|字色|色))/
const quote=/「([^」]+)」|“([^”]+)”|"([^"]+)"|『([^』]+)』|‘([^’]+)’|'([^']+)'/gu

// Consume the entire request. The fast path never guesses an operation from
// a keyword embedded in a different instruction, question or negation.
export function parseTextEdit(request:string):Command|undefined{
 if(typeof request!=='string'||!request.trim()||request.length>3000||request.includes('§'))return
 const quoted:string[]=[]
 let s=request.trim().replace(quote,word=>'§'+(quoted.push(word.slice(1,-1))-1)+'§')
 if(/\d\s+\d|不要|不许|不想|不改|不能|别(?!的颜色)|并非|禁止|除了|保持|保留|或者|还是|如果|[?？]/.test(s))return
 // Bare content is accepted only when the user explicitly asks to rename.
 // "改成..." alone could request an unknown effect or a second edit.
 const rename=s.match(/((?:改名|更名|重命名)(?:为|成|叫)?|(?:文案|内容)(?:替换为|替换成|改成|改为|换为|换成|设为|设置为|写成))\s*([^§，,。；;、！!\n]+)$/)
 if(rename&&rename[2].trim()){
  if(/然后|并(?!列)|再把|同时|上传|发送|导出|执行|发布|加粗|描边|阴影|字号|变大|变小|换色|[「」“”"‘’『』]/.test(rename[2]))return
  s=s.slice(0,rename.index!)+rename[1]+'§'+(quoted.push(rename[2].trim())-1)+'§'
 }
 s=s.normalize('NFKC').replace(/\s+/g,'').replace(/[。！!]+$/,'').replace(/^(?:麻烦你|麻烦|请你|请|帮忙|帮我|给我|再|把|给|将|让|对)+/,'')
 const leading=s.match(/^(换一个|换个|换一下|换下|改一下|修改|调整|改变|更换|设置|换|改|取消|去掉|关闭|移除|去除|开启|打开|加粗|放大|缩小|增大|减小)/)?.[0]??''
 s=s.slice(leading.length)
 const action:TextEdit={op:'textStyle'}
 const scope=s.match(/^(?:现有的?|已有的?|视频里?的?|画面中?的?)?(所有|全部|每个|每条|每一条|每一个|当前选中|选中的?|所选|当前|现在|此处|这个|这条|播放头处?|光标处?|片头|开头)?的?/)!
 s=s.slice(scope[0].length)
 if(scope[1]){
  if(/所有|全部|每/.test(scope[1]))action.scope='all'
  else if(/选/.test(scope[1]))action.scope='selected'
  else if(/片头|开头/.test(scope[1])){action.scope='index';action.index=1}
  else action.scope='current'
 }
 const order=s.match(ordinal)
 if(order){
  if(action.scope)return
  action.scope='index';action.index=valueOf(order[1]);s=s.slice(order[0].length)
 }
 const noun=s.match(/^(主标题|大标题|标题|片名|字幕|文字|文本|文案|字(?!号|色|体))/)
 if(!noun)return
 action.target=/标题|片名/.test(noun[1])?'title':noun[1]==='字幕'?'caption':'text'
 s=s.slice(noun[0].length).replace(/^的/,'').replace(/^(?:文字|字体|文本)的?/,'')
 const all=s.match(/^(?:全部|所有|全都|都|统一)(?:都|统一)?/)
 if(all){
  if(action.scope&&action.scope!=='all')return
  action.scope='all';s=s.slice(all[0].length)
 }
 if(/取消|去掉|关闭|移除|去除|开启|打开|加粗|放大|缩小|增大|减小/.test(leading))s=leading+s
 else if(leading&&/^(?:颜色|字色|色彩)(?:一下)?$/.test(s))s='换个颜色'
 let first=true
 while(s){
  const before=s
  if(!first){
   s=s.replace(/^[，,。；;、]+/,'').replace(/^(?:并且|然后|并|同时|以及|和|再|且|还要|还有)+/,'')
   if(s.startsWith(noun[0]))s=s.slice(noun[0].length)
  }
  first=false
  s=s.replace(/^(?:再|帮我|给我|的|字体的?|文字的?|文本的?|字(?!号|色|体))+/,'')
  if(!s)return
  const put=(field:string,value:unknown)=>{
   if(action[field]!==undefined)throw Error('重复的文字参数')
   action[field]=value
  }
  let m:RegExpMatchArray|null
  try{
   if((m=s.match(/^(?:(?:内容|文案|名字|名称)(?:替换为|替换成|改成|改为|换为|换成|设为|设置为|写成)|(?:改名|更名|重命名)(?:为|成|叫)?|替换为|替换成|改成|改为|换为|换成|设为|设置为|写成|变成)[:：]?§(\d+)§/))){
    put('text',quoted[+m[1]])
   }else if((m=s.match(paintEffect))){
    const key=effectNames[m[2]]
    put(key,true);put(key+'Color',inkValue(m[1]))
   }else if((m=s.match(effectPaint))){
    const key=effectNames[m[1]]
    if(key==='bold')return
    put(key,true);put(key+'Color',inkValue(m[2]))
   }else if((m=s.match(paint))){
    put('color',inkValue(m[1]))
   }else if((m=s.match(rotateColor))){
    put('color','next')
   }else if((m=s.match(absolute))){
    put('fontSize',valueOf(m[1]))
   }else if((m=s.match(relative))){
    put('sizeDelta',(/小|减少/.test(m[1])?-1:1)*(m[2]?valueOf(m[2]):6))
   }else if((m=s.match(move))){
    put('position',placement[m[1]])
   }else if((m=s.match(switchEffect))){
    put(effectNames[m[2]],!/取消|去掉|移除|去除|关闭|关掉|清除/.test(m[1]))
   }else if((m=s.match(/^(?:变粗|调粗|粗一点|粗些|加点粗|改粗|常规体|变细|调细|细一点)/))){
    put('bold',!/细|常规/.test(m[0]))
   }else return
  }catch{return}
  s=s.slice(m[0].length)
  if(s===before)return
 }
 try{validateText(action);return action}catch{return}
}
