import assert from 'node:assert/strict'
import test from 'node:test'
import { pricePeak, yearBefore } from '../lib/cash-raise/price-peak'

const of = (price: number | null, closes: [string, number][], asOf = '2026-12-07') =>
  pricePeak({ price, priceDate: '2026-12-04', currency: 'KRW', asOf, closes: closes.map(([date, close]) => ({ date, close })) })

test('a price above every close is its own high', () => {
  assert.deepEqual(of(120, [['2025-12-08', 90], ['2026-12-03', 100]]), { high: 120, date: '2026-12-04', currency: 'KRW', belowPct: 0, since: null })
})

test('the latest day of an equal high is named', () => {
  assert.equal(of(50, [['2025-12-08', 100], ['2026-06-01', 100], ['2026-12-03', 60]])?.date, '2026-06-01')
})

test('a history shorter than the year says where it starts', () => {
  assert.equal(of(50, [['2026-08-03', 100], ['2026-12-03', 60]])?.since, '2026-08-03')
})

test('no price, no closes or closes that stopped early give no comparison', () => {
  assert.equal(of(null, [['2026-12-03', 60]]), null)
  assert.equal(of(50, []), null)
  // The high may have come after the last stored close.
  assert.equal(of(50, [['2025-12-08', 100], ['2026-11-20', 60]]), null)
})

test('the year starts on the same day a year earlier', () => {
  assert.equal(yearBefore('2026-12-07'), '2025-12-07')
  assert.equal(yearBefore('2028-02-29'), '2027-03-01')
})
