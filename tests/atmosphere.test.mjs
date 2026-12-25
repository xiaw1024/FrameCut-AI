import { test } from 'node:test'
import assert from 'node:assert/strict'
import { atmospheres, drawAtmosphere } from '../src/atmosphere.ts'

test('overlay catalogue provides unique searchable, bounded presets', () => {
  const ids = new Set()
  const names = new Set()
  for (const p of atmospheres) {
    assert.match(p.id, /^atm-[a-z0-9-]+$/)
    assert.match(p.tags, /[a-z]/i)
    assert.ok(p.strength > 0 && p.strength <= 1)
    assert.equal(typeof p.animated, 'boolean')
    ids.add(p.id)
    names.add(p.name)
  }
  assert.equal(ids.size, atmospheres.length)
  assert.equal(names.size, ids.size)
  assert.deepEqual(new Set(atmospheres.map(p => p.category)), new Set(['光影','氛围','复古','边框']))
  assert.ok(atmospheres.filter(p => p.featured).length >= 7)
})

test('zero strength and unknown overlays only draw the input, even without a DOM', () => {
  const source = { width: 360, height: 640 }
  const calls = []
  const ctx = { canvas: { ...source }, drawImage: (...args) => calls.push(args) }
  for (const { id } of atmospheres) drawAtmosphere(ctx,source,id,0,13,.52)
  drawAtmosphere(ctx,source,'atm-unknown',1,13,.52)
  assert.equal(calls.length, atmospheres.length + 1)
  for (const call of calls) assert.deepEqual(call,[source,0,0,360,640])
})

test('rain positions survive seeks and scale proportionally for proxies and exports', () => {
  function strokes(time, width, height) {
    const segments = []
    let depth = 0
    const ctx = {
      canvas: { width, height },
      drawImage() {}, fillRect() {}, beginPath() {}, stroke() {},
      save() { depth++ }, restore() { depth-- },
      scale(x,y) { assert.equal(x,y); assert.equal(x,Math.min(width,height)/1000) },
      moveTo(x,y) { segments.push([x,y]) }, lineTo(x,y) { segments.push([x,y]) }
    }
    drawAtmosphere(ctx, {width,height}, 'atm-rain', .8, time, .5)
    assert.equal(depth,0)
    assert.ok(segments.length > 100)
    assert.ok(segments.every(([x,y]) => Number.isFinite(x) && Number.isFinite(y)))
    return segments
  }
  for (const [w,h] of [[320,180],[180,320],[256,256]]) {
    const sample = strokes(1.33,w,h)
    assert.notDeepEqual(strokes(2.64,w,h),sample)
    assert.deepEqual(strokes(1.33,w,h),sample)
    assert.deepEqual(strokes(1.33,w*4,h*4),sample)
  }
})
