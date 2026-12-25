import { createServer } from 'node:http'
import { access, mkdtemp, open, rmdir, unlink } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { pipeline } from 'node:stream/promises'
import { inspectProject, limits, parseExport, readPart, RenderError, requireValue } from './contract.mjs'
import { serveStatic, staticFiles } from './static.mjs'
import { runBrowser, probeEncoders } from './worker.mjs'
import { editorServices } from './editor-services.mjs'

const host = '127.0.0.1'
const capabilities = '/api/render/v1/capabilities'
const exportPath = '/api/render/v1/export'

function json(res, status, data) {
  if (res.destroyed || res.writableEnded) return
  if (res.headersSent) return res.destroy()
  const body = JSON.stringify(data)
  if (status >= 400) res.setHeader('Connection', 'close')
  res.writeHead(status, {'Content-Type':'application/json; charset=utf-8', 'Content-Length':Buffer.byteLength(body)})
  res.end(body)
}

function failure(res, error) {
  const safe = error instanceof RenderError
  json(res, safe ? error.status : 500, {error:safe ? error.message : '渲染服务暂时不可用'})
}

function bodyDeadline(req, res) {
  const timer = setTimeout(() => { if (!req.complete) req.destroy() }, 60_000)
  const clear = () => clearTimeout(timer)
  req.once('end', clear)
  res.once('close', clear)
}

async function hasChrome() {
  const candidates = process.platform === 'win32' ?
    [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA]
      .filter(Boolean).map(dir => join(dir, 'Google', 'Chrome', 'Application', 'chrome.exe')) :
    process.platform === 'darwin' ? ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'] :
      ['/opt/google/chrome/chrome']
  for (const file of candidates) {
    try { await access(file); return true } catch { /* check next standard installation */ }
  }
  return false
}

function trustedOrigins(port, external) {
  const origins = new Set(['http://127.0.0.1:' + port, 'http://localhost:' + port])
  if (external) {
    const url = new URL(external)
    if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
      throw new Error('RENDER_ORIGIN 必须是无路径的 HTTPS 源')
    }
    origins.add(url.origin)
  }
  return origins
}

export function validateOrigin(req, origins) {
  const origin = [...origins].find(value => new URL(value).host === req.headers.host)
  const site = req.headers['sec-fetch-site']
  const pathname = (req.url || '/').split('?', 1)[0]
  const topLevelDoc = req.method === 'GET' && (pathname === '/' || pathname === '/index.html') &&
    req.headers['sec-fetch-mode'] === 'navigate' && req.headers['sec-fetch-dest'] === 'document' &&
    (site === 'cross-site' || site === 'same-site')
  requireValue(origin && (!site || site === 'same-origin' || site === 'none' || topLevelDoc) &&
    (req.headers.origin === origin || (req.headers.origin === undefined && req.method !== 'POST')),
    403, '仅接受同源请求')
}

// Upload: abort after 60 s without data, or when the whole body takes longer
// than 15 minutes plus 1 s per MiB (a floor of about 1 MiB/s). Rendering then
// gets at least 15 minutes, or three times the exported duration.
const uploadIdle = 60_000
export const uploadTimeout = bytes => 900_000 + Math.ceil(bytes / 1024 ** 2) * 1000
export const renderTimeout = seconds => Math.max(900_000, Math.ceil(seconds * 3000))

async function exportJob(req, res, controller, files, origin, contract, codecs) {
  const {signal} = controller
  const expire = () => controller.abort(new RenderError(504, '渲染超时，请缩短区间或降低分辨率'))
  let timeout = setTimeout(() => controller.abort(new RenderError(408, '上传超时，请检查网络后重试')),
    uploadTimeout(contract.size))
  const idle = setTimeout(() => {
    if (!req.complete) controller.abort(new RenderError(408, '上传中断超过 60 秒，请检查网络后重试'))
  }, uploadIdle)
  const disconnect = () => {
    if (!res.writableFinished) controller.abort(new RenderError(499, '渲染已取消'))
  }
  const stopUpload = () => {
    if (!req.complete) {
      failure(res, signal.reason)
      req.resume()
    }
  }
  signal.addEventListener('abort', stopUpload, {once:true})
  req.once('aborted', disconnect)
  res.once('close', disconnect)
  let dir, input, output
  try {
    dir = await mkdtemp(join(tmpdir(), 'vedit-render-'))
    const inputPath = join(dir, 'input')
    input = await open(inputPath, 'wx+', 0o600)
    let size = 0
    for await (const chunk of req) {
      signal.throwIfAborted()
      idle.refresh()
      size += chunk.length
      requireValue(size <= contract.size && size <= limits.maxUploadBytes, 413, '上传的工程过大')
      await input.writeFile(chunk)
    }
    clearTimeout(idle)
    requireValue(size === contract.size, 400, '上传的工程不完整')
    signal.throwIfAborted()
    const {seconds} = await inspectProject(input, contract)
    clearTimeout(timeout)
    timeout = setTimeout(expire, renderTimeout(seconds))
    output = await open(join(dir, 'output'), 'wx+', 0o600)
    const bytes = await runBrowser({files, origin, inputPath, output, signal, codecs, ...contract})
    signal.throwIfAborted()
    const {format} = contract.options
    // Keep only the final block until the files have been deleted and the
    // slot released. A client may submit its next job immediately on success.
    const tail = Math.min(bytes, 64 * 1024)
    const last = await readPart(output, bytes - tail, tail)
    res.setHeader('Content-Type', 'video/' + format)
    res.setHeader('Content-Length', bytes)
    res.setHeader('Content-Disposition', 'attachment; filename="render.' + format + '"')
    if (bytes > tail) {
      await pipeline(output.createReadStream({start:0, end:bytes - tail - 1, autoClose:false}),
        res, {signal, end:false})
    }
    return last
  } catch (error) {
    throw signal.aborted ? signal.reason : error
  } finally {
    clearTimeout(timeout)
    clearTimeout(idle)
    req.off('aborted', disconnect)
    res.off('close', disconnect)
    signal.removeEventListener('abort', stopUpload)
    if (dir) {
      await Promise.allSettled([input?.close(), output?.close()])
      // Only unlink the two files this job created. Never recursively clear a
      // caller-provided path or retain a completed job in the static root.
      await Promise.allSettled(['input','output'].map(name => unlink(join(dir, name))))
      await rmdir(dir)
    }
  }
}

export async function startRenderService({port = 5190, publicOrigin,local=false} = {}) {
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('RENDER_PORT 无效')
  trustedOrigins(port, publicOrigin)
  const files = await staticFiles()
  const services=editorServices({local,publicOrigin})
  const available = files.has('/render.html') && await hasChrome()
  let current, origins, origin, probing
  // H.264 is always offered. H.265 is added once the hardware probe passes;
  // RENDER_HEVC=0 turns it off on hosts where the GPU must stay unused.
  let codecs = ['avc']
  async function handle(req, res) {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('X-Frame-Options', 'DENY')
    // Cross-site pages may open the editor, but must not keep a window handle to it.
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin')
    validateOrigin(req, origins)
    if (/^\/api\/(?:ai|editor|bridge)\/v1\//.test(req.url)) return services.handle(req,res)
    if (req.url === capabilities) {
      requireValue(req.method === 'GET', 405, '仅支持 GET')
      // Let a dialog opened right after startup see the probe result.
      if (probing) await Promise.race([probing, new Promise(accept => setTimeout(accept, 4000).unref())])
      return json(res, 200, {...limits, codecs, available, busy:!!current})
    }
    if (req.url !== exportPath) return serveStatic(files, req, res, services.token, services.local)
    requireValue(req.method === 'POST', 405, '仅支持 POST')
    const contract = parseExport(req.headers)
    requireValue(!current, 429, '有其他任务正在渲染，请稍后再试')
    requireValue(available, 503, '请安装 Chrome 并重新构建编辑器')
    requireValue(contract.options.codec !== 'hevc' || codecs.includes('hevc'), 400,
      '服务器未检测到可用的 H.265 硬件编码，请改用 H.264')
    const controller = new AbortController()
    const done = exportJob(req, res, controller, files, origin, contract, codecs)
    current = {controller, done}
    let tail
    try { tail = await done } finally { current = undefined }
    if (!res.destroyed) res.end(tail)
  }
  // Node's requestTimeout would cut off a multi-GB upload, so it is disabled
  // and exportJob applies its own idle and size-based limits. Every other
  // request keeps the previous rule: the complete body within 60 seconds.
  const server = createServer({requestTimeout:0, headersTimeout:15_000, maxHeaderSize:16_384},
    (req, res) => {
      if (req.url !== exportPath || req.method !== 'POST') bodyDeadline(req, res)
      handle(req, res).catch(error => failure(res, error))
    })
  server.on('checkContinue', (_, res) => json(res, 417, {error:'不支持 Expect 请求'}))
  server.on('checkExpectation', (_, res) => json(res, 417, {error:'不支持 Expect 请求'}))
  server.maxConnections = 64
  await new Promise((accept, reject) => {
    server.once('error', reject)
    server.listen(port, host, () => { server.off('error', reject); accept() })
  })
  const actual = server.address().port
  origin = 'http://' + host + ':' + actual
  origins = trustedOrigins(actual, publicOrigin)
  if (available && process.env.RENDER_HEVC !== '0') {
    probing = probeEncoders(origin).then(found => { codecs = found }, () => {})
  }
  const close = async () => {
    current?.controller.abort(new RenderError(503, '渲染服务正在关闭'))
    const stopped = new Promise(accept => server.close(accept))
    server.closeAllConnections()
    await Promise.allSettled([current?.done, stopped, services.close(), probing])
  }
  return {origin, close}
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const port = Number(process.env.RENDER_PORT ?? 5190)
    const service = await startRenderService({port, publicOrigin:process.env.RENDER_ORIGIN})
    console.log('帧序本机渲染服务 ' + service.origin)
    process.once('SIGINT', service.close)
    process.once('SIGTERM', service.close)
  } catch {
    console.error('渲染服务启动失败，请检查 dist、端口和 RENDER_ORIGIN 配置')
    process.exitCode = 1
  }
}
