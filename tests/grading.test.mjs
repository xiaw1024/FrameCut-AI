import { test } from 'node:test'
import assert from 'node:assert/strict'
import { drawGrade, filters } from '../src/grading.ts'
import { buildLut, LUT_SIDE } from '../src/grading-lut.ts'
import { recipes } from '../src/grading-recipes.ts'

test('all grading presets are searchable, unique and preserve the original names', () => {
  assert.equal(filters.length, 72)
  assert.equal(new Set(filters.map(f => f.id)).size, filters.length)
  assert.equal(new Set(filters.map(f => f.name)).size, filters.length)
  assert.equal(new Set(filters.map(f => f.category)).size, 9)
  assert.equal(filters.filter(f => f.featured).length, 12)
  for (const f of filters) {
    assert.match(f.id, /^[a-z]+(-[a-z]+)*$/)
    assert.match(f.tags, /[a-z]/i)
    assert.match(f.tags, /\p{Script=Han}/u)
  }
  for (const name of ['清透', '鲜明', '低调', '柔光', '复古', '胶片', '黑白']) {
    assert.ok(filters.some(f => f.name === name), name)
  }
})

const end = LUT_SIDE - 1
const sample = (table, x, y, z) => {
  const offset = 4 * (x + LUT_SIDE * (y + LUT_SIDE * z))
  assert.equal(table[offset + 3], 255)
  return [...table.subarray(offset, offset + 3)]
}

test('the baked transforms are distinct across the RGB cube and all preserve a neutral ramp in luma order', () => {
  const signatures = new Set()
  for (const recipe of recipes) {
    const table = buildLut(recipe)
    assert.equal(table.byteLength, LUT_SIDE ** 3 * 4)
    let previous = 0
    for (let i = 0; i <= end; ++i) {
      const [r, g, b] = sample(table, i, i, i)
      const luma = r * .2126 + g * .7152 + b * .0722
      assert.ok(luma >= previous - 1, recipe.id)
      previous = luma
    }
    const samples = []
    for (const r of [0, end / 2, end]) {
      for (const g of [0, end / 2, end]) {
        for (const b of [0, end / 2, end]) samples.push(...sample(table, r, g, b))
      }
    }
    signatures.add(samples.join(','))
  }
  assert.equal(signatures.size, recipes.length)
})

test('the three colour wheels and monochrome channel weights reach the right cube coordinates', () => {
  const teal = buildLut(recipes.find(r => r.id === 'teal-orange'))
  assert.deepEqual(sample(teal, 0, 0, 0), [0, 15, 22])
  assert.deepEqual(sample(teal, end / 2, end / 2, end / 2), [128, 126, 121])
  assert.deepEqual(sample(teal, end, end, end), [255, 253, 232])
  const mono = buildLut(recipes.find(r => r.id === 'mono'))
  const [red, green, blue] = [[end, 0, 0], [0, end, 0], [0, 0, end]].map(point => {
    const [r, g, b] = sample(mono, ...point)
    assert.ok(r === g && g === b)
    return r
  })
  assert.ok(green > red && red > blue)
})

test('unknown grades and zero or invalid strength draw the unaltered frame without a graphics context', () => {
  const source = {}
  const args = []
  const ctx = { canvas: {width: 360, height: 640}, drawImage: (...a) => args.push(a) }
  for (const [id, value] of [['unknown', 1], ['mono', 0], ['clear', -1], ['porcelain', NaN]]) {
    drawGrade(ctx, source, id, value)
  }
  assert.deepEqual(args, Array(4).fill([source, 0, 0, 360, 640]))
})
