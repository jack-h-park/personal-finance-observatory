import assert from 'node:assert/strict'
import test from 'node:test'
import { referenceReturnPct } from '../lib/housing/reference-return'

// Invented figures only.

const near = (actual: number | null, expected: number) => assert.ok(actual != null && Math.abs(actual - expected) < 0.05, `${actual} is not ${expected}`)

test('one year of market effect over the start value is the yearly return', () => {
  near(referenceReturnPct({ marketEffect: 8_000_000, startValue: 100_000_000, from: '2025-12-18', to: '2026-12-18' }), 8)
})

test('a longer range is annualized, so it compares with a yearly rate', () => {
  // 33.1% over three years is 10% a year.
  near(referenceReturnPct({ marketEffect: 33_100_000, startValue: 100_000_000, from: '2023-12-18', to: '2026-12-18' }), 10)
})

test('a loss is a negative return', () => {
  near(referenceReturnPct({ marketEffect: -5_000_000, startValue: 100_000_000, from: '2025-12-18', to: '2026-12-18' }), -5)
})

test('no start value, no time, or a total loss is no reference', () => {
  assert.equal(referenceReturnPct({ marketEffect: 1, startValue: 0, from: '2025-12-18', to: '2026-12-18' }), null)
  assert.equal(referenceReturnPct({ marketEffect: 1, startValue: 100, from: '2026-12-18', to: '2026-12-18' }), null)
  assert.equal(referenceReturnPct({ marketEffect: -100, startValue: 100, from: '2025-12-18', to: '2026-12-18' }), null)
})
