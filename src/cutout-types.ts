export type Cutout = {
  mode: 'person' | 'chroma'
  color: string
  tolerance: number
  softness: number
  spill: number
  invert: boolean
}

export function defaultCutout(mode: Cutout['mode'], color = '#00ff00'): Cutout {
  return { mode, color, tolerance: mode === 'person' ? .5 : .27,
    softness: mode === 'person' ? .35 : .16, spill: .65, invert: false }
}

export function isValidCutout(v: unknown): v is Cutout {
  if (!v || typeof v !== 'object') return false
  const c = v as Partial<Cutout>
  return (c.mode === 'person' || c.mode === 'chroma') &&
    typeof c.color === 'string' && /^#[0-9a-f]{6}$/i.test(c.color) &&
    typeof c.invert === 'boolean' && [c.tolerance, c.softness, c.spill].every(
      n => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 1,
    )
}
