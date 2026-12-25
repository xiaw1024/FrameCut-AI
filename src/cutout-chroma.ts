import type { Cutout } from './cutout-types.ts'

function parameters(c: Cutout) {
  const rgb = parseInt(c.color.slice(1), 16)
  const r = (rgb >>> 16) / 255, g = ((rgb >>> 8) & 255) / 255, b = (rgb & 255) / 255
  const max = Math.max(r, g, b)
  const neutral = max - Math.min(r, g, b) < .12
  const scale = 1 / Math.max(max, .27)
  return {
    r, g, b, neutral, channel: max === g ? 1 : max === b ? 2 : 0,
    u: (b - .5 * (r + g)) * scale, v: .8660254 * (r - g) * scale,
    lower: .001 + .85 * c.tolerance, width: .001 + c.softness * .36,
  }
}

// Colour distance in a two-dimensional chroma plane, normalized for shadows
// on the backdrop. Neutral keys need the full colour including luminance.
export function keyPixels(pixels: Uint8ClampedArray, c: Cutout) {
  const {r: kr, g: kg, b: kb, neutral, channel, u, v, lower, width} = parameters(c)
  for (let i = 0; i < pixels.length; i += 4) {
    if (!pixels[i + 3]) continue
    const r = pixels[i] / 255, g = pixels[i + 1] / 255, b = pixels[i + 2] / 255
    const inv = 1 / Math.max(.27, r, g, b)
    const du = (b - .5 * (r + g)) * inv - u, dv = .8660254 * (r - g) * inv - v
    const d = Math.sqrt((neutral ? (r - kr) ** 2 + (g - kg) ** 2 + (b - kb) ** 2 : du * du + dv * dv) / 3)
    const t = Math.min(1, Math.max(0, (d - lower) / width))
    const keep = t * t * (3 - 2 * t)
    pixels[i + 3] *= c.invert ? 1 - keep : keep
    if (c.invert || neutral || c.spill === 0) continue
    const nearby = 1 - Math.min(1, Math.max(0, (d - lower - width) / .3))
    const other = Math.max(pixels[i + (channel + 1) % 3], pixels[i + (channel + 2) % 3])
    pixels[i + channel] -= Math.max(0, pixels[i + channel] - other) * nearby * c.spill
  }
}

const vertex = `#version 300 es
void main(){
  gl_Position=vec4(gl_VertexID==1?3.:-1.,gl_VertexID==2?3.:-1.,0.,1.);
}`
const fragment = `#version 300 es
precision highp float;
uniform sampler2D image;
uniform vec3 key;
uniform vec2 chroma, threshold;
uniform float spill;
uniform int channel;
uniform bool invertMask, neutral;
out vec4 outputColor;
void main(){
  vec2 p=gl_FragCoord.xy/vec2(textureSize(image,0));
  vec4 src=texture(image,vec2(p.x,1.-p.y));
  vec3 color=src.rgb/max(src.a,.00001);
  float m=max(.27,max(color.r,max(color.g,color.b)));
  vec2 uv=vec2(color.b-.5*(color.r+color.g),.8660254*(color.r-color.g))/m;
  float d=(neutral?distance(color,key):distance(uv,chroma))*.57735027;
  float end=threshold.x+threshold.y;
  float keep=smoothstep(threshold.x,end,d);
  if(!neutral&&!invertMask){
    float side=max(color[(channel+1)%3],color[(channel+2)%3]);
    float nearby=1.-clamp((d-end)/.3,0.,1.);
    color[channel]-=max(0.,color[channel]-side)*nearby*spill;
  }
  float alpha=src.a*(invertMask?1.-keep:keep);
  outputColor=vec4(color*alpha,alpha);
}`

function makeRenderer() {
  const canvas = document.createElement('canvas')
  const gl = canvas.getContext('webgl2', {alpha: true, antialias: false, depth: false, stencil: false})
  if (!gl) return null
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
  const uniform = (s: string) => gl.getUniformLocation(program, s)
  const key = uniform('key'), chroma = uniform('chroma'), threshold = uniform('threshold')
  const spill = uniform('spill'), channel = uniform('channel')
  const invert = uniform('invertMask'), neutral = uniform('neutral')
  const tex = gl.createTexture()
  if (!tex) return null
  gl.bindTexture(gl.TEXTURE_2D, tex)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST)
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true)
  const max = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number
  canvas.addEventListener('webglcontextlost', e => e.preventDefault())
  canvas.addEventListener('webglcontextrestored', () => { renderer = undefined })
  let w = 0, h = 0
  return (ctx: CanvasRenderingContext2D, source: CanvasImageSource, c: Cutout) => {
    if (gl.isContextLost() || ctx.canvas.width > max || ctx.canvas.height > max) return false
    if (ctx.canvas.width !== w || ctx.canvas.height !== h) {
      w = canvas.width = ctx.canvas.width
      h = canvas.height = ctx.canvas.height
      gl.viewport(0, 0, w, h)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source as TexImageSource)
    } else {
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, source as TexImageSource)
    }
    const p = parameters(c)
    gl.uniform3f(key, p.r, p.g, p.b)
    gl.uniform2f(chroma, p.u, p.v)
    gl.uniform2f(threshold, p.lower, p.width)
    gl.uniform1f(spill, c.spill)
    gl.uniform1i(channel, p.channel)
    gl.uniform1i(invert, +c.invert)
    gl.uniform1i(neutral, +p.neutral)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
    ctx.drawImage(canvas, 0, 0)
    return true
  }
}

let renderer: ReturnType<typeof makeRenderer> | undefined
export function paintChroma(ctx: CanvasRenderingContext2D, source: CanvasImageSource, c: Cutout) {
  if (renderer === undefined) renderer = makeRenderer()
  if (renderer?.(ctx, source, c)) return
  const {width, height} = ctx.canvas
  ctx.drawImage(source, 0, 0, width, height)
  const image = ctx.getImageData(0, 0, width, height)
  keyPixels(image.data, c)
  ctx.putImageData(image, 0, 0)
}
