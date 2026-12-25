import { RenderError, requireValue } from './contract.mjs'
import { baseUrl } from './inference-provider.mjs'

const bytesLimit=8*1024**2, wireLimit=Math.ceil(bytesLimit/3)*4+65536
const badImage='图片服务需要返回一张有效的 PNG、JPEG 或 WebP 的 b64_json 数据。'
const mismatch=()=>{throw new RenderError(502,badImage)}
function bounded(mime,width,height) {
  if (!width || !height || width>8192 || height>8192 || width*height>32*1024**2) mismatch()
  return mime
}

// Use the container header for MIME and dimensions. Never follow output URLs,
// interpret HTML/SVG, or forward arbitrary upstream headers to the browser.
function imageType(buf) {
  if (buf.length<30) mismatch()
  if (buf.toString('hex',0,8)==='89504e470d0a1a0a' && buf.readUInt32BE(8)===13 &&
      buf.toString('latin1',12,16)==='IHDR' && buf.toString('latin1',buf.length-8,buf.length-4)==='IEND') {
    return bounded('image/png',buf.readUInt32BE(16),buf.readUInt32BE(20))
  }
  if (buf.readUInt16BE(0)===0xffd8 && buf.readUInt16BE(buf.length-2)===0xffd9) {
    let pos=2
    while (pos+9<buf.length && buf[pos]===0xff) {
      if (buf[pos+1]===0xff) {pos++;continue}
      const marker=buf[pos+1], len=buf.readUInt16BE(pos+2)
      if (len<2 || pos+len+2>buf.length || marker===0xda || marker===0xd9) mismatch()
      if ([0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf].includes(marker)) {
        if (len<8) mismatch()
        return bounded('image/jpeg',buf.readUInt16BE(pos+7),buf.readUInt16BE(pos+5))
      }
      pos+=len+2
    }
  }
  if (buf.toString('latin1',0,4)==='RIFF' && buf.readUInt32LE(4)+8===buf.length &&
    buf.toString('latin1',8,12)==='WEBP' && buf.readUInt32LE(16)+20<=buf.length) {
    const chunk=buf.toString('latin1',12,16)
    if (chunk==='VP8X') return bounded('image/webp',1+buf.readUIntLE(24,3),1+buf.readUIntLE(27,3))
    if (chunk==='VP8 ' && buf.toString('hex',23,26)==='9d012a') {
      return bounded('image/webp',buf.readUInt16LE(26)&0x3fff,buf.readUInt16LE(28)&0x3fff)
    }
    if (chunk==='VP8L' && buf[20]===0x2f) {
      const data=buf.readUInt32LE(21)
      return bounded('image/webp',1+(data&0x3fff),1+((data>>>14)&0x3fff))
    }
  }
  mismatch()
}

async function requestBody(req) {
  requireValue(req.method==='POST',405,'图片生成只支持 POST。')
  const h=req.headers
  requireValue(/^application\/json(?:;\s*charset=utf-8)?$/i.test(h['content-type'] ?? '') &&
    !h['content-encoding'] && !h['transfer-encoding'],415,'请使用 JSON 提交图片描述。')
  const length=Number(h['content-length'])
  requireValue(Number.isSafeInteger(length) && length>0 && length<=16384,413,'图片请求长度无效。')
  const parts=[]
  let size=0
  for await (const chunk of req) {
    size+=chunk.byteLength
    requireValue(size<=length,413,'图片请求过长。')
    parts.push(chunk)
  }
  let body
  try {body=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(parts)))}
  catch {throw new RenderError(400,'无效的图片请求。')}
  requireValue(body?.approved===true,403,'生成图片前需确认本次文字发送和计费。')
  requireValue(Object.keys(body).every(key=>key==='prompt'||key==='approved') &&
    typeof body.prompt==='string' && !!body.prompt.trim() && body.prompt.length<=2000 && !body.prompt.includes('\0'),
  400,'只接受 1 至 2000 字的图片描述。')
  return body.prompt.trim()
}

function settings(env) {
  const {FRAMECUT_IMAGE_URL:url,FRAMECUT_IMAGE_KEY:key,FRAMECUT_IMAGE_MODEL:model}=env
  if (!url || !key || !model) return
  try {
    if (!/^[\x21-\x7e]{1,4096}$/.test(key) || !/^[a-z0-9][a-z0-9_.:/+-]{0,179}$/i.test(model)) return
    const ms=Number(env.FRAMECUT_IMAGE_TIMEOUT_MS ?? 120000)
    if (!Number.isSafeInteger(ms) || ms<1000 || ms>600000) return
    return {url:baseUrl(url, env.FRAMECUT_AI_ALLOW_HTTP==='1'),key,model,ms}
  } catch {return}
}

async function fetchImage({url,key,model},prompt,signal) {
  const payload={model,prompt,n:1}
  if (!/(?:^|\/)gpt-image(?:-|$)/i.test(model)) payload.response_format='b64_json'
  const response=await fetch(url,{
    method:'POST',redirect:'error',signal,
    headers:{'Content-Type':'application/json',Accept:'application/json',Authorization:'Bearer '+key},
    body:JSON.stringify(payload),
  })
  if (!response.ok) {
    await response.body?.cancel().catch(()=>{})
    if (response.status===429) throw new RenderError(429,'图片服务限流或可用额度不足。')
    if ([400,422].includes(response.status)) throw new RenderError(422,'图片服务拒绝请求，请检查描述和模型配置。')
    if ([401,403].includes(response.status)) throw new RenderError(502,'图片服务认证失败，请联系管理员。')
    throw new RenderError(502,'图片服务无法处理当前请求。')
  }
  const chunks=[]
  let size=0
  for await (const part of response.body ?? []) {
    size+=part.byteLength
    requireValue(size<=wireLimit,413,'图片响应过大，单张图片上限 8 MiB。')
    chunks.push(part)
  }
  let data
  try {data=JSON.parse(Buffer.concat(chunks).toString('utf8')).data}
  catch {mismatch()}
  if (!Array.isArray(data) || data.length!==1 || data[0]?.url) mismatch()
  const encoded=data[0]?.b64_json
  if (typeof encoded!=='string' || encoded.length%4!==0 || /[^0-9A-Za-z+/=]/.test(encoded)) mismatch()
  const image=Buffer.from(encoded,'base64')
  requireValue(image.length<=bytesLimit,413,'单张图片上限 8 MiB。')
  if (image.toString('base64')!==encoded) mismatch()
  return {image,type:imageType(image)}
}

export function imageEnabled(env=process.env) {return !!settings(env)}
let active=false
// Mounted only after host, session and role checks in editor-services.mjs.
export async function generateImage(req,res,env=process.env) {
  let controller,timer,abort
  try {
    const config=settings(env)
    requireValue(config,403,'本站未启用图片生成。')
    const prompt=await requestBody(req)
    requireValue(!active,429,'正在生成另一张图片，请稍后重试。')
    if (res.destroyed) return
    active=true
    controller=new AbortController()
    abort=()=>controller.abort(new RenderError(499,'本次图片生成已取消。'))
    res.once('close',abort)
    timer=setTimeout(()=>controller.abort(new RenderError(504,'模型生成图片超时。')),config.ms)
    const {image,type}=await fetchImage(config,prompt,controller.signal)
    controller.signal.throwIfAborted()
    res.writeHead(200,{'Content-Type':type,'Content-Length':image.length,'Cache-Control':'no-store',
      'X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'; sandbox"})
    res.end(image)
  } catch (err) {
    if (res.destroyed || res.headersSent) return
    const failure=controller?.signal.aborted?controller.signal.reason:err
    const safe=failure instanceof RenderError
    res.writeHead(safe?failure.status:502,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','Connection':'close'})
    res.end(JSON.stringify({error:safe ? failure.message : '连接图片服务失败，请检查网络和模型配置。'}))
  } finally {
    if (controller) {
      clearTimeout(timer)
      res.off('close',abort)
      active=false
    }
  }
}
