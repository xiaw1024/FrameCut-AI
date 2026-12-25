export const limits = Object.freeze({
  version: 1,
  // Covers about one hour of 1080p camera footage at 50 Mbit/s. The renderer
  // reads the upload from disk on demand, so this bounds disk use, not memory.
  maxUploadBytes: 32 * 1024 ** 3,
  // About one hour of 2K "high" quality (21.3 Mbit/s). The renderer streams
  // its output to disk, so this bounds disk use rather than memory.
  maxOutputBytes: 10 * 1024 ** 3,
  maxDuration: 3600,
  maxWidth: 2560,
  maxHeight: 2560,
  maxPixels: 2560 * 1440,
  maxFps: 60,
  formats: Object.freeze(['mp4', 'webm']),
})

// H.264 is the default MP4 codec. H.265 is advertised only when the server's
// Chrome passes a hardware encoder probe at startup.
export const videoCodecs = Object.freeze(['avc', 'hevc'])

export class RenderError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

export function requireValue(valid, status = 400, message = '渲染参数无效') {
  if (!valid) throw new RenderError(status, message)
}

const between = (n, min, max) => Number.isFinite(n) && n >= min && n <= max
const record = x => x && typeof x === 'object' && !Array.isArray(x)
const fields = (x, names) => record(x) && Object.keys(x).every(k => names.includes(k))

function dimensions({width: w, height: h}, output) {
  requireValue(Number.isInteger(w) && Number.isInteger(h) && w >= 2 && h >= 2 &&
    (!output || (w % 2 === 0 && h % 2 === 0)), 400, '画面尺寸无效，导出宽高必须为偶数')
  requireValue(w <= limits.maxWidth && h <= limits.maxHeight && w * h <= limits.maxPixels,
    413, '画面尺寸超过服务器限制')
}

export function parseExport(headers) {
  requireValue(headers['content-type']?.toLowerCase() === 'application/octet-stream' &&
    !headers['content-encoding'] && !headers['transfer-encoding'], 415, '仅接受未压缩的二进制工程')
  requireValue(headers['x-render-version'] === '1', 400, '不支持的渲染协议版本')
  const size = Number(headers['content-length'])
  requireValue(Number.isSafeInteger(size), 411, '请提供工程字节数')
  requireValue(size >= 12, 400, '工程文件过短')
  requireValue(size <= limits.maxUploadBytes, 413, '工程超过服务器上传上限')
  const header = headers['x-render-options']
  requireValue(typeof header === 'string' && header.length > 0 && header.length <= 4096)
  let options
  try { options = JSON.parse(decodeURIComponent(header)) }
  catch { throw new RenderError(400, '渲染参数必须是 URL 编码的 JSON') }
  requireValue(fields(options, ['width', 'height', 'format', 'codec', 'bitrate', 'range']))
  dimensions(options, true)
  requireValue(limits.formats.includes(options.format) && Number.isSafeInteger(options.bitrate) &&
    between(options.bitrate, 1e6, 32e6))
  if (options.codec !== undefined) {
    requireValue(videoCodecs.includes(options.codec) && options.format === 'mp4', 400, 'H.264 / H.265 仅用于 MP4')
  }
  const r = options.range
  if (r != null) {
    requireValue(fields(r, ['start', 'end']) && Number.isFinite(r.start) && r.start >= 0 &&
      Number.isFinite(r.end) && r.end - r.start > 1e-7, 400, '导出区间无效')
  }
  return { size, options }
}

export async function readPart(file, offset, size) {
  const buffer = Buffer.alloc(size)
  let received = 0
  while (received < size) {
    const {bytesRead} = await file.read(buffer, received, size - received, offset + received)
    requireValue(bytesRead > 0, 400, '工程文件不完整')
    received += bytesRead
  }
  return buffer
}

// A bounded, cheap admission check before launching Chrome. The worker applies
// the editor's complete schema validation during unpack, before any decoding.
export async function inspectProject(input, {size, options}) {
  const header = await readPart(input, 0, 12)
  const length = header.readUInt32LE(8)
  const valid = ok => requireValue(ok, 400, '工程文件无效或不完整')
  valid(header.subarray(0, 8).equals(Buffer.from('VEDIT001')) &&
    length > 0 && length <= 16 * 1024 ** 2 && 12 + length <= size)
  const bytes = await readPart(input, 12, length)
  let manifest
  try { manifest = JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(bytes)) }
  catch { throw new RenderError(400, '工程描述不是有效的 UTF-8 JSON') }
  valid(fields(manifest, ['project', 'assets']))
  const {project, assets} = manifest
  valid(record(project) && Array.isArray(project.clips) && project.clips.length &&
    Array.isArray(project.tracks) && Array.isArray(assets))
  dimensions(project, false)
  requireValue(between(project.fps, 1, limits.maxFps), 413, '项目帧率超过服务器限制')
  let remaining = size - length - 12
  for (const asset of assets) {
    valid(fields(asset, ['id', 'name', 'kind', 'size', 'type', 'lastModified']) &&
      ['audio','video','image'].includes(asset.kind) && Number.isSafeInteger(asset.size) &&
      asset.size > 0 && asset.size <= remaining)
    remaining -= asset.size
  }
  valid(remaining === 0)
  let duration = 0
  for (const clip of project.clips) {
    valid(record(clip) && between(clip.start, 0, 604800) && between(clip.duration, 1e-7, 604800))
    duration = Math.max(duration, clip.start + clip.duration)
  }
  const {start, end} = options.range ?? {start: 0, end: duration}
  requireValue(end <= duration + 1e-6, 400, '导出区间超出项目时长')
  requireValue(end - start <= limits.maxDuration + 1e-6, 413, '导出时长超过服务器限制')
  requireValue((end - start) * options.bitrate / 8 <= limits.maxOutputBytes, 413, '预计成片过大，请降低码率或缩短区间')
  return {seconds: end - start}
}
