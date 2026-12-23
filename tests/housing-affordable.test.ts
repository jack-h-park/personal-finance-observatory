import assert from 'node:assert/strict'
import test from 'node:test'
import { bonusReliance, mean, rentCapacity, wonOrEmpty, type CapacityMonth } from '../lib/housing/affordable'

// Invented months: salary each month, a bonus in some, interest, and expenses without rent.

const m = (month: string, earned: number, salary: number, expenses: number | null, counted = true, financial = 100_000, payouts = 0): CapacityMonth =>
  ({ month, earned, salary, payouts, financial, expenses, counted })
const MONTHS = [
  m('2026-01', 26_000_000, 6_000_000, 5_000_000),
  m('2026-02', 6_000_000, 6_000_000, 4_000_000),
  m('2026-03', 7_000_000, 7_000_000, 6_000_000),
  m('2026-04', 9_000_000, 0, 5_000_000), // a bonus month with no salary
  m('2026-05', 1_000_000, 1_000_000, 9_000_000, false), // not complete: left out of every average
]
const OPTS = { ratioPct: 25, expectedSpendKrw: null }

test('averages run over the counted months only', () => {
  const c = rentCapacity(MONTHS, OPTS)
  assert.equal(c.countedMonths, 4)
  assert.equal(c.earnedKrw, 12_000_000)
  assert.equal(c.financialKrw, 100_000)
  assert.equal(c.incomeKrw, 12_100_000)
  assert.equal(c.expensesKrw, 5_000_000)
  assert.equal(c.expensesSource, 'cashFlow')
  assert.equal(c.availableKrw, 7_100_000)
  assert.equal(c.shareCeilingKrw, 3_025_000)
})

test('the ordinary month is the median salary month, and the rest leans on bonuses', () => {
  const c = rentCapacity(MONTHS, OPTS)
  // Salary months 6M, 6M, 7M: median 6M; plus interest, less expenses.
  assert.equal(c.ordinaryKrw, 6_000_000 + 100_000 - 5_000_000)
  assert.equal(c.bonusShareKrw, 7_100_000 - 1_100_000)
})

test('each month shows its own income, expenses and what is left for rent', () => {
  const c = rentCapacity(MONTHS, OPTS)
  assert.deepEqual(
    c.months.map((x) => [x.month, x.income, x.expenses, x.available, x.counted]),
    [
      ['2026-01', 26_100_000, 5_000_000, 21_100_000, true],
      ['2026-02', 6_100_000, 4_000_000, 2_100_000, true],
      ['2026-03', 7_100_000, 6_000_000, 1_100_000, true],
      ['2026-04', 9_100_000, 5_000_000, 4_100_000, true],
      ['2026-05', 1_100_000, 9_000_000, -7_900_000, false],
    ],
  )
})

test('entered spending replaces the cash flow expenses in every month', () => {
  const c = rentCapacity(MONTHS, { ratioPct: 25, expectedSpendKrw: 3_000_000 })
  assert.equal(c.expensesSource, 'entered')
  assert.equal(c.expensesKrw, 3_000_000)
  assert.ok(c.months.every((x) => x.expenses === 3_000_000))
  assert.equal(c.availableKrw, 9_100_000)
})

test('with no expenses and nothing entered there is no rent figure, never zero', () => {
  const c = rentCapacity(MONTHS.map((x) => ({ ...x, expenses: null })), OPTS)
  assert.equal(c.expensesSource, 'none')
  assert.equal(c.expensesKrw, null)
  assert.equal(c.availableKrw, null)
  assert.equal(c.ordinaryKrw, null)
  assert.equal(c.bonusShareKrw, null)
  assert.equal(c.incomeKrw, 12_100_000)
})

test('months with no salary at all give no ordinary-month figure', () => {
  const c = rentCapacity(MONTHS.map((x) => ({ ...x, salary: 0 })), OPTS)
  assert.equal(c.ordinaryKrw, null)
  assert.equal(c.bonusShareKrw, null)
})

test('expenses above income leave a negative figure', () => {
  const c = rentCapacity([m('2026-01', 3_000_000, 3_000_000, 5_000_000)], OPTS)
  assert.equal(c.availableKrw, 3_100_000 - 5_000_000)
})

test('no earned income in the counted months is no income, not zero', () => {
  const c = rentCapacity([m('2026-01', 0, 0, 1_000_000)], OPTS)
  assert.equal(c.incomeKrw, null)
  assert.equal(c.availableKrw, null)
  assert.equal(c.shareCeilingKrw, null)
})

test('nothing counted is no income', () => {
  assert.equal(rentCapacity([m('2026-01', 5_000_000, 5_000_000, 1_000_000, false)], OPTS).incomeKrw, null)
})

test('mean of nothing is null', () => {
  assert.equal(mean([]), null)
  assert.equal(mean([1, 2, 6]), 3)
})

test('a missing amount reads as empty, never as ₩0', async () => {
  const { EMPTY_VALUE } = await import('../lib/format')
  assert.equal(wonOrEmpty(null), EMPTY_VALUE)
  assert.equal(wonOrEmpty(0), '₩0')
  assert.equal(wonOrEmpty(1_234_567.4), '₩1,234,567')
})

test('nothing relies on bonuses when an ordinary month covers more than the average', () => {
  // One salary month well above the average of the rest: the ordinary month beats the average.
  const c = rentCapacity([m('2026-01', 9_000_000, 9_000_000, 5_000_000), m('2026-02', 1_000_000, 0, 5_000_000)], OPTS)
  assert.ok(c.ordinaryKrw! > c.availableKrw!)
  assert.equal(c.bonusShareKrw, 0)
})

test('the bonus share is never more than the rent covered: a short salary-only month leaves all of it to bonuses', () => {
  // Salary 3M a month and one 12M bonus; expenses 4M. Average covers 4.1M - 4M ... ordinary month is short.
  const c = rentCapacity([m('2026-01', 15_000_000, 3_000_000, 4_000_000), m('2026-02', 3_000_000, 3_000_000, 4_000_000)], OPTS)
  assert.equal(c.availableKrw, 9_100_000 - 4_000_000)
  assert.equal(c.ordinaryKrw, 3_100_000 - 4_000_000)
  assert.equal(c.bonusShareKrw, c.availableKrw)
})

test('expense payouts are regular income: their monthly average joins the ordinary month, not the bonus share', () => {
  // Salary 6M every month; payouts 600k in one of two months; a 4M bonus in the other. Expenses 5M.
  const c = rentCapacity([
    m('2026-01', 6_600_000, 6_000_000, 5_000_000, true, 100_000, 600_000),
    m('2026-02', 10_000_000, 6_000_000, 5_000_000, true, 100_000, 0),
  ], OPTS)
  assert.equal(c.availableKrw, 8_300_000 + 100_000 - 5_000_000)
  assert.equal(c.ordinaryKrw, 6_000_000 + 300_000 + 100_000 - 5_000_000)
  assert.equal(c.bonusShareKrw, 2_000_000)
})

test('payouts in a month that is not counted stay out of the ordinary month', () => {
  const c = rentCapacity([
    m('2026-01', 6_000_000, 6_000_000, 5_000_000),
    m('2026-02', 9_000_000, 6_000_000, 5_000_000, false, 100_000, 3_000_000),
  ], OPTS)
  assert.equal(c.ordinaryKrw, 6_000_000 + 100_000 - 5_000_000)
})

test('bonus reliance says whether bonuses pay all, part or none of the rent covered', () => {
  assert.equal(bonusReliance({ availableKrw: 3_000_000, bonusShareKrw: 3_000_000 }), 'all')
  assert.equal(bonusReliance({ availableKrw: 3_000_000, bonusShareKrw: 1_000_000 }), 'part')
  assert.equal(bonusReliance({ availableKrw: 3_000_000, bonusShareKrw: 0 }), 'none')
})

test('bonus reliance is unknown without a rent covered or an ordinary month', () => {
  assert.equal(bonusReliance({ availableKrw: null, bonusShareKrw: null }), null)
  assert.equal(bonusReliance({ availableKrw: 3_000_000, bonusShareKrw: null }), null)
  assert.equal(bonusReliance({ availableKrw: -100, bonusShareKrw: 0 }), null)
})

test('with all financial income reinvested, the rent covered falls by that income', () => {
  const c = rentCapacity(MONTHS, OPTS)
  assert.equal(c.reinvestedKrw, 7_000_000)
  assert.equal(rentCapacity(MONTHS.map((x) => ({ ...x, expenses: null })), OPTS).reinvestedKrw, null)
})
