import {connectorFetch, isNativeConnected} from './native-connector'
import {consumeStream,type ModelResult} from './ai-stream'
export type Source='rules'|'enterprise'|'personal'|'ollama'|'codex'|'claude'|'agy'
export const labels:Record<Source,string>={rules:'本机规则',enterprise:'企业网关',personal:'个人 API',ollama:'本机 Ollama',codex:'Codex',claude:'Claude Code',agy:'Antigravity'}
export type Config={source:Source;protocol:string;endpoint:string;model:string;apiKey:string}
export const initialConfig:Config={source:'rules',protocol:'chat',endpoint:'',model:'',apiKey:''}
export const session=document.querySelector<HTMLMetaElement>('meta[name="framecut-session"]')
export const headers={'Content-Type':'application/json','X-FrameCut-Session':session?.content??''}
export type Policy={role:string;local:boolean;model:boolean;review:boolean;reviewHost?:string;images:boolean;imageModel?:string;vision?:boolean;visionModel?:string}
export type Caps={version:number;enterprise:null|{model:string;protocol:string};personal:boolean;ollama:boolean;agents:{id:'codex'|'claude'|'agy';available:boolean;detail:string}[];busy:boolean;maxChars:number;queued?:number;queueLimit?:number}
export const offline:Policy={role:'reader',local:false,model:false,review:false,images:false}
export const baseCaps:Caps={version:1,enterprise:null,personal:false,ollama:false,agents:[],busy:false,maxChars:32000}
export function service(path:string,signal:AbortSignal,body?:unknown,native=false,stream=false,thought=false){
 const viaExtension=native&&isNativeConnected()
 const init:RequestInit={method:body?'POST':'GET',mode:'same-origin',cache:'no-store',redirect:'error',headers:{...(viaExtension?{'Content-Type':'application/json'}:headers),...(stream?{Accept:'application/x-ndjson',...(thought&&!viaExtension?{'X-FrameCut-Stream-Thought':'1'}:{})}:{})},signal,
 body:body?JSON.stringify(body):undefined}
 return (native?connectorFetch:fetch)(path,init)
}
export async function reply<T>(response:Response):Promise<T>{
 const value=await response.json().catch(()=>null)
 if(!response.ok||!value)throw Error(String(value?.error||'暂时无法连接助手服务，请检查配置').slice(0,300))
 return value
}
export async function discover(signal:AbortSignal){
 const policy=session?await reply<Policy>(await service('/api/editor/v1/policy',signal)):offline
 const path='/api/ai/v1/capabilities'
 const site=policy.model?await reply<Caps>(await service(path,signal)):baseCaps
 if(!isNativeConnected())return {policy,caps:site}
 const bridge=await reply<Caps>(await service(path,signal,undefined,true))
 return {policy,caps:{...bridge,enterprise:site.enterprise,maxChars:Math.min(bridge.maxChars,site.maxChars)}}
}
export function destination(c:Config,caps:Caps){
 if(c.source==='personal'){
  const base=({responses:'api.openai.com',chat:'api.openai.com',anthropic:'api.anthropic.com',gemini:'generativelanguage.googleapis.com'} as Record<string,string>)[c.protocol]
  if(c.endpoint.trim()) {
   const u=new URL(c.endpoint.trim())
   if(u.username||u.password||u.search||u.hash)throw Error('服务地址不能带有凭据、查询或锚点')
   return u.host+' · '+c.model
  }
  return base+' · '+c.model
 }
 if(c.source==='enterprise')return '本站企业网关 · '+caps.enterprise?.model
 if(c.source==='ollama')return '本机 Ollama · '+c.model
 return labels[c.source]+' · 本机运行，可能发送至其云模型'
}
export function readyFor(config:Config,caps:Caps){
 const {source}=config
 if(source==='rules')return true
 if(source==='enterprise')return !!caps.enterprise
 if(source==='personal')return caps.personal&&!!config.apiKey.trim()&&!!config.model.trim()
 if(source==='ollama')return caps.ollama&&!!config.model.trim()
 return caps.agents.some(a=>a.id===source&&a.available)
}
function personalAccess({apiKey,endpoint,protocol}:Config) {
 return {apiKey:apiKey.trim(),protocol,...(endpoint.trim()?{endpoint:endpoint.trim()}:{})}
}
export async function fetchModels(config:Config,signal:AbortSignal){
 const response=await service('/api/ai/v1/models',signal,{
   source:'personal',approved:true,...personalAccess(config)
 },true)
 const {models}=await reply<{models:string[]}>(response)
 if(!Array.isArray(models)||!models.every(id=>typeof id==='string'&&id.length>0&&id.length<=180))
   throw Error('无法读取模型列表，请手动输入模型 ID。')
 return models
}
export async function generate(config:Config,prompt:string,signal:AbortSignal,onText?:(value:string)=>void,onThought?:(value:string)=>void) {
 const {source,model}=config
 const body={source,prompt,approved:true,...(source==='personal'?{model:model.trim(),...personalAccess(config)}:
   source==='ollama'?{model:model.trim()}:{})}
 const r=await service('/api/ai/v1/generate',signal,body,source!=='enterprise',!!onText,!!onThought)
 if(r.ok&&onText&&r.headers.get('content-type')?.includes('application/x-ndjson'))return consumeStream(r,signal,onText,onThought)
 return reply<ModelResult>(r)
}
