import { test } from 'node:test'
import assert from 'node:assert/strict'
import { transitions, drawTransition } from '../src/transitions.ts'

function trace(id, progress, width = 373, height = 197) {
  const a = { name: 'a', width, height }, b = { name: 'b', width, height }
  const draws = [], states = []
  const target = {
    globalAlpha: 1, globalCompositeOperation: 'source-over',
    save() { states.push([this.globalAlpha, this.globalCompositeOperation]) },
    restore() { [this.globalAlpha, this.globalCompositeOperation] = states.pop() },
    drawImage(frame, ...args) {
      draws.push([frame.name, this.globalAlpha, this.globalCompositeOperation, ...args])
    },
  }
  drawTransition(target, a, b, id, progress)
  assert.equal(states.length, 0)
  assert.equal(target.globalAlpha, 1)
  assert.equal(target.globalCompositeOperation, 'source-over')
  return draws
}

test('transition ids and names are stable, unique and searchable', () => {
  assert.ok(transitions.length >= 32)
  assert.equal(new Set(transitions.map(t => t.id)).size, transitions.length)
  assert.equal(new Set(transitions.map(t => t.name)).size, transitions.length)
  assert.ok(transitions.some(t => t.id === 'dissolve'))
  for (const { id, name, category, tags } of transitions) {
    assert.match(id, /^[a-z][a-z-]+$/)
    assert.match(name, /\p{Script=Han}/u)
    assert.ok(category && tags)
  }
})

test('all transitions return exactly the original frame at both endpoints', () => {
  for (const { id } of transitions) {
    for (const p of [-1, 0, NaN]) assert.deepEqual(trace(id, p), [['a', 1, 'source-over', 0, 0]])
    for (const p of [1, 2]) assert.deepEqual(trace(id, p), [['b', 1, 'source-over', 0, 0]])
  }
})

test('dissolve and unrecognized ids weight premultiplied frames linearly', () => {
  for (const id of ['dissolve', 'unknown-transition']) {
    const draws = trace(id, .25)
    assert.deepEqual(draws, [['a', .75, 'source-over', 0, 0], ['b', .25, 'lighter', 0, 0]])
    const alpha = draws[0][1] * .4 + draws[1][1] * .8
    assert.equal(alpha, .5)
  }
})

test('the four pushes meet at an exact pixel boundary on odd landscape and portrait sizes', () => {
  for (const [w, h] of [[373, 197], [197, 373]]) {
    for (const [id, x, y] of [
      ['push-left', -w, 0], ['push-right', w, 0], ['push-up', 0, -h], ['push-down', 0, h],
    ]) {
      for (const p of [.001, .1, .32, .5, .72, .999]) {
        const [a, b] = trace(id, p, w, h)
        assert.equal(a[3] - b[3], x)
        assert.equal(a[4] - b[4], y)
        assert.ok([a[3], a[4], b[3], b[4]].every(Number.isInteger))
      }
    }
  }
})
