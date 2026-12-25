// Shared verb and body allowlist. This file is also copied to the Chrome
// extension by scripts/native-setup.mjs and must not depend on Node modules.
export const bridgeRoot='/api/bridge/v1/'
export const caps='/api/ai/v1/capabilities'
export const generate='/api/ai/v1/generate'
export const models='/api/ai/v1/models'
export const needsReview=path=>path===generate || path===models || path===bridgeRoot+'pair'
export const isId=x=>typeof x==='string' && /^[a-f0-9-]{36}$/.test(x)
const record=x=>!!x && typeof x==='object' && !Array.isArray(x)
const str=(v,max)=>typeof v==='string' && v.trim().length>0 && v.length<=max && !v.includes('\0')
const fields=(b,names)=>Object.keys(b).every(field=>names.includes(field))
const supported = ['codex','claude','agy']
const protocols = ['responses','chat','anthropic','gemini']
export const operation=/\/(?:models|chat\/completions|completions|messages|responses|api\/(?:chat|show)|embeddings|images\/generations|audio\/transcriptions|models\/[^/]+:(?:stream)?generateContent)\/*$/i
function validProvider({endpoint,apiKey,model,prompt}) {
  if (typeof apiKey!=='string' || !/^[\x21-\x7e]{1,4096}$/.test(apiKey)) return false
  // Never display (or send as content) a key pasted into a public field.
  if ([endpoint,model,prompt].some(v=>typeof v==='string' && (v===apiKey || apiKey.length>=8 && v.includes(apiKey)))) return false
  if (endpoint===undefined || endpoint==='') return true
  if (!str(endpoint,1023) || !/^https:\/\/[^/]/.test(endpoint) ||
      /[\s\x00-\x1f\x7f\\?#@%]|\/\.(?:\/|$)/.test(endpoint) || endpoint.includes('..')) return false
  try {
    const url=new URL(endpoint)
    return url.protocol==='https:' && !url.username && !url.password && !url.search && !url.hash &&
      !operation.test(url.pathname)
  } catch { return false }
}
function validModel(b) {
  if (b.approved!==true || !str(b.prompt,100000)) return false
  const base=['source','approved','prompt']
  if (supported.includes(b.source)) return fields(b,base)
  if (typeof b.model!=='string' || !/^[a-z0-9][a-z0-9_.:@/+-]{0,179}$/i.test(b.model) ||
      b.model.includes('..') || b.model.includes('//')) return false
  if (b.source==='ollama') return fields(b,[...base,'model'])
  return b.source==='personal' && fields(b,[...base,'apiKey','endpoint','protocol','model']) &&
    protocols.includes(b.protocol) && validProvider(b)
}

function validCatalog(b) {
  return fields(b,['source','protocol','approved','apiKey','endpoint']) &&
    b.source==='personal' && b.approved===true && (b.protocol==='chat' || b.protocol==='responses') &&
    validProvider(b)
}

export function allowed(message) {
  if (!record(message) || !isId(message.id) || message.type!=='call' ||
    !fields(message,['type','path','id','method','body','stream'])) return false
  const {path,method,body:b}=message
  if (Object.hasOwn(message,'stream') && (path!==generate || message.stream!==true)) return false
  if (method==='GET') return b===undefined && (path===caps || path===bridgeRoot+'status')
  if (method!=='POST' || !record(b)) return false
  if (path===generate) return validModel(b)
  if (path===models) return validCatalog(b)
  if (!str(b.projectId,160)) return false
  if (path===bridgeRoot+'pair') return fields(b,['projectId','code','transcript']) &&
    typeof b.code==='string' && /^\d{8}$/.test(b.code) && typeof b.transcript==='boolean'
  const common=['token','projectId']
  if (!str(b.token,128)) return false
  if (path===bridgeRoot+'reply') return fields(b,[...common,'id','result','error']) && isId(b.id) &&
    (record(b.result) && b.error===undefined || str(b.error,500) && b.result===undefined)
  return (path===bridgeRoot+'close' || path===bridgeRoot+'poll') && fields(b,common)
}
