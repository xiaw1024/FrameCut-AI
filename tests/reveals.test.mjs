import { test } from 'node:test'
import assert from 'node:assert/strict'
import { reveals, drawReveal } from '../src/reveals.ts'

const source = {width: 641, height: 361}

function trace(id, strength, progress, time = 0) {
  const events = []
  const ctx = {
    globalAlpha: 1, globalCompositeOperation: 'source-over',
    save() { events.push('save') },
    restore() { events.push('restore') },
    drawImage(input, x, y) {
      assert.equal(input, source)
      events.push(['draw', this.globalAlpha, this.globalCompositeOperation, x, y])
    },
    translate(x, y) { events.push(['translate', x, y]) },
    scale(x, y) { events.push(['scale', x, y]) },
    rotate(angle) { events.push(['rotate', angle]) },
  }
  drawReveal(ctx, source, id, strength, time, progress)
  return events
}

test('reveal cards share the reversible animation contract', () => {
  assert.equal(new Set(reveals.map(item => item.id)).size, reveals.length)
  for (const {id, animated, strength, category} of reveals) {
    assert.match(id, /^rev-[a-z]+$/)
    assert.equal(animated, true)
    assert.equal(category, '出入场')
    assert.equal(strength, 1)
  }
})

test('start is clear, finish and disabled layers draw the original', () => {
  const original = [['draw', 1, 'source-over', 0, 0]]
  for (const {id} of reveals) {
    assert.deepEqual(trace(id, 1, 0), ['save', 'restore'])
    assert.deepEqual(trace(id, 1, 1), original)
    assert.deepEqual(trace(id, 0, .5), original)
    assert.deepEqual(trace(id, .6, 0), ['save', ['draw', .4, 'source-over', 0, 0], 'restore'])
  }
  assert.deepEqual(trace('rev-unknown', 1, 0), original)
})

test('transform layers interpolate the two frames and retrace the same path in reverse', () => {
  for (const id of ['rev-zoom', 'rev-pop', 'rev-spin', 'rev-left', 'rev-up']) {
    const forward = trace(id, .25, .8, .8)
    const reverse = trace(id, .25, .8, .2)
    assert.deepEqual(forward, reverse)
    assert.deepEqual(forward[1], ['draw', .75, 'source-over', 0, 0])
    assert.deepEqual(forward.at(-2), ['draw', .25, 'lighter', 0, 0])
    assert.equal(forward.at(-1), 'restore')
  }
})
