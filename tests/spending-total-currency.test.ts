import assert from 'node:assert/strict'
import test from 'node:test'
import { analyzeSpending, compareSpendingPeriods, spendingIn, type SpendingViewRow } from '../lib/domain/spending-view'

// Invented rows: one paid in dollars, one in won, at ₩1,250 per US$1.
const rates = new Map([['2026-07-10', { date: '2026-07-10', rate: 1250, source: 'test' }]])
const base = { postedDate: '2026-07-10', activityDate: '2026-07-10', kind: 'purchase' as const, description: 'Store' }
const rows: SpendingViewRow[] = [
  { ...base, id: 'usd', accountId: 'us', currency: 'USD', amountMinor: -2000 },
  { ...base, id: 'krw', accountId: 'kr', currency: 'KRW', amountMinor: -10000 },
]

test('a row converts into either total currency, and needs no rate in its own', () => {
  assert.equal(spendingIn(rows[0], rates, 'KRW').amount, -25000)
  assert.equal(spendingIn(rows[1], rates, 'USD').amount, -800)
  assert.equal(spendingIn(rows[0], new Map(), 'USD').amount, -2000)
  assert.equal(spendingIn(rows[1], new Map(), 'USD').amount, null)
})

test('totals, months, ranks and the comparison are counted in the chosen currency', () => {
  const options = { today: '2026-07-20', period: 12 as const, rates, to: 'USD' as const }
  const { combined } = analyzeSpending(rows, options)
  assert.equal(combined.net, 2800)
  assert.deepEqual([combined.months[0].fromUsd, combined.months[0].fromKrw], [2000, 800])
  assert.equal(combined.merchants[0].amountMinor, 2800)
  assert.equal(compareSpendingPeriods(rows, options).monthlyAverage, 2800 / 12)
  assert.equal(analyzeSpending(rows, { ...options, to: 'KRW' }).combined.net, 35000)
})
