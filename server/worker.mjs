import { chromium } from 'playwright-core'
import { randomUUID } from 'node:crypto'
import { limits, readPart, RenderError, requireValue } from './contract.mjs'
import { checkFile } from './static.mjs'

const block = 1024 ** 2
const policy = [
  "default-src 'none'", "script-src 'self' 'wasm-unsafe-eval' blob:",
  "style-src 'self' 'unsafe-inline'", "img-src 'self' blob: data:",
  "media-src blob:", "connect-src 'self' blob:", "worker-src 'self' blob:",
  "font-src 'self'", "object-src 'none'", "base-uri 'none'", "form-action 'none'",
  "frame-src 'none'", "frame-ancestors 'none'",
].join('; ')

// The project package is attached to a hidden file input by the host. Chrome
// then reads it from disk on demand, so a multi-GB upload never has to fit in
// page memory. The output is still sent back in bounded, positioned blocks.
function installBridge({base, size, block, inputId}) {
  Object.defineProperty(window, 'indexedDB', {value: undefined})
  let read = false
  window.readRenderInput = async () => {
    if (read) throw new Error('工程已读取')
    read = true
    const file = document.getElementById(inputId)?.files?.[0]
    if (!file || file.size !== size) throw new Error('工程读取失败')
    return file
  }
  window.writeRenderOutput = async (chunk, position) => {
    if (!(chunk instanceof Uint8Array)) throw new Error('渲染结果不是二进制数据')
    if (!Number.isSafeInteger(position) || position < 0) throw new Error('成片写入位置无效')
    // The muxer streams forward and may later patch an earlier header, so
    // every block carries its absolute file position.
    for (let i = 0; i < chunk.length; i += block) {
      const part = chunk.subarray(i, i + block)
      const reply = await fetch(base + '/out/' + (position + i), {method:'POST', body:part})
      if (!reply.ok) throw new Error('成片写入失败')
    }
  }
}

const launch = () => chromium.launch({
  channel:'chrome', headless:true, chromiumSandbox:true, timeout:30_000,
  handleSIGINT:false, handleSIGTERM:false, handleSIGHUP:false,
  args: ['--disable-background-networking', '--disable-component-update', '--disable-sync',
    '--disable-dns-prefetch', '--host-resolver-rules=MAP * ~NOTFOUND',
    '--force-webrtc-ip-handling-policy=disable_non_proxied_udp'],
})

async function writeAt(file, bytes, position) {
  for (let done = 0; done < bytes.length;) {
    const {bytesWritten} = await file.write(bytes, done, bytes.length - done, position + done)
    requireValue(bytesWritten > 0, 500, '成片写入失败')
    done += bytesWritten
  }
}

// Chrome has no software H.265 encoder. Advertise it only after this Chrome
// encodes one real 1080p frame, which requires a working hardware encoder.
// The blank page comes from the service origin so that it is a secure context.
export async function probeEncoders(origin) {
  const browser = await launch().catch(() => undefined)
  if (!browser) return ['avc']
  try {
    const context = await browser.newContext({offline:true, serviceWorkers:'block', acceptDownloads:false, permissions:[]})
    const probe = origin + '/.encoder-probe'
    await context.route('**/*', route => route.request().url() === probe
      ? route.fulfill({status:200, contentType:'text/html', body:'<!doctype html><meta charset="utf-8">'})
      : route.abort())
    const page = await context.newPage()
    await page.goto(probe, {timeout:15_000})
    const hevc = await page.evaluate(async () => {
      if (typeof VideoEncoder === 'undefined' || typeof OffscreenCanvas === 'undefined') return false
      const config = {codec:'hvc1.1.6.L120.B0', width:1920, height:1080, bitrate:8e6, framerate:30}
      const support = await VideoEncoder.isConfigSupported(config).catch(() => null)
      if (!support?.supported) return false
      return await new Promise(resolve => {
        let chunks = 0
        const timer = setTimeout(() => resolve(false), 5000)
        const finish = ok => { clearTimeout(timer); resolve(ok) }
        try {
          const encoder = new VideoEncoder({output:() => { chunks++ }, error:() => finish(false)})
          encoder.configure(config)
          const canvas = new OffscreenCanvas(config.width, config.height)
          canvas.getContext('2d').fillRect(0, 0, 16, 16)
          const frame = new VideoFrame(canvas, {timestamp:0})
          encoder.encode(frame, {keyFrame:true})
          frame.close()
          encoder.flush().then(() => { encoder.close(); finish(chunks > 0) }, () => finish(false))
        } catch { finish(false) }
      })
    })
    return hevc ? ['avc', 'hevc'] : ['avc']
  } catch {
    return ['avc']
  } finally {
    await browser.close().catch(() => {})
  }
}

export async function runBrowser({files, origin, inputPath, output, size, options, signal, codecs = ['avc']}) {
  signal.throwIfAborted()
  requireValue(files.has('/render.html'), 503, '渲染页面未构建，请重新构建应用')
  const browser = await launch().catch(() => { throw new RenderError(503, '无法启动隔离的 Chrome 渲染进程') })
  let closing
  const close = () => closing ??= browser.close().catch(() => {})
  signal.addEventListener('abort', close, {once:true})
  const active = new Set()
  try {
    signal.throwIfAborted()
    // Offline mode also blocks requests not handled by a route. The browser
    // receives application code, model files and media only via route.fulfill.
    const context = await browser.newContext({
      offline:true, serviceWorkers:'block', acceptDownloads:false, permissions:[],
    })
    const page = await context.newPage()
    context.on('page', other => { if (other !== page) void other.close().catch(() => {}) })
    await context.routeWebSocket('**/*', socket => socket.close())
    const base = '/.transfer-' + randomUUID()
    const inputId = 'render-input-' + randomUUID()
    let attached = false, sent = 0, firstLoad = true, failed, pending = false
    async function respond(route) {
      const req = route.request()
      const url = new URL(req.url())
      if (url.origin !== origin || url.search || url.username || url.password) return route.abort()
      const path = url.pathname
      const method = req.method()
      const headers = {'Cache-Control':'no-store'}
      if (path.startsWith(base + '/')) {
        requireValue(!pending, 422, '渲染分块次序无效')
        pending = true
        try {
          const out = base + '/out/'
          const at = path.startsWith(out) ? path.slice(out.length) : ''
          if (/^(?:0|[1-9]\d{0,15})$/.test(at) && method === 'POST' && attached) {
            const position = Number(at)
            const bytes = req.postDataBuffer()
            // Overwrites within the written range are allowed for header
            // patches, but no block may leave a hole after the current end.
            requireValue(bytes?.length && bytes.length <= block && position <= sent, 422, '渲染分块无效')
            requireValue(position + bytes.length <= limits.maxOutputBytes, 413, '成片超过服务器输出上限')
            await writeAt(output, bytes, position)
            sent = Math.max(sent, position + bytes.length)
            return route.fulfill({status:204, headers})
          }
          throw new RenderError(422, '渲染分块次序无效')
        } finally { pending = false }
      }
      const file = files.get(path)
      if (!file?.worker || method !== 'GET') return route.abort()
      if (req.isNavigationRequest() || path === '/render.html') {
        if (!firstLoad || path !== '/render.html' || req.frame() !== page.mainFrame()) return route.abort()
        firstLoad = false
        headers['Content-Security-Policy'] = policy
      }
      await checkFile(file)
      return route.fulfill({status:200, headers, contentType:file.type, path:file.path})
    }
    await context.route('**/*', route => {
      const task = respond(route).catch(async error => {
        failed ??= error
        await route.abort().catch(() => {})
      })
      active.add(task)
      return task.finally(() => active.delete(task))
    })
    await page.addInitScript(installBridge, {base, size, block, inputId})
    await page.goto(origin + '/render.html', {waitUntil:'load', timeout:30_000})
    // Hand Chrome a reference to the uploaded file instead of its bytes.
    // A local browser receives only the path and reads it lazily from disk.
    await page.evaluate(id => {
      const field = document.createElement('input')
      field.type = 'file'
      field.id = id
      field.hidden = true
      document.body.append(field)
    }, inputId)
    await page.locator('#' + inputId).setInputFiles(inputPath, {timeout:30_000})
    attached = true
    const result = await page.evaluate(async ({options, limits}) => {
      if (typeof window.runRender !== 'function') return null
      return await window.runRender(options, limits)
    }, {options, limits:{...limits, codecs, available:true, busy:true}}).catch(() => null)
    if (failed) throw failed
    signal.throwIfAborted()
    requireValue(result === options.format && sent >= 16, 422,
      '渲染失败，请检查媒体、编码格式和画面尺寸')
    const magic = await readPart(output, 0, 12)
    const valid = result === 'mp4' ? magic.toString('latin1', 4, 8) === 'ftyp'
      : magic.readUInt32BE(0) === 0x1a45dfa3
    requireValue(valid, 422, '未生成有效的视频文件')
    return sent
  } finally {
    signal.removeEventListener('abort', close)
    await close()
    await Promise.allSettled(active)
  }
}
