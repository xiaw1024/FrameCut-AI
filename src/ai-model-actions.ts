import {actionFields,validateActions,type Command} from './ai-edits.ts'

// Only model replies pass through this adapter. The editor and MCP keep the
// strict schema. Never discard an unknown key or guess between two targets.
export class ModelActionError extends Error {
 readonly hint:string
 readonly step:number
 constructor(step:number,op:string,reason:string){
  super('第 '+step+' 步'+(op?'（'+op+'）':'')+'未通过检查：'+reason+'。本轮未修改工程。')
  this.step=step
  this.hint='工作台校验反馈：'+this.message+(op?'仅可使用 '+op+' 的字段：'+actionFields(op).join('、')+'。':'只用已列出的命令。')+
    '按原要求重新生成完整提案，保留目标范围，不增加操作。不能准确表达的要求请先询问用户。'
 }
}
const directions=new Map<string,number>([
 ['horizontal',0],['lefttoright',0],['水平',0],['横向',0],['从左到右',0],['左到右',0],
 ['vertical',90],['toptobottom',90],['垂直',90],['纵向',90],['从上到下',90],['上到下',90],
 ['righttoleft',180],['从右到左',180],['右到左',180],['bottomtotop',-90],['从下到上',-90],['下到上',-90],
])
const compact=(s:string)=>s.replace(/[-_\s]/g,'').toLowerCase()
const isObject=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v)
const styleScope=['clip','index','target','scope','selectedOnly','all']
const gradientNames:Record<string,string>={enabled:'gradient',angle:'gradientAngle',direction:'gradientAngle',endcolor:'gradientColor',startcolor:'color'}
function scalar(key:string,v:unknown){
 if(typeof v!=='string')return v
 const s=v.trim()
 if(key==='gradientAngle'&&directions.has(compact(s)))return directions.get(compact(s))
 const unit=/^(gradientAngle|rotation)$/.test(key)?'(?:°|度|deg)?':
   /^(time|start|end|duration|fadeIn|fadeOut|animationDuration)$/.test(key)?'(?:s|秒)?':
   /^(strength|opacity|scale|percent|brightness|contrast|saturation|shadowOpacity|backgroundOpacity|volume)$/.test(key)?'%?':
   /^(index|clip|fontSize|sizeDelta|letterSpacing|strokeWidth)$/.test(key)?'':undefined
 if(unit!==undefined){
  const match=new RegExp('^([+-]?(?:\\d+(?:\\.\\d+)?|\\.\\d+))\\s*'+unit+'$','i').exec(s)
  if(match&&Number.isFinite(+match[1]))return +match[1]
 }
 return v
}

function normalize(raw:Command):Command{
 const text=raw.op==='textStyle'||raw.op==='typography'
 const op=text?'textStyle':raw.op
 const fields=actionFields(op)
 const out:Command={op}
 function put(name:string,value:unknown,nested=false){
  const alias=compact(name)
  let key=fields.find(f=>compact(f)===alias)
  if(text){
   if(alias==='gradientdirection')key='gradientAngle'
   if(alias==='gradientendcolor')key='gradientColor'
   if(alias==='gradientstartcolor')key='color'
   if((alias==='all'||alias==='selectedonly')&&value===true){
    key='scope';value=alias==='all'?'all':'selected'
   }
  }else if(alias==='style'&&['filter','effect','junction'].includes(op))key='name'
  if(!key||nested&&styleScope.includes(key)){
   const label=/^[a-zA-Z][a-zA-Z0-9_-]{0,38}$/.test(name)?'「'+name+'」':''
   throw Error('无法识别参数'+label)
  }
  if(Object.hasOwn(out,key))throw Error('参数「'+key+'」重复或冲突')
  out[key]=scalar(key,value)
 }
 function unpack(name:string,value:unknown,nested=false){
  if(text&&name==='gradient'&&isObject(value)){
   if(!Object.keys(value).length)throw Error('渐变参数为空')
   for(const [key,v] of Object.entries(value)){
    const field=compact(key)
    if(!Object.hasOwn(gradientNames,field))throw Error('渐变中包含未知参数')
    put(gradientNames[field],v,true)
   }
  }else if(text&&!nested&&['style','typography'].includes(name)&&isObject(value)){
   if(!Object.keys(value).length)throw Error('样式参数为空')
   for(const [key,v] of Object.entries(value))unpack(key,v,true)
  }else put(name,value,nested)
 }
 for(const [name,value] of Object.entries(raw)){
  if(name==='op')continue
  if(['params','parameters','args'].includes(name)&&isObject(value)){
   if(!Object.keys(value).length)throw Error('操作参数为空')
   for(const [key,v] of Object.entries(value))unpack(key,v)
  }else unpack(name,value)
 }
 // A legacy typography index counts shots, not text layers.
 if(raw.op==='typography'&&out.index!==undefined&&out.scope!=='index')throw Error('请用 clip 指定文字片段，或用 textStyle 的 index 指定文字序号')
 if(text&&out.clip!==undefined&&out.scope==='selected')delete out.scope
 return out
}
export function modelActions(raw:unknown){
 const repairs:number[]=[]
 if(!Array.isArray(raw)||!raw.length||raw.length>60)throw new ModelActionError(1,'','每轮需要 1 至 60 项操作')
 const commands=raw.map((item,i)=>{
  if(!isObject(item)||typeof item.op!=='string')throw new ModelActionError(i+1,'','缺少操作名称')
  const op=/^text[_-]?style$/i.test(item.op)?'textStyle':item.op
  try{actionFields(op)}catch{throw new ModelActionError(i+1,'','不支持该操作')}
  try{
   const valid=validateActions([item])[0]
   if(!Object.entries(valid).some(([k,v])=>scalar(k,v)!==v))return valid
  }catch{ /* Try only the explicit, unambiguous conversions above. */ }
  try{
    const command=normalize({...item,op})
    validateActions([command])
    repairs.push(i+1)
    return command
  }catch(error){
   throw new ModelActionError(i+1,op,error instanceof Error?error.message:'请检查参数')
  }
 })
 return {commands,repairs}
}

// Reuse the exact authorized snapshot. Never include the raw model response,
// unrecognized values or new transcript material in the repair request.
export function repairPrompt(prompt:string,error:ModelActionError,limit:number){
 const next=error.hint+'\n'+prompt
 return next.length<=limit?next:undefined
}
export type Repair={step:number;original:unknown[]}
export function needsReview(repair:Repair,actions:Command[]){
 if(actions.length!==repair.original.length)return true
 const same=(a:Command,b:Command)=>Object.keys(a).length===Object.keys(b).length&&
   Object.entries(a).every(([k,v])=>Object.hasOwn(b,k)&&JSON.stringify(v)===JSON.stringify(b[k]))
 return actions.some((next,i)=>{
  const old=repair.original[i]
  if(!isObject(old))return true
  if(i+1!==repair.step){
   try{return !same(modelActions([old]).commands[0],next)}catch{return true}
  }
  // A correction that changes the operation, target, or destructive flags
  // must go through the editor's diff preview, even under direct apply.
  const tool=(op:unknown)=>op==='typography'?'textStyle':op
  return tool(old.op)!==tool(next.op)||
   [...styleScope,'action','track','kind','asset','remove','clear','from','to','ids'].some(k=>old[k]!==next[k])||
   ['params','parameters','args'].some(k=>Object.hasOwn(old,k))
 })
}
