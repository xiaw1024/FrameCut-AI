import type {Editor} from './useEditor.ts'
import {checks,packaging} from './ai-checks.ts'
import {durationOf,formatTime,type Draft} from './model.ts'
import {mainLane,ratios,type Command} from './ai-edits.ts'
import {parseAnalysis} from './ai-analysis-tools.ts'
import {visualCatalog} from './ai-visual-tools.ts'

export type ChatMode='auto'|'ask'
export type ChatTab='script'|'vision'|'flows'
const greeting=/^(?:你[们]?好|您好|早上好|中午好|晚上好|在吗|哈[喽啰罗]|嗨|hi|hello|hey|谢谢|感谢)(?:啊|呀|哇|啦|哦|呢)?[~～！!，,。.？?\s]*$/i
export function consult(input:string,mode:ChatMode='auto'){
 const plain=input.trim().replace(/「[^」]*」|“[^”]*”|"[^"]*"/g,'')
 return mode==='ask'||greeting.test(plain)||/怎么|怎样|如何|为什么|怎么办|可不可以|有什么|有哪些|好不好|是什么|什么是|多少|哪个好|适不适合|适合什么|适合哪|合适吗|能否|能不能|你觉得|请问|给.*建议|推荐|聊一聊|聊聊|出个方案|给个方案|给我方案|问一下|能做什么|你是谁|哪个更|有没有|是否|介绍一下|只要建议|先别动|先别剪|别动工程|(?:写|起草|想)(?:一|几)?(?:段|个|份|篇|条|版)?(?:宣传|短视频|视频|新闻|口播|广告|解说)?(?:文案|解说词|脚本|分镜|方案|故事|童话|宣传语)|不要操作|不要改|别改|先不动|只(?:想问|回答|讨论|建议|聊)|[?？]|[吗么呢][。！!\s]*$|^(?:what|when|why|how|where|who|which|is it|can you explain|should)\b/i.test(plain)
}
const panels={media:'素材库',audio:'音频',filters:'滤镜',effects:'特效',captions:'字幕',text:'文字',transitions:'转场',settings:'设置',export:'导出',ratio:'画幅',shortcuts:'快捷键',device:'设备检测',script:'文稿',vision:'画面分析',flows:'工作流'} as const
type Panel=keyof typeof panels
export function parseJob(s:string):Command|undefined{
 const recipe=s.trim().match(/^(?:请|帮我)?(?:套用|应用|使用|换成|改为|做成)(新闻报道|短讯速览|旅行纪实)(?:风格|模板|栏目包装|包装)?[。！!]?$/)
 if(recipe)return {op:'packaging',mode:recipe[1]==='新闻报道'?'news':recipe[1]==='短讯速览'?'brief':'travel'}
 if(/^(?:请|帮我|请帮我)?(?:给视频|为全片)?(?:自动|开始|一键)?(?:识别(?:普通话)?字幕|生成(?:普通话)?字幕|自动字幕|语音转字幕|语音识别|转录为字幕)[。！!]?$/.test(s.trim()))return {op:'transcribe'}
 return parseAnalysis(s)
}
export function packageSteps(draft:Draft,a:Command){
 if(a.op!=='packaging'||Object.keys(a).some(k=>!['op','mode','title','ratio'].includes(k))||
    a.mode!=='news'&&a.mode!=='brief'&&a.mode!=='travel'||
    a.title!==undefined&&(typeof a.title!=='string'||a.title.length>100)||
    a.ratio!==undefined&&(typeof a.ratio!=='string'||!Object.hasOwn(ratios,a.ratio)))throw Error('请检查栏目包装、标题和画幅')
 const steps=packaging(draft.project,a.mode,a.title??'',a.ratio??'original')
 if(!steps.length)throw Error('请先添加可用的字幕、相邻镜头，或指定标题和画幅。')
 return steps
}
const aliases:Record<string,Panel>={'导出窗口':'export','素材':'media','语音识别':'captions','自动字幕':'captions','识别字幕':'captions','配图':'flows','批量导出':'flows','按文稿剪辑':'script','智能取景':'vision'}
export function parseWorkspace(input:string):Command|undefined{
 const s=input.replace(/\s/g,'').replace(/^(?:请|帮我|给我)+/,'').replace(/[!！。]+$/,'')
 const single:Record<string,string>={播放:'play',开始播放:'play',暂停:'pause',暂停播放:'pause',撤销:'undo',撤回:'undo',重做:'redo',撤销上一步:'undo',检查成片:'check',成片检查:'check',检查工程:'check',检查项目:'check',工程概览:'overview',时间线概览:'overview'}
 if(/^(?:打开|开始|给选中片段|给音频)?(?:音频增强|音频降噪|降噪|降噪与响度统一|去除底噪)$/.test(s))return {op:'workspace',action:'open',panel:'enhance'}
 if(Object.hasOwn(single,s))return {op:'workspace',action:single[s]}
 const seek=s.match(/^(?:把播放头)?(?:跳到|定位到|转到|移动到|跳至|回到)第?(\d+(?:\.\d+)?)秒$/)
 if(seek)return {op:'workspace',action:'seek',time:Number(seek[1])}
 const panel=s.replace(/^(?:打开|切换到|进入|查看)/,'').replace(/面板$/,'')
 if(panel!==s||/^(?:导出|导出视频|导出成片|语音识别|自动字幕|音频增强|音频降噪|画面分析)$/.test(s)){
  const id=Object.keys(panels).find(k=>panels[k as Panel]===panel)??(Object.hasOwn(aliases,panel)?aliases[panel]:/^导出(?:视频|成片)$/.test(panel)?'export':undefined)
  if(id)return {op:'workspace',action:'open',panel:id}
 }
}
function overview(draft:Draft){
 const p=draft.project,lane=mainLane(p)
 const total=durationOf(p),captions=p.clips.filter(c=>c.isCaption).length
 return total?'当前工程长 '+Number(total.toFixed(2))+' 秒，画幅 '+p.width+' × '+p.height+'，每秒 '+p.fps+' 帧。主轨有 '+lane.length+' 个镜头，已设置 '+(p.transitions?.length??0)+' 处转场，共有 '+captions+' 条字幕。':'时间线还是空的。可以先导入素材，也可以打开示例工程练习。'
}
function report(draft:Draft){
 const items=checks(draft,'')
 return overview(draft)+'\n\n'+(items.length?'发现 '+items.length+' 个需要复核的地方。\n'+items.slice(0,8).map(i=>'• '+formatTime(i.time)+'  '+(i.kind==='核对'?'请回听字幕中的数字和限定词':i.detail)).join('\n'):'时间线检查没有发现明显的画面空档或字幕问题。建议再通看一遍，确认实际声音与切点。')
}
export function offlineAnswer(input:string,draft:Draft,mode:ChatMode='auto',last=''){
 const s=input.trim()
 if(greeting.test(s))return /谢谢|感谢/.test(s)?'不客气。想继续调整哪一处？':'你好！想聊聊剪辑思路，还是一起动手剪？你可以问我「这条片子怎么剪更好」，也可以直接说「标题换个颜色」。'
 if(!consult(s,mode))return
 if(/你(?:能|会)|有什么功能|怎么使用/.test(s))return '我可以分析时间线、给出节奏建议，也能帮你剪镜头、调颜色、做字幕和转场。试试「检查成片」或「第2个镜头亮度提高10%」。想聊其他话题或让模型理解更复杂的要求，可以在「连接」里选模型。'
 if(/多少|多长|时长|几秒|几个镜头|工程概览/.test(s)&&!/滤镜|转场|特效|模板/.test(s))return overview(draft)
 const topic=/^(?:再|还有|接着|继续|展开|具体|然后|详细)/.test(s)?last+s:s
 if(/滤镜|转场|特效|模板/.test(topic)){
  const category=/滤镜/.test(topic)?'filter':/转场/.test(topic)?'junction':/特效/.test(topic)?'effect':'template'
  const names=visualCatalog[category]??[]
  return (category==='junction'?'先在相同轨道上让两个镜头首尾相接。动作连贯时直接切，时间或场景发生变化时可以试 0.3 秒的交叉溶解。':'先挑一段有代表性的镜头试效果，调低强度对比原稿，再决定是否批量使用。')+(names.length?'\n\n可选的 '+names.length+' 种样式中有 '+names.slice(0,6).join('、')+' 等。':'')
 }
 if(/字幕|标题|文字|文案/.test(topic))return '让标题说清片子最值得看的一个点，尽量在两行内读完。字幕避开画面底部的操作区，浅色字配深色描边，先按每秒约 8 个字估算，再跟着人声微调。\n\n选中一条文字后，可以直接说「加黑色描边」或「再大一点」。'
 if(/导出|码率|编码/.test(topic))return '先核对入点和出点，再打开右上角「导出」。常规交付优先试 MP4，保持工程的帧率和分辨率。可先导出包含运动和字幕的短片段，检查边缘、色彩和声音同步。'
 if(/降噪|声音|音频|音量/.test(topic))return '先单听人声，把背景声压到不盖住说话的程度。选中音频检查音量和淡入淡出，再到音频工具里对比降噪前后，重点听句尾有没有被截掉。'
 if(/剪|节奏|镜头|开头|片头|片子|时间线|视频|成片|片尾|画面|建议|方案|素材/.test(topic)){
  const lane=mainLane(draft.project)
  if(!lane.length)return '可以先按「最有吸引力的画面 → 事情经过 → 结果」排一版。前两秒先给观众一个继续看的理由，再补背景。把素材放上时间线后，我可以按实际镜头长度给建议。'
  const longest=lane.reduce((a,b)=>a.duration>=b.duration?a:b)
  const pos=lane.indexOf(longest)+1
  return overview(draft)+'\n\n'+(lane.length>1?'1. 先看前两个镜头。开场可以直接用动作或结果，试着把第一个切点放在动作完成前一瞬。':'1. 先找最能说明主题的动作或一句话，用它开场。')+'\n2. 第 '+pos+' 个镜头从 '+formatTime(longest.start)+' 开始，长 '+Number(longest.duration.toFixed(2))+' 秒。回看中间有没有信息重复的部分，保留动作和语意完整的段落。\n3. '+(checks(draft,'').some(x=>x.kind==='声音')?'时间线上没有可用声音，若按无声片发布，建议补一行能独立说明内容的文字。':'闭眼听一遍人声和环境声，先处理断句，再微调画面切点。')
 }
 return '当前使用本机规则，可以讨论这条片子的节奏、字幕、声音和导出。要回答这个问题，请在「连接」选择个人 API、本机 Agent 或其他可用模型。'
}
export function workspaceTool(a:Command,e:Editor,tab:(t:ChatTab)=>void,local=false,selected?:string):string{
 if(a.op!=='workspace'||Object.keys(a).some(k=>!['op','action',a.action==='open'?'panel':a.action==='seek'?'time':a.action==='select'?'clip':''].includes(k)))throw Error('工作台工具参数无效')
 if(e.pending||e.busy||e.modal||e.preview)throw Error('请先完成当前操作')
 if(a.action==='check')return report(e.draft)
 if(a.action==='overview')return overview(e.draft)
 if(a.action==='undo'||a.action==='redo'){
  if(!local||selected)throw Error('请直接输入「撤销」或「重做」，并取消仅选中片段')
  if(a.action==='undo'?!e.canUndo:!e.canRedo)throw Error('已经没有可以'+(a.action==='undo'?'撤销':'重做')+'的操作')
  e.action(a.action)
  return a.action==='undo'?'已撤销上一步。':'已重做上一步。'
 }
 if(a.action==='seek'&&typeof a.time==='number'&&Number.isFinite(a.time)&&a.time>=0&&a.time<=e.duration){
  e.seek(a.time);return '已定位到 '+formatTime(a.time)+'。'
 }
 if(a.action==='select'&&typeof a.clip==='number'&&Number.isInteger(a.clip)){
  const c=e.project.clips[a.clip-1]
  if(!c||selected&&selected!==c.id)throw Error('目标片段不在当前范围')
  e.select(c.id);e.seek(c.start+c.duration/2)
  return '已选中第 '+a.clip+' 号片段。'
 }
 if(a.action==='play'||a.action==='pause'){
  if(!e.duration)throw Error('时间线上还没有可以播放的内容')
  if((a.action==='play')!==e.playing)e.togglePlayback()
  return a.action==='play'?'正在播放。':'已暂停。'
 }
 if(a.action==='open'&&typeof a.panel==='string'&&Object.hasOwn(panels,a.panel)){
  const key=a.panel as Panel
  if(key==='script'||key==='flows'||key==='vision')tab(key)
  else if(key==='export'||key==='device'||key==='shortcuts'||key==='ratio')e.openModal(key)
  else e.setTab(key)
  return '已打开「'+panels[key]+'」。'+(key==='export'?'请核对导出范围、格式与保存位置。':'')
 }
 throw Error('请检查工具名称、片段编号或定位时间')
}
