import { lstat, readFile, readdir, realpath } from 'node:fs/promises'
import { createReadStream } from 'node:fs'
import { pipeline } from 'node:stream/promises'
import { extname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { requireValue } from './contract.mjs'

const root = fileURLToPath(new URL('../dist', import.meta.url))
const types = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.wasm': 'application/wasm', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.ico': 'image/x-icon',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.gz': 'application/gzip',
  '.tflite': 'application/octet-stream', '.txt': 'text/plain; charset=utf-8',
  '.json': 'application/json',
}

// Only enumerate the known build directories. No URL, project field or user
// filename is ever passed to path.join or used as a local filesystem path.
export async function staticFiles() {
  const files = new Map()
  const base = await realpath(root)
  if (!(await lstat(root)).isDirectory()) throw new Error('dist 必须是本地构建目录')
  for (const folder of ['', 'assets', 'cutout', 'asr', 'scenes']) {
    const dir = join(base, folder)
    const stat = await lstat(dir).catch(() => null)
    if (!stat?.isDirectory()) continue
    for (const file of await readdir(dir, {withFileTypes:true})) {
      const name = file.name
      if (!file.isFile() || !/^[A-Za-z0-9_-][A-Za-z0-9._-]*$/.test(name)) continue
      if (!folder && !['index.html', 'render.html', 'icon.svg'].includes(name)) continue
      const type = types[extname(name)] ?? (['LICENSE','NOTICE'].includes(name) ? types['.txt'] : null)
      if (!type) continue
      const path = join(dir, name)
      const url = '/' + (folder ? folder + '/' : '') + name
      const worker = url === '/render.html' || url === '/icon.svg' ||
        (folder === 'assets' && /\.(m?js|css|wasm|woff2?)$/.test(name)) ||
        (folder === 'cutout' && /\.(m?js|wasm|tflite)$/.test(name))
      files.set(url, {path, type, worker})
    }
  }
  if (!files.has('/index.html')) throw new Error('请先构建编辑器')
  return files
}

export async function checkFile(file) {
  requireValue(file, 404, '资源不存在')
  const resolved = await realpath(file.path).catch(() => null)
  requireValue(resolved === file.path && (await lstat(resolved)).isFile(), 404, '资源不存在')
}

export async function serveStatic(files, req, res, token,local=false) {
  requireValue(req.method === 'GET' || req.method === 'HEAD', 405, '不支持的请求方法')
  const url = req.url.split('?', 1)[0]
  const file = files.get(url === '/' ? '/index.html' : url)
  await checkFile(file)
  res.setHeader('Content-Type', file.type)
  if (url === '/' || url === '/index.html') {
    const html = (await readFile(file.path, 'utf8')).replace(
      'name="frame-render" content="disabled"', 'name="frame-render" content="enabled"')
      .replace('</head>',token?'<meta name="framecut-session" data-local="'+(local?'yes':'no')+'" content="'+token+'"></head>':'</head>')
    res.setHeader('Content-Length', Buffer.byteLength(html))
    res.end(req.method === 'HEAD' ? undefined : html)
  } else {
    if (req.method === 'HEAD') res.end()
    else await pipeline(createReadStream(file.path), res)
  }
}
