import {useMemo,useRef,useEffect,useState} from 'react'
import {ArrowUpRight,ClipboardCheck,Download,ImagePlus,Layers,FileCheck2} from 'lucide-react'
import {type Editor,download,errorText} from './useEditor'
import {type Draft,formatTime} from './model'
import {buildEdits,ratios,fitCanvas} from './ai-edits'
import {captions,checks,cutList,packaging} from './ai-checks'
import {type Policy,reply,service} from './ai-connect'
import {exportSrt} from './subtitles'
import {exportOtio} from './otio'
import {saveVariants,packDraft} from './storage'

type Props={editor:Editor;policy:Policy;onPropose:(d:Draft,t:string,changes:string[],copyOnly?:boolean)=>void}
type Ratio=keyof typeof ratios
const formats=Object.keys(ratios) as Ratio[]
type Recipe={name:string;mode:'news'|'travel'|'brief';format:string;title:string}
const key='frame-recipes-v2'
function saved():Recipe[]{
 try{
  const rows=JSON.parse(localStorage.getItem(key)||'[]')
  return Array.isArray(rows)?rows.filter(r=>typeof r?.name==='string'&&typeof r.title==='string'&&['news','travel','brief'].includes(r.mode)&&(r.format==='original'||formats.includes(r.format))).slice(0,12):[]
 }catch{return []}
}
export function Workflows({editor:e,onPropose,policy}:Props){
 const [recipe,edit]=useState<Recipe>({name:'',title:'',mode:'news',format:'original'})
 const [items,save]=useState(saved)
 const [chosen,choose]=useState<Ratio[]>(['16:9','9:16'])
 const [terms,setTerms]=useState('')
 const [report,show]=useState(false)
 const [confirm,allow]=useState(false)
 const [note,tell]=useState('')
 const [prompt,setPrompt]=useState('')
 const [review,toggle]=useState(false)
 const [busy,wait]=useState('')
 const [status,stamp]=useState('')
 const [sent,receipt]=useState('')
 const controller=useRef<AbortController|null>(null)
 const p=e.project
 const revision=e.currentRevision()
 const manuscript=useMemo(()=>captions(p).map(c=>c.text).join('\n'),[p])
 const reportRows=useMemo(()=>report?checks(e.draft,terms,document.createElement('canvas').getContext('2d')??undefined):[],[report,e.draft,terms])
 useEffect(()=>{controller.current?.abort();allow(false);toggle(false);receipt('');stamp('')},[revision])
 useEffect(()=>()=>controller.current?.abort(),[])
 function update(next:Recipe[]){
  try{localStorage.setItem(key,JSON.stringify(next));save(next);tell('栏目模板已更新，仅保存在本机')}
  catch{tell('浏览器存储不可用，无法保存模板')}
 }
 function run(fn:()=>void){try{tell('');fn()}catch(err){tell(errorText(err))}}
 async function task(name:string,fn:(signal:AbortSignal)=>Promise<string>){
  if(controller.current)return
  const ctl=new AbortController();controller.current=ctl;wait(name);tell('')
  try{tell(await fn(ctl.signal))}catch(err){tell(ctl.signal.aborted?'已停止等待，请核对已提交的外部任务。':errorText(err))}
  finally{controller.current=null;wait('')}
 }
 async function variants(signal:AbortSignal){
  const copies=chosen.map(r=>({...e.draft,project:{...fitCanvas(e.draft,r),name:p.name+' · '+r}}))
  await Promise.all(copies.map(packDraft))
  signal.throwIfAborted()
  if(e.currentRevision()!==revision)throw Error('工程已变化，请重新核对')
  await saveVariants(copies)
  allow(false)
  return '已另存 '+copies.length+' 个版本，在「项目」中打开。当前工程保持不变。'
 }
 async function sendReview(signal:AbortSignal){
  const result=await reply<{id:string;version:number}>(await service('/api/editor/v1/review',signal,{approved:true,title:p.name,content:manuscript}))
  const id='稿件 '+result.id+' · 版本 '+result.version
  receipt(id);toggle(false)
  return '已在审核平台创建草稿 · '+id
 }
 async function image(signal:AbortSignal){
  const response=await service('/api/editor/v1/images',signal,{approved:true,prompt})
  if(!response.ok)await reply(response)
  const blob=await response.blob()
  signal.throwIfAborted()
  if(revision!==e.currentRevision()||!/^image\/(png|jpeg|webp)$/.test(blob.type))throw Error('工程已变化或图片类型无效')
  const name='AI 配图-'+Date.now()+'.'+blob.type.split('/')[1]
  await e.importFiles([new File([blob],name,{type:blob.type})])
  return '已请求导入 AI 配图。请在素材库核对内容和来源标识。'
 }
 function checkCodecs(){
  void task('检查编码',async signal=>{
   const {checkExport}=await import('./export-check')
   const result=await checkExport(e.draft,{format:'mp4',width:p.width,height:p.height,bitrate:8000000,range:e.range,direct:false,signal})
   signal.throwIfAborted()
   stamp([result.blocker||'本机支持此画幅的 MP4 检查配置',...result.warnings].join(' · '))
   return '编码检查完成'
  })
 }
 return <>
  {(busy||note)&&<div className="ai-message" role="status">{busy||note}{busy&&<button className="ai-link" onClick={()=>controller.current?.abort()}>停止等待</button>}</div>}
  <section className="ai-box">
   <h3><Layers size={14}/> 栏目包装</h3>
   <div className="ai-choices">{(['news','brief','travel'] as const).map((m,i)=><button key={m} aria-pressed={recipe.mode===m} onClick={()=>edit({...recipe,mode:m})}>{['新闻报道','短讯速览','旅行纪实'][i]}</button>)}</div>
   <label className="ai-field">片头标题（可选）<input value={recipe.title} maxLength={100} onChange={ev=>edit({...recipe,title:ev.target.value})} placeholder="主标题或栏目名"/></label>
   <label className="ai-field">输出画幅<select value={recipe.format} onChange={ev=>edit({...recipe,format:ev.target.value})}><option value="original">沿用当前画幅</option>{formats.map(f=><option key={f}>{f}</option>)}</select></label>
   <p className="ai-sub">根据当前素材匹配字幕样式和接缝转场。新闻模式保留原色，短讯和旅行模式会调整色调。</p>
   <button className="btn primary" disabled={!e.duration} onClick={()=>run(()=>{
    const commands=packaging(p,recipe.mode,recipe.title,recipe.format)
    if(!commands.length)throw Error('请先设置标题、画幅或添加可用的字幕和相邻镜头')
    const data=buildEdits(e.draft,commands,{time:e.time})
    onPropose(data.draft,'栏目包装',data.details)
   })}>预览包装方案</button>
   <details><summary>我的栏目 · {items.length}</summary>
    <label className="ai-field">模板名<input value={recipe.name} maxLength={32} onChange={ev=>edit({...recipe,name:ev.target.value})}/></label>
    <button className="ai-link" disabled={!recipe.name.trim()} onClick={()=>update([recipe,...items.filter(r=>r.name!==recipe.name)].slice(0,12))}>保存到本机 · 同名覆盖</button>
    {items.map((r,i)=><div key={i} className="ai-row"><button className="btn" onClick={()=>edit(r)}>{r.name}</button><button className="ai-link" onClick={()=>update(items.filter(v=>r!==v))}>移除</button></div>)}
   </details>
  </section>
  <section className="ai-box"><h3>多版本交付</h3>
   <p className="ai-sub">勾选需要的画幅。普通主轨采用居中填充，智能跟随请用「画面」。点击比例可先审阅单个版本。</p>
   {formats.map(r=><div key={r} className="ai-row"><label className="ai-check"><input type="checkbox" checked={chosen.includes(r)} onChange={ev=>{allow(false);choose(ev.target.checked?[...chosen,r]:chosen.filter(s=>s!==r))}}/>{r} · {ratios[r].join(' × ')}</label><button className="ai-link" disabled={!e.duration} onClick={()=>run(()=>onPropose({...e.draft,project:fitCanvas(e.draft,r)},'画幅 '+r,['仅调整画幅、主轨填充和文字排版'],true))}>预览<ArrowUpRight size={12}/></button></div>)}
   {!e.sessionOnly?<><label className="ai-check"><input type="checkbox" checked={confirm} onChange={ev=>allow(ev.target.checked)}/>确认在本机生成独立工程，不改原稿</label>
   <button className="btn" disabled={!!busy||!e.duration||!confirm||!chosen.length} onClick={()=>void task('正在保存副本',variants)}>生成 {chosen.length} 个工程副本</button></>:<p>临时编辑模式可在单个版本预览中下载。</p>}
  </section>
  <section className="ai-box">
   <h3><ClipboardCheck size={15}/> 成片检查</h3>
   <label className="ai-field">术语表 · 每行一个替换建议<textarea value={terms} onChange={ev=>setTerms(ev.target.value)} rows={2} placeholder="旧写法 → 正确写法" maxLength={4000}/></label>
   <button className="btn" disabled={!e.duration||!!busy} onClick={()=>{show(true);checkCodecs()}}>检查画面、字幕、音轨与编码</button>
   {report&&<>
    <p className="ai-sub">{status} · {reportRows.length} 个复核点。检查基于时间线，近黑帧请使用「画面」抽样。数字和专名需人工核实。</p>
    <div className="ai-report">{reportRows.slice(0,120).map(({time,kind,detail},i)=><button key={i} onClick={()=>e.replaySpan(time,Math.min(e.duration,time+3))}><time>{formatTime(time)}</time>{kind} · {detail}</button>)}</div>
    <button className="ai-link" onClick={()=>download(new Blob([JSON.stringify({title:p.name,encoding:status,issues:reportRows},null,2)],{type:'application/json'}),'复核清单.json')}>下载完整清单</button>
   </>}
   <button className="btn" disabled={!e.duration} onClick={()=>e.openModal('export')}>打开导出设置</button>
  </section>
  <section className="ai-box">
   <h3><FileCheck2 size={15}/> 审校与交接</h3>
   <button className="btn" disabled={!e.duration} onClick={()=>download(new Blob(['\uFEFF',cutList(e.draft)],{type:'text/csv'}),p.name+'-剪辑清单.csv')}><Download/>导出源时码与镜头清单</button>
   <button className="btn" disabled={!e.duration} onClick={()=>run(()=>download(new Blob([exportOtio(e.draft)],{type:'application/json'}),p.name+'.otio'))}>导出多轨时间线 OTIO</button>
   <p className="ai-sub">交接画面、可听音轨、切点和标记，需重新链接同名原片。转场按硬切处理，变速需复核。特效、混音和文字不随时间线导出。</p>
   <button className="btn" disabled={!manuscript} onClick={()=>download(new Blob([exportSrt(p,true)],{type:'text/plain;charset=utf-8'}),p.name+'.srt')}>下载字幕 SRT</button>
   {!policy.review?<p className="ai-sub">本站未配置审校平台或当前账号无权限。可离线交接字幕和清单。</p>:<>
    <p className="ai-sub">仅发送工程标题及可见字幕，创建草稿，不提交审批。目标 {policy.reviewHost}</p>
    <details><summary>核对标题与全文</summary><p>{p.name}</p><p style={{whiteSpace:'pre-wrap'}}>{manuscript||'暂无可见字幕'}</p></details>
    {sent?<strong>{sent}</strong>:<>
    <label className="ai-check"><input type="checkbox" checked={review} onChange={ev=>toggle(ev.target.checked)}/>确认发送本次文稿</label>
    <button className="btn" disabled={!review||!manuscript||!!busy} onClick={()=>void task('创建审校草稿',sendReview)}>创建三审三校草稿</button></>}
   </>}
  </section>
  <section className="ai-box">
   <h3><ImagePlus size={15}/> 生成补充画面</h3>
   {policy.images?<><p className="ai-sub">仅向企业配置的 {policy.imageModel} 发送下方提示词。调用可能计费。生成图片导入素材库，新闻使用前请核实和标注。</p>
   <label className="ai-field">图片描述<textarea maxLength={2000} rows={3} value={prompt} onChange={ev=>setPrompt(ev.target.value)}/></label>
   <button className="btn" disabled={!prompt.trim()||!!busy} onClick={()=>void task('等待生成图片',image)}>确认发送并生成一张</button></>:<p className="ai-sub">需管理员启用图片服务和账号权限。未向外部发送内容。</p>}
  </section>
 </>
}
