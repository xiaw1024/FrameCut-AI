import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { defaultCutout, isValidCutout } from '../src/cutout-types.ts'
import { keyPixels } from '../src/cutout-chroma.ts'
import { applyCutout, cutoutReady } from '../src/cutout.ts'

test('person and chroma settings survive project JSON but invalid entries are refused', () => {
  const defaults = defaultCutout('person')
  for (const mode of ['person', 'chroma']) {
    assert.ok(isValidCutout(JSON.parse(JSON.stringify(defaultCutout(mode)))))
  }
  for (const invalid of [null, [], {}, {mode: 'video'}, {color: 'green'}, {color: '#0f0'},
    {invert: 1}, {softness: -1}, {spill: 1.01}, {tolerance: NaN}, {softness: undefined}]) {
    assert.equal(isValidCutout(invalid && Object.keys(invalid).length ? {...defaults, ...invalid} : invalid), false)
  }
})

test('drawing while the portrait model is cold returns the input without network or DOM work', () => {
  const source = {width: 320, height: 180}
  assert.equal(cutoutReady(), false)
  assert.equal(applyCutout(source, defaultCutout('person')), source)
})

function keyed(color, rgb, options) {
  const data = Uint8ClampedArray.from(rgb)
  keyPixels(data, {...defaultCutout('chroma', color), ...options})
  return [...data]
}

test('green, blue and neutral keys remove the backdrop and preserve a translucent subject', () => {
  for (const [key, screen] of [['#00ff00', [15, 116, 24]], ['#0000ff', [0, 8, 150]],
    ['#00b140', [0, 128, 46]], ['#ffffff', [246, 248, 241]], ['#000000', [8, 4, 5]]]) {
    const input = [...screen, 200, 240, 30, 17, 117, 100, 22, 180, 0]
    const output = keyed(key, input)
    assert.equal(output[3], 0)
    assert.deepEqual(output.slice(4), input.slice(4))
    const inverse = keyed(key, input, {invert:true})
    assert.equal(inverse[3], 200)
    assert.equal(inverse[7], 0)
    assert.equal(inverse[11], 0)
  }
})

test('softness creates intermediate opacity and spill suppression reduces only key dominance', () => {
  const pixel = [0, 255, 110, 215]
  const soft = keyed('#00ff00', pixel, {softness:.25, spill:0})
  const cleaned = keyed('#00ff00', pixel, {softness:.25, spill:1})
  assert.ok(soft[3] > 0 && soft[3] < 215)
  assert.equal(soft[3], cleaned[3])
  assert.equal(cleaned[1], 110)
  assert.equal(cleaned[2], soft[2])
  assert.equal(keyed('#00ff00',pixel,{tolerance:.8})[3], 0)
  assert.equal(keyed('#00ff00',pixel,{tolerance:.01})[3], 215)
})

test('local model and runtime are intact and ship with the upstream license', () => {
  const read = name => readFileSync(new URL('../public/cutout/' + name, import.meta.url))
  assert.match(read('LICENSE.txt').toString(), /Apache License/)
  const hashes = [...read('NOTICE.txt').toString().matchAll(/^([a-f0-9]{64}) +([.\w]+)$/gm)]
  assert.equal(hashes.length, 4)
  for (const [, hash, name] of hashes) assert.equal(createHash('sha256').update(read(name)).digest('hex'), hash)
})
