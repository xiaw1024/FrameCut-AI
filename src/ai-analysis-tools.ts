import type { Command } from './ai-edits.ts'
import type { VisionReport } from './ai-vision-engine.ts'
import { playbackRange } from './editor.ts'
import { durationOf, formatTime, type Draft } from './model.ts'

export const analysisContract='本机异步工具每轮只能单独调用一次，格式 {"op":"analyze","action":"scan"}。action=scan 抽样检查可见源画面，只读；light 按抽样亮度和反差自动调色；black 在主轨疑似黑场处添加标记；portrait 人物跟随竖屏；preflight 本机检查 MP4 编码，只读。不能限定单个片段，不上传原片。'
const intents={
  scan:/^(?:开始|执行|进行)?(?:分析|扫描|检查|检测|抽样分析)(?:一下|下)?(?:整个|所有|全部|这条|这个|这段)?(?:项目|工程|视频|片子|影片|素材)?的?(?:源)?画面(?:亮度|质量|色彩|和亮度)?$|^(?:开始|执行|进行)画面分析$/,
  light:/^(?:全片|全部镜头|所有镜头|整个视频|视频|画面)?(?:一键|自动|智能)(?:调色|校色|调整亮度和对比度|校正亮度和反差)$/,
  portrait:/^(?:生成|制作|做个|做一个|做成|改为|改成|转为|转成|切换到)?(?:一个)?(?:跟随人物|人物跟随|人像跟随|跟随人像|跟踪人物|人物跟踪)(?:的)?(?:竖屏|竖版|9:16)(?:版本|视频)?$/,
  black:/^(?:查找并|识别并|检查并|检测并|找出并|自动)?(?:标出|标记|标注)(?:一下)?(?:主轨|视频中|片子中)?(?:的)?(?:所有|全部)?(?:疑似|可能的)?(?:黑帧|黑场|黑屏)$/,
  preflight:/^(?:本机|本地)?(?:检查|检测|预检|测试)(?:一下)?(?:本机|本地|当前工程|当前项目|这台电脑)?(?:的)?(?:mp4|mp4导出|导出mp4)?(?:编码|编码能力|编码支持|编码配置|导出能力|导出条件)$|^(?:检查mp4|mp4编码检查|mp4导出预检|检查导出兼容性)$/,
}
type Action=keyof typeof intents
type Result={answer:string;draft?:Draft;details?:string[]}
export function parseAnalysis(input:string):Command|undefined {
  if(typeof input!=='string'||input.length>100||/[\n\r]/.test(input))return
  const text=input.normalize('NFKC').trim().toLowerCase().replace(/\s/g,'')
    .replace(/^(?:请你|请|帮我|给我|麻烦你|麻烦)+/,'').replace(/(?:吧|一下)?[。!]*$/,'')
  const action=Object.keys(intents).find(k=>intents[k as Action].test(text))
  if(action)return {op:'analyze',action}
}
function validate(a:Command):Action {
  if(!a||typeof a!=='object'||(Object.getPrototypeOf(a)!==Object.prototype&&Object.getPrototypeOf(a)!==null)||
    Reflect.ownKeys(a).length!==2||!Object.hasOwn(a,'op')||!Object.hasOwn(a,'action')||
    a.op!=='analyze'||typeof a.action!=='string'||!Object.hasOwn(intents,a.action))
    throw Error('画面分析工具仅支持单项工程检查或调整，请检查操作名称与范围。')
  return a.action as Action
}
async function preflight(draft:Draft,signal:AbortSignal):Promise<Result>{
  const {checkExport}=await import('./export-check.ts')
  signal.throwIfAborted()
  const p=draft.project,range=playbackRange(p)
  const {blocker,warnings,suggestion}=await checkExport(draft,{format:'mp4',width:p.width,height:p.height,
    bitrate:8000000,range,direct:false,signal})
  signal.throwIfAborted()
  // Local diagnostics may quote arbitrary file names. The response can be
  // reused in a later conversation, so never include those names here.
  const safe=(s:string)=>s.replace(/「[\s\S]*」/g,'「相关素材」')
  const format=p.width+' × '+p.height+' · '+p.fps+' fps · 8 Mbps'
  const answer=[(range?'已按当前入点和出点':'已按整个工程')+'检查本机 MP4 导出条件（'+format+'）。',
    blocker?safe(blocker)+'。':warnings.length?'本次预检没有发现阻止导出的条件。':'本机通过了这组参数的编码预检。',
    ...warnings.slice(0,3).map(w=>safe(w)+'。')]
  if(suggestion?.format||suggestion?.size){
    const size=suggestion.size?'短边 '+suggestion.size+' 像素':'原分辨率'
    answer.push('可以试用 '+(suggestion.format==='webm'?'WebM':'MP4')+'，'+size+'。')
  }
  return {answer:answer.join('')}
}
function overview(report:VisionReport) {
  const samples=report.shots.flatMap(s=>s.samples)
  const dark=samples.filter(s=>s.black)
  const other=samples.filter(s=>!s.black)
  const dim=other.filter(s=>s.luma<76).length,bright=other.filter(s=>s.luma>=156).length
  const count=report.shots.length+' 个可见镜头共抽取 '+samples.length+' 帧源画面。'
  const light=other.length?'偏暗 '+dim+' 帧，明亮 '+bright+' 帧。':''
  const times=dark.slice(0,3).map(s=>formatTime(s.time,report.draft.project.fps))
  const flags=times.length?'疑似黑帧 '+dark.length+' 帧，可先回看 '+times.join('、')+'。':'抽样中未发现明显黑帧。'
  return count+light+flags+'抽样可能漏掉短暂黑场，未计入叠加层和后期效果。'
}
export async function runAnalysis(draft:Draft,action:Command,signal:AbortSignal,progress:(s:string)=>void):Promise<Result>{
  signal.throwIfAborted()
  const mode=validate(action)
  if(!durationOf(draft.project))return {answer:'时间线还是空的。请先添加素材，再开始检查。'}
  const notify=(message:string)=>{
    signal.throwIfAborted()
    progress(message)
    signal.throwIfAborted()
  }
  if(mode==='preflight'){
    notify('正在本机检查 MP4 编解码能力与导出范围')
    return preflight(draft,signal)
  }
  const portrait=mode==='portrait',main=portrait||mode==='black'
  notify(portrait?'准备本机人像识别模型':'准备在本机读取源画面')
  const [{scanVision},{adjustPictures,blackMarkers,makePortrait}]=await Promise.all([
    import('./ai-vision-sample.ts'),import('./ai-vision-engine.ts'),
  ])
  signal.throwIfAborted()
  let last=-1
  const report=await scanVision(draft,{scope:main?'main':'all',portrait,spacing:mode==='black'?.25:portrait?.5:1},signal,
    ({current,total})=>{
      const percent=Math.floor(100*current/Math.max(1,total))
      if(percent===last)return
      last=percent
      notify((portrait?'分析人物位置':main?'检查主轨黑帧':'抽取画面')+' · '+current+' / '+total)
    })
  signal.throwIfAborted()
  const skipped=report.skipped.length?'有 '+report.skipped.length+' 个片段未能解码，未计入分析。':''
  const answerOnly=(answer:string)=>({answer:answer+skipped})
  const result=(plan:{draft:Draft;details:string[]}):Result=>{
    signal.throwIfAborted()
    return {answer:plan.details.join('')+skipped,draft:plan.draft,details:skipped?[...plan.details,skipped]:plan.details}
  }
  if(mode==='scan')return answerOnly(overview(report))
  if(portrait){
    if(!report.portrait)return answerOnly((report.warning??'本机人像模型不可用。')+'未更改画幅，可改用居中竖屏。')
    const tracked=report.shots.some(shot=>shot.samples.some(s=>s.subject&&!s.subject.multiple))
    if(!tracked)return answerOnly('主轨抽样中没有足够可靠的单人位置。保留了原画幅，可改用居中竖屏或手动指定构图。')
    notify('根据人物位置计算竖屏取景')
    const plan=makePortrait(draft,report)
    plan.details[0]=plan.details[0].replace(/^副本画幅/,'目标画幅')
    return result(plan)
  }
  notify(mode==='black'?'整理疑似黑场标记':'计算各镜头亮度和反差')
  try{
    return result(mode==='black'?blackMarkers(draft,report):adjustPictures(draft,report,.7))
  }catch(error){
    signal.throwIfAborted()
    if(error instanceof Error&&/^未发现新的近黑样本/.test(error.message))
      return answerOnly('主轨没有发现需要新增标记的近黑样本。抽样可能漏掉非常短的黑场。')
    if(error instanceof Error&&/^当前样本无需校正/.test(error.message))
      return answerOnly('抽样后没有找到需要校正的可编辑镜头。近黑画面和锁定轨会跳过，现有滤镜和参数保持不变。')
    throw error
  }
}
