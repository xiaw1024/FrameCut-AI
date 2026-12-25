import type { Recipe } from './grading-recipes.ts'

// One 25³ table per look, independent of the dimensions of the footage.
// RGB map to the X,Y,Z texture coordinates, respectively. Each cube is 62.5 kB.
export const LUT_SIDE = 25
const third = 1 / 3
const root3 = Math.sqrt(3)

// Monotone cubic Hermite interpolation through the five luma control points.
// Harmonic slopes preserve both the lifted blacks and the highlight roll-off.
function toneCurve(points: Recipe['curve']) {
  const slopes = points.map((p, i) => {
    if (i === 0) return points[1] - p
    if (i === 4) return p - points[3]
    const a = p - points[i - 1], b = points[i + 1] - p
    return a * b > 0 ? 2 * a * b / (a + b) : 0
  })
  return (luma: number) => {
    const t = 4 * luma
    const i = Math.min(3, Math.floor(t))
    const f = t - i, s = f * f * (3 - 2 * f)
    const m = (1 - f) * slopes[i] - f * slopes[i + 1]
    return points[i] * (1 - s) + points[i + 1] * s + f * (1 - f) * m
  }
}

export function buildLut(recipe: Recipe) {
  const { shadows, midtones, highlights, mix, palette } = recipe
  const curve = toneCurve(recipe.curve)
  const table = new Uint8ClampedArray(LUT_SIDE ** 3 * 4)
  const last = LUT_SIDE - 1
  let n = 0
  for (let z = 0; z <= last; ++z) {
    for (let y = 0; y <= last; ++y) {
      for (let x = 0; x <= last; ++x) {
        const r = x / last, g = y / last, b = z / last
        const luma = r * mix[0] + g * mix[1] + b * mix[2]
        let light = curve(luma)
        let saturation = recipe.saturation
        let rotate = 0
        // Project onto the chromatic plane normal to the neutral RGB axis.
        // Fade out hue masks on near-neutral colours to avoid grey-axis noise.
        const u = r - .5 * (g + b), v = root3 * .5 * (g - b)
        if (palette.length) {
          const hue = (Math.atan2(v, u) * 180 / Math.PI + 360) % 360
          const chroma = Math.min(1, Math.sqrt(u * u + v * v) * 4)
          for (let i = 0; i < palette.length; ++i) {
            const selection = palette[i]
            const delta = Math.abs(hue - selection[0])
            const f = 1 - Math.min(delta, 360 - delta) / selection[1]
            if (f <= 0) continue
            const weight = f * f * (3 - 2 * f) * chroma
            saturation *= 1 + weight * (selection[3] - 1)
            rotate += weight * selection[2]
            light += weight * selection[4]
          }
        }
        const a = rotate * Math.PI / 180
        const c = Math.cos(a) * saturation * 255, s = Math.sin(a) * saturation * 255
        const h = (u * c - v * s) * third, k = (u * s + v * c) / root3
        const dr = 2 * h, dg = k - h, db = -h - k
        // Correct the luma of the rotated chroma before split toning.
        light -= dr * mix[0] + dg * mix[1] + db * mix[2]
        const dark = Math.max(0, 1 - 2 * luma) ** 2
        const bright = Math.max(0, 2 * luma - 1) ** 2
        const mid = 1 - dark - bright
        table[n++] = light + dr + dark * shadows[0] + mid * midtones[0] + bright * highlights[0]
        table[n++] = light + dg + dark * shadows[1] + mid * midtones[1] + bright * highlights[1]
        table[n++] = light + db + dark * shadows[2] + mid * midtones[2] + bright * highlights[2]
        table[n++] = 255
      }
    }
  }
  return new Uint8Array(table.buffer)
}
