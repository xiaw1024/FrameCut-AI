import {randomUUID} from 'node:crypto'
import {createBridge} from './bridge.mjs'
import {imageEnabled,generateImage} from './inference-images.mjs'
import {visionEnabled,searchVision} from './inference-vision.mjs'
import {createInference} from './inference.mjs'
import {RenderError,requireValue} from './contract.mjs'

const json=(res,status,data)=>{
  if(res.destroyed||res.headersSent)return
  res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'})
  res.end(JSON.stringify(data))
}
export async function readJson(req,max=1024*1024){
  requireValue(req.method==='POST'&&req.headers.origin&&req.headers['content-type']?.split(';')[0]==='application/json',400,'需要同源 JSON 请求')
  const chunks=[]
  let size=0
  for await(const chunk of req){
    size+=chunk.length
    requireValue(size<=max,413,'请求过大')
    chunks.push(chunk)
  }
  try{
    const body=JSON.parse(Buffer.concat(chunks).toString('utf8'))
    if(body&&typeof body==='object'&&!Array.isArray(body))return body
  }catch{}
  throw new RenderError(400,'请求格式有误')
}

function reviewConfig(){
  if(!process.env.FRAMECUT_REVIEW_URL||!process.env.FRAMECUT_REVIEW_TOKEN)return
  const base=new URL(process.env.FRAMECUT_REVIEW_URL)
  if(base.username||base.password||base.search||base.hash||
    (base.protocol!=='https:'&&!(base.protocol==='http:'&&['localhost','127.0.0.1'].includes(base.hostname))))throw new Error('审核地址须使用 HTTPS 或本机 HTTP')
  return {base:base.href.replace(/\/$/,''),token:process.env.FRAMECUT_REVIEW_TOKEN}
}

// One service account can create a draft only. The receiving editorial system
// owns submission, review, publication and per-node approval.
async function review(req,res,config){
  requireValue(config,403,'本站未启用审校对接')
  const b=await readJson(req)
  requireValue(b.approved===true&&typeof b.title==='string'&&b.title.trim()&&b.title.length<=120&&
    typeof b.content==='string'&&b.content.trim()&&b.content.length<=100000,400,'需确认本次发送的标题和正文')
  let response
  try{
    response=await fetch(config.base+'/materials',{method:'POST',redirect:'error',
      signal:AbortSignal.timeout(30000),headers:{'Content-Type':'application/json',Authorization:'Bearer '+config.token},
      body:JSON.stringify({title:b.title,content:b.content})})
  }catch{throw new RenderError(502,'审校平台未响应，请先到平台核对是否已创建，避免重复发送')}
  requireValue(response.ok,502,'审校平台返回 '+response.status+'，请核对稿件、账号及权限')
  const draft=await response.json().catch(()=>null)
  requireValue(draft&&['number','string'].includes(typeof draft.id)&&Number.isSafeInteger(draft.version),502,'未能确认审校平台的稿件版本，请到平台核对')
  json(res,200,{id:String(draft.id).slice(0,90),version:draft.version})
}
const roles=['reader','editor','reviewer','admin']
export function editorServices({local=false,publicOrigin}={}){
  local=!publicOrigin && (local||process.env.FRAMECUT_AI_LOCAL==='1')
  const token=randomUUID()
  const reviewTarget=reviewConfig()
  const images=imageEnabled()
  const vision=visionEnabled()
  const enabled=!!(local||process.env.FRAMECUT_AI_GATEWAY||reviewTarget||images||vision)
  const bridge=createBridge({enabled:local})
  const inference=createInference({publicOrigin,local,token})
  const rolesRequired=!!publicOrigin
  const assigned=rolesRequired?'reader':'admin'
  function role(req){
    const header=req.headers['x-framecut-role']
    return rolesRequired && roles.includes(header)?header:assigned
  }
  function policy(req){
    const who=role(req)
    const model=who!=='reader'
    return {role:who,local,model,images:images&&model,imageModel:images&&model?process.env.FRAMECUT_IMAGE_MODEL:undefined,
      ...(vision&&model?{vision:true,visionModel:process.env.FRAMECUT_VISION_MODEL}:{}),
      review:!!reviewTarget&&['reviewer','admin'].includes(who)}
  }
  async function handle(req,res){
    if(req.url.startsWith('/api/bridge/v1/'))return bridge.handle(req,res)
    requireValue(enabled&&req.headers['x-framecut-session']===token,403,'页面会话失效或未授权，请刷新后重试')
    const permissions=policy(req)
    if(req.url==='/api/editor/v1/policy'&&req.method==='GET')return json(res,200,{...permissions,
      reviewHost:permissions.review?new URL(reviewTarget.base).host:undefined})
    if(req.url==='/api/editor/v1/review'){
      requireValue(permissions.review,403,'无权创建审校稿件')
      return review(req,res,reviewTarget)
    }
    requireValue(permissions.model,403,'当前账号未获模型使用权限')
    if(req.url==='/api/editor/v1/images')return generateImage(req,res)
    if(req.url==='/api/editor/v1/vision')return searchVision(req,res)
    return inference.handle(req,res)
  }
  return {token:enabled?token:undefined,local,handle,async close(){await bridge.close();await inference.close()}}
}
