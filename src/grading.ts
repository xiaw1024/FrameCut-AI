import { buildLut, LUT_SIDE } from './grading-lut.ts'
import { recipes, type Recipe } from './grading-recipes.ts'

export const filters = recipes.map(({ id, name, category, tags, featured }) => ({
  id, name, category, tags, featured,
}))
const byId = new Map(recipes.map(recipe => [recipe.id, recipe]))
const tables = new Map<string, Uint8Array>()
type Context = CanvasRenderingContext2D
type Renderer = (ctx: Context, source: CanvasImageSource, recipe: Recipe, strength: number) => boolean
let render: Renderer | null | undefined

const vertex = `#version 300 es
  out vec2 uv;
  void main() {
    vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
    uv = vec2(p.x, 1.0 - p.y);
    gl_Position = vec4(2.0 * p - 1.0, 0.0, 1.0);
  }`
const fragment = `#version 300 es
  precision highp float;
  uniform highp sampler2D frame;
  uniform highp sampler3D lut;
  uniform float amount;
  in vec2 uv;
  out vec4 color;
  void main() {
    vec4 src = texture(frame, uv);
    vec3 rgb = src.rgb / max(src.a, 0.00001);
    // Address texel centres at both ends of the range.
    vec3 coord = (rgb * ${LUT_SIDE - 1}.0 + 0.5) / ${LUT_SIDE}.0;
    color = vec4(mix(src.rgb, texture(lut, coord).rgb * src.a, amount), src.a);
  }`

function createRenderer(): Renderer | null {
  const canvas = document.createElement('canvas')
  const gl = canvas.getContext('webgl2', {
    alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false,
  })
  if (!gl) return null
  canvas.addEventListener('webglcontextlost', event => event.preventDefault())
  canvas.addEventListener('webglcontextrestored', () => { render = undefined })
  const program = gl.createProgram()
  if (!program) return null
  for (const [type, code] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
    const shader = gl.createShader(type)
    if (!shader) return null
    gl.shaderSource(shader, code)
    gl.compileShader(shader)
    gl.attachShader(program, shader)
    gl.deleteShader(shader)
  }
  gl.linkProgram(program)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null
  gl.useProgram(program)
  gl.uniform1i(gl.getUniformLocation(program, 'frame'), 0)
  gl.uniform1i(gl.getUniformLocation(program, 'lut'), 1)
  const amount = gl.getUniformLocation(program, 'amount')
  const maxSize = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number
  for (const [unit, target] of [[gl.TEXTURE0, gl.TEXTURE_2D], [gl.TEXTURE1, gl.TEXTURE_3D]]) {
    const texture = gl.createTexture()
    if (!texture) return null
    gl.activeTexture(unit)
    gl.bindTexture(target, texture)
    gl.texParameteri(target, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(target, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(target, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(target, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
  }
  gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE)
  let current: Recipe | undefined
  let still: { source: WeakRef<HTMLImageElement | ImageBitmap>; url?: string; w: number; h: number } | undefined
  let scaled: Context | null = null
  return (ctx, source, recipe, strength) => {
    const { width, height } = ctx.canvas
    if (gl.isContextLost() || source instanceof SVGImageElement) return false
    const w = 'videoWidth' in source ? source.videoWidth : 'naturalWidth' in source
      ? source.naturalWidth : 'displayWidth' in source ? source.displayWidth : source.width
    const h = 'videoHeight' in source ? source.videoHeight : 'naturalHeight' in source
      ? source.naturalHeight : 'displayHeight' in source ? source.displayHeight : source.height
    if (!w || !h || Math.max(width, height) > maxSize) return false
    if (source instanceof HTMLVideoElement && source.readyState < 2) return false
    if (canvas.width !== width) canvas.width = width
    if (canvas.height !== height) canvas.height = height
    if (current !== recipe) {
      let table = tables.get(recipe.id)
      if (!table) {
        table = buildLut(recipe)
        tables.set(recipe.id, table)
      }
      gl.activeTexture(gl.TEXTURE1)
      // WebGL rejects DOM-source unpack flags on typed 3D uploads.
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false)
      gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA8, LUT_SIDE, LUT_SIDE, LUT_SIDE, 0,
        gl.RGBA, gl.UNSIGNED_BYTE, table)
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true)
      current = recipe
    }
    gl.viewport(0, 0, width, height)
    // Reuse the original texture while scrubbing strength or rendering a grid
    // of looks on one still. Never hold a removed media asset alive.
    const url = source instanceof HTMLImageElement ? source.currentSrc : undefined
    const reduce = w > width * 2 || h > height * 2 || Math.max(w, h) > maxSize
    const tw = reduce ? width : w, th = reduce ? height : h
    if (still?.source.deref() !== source || still.url !== url || still.w !== tw || still.h !== th) {
      still = undefined
      // Bilinear texture sampling aliases fine detail when shrinking by more
      // than 2×. Pre-filter large inputs and limit the upload to output size.
      let upload: TexImageSource = source
      if (reduce) {
        scaled ??= document.createElement('canvas').getContext('2d')
        if (!scaled) return false
        if (scaled.canvas.width !== width) scaled.canvas.width = width
        if (scaled.canvas.height !== height) scaled.canvas.height = height
        scaled.imageSmoothingQuality = 'medium'
        scaled.clearRect(0, 0, width, height)
        scaled.drawImage(source, 0, 0, width, height)
        upload = scaled.canvas
      }
      gl.activeTexture(gl.TEXTURE0)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, upload)
      if (source instanceof HTMLImageElement || source instanceof ImageBitmap) {
        still = { source: new WeakRef(source), url, w: tw, h: th }
      }
    }
    gl.uniform1f(amount, strength)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
    ctx.drawImage(canvas, 0, 0, width, height)
    return true
  }
}

// No readback on devices without WebGL2. Approximate the tone curve, saturation
// and overall tint with native 2D operations, retaining transparent pixels.
function drawFallback(ctx: Context, source: CanvasImageSource, recipe: Recipe, strength: number) {
  const { width, height } = ctx.canvas
  const { curve, shadows, midtones, highlights, saturation } = recipe
  const tint = shadows.map((v, i) => (v + 2 * midtones[i] + highlights[i]) * .25)
  const alpha = Math.max(...tint.map(Math.abs)) / 127.5
  const contrast = 1 + strength * ((curve[3] - curve[1]) / 127.5 - 1)
  const brightness = 1 + strength * (curve[2] / 127.5 - 1) / contrast
  const sat = 1 + strength * (saturation - 1)
  ctx.save()
  try {
    ctx.filter = `saturate(${sat}) brightness(${brightness}) contrast(${contrast})`
    ctx.drawImage(source, 0, 0, width, height)
    if (alpha > 0) {
      ctx.filter = 'none'
      ctx.globalCompositeOperation = 'source-atop'
      ctx.globalAlpha = alpha * strength
      ctx.fillStyle = `rgb(${tint.map(v => Math.round(127.5 + v / alpha)).join(',')})`
      ctx.fillRect(0, 0, width, height)
    }
  } finally {
    ctx.restore()
  }
}

/** The destination is cleared by the caller. Preview, thumbnails and export
 * share one WebGL context and the same lazily generated colour tables. */
export function drawGrade(ctx: Context, source: CanvasImageSource, id: string, strength: number): void {
  const { width, height } = ctx.canvas
  if (!width || !height) return
  const recipe = byId.get(id)
  if (!recipe || !Number.isFinite(strength) || strength <= 0) {
    ctx.drawImage(source, 0, 0, width, height)
    return
  }
  const amount = Math.min(1, strength)
  if (render === undefined) {
    try { render = createRenderer() } catch { render = null }
  }
  try {
    if (render?.(ctx, source, recipe, amount)) return
  } catch {
    // Some drawable image sources cannot be uploaded as a texture.
  }
  drawFallback(ctx, source, recipe, amount)
}
