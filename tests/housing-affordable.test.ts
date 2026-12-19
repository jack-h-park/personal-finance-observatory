import assert from 'node:assert/strict'
import test from 'node:test'
import type { SpendingViewRow } from '../lib/domain/spending-view'
import { actualMonthlySpending, affordableRent } from '../lib/housing/affordable'

// Invented figures only.

test('the ceiling is a share of income, and the spending check names the safer ceiling', () => {
  assert.deepEqual(affordableRent({ incomeMonthlyKrw: 10_000_000, ratioPct: 25, expectedSpendKrw: 8_000_000 }), {
    ceilingKrw: 2_500_000,
    surplusKrw: 2_000_000,
    fits: false,
    leftAfterCeilingKrw: -500_000,
    saferCeilingKrw: 2_000_000,
  })
})

test('a ceiling inside the surplus fits and stays the ceiling', () => {
  const r = affordableRent({ incomeMonthlyKrw: 10_000_000, ratioPct: 25, expectedSpendKrw: 5_000_000 })
  assert.equal(r.fits, true)
  assert.equal(r.leftAfterCeilingKrw, 2_500_000)
  assert.equal(r.saferCeilingKrw, 2_500_000)
})

test('spending above income leaves no safe rent', () => {
  assert.equal(affordableRent({ incomeMonthlyKrw: 5_000_000, ratioPct: 25, expectedSpendKrw: 6_000_000 }).saferCeilingKrw, 0)
})

test('with no expected spending the check is not available', () => {
  const r = affordableRent({ incomeMonthlyKrw: 10_000_000, ratioPct: 25, expectedSpendKrw: null })
  assert.equal(r.surplusKrw, null)
  assert.equal(r.fits, null)
  assert.equal(r.leftAfterCeilingKrw, null)
  assert.equal(r.saferCeilingKrw, 2_500_000)
})

let id = 0
const purchase = (date: string, won: number, category: string): SpendingViewRow => ({
  id: String(++id), accountId: 'invented-card', postedDate: date, activityDate: date,
  currency: 'KRW', amountMinor: -won, kind: 'purchase', description: 'EXAMPLE SHOP', category,
})
const months = (n: number) =>
  Array.from({ length: n }, (_, i) => new Date(Date.UTC(2026, 10 - i, 15)).toISOString().slice(0, 10)) // Nov 2026 backwards

test('the actual average leaves out housing and needs six completed months', () => {
  const rows = months(6).flatMap((d) => [purchase(d, 3_000_000, '식비'), purchase(d, 1_000_000, '주거비')])
  rows.push(purchase('2026-12-05', 9_000_000, '식비')) // the month in progress
  assert.deepEqual(actualMonthlySpending(rows, new Map(), '2026-12-18'), { averageKrw: 3_000_000, months: 6 })
})

test('fewer than six completed months is no average', () => {
  const rows = months(5).map((d) => purchase(d, 3_000_000, '식비'))
  assert.equal(actualMonthlySpending(rows, new Map(), '2026-12-18'), null)
})

test('a missing amount reads as empty, never as ₩0', async () => {
  const { wonOrEmpty } = await import('../lib/housing/affordable')
  const { EMPTY_VALUE } = await import('../lib/format')
  assert.equal(wonOrEmpty(null), EMPTY_VALUE)
  assert.equal(wonOrEmpty(0), '₩0')
  assert.equal(wonOrEmpty(1_234_567.4), '₩1,234,567')
})
