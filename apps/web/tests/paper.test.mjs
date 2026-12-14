import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fill, settle, validOrder } from '../src/paper.ts'

const order = { side: 'Long', entry: 100, quantity: 2, stop: 90, target: 120, opened: 3 }
const short = { ...order, side: 'Short', stop: 120, target: 90 }
const bar = { open: '101', low: '88', high: '121', close: '110' }

test('paper order validation rejects missing values, wrong side, leverage and nonfinite data', () => {
  assert.ok(validOrder(order, 200))
  assert.ok(validOrder(short, 200))
  assert.equal(validOrder(order, 199), false)
  for (const change of [
    { side: 'Short' },
    { quantity: 0 },
    { target: NaN },
    { stop: 0 },
    { quantity: Infinity },
    { stop: 110 },
  ]) {
    assert.equal(validOrder({ ...order, ...change }, 200), false)
  }
})

test('no same-candle exits and conservative treatment of ambiguous bars', () => {
  assert.equal(settle(order, bar, 3), null)
  assert.equal(settle(order, bar, 4).reason, 'Stop')
  assert.equal(settle(short, bar, 4).reason, 'Stop')
  assert.equal(settle(order, { ...bar, open: '80', low: '75' }, 4).exit, 80)
  assert.equal(settle(short, { ...bar, open: '130', high: '140' }, 4).exit, 130)
})

test('targets and manual exits charge both sides', () => {
  assert.equal(settle(order, { ...bar, low: '91' }, 4).pnl, 39.78)
  assert.equal(settle(short, { ...bar, high: '108' }, 4).pnl, 19.81)
  assert.equal(fill(order, 100, 4, 'Manual').pnl, -0.2)
})
