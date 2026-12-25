// The editor decodes the selected timeline interval at 48 kHz, stereo.
export const rate = 48_000
export type Stereo = [Float32Array<ArrayBuffer>, Float32Array<ArrayBuffer>]
export type Enhancement = { strength: number; target: number | null }
export const ceiling = 10 ** (-1 / 20)
const hop = rate / 10

// BS.1770 K weighting at 48 kHz. Keep the two filter histories per channel
// across decode packets, including when the original clip was mono.
class KWeight {
  x1 = 0; x2 = 0; y1 = 0; y2 = 0; z1 = 0; z2 = 0
  sample(x: number) {
    const y = 1.53512485958697*x - 2.69169618940638*this.x1 + 1.19839281085285*this.x2
      + 1.69065929318241*this.y1 - .73248077421585*this.y2
    const z = y - 2*this.y1 + this.y2 + 1.99004745483398*this.z1 - .99007225036621*this.z2
    this.x2 = this.x1; this.x1 = x
    this.y2 = this.y1; this.y1 = y
    this.z2 = this.z1; this.z1 = z
    return z
  }
}

const lufs = (power: number) => -.691 + 10 * Math.log10(power)

export class Loudness {
  left = new KWeight()
  right = new KWeight()
  peak = 0
  partial = 0
  frames = 0
  fullWindow = false
  history: number[] = []
  blocks: number[] = []

  add([left, right]: Stereo) {
    for (let i = 0; i < left.length; i++) {
      this.peak = Math.max(this.peak, Math.abs(left[i]), Math.abs(right[i]))
      const l = this.left.sample(left[i]), r = this.right.sample(right[i])
      this.partial += l*l + r*r
      if (++this.frames === hop) {
        this.history.push(this.partial)
        if (this.history.length === 4) {
          this.fullWindow = true
          const energy = this.history.reduce((sum, e) => sum + e, 0) / (hop * 4)
          if (lufs(energy) > -70) this.blocks.push(energy)
          this.history.shift()
        }
        this.partial = this.frames = 0
      }
    }
  }

  integrated(): number | null {
    // 400 ms windows with 75% overlap. For a shorter clip use its actual
    // length instead of diluting the reading with zero padding.
    if (!this.blocks.length) {
      if (this.fullWindow) return null
      const length = this.frames + this.history.length * hop
      const short = lufs((this.partial + this.history.reduce((a,b) => a+b, 0)) / Math.max(1, length))
      return short > -70 ? short : null
    }
    const gate = this.blocks.reduce((a,b) => a+b, 0) / this.blocks.length / 10
    let sum = 0, count = 0
    for (const energy of this.blocks) if (energy > gate) { sum += energy; count++ }
    return lufs(sum / count)
  }
}

// Adjacent differences between low-pass outputs form seven complementary
// bands. With unity gains the components sum exactly to the input. All bands
// share a gain across L/R, preserving the stereo image during speech pauses.
const poles = [70,220,650,1750,4000,8500].map(f => 1 - Math.exp(-2*Math.PI*f/rate))
const bands = poles.length + 1
const windowSize = rate / 100
export class NoiseReduction {
  low = [new Float64Array(bands), new Float64Array(bands)]
  floor = new Float64Array(bands).fill(-1)
  gains = new Float64Array(bands).fill(1)
  power = new Float64Array(bands)
  buffer = [new Float32Array(windowSize * bands),new Float32Array(windowSize * bands)]

  process(data: Stereo, strength: number) {
    if (strength <= 0) return
    const amount = Math.min(1, strength / 100)
    const upper = 10 ** ((-54 + amount * 14) / 10)
    for (let start = 0; start < data[0].length; start += windowSize) {
      const length = Math.min(windowSize, data[0].length - start)
      this.power.fill(0)
      for (let ch = 0; ch < 2; ch++) {
        const low = this.low[ch], output = this.buffer[ch], source = data[ch]
        for (let i = 0; i < length; i++) {
          const sample = source[start+i]
          let last = 0
          for (let b = 0; b < bands; b++) {
            const current = b === bands-1 ? sample : low[b] += poles[b] * (sample - low[b])
            const band = current - last
            output[b * windowSize + i] = band
            this.power[b] += band * band
            last = current
          }
        }
        source.fill(0, start, start + length)
      }
      for (let b = 0; b < bands; b++) {
        const power = this.power[b] / (length*2)
        // Track sustained quiet energy. Ignore brief loud consonants, and
        // never classify full-level speech as steady background noise.
        const candidate = Math.min(upper, power)
        const floor = this.floor[b]
        const follow = floor < 0 ? 1 : candidate < floor ? .17 : power > floor * 4 ? .004 : .06
        this.floor[b] += follow * (candidate - floor)
        const contrast = Math.sqrt(power / Math.max(1e-10, this.floor[b]))
        const open = Math.max(0, Math.min(1, (contrast - 1.05) / 2.4))
        const reduction = (1 - open*open*(3-2*open)) * 20 + (b === 0 ? 14 : 0)
        const target = 10 ** (-amount * reduction / 20)
        const from = this.gains[b]
        const to = from + (target - from) * (target > from ? .97 : .18)
        const step = (to - from) / length
        const pos = b * windowSize
        for (let i = 0; i < length; i++) {
          const gain = from + step * (i+1)
          data[0][start+i] += this.buffer[0][pos+i] * gain
          data[1][start+i] += this.buffer[1][pos+i] * gain
        }
        this.gains[b] = to
      }
    }
  }
}

export function levelGain(level: number | null, target: number | null) {
  if (level === null || target === null) return 1
  // Bound the boost of nearly silent passages rather than amplifying residue.
  return 10 ** (Math.min(24, target - level) / 20)
}

// Link the limiter across the two channels. An instantaneous catch and
// 75 ms release keep isolated transients from lowering a whole recording.
export class PeakLimiter {
  gain = 1
  limited = false
  process([left,right]: Stereo, trim: number) {
    const release = 1 - Math.exp(-1 / (.075 * rate))
    for (let i = 0; i < left.length; i++) {
      const peak = Math.max(Math.abs(left[i]), Math.abs(right[i])) * trim
      const limit = peak > ceiling ? ceiling / peak : 1
      if (limit < 1) this.limited = true
      this.gain = Math.min(limit, this.gain + (1 - this.gain) * release)
      const gain = trim * this.gain
      left[i] *= gain
      right[i] *= gain
    }
  }
}

export function pcm16([left,right]: Stereo, start=0, end=left.length) {
  const bytes = new DataView(new ArrayBuffer(4 * (end - start)))
  for (let i=start; i<end; i++) {
    bytes.setInt16((i-start)*4,Math.max(-32768,Math.min(32767,Math.round(left[i]*32768))),true)
    bytes.setInt16((i-start)*4+2,Math.max(-32768,Math.min(32767,Math.round(right[i]*32768))),true)
  }
  return bytes.buffer
}

export function wavHeader(frames:number) {
  if (frames * 4 + 36 > 0xffffffff) throw new Error('选段超过 WAV 容量，请先在时间轴上分割片段')
  const view = new DataView(new ArrayBuffer(44))
  const tag = (offset:number, text:string) => {
    for (let i=0; i<text.length; i++) view.setUint8(offset+i,text.charCodeAt(i))
  }
  tag(0,'RIFF')
  view.setUint32(4,36+frames*4,true)
  tag(8,'WAVEfmt ')
  view.setUint32(16,16,true)
  view.setUint16(20,1,true)
  view.setUint16(22,2,true)
  view.setUint32(24,rate,true)
  view.setUint32(28,rate*4,true)
  view.setUint16(32,4,true)
  view.setUint16(34,16,true)
  tag(36,'data')
  view.setUint32(40,frames*4,true)
  return view.buffer
}
