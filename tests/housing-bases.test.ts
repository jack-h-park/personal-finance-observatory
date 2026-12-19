import assert from 'node:assert/strict'
import test from 'node:test'
import { koreaMonths, recentMonths, recentParts, yearHasExpenses } from '../lib/housing/bases'
import type { CashFlowMonth } from '../lib/domain/cash-flow'

// Invented Cash Flow months.

const month = (m: string, earned: number, financial: number, other: number, expenses: number | null, rent: number, complete: boolean): CashFlowMonth => ({
  month: m,
  income: earned + financial + other,
  incomeParts: { earned, financial, other, householdExcess: 0 },
  expenses,
  expenseParts: { tax: 100_000, consumption: expenses == null ? null : expenses - rent - 100_000, rent, insurance: 0, loan: 0, household: 0 },
  reimbursement: 0,
  leftOver: expenses == null ? null : earned + financial + other - expenses,
  complete,
})
const CF = [
  month('2026-01', 9_000_000, 100_000, 500_000, 5_000_000, 2_000_000, true),
  month('2026-02', 7_000_000, 300_000, 0, 6_000_000, 2_000_000, true),
  month('2026-03', 7_000_000, 200_000, 0, 4_000_000, 2_000_000, false),
]
const SALARY = new Map([['2026-01', { salary: 7_000_000, payouts: 0 }], ['2026-02', { salary: 7_000_000, payouts: 400_000 }], ['2026-03', { salary: 7_000_000, payouts: 0 }]])

test('recent months take Cash Flow figures, with rent taken out of expenses', () => {
  assert.deepEqual(recentMonths(CF, SALARY, '2026-01-31', '2026-03'), [
    { month: '2026-01', earned: 9_000_000, salary: 7_000_000, payouts: 0, financial: 100_000, expenses: 3_000_000, counted: true },
    { month: '2026-02', earned: 7_000_000, salary: 7_000_000, payouts: 400_000, financial: 300_000, expenses: 4_000_000, counted: true },
    { month: '2026-03', earned: 7_000_000, salary: 7_000_000, payouts: 0, financial: 200_000, expenses: 2_000_000, counted: false },
  ])
})

test('unknown consumption stays unknown', () => {
  const [m] = recentMonths([month('2026-01', 9_000_000, 0, 0, null, 2_000_000, true)], SALARY, '2026-01-31', '2026-03')
  assert.equal(m.expenses, null)
})

test('with no complete date, the months before the current one count', () => {
  const open = CF.map((m) => ({ ...m, complete: false }))
  assert.deepEqual(recentMonths(open, SALARY, null, '2026-03').map((m) => m.counted), [true, true, false])
})

test('when no month is complete yet, the months before the current one count too', () => {
  const open = CF.map((m) => ({ ...m, complete: false }))
  assert.deepEqual(recentMonths(open, SALARY, '2025-12-31', '2026-03').map((m) => m.counted), [true, true, false])
})

test('months counted without being complete bring their income but not their expenses', () => {
  // An incomplete month can show consumption of 0 because the ledger does not reach it yet: not a figure to average.
  const open = CF.map((m) => ({ ...m, complete: false }))
  for (const completeThrough of ['2025-12-31', null]) {
    const months = recentMonths(open, SALARY, completeThrough, '2026-03')
    assert.ok(months.every((m) => m.expenses === null))
    assert.equal(months[0].earned, 9_000_000)
  }
})

test('the 2023 months carry the recent averages for financial income and expenses', () => {
  const recent = recentMonths(CF, SALARY, '2026-01-31', '2026-03')
  const months = koreaMonths([{ month: '2023-01', earned: 15_000_000, salary: 5_000_000, payouts: 0 }, { month: '2023-02', earned: 5_000_000, salary: 5_000_000, payouts: 300_000 }], recent)
  assert.deepEqual(months, [
    { month: '2023-01', earned: 15_000_000, salary: 5_000_000, payouts: 0, financial: 200_000, expenses: 3_500_000, counted: true },
    { month: '2023-02', earned: 5_000_000, salary: 5_000_000, payouts: 300_000, financial: 200_000, expenses: 3_500_000, counted: true },
  ])
})

test('2023 months get no expenses when the recent months have none', () => {
  const recent = recentMonths(CF.map((m) => ({ ...m, expenses: null })), SALARY, '2026-01-31', '2026-03')
  assert.equal(koreaMonths([{ month: '2023-01', earned: 1, salary: 1, payouts: 0 }], recent)[0].expenses, null)
})

test('the parts are monthly averages over the counted months', () => {
  const parts = recentParts(CF, recentMonths(CF, SALARY, '2026-01-31', '2026-03'))
  assert.equal(parts.other, 250_000)
  assert.equal(parts.rent, 2_000_000)
  assert.equal(parts.tax, 100_000)
  assert.equal(parts.consumption, 3_500_000 - 100_000)
  assert.equal(parts.insurance, 0)
})

// Invented 2023 Cash Flow months: bank debits only, so never complete, and one month with no debits.
const YEAR = [
  month('2023-01', 5_000_000, 0, 0, 4_500_000, 500_000, false),
  month('2023-02', 5_000_000, 0, 0, 0, 0, false),
]
const EARNED_2023 = [{ month: '2023-01', earned: 15_000_000, salary: 5_000_000, payouts: 0 }, { month: '2023-02', earned: 5_000_000, salary: 5_000_000, payouts: 0 }]

test('when 2023 has expenses on Cash Flow, each 2023 month takes its own, rent left out', () => {
  const recent = recentMonths(CF, SALARY, '2026-01-31', '2026-03')
  const months = koreaMonths(EARNED_2023, recent, YEAR)
  assert.deepEqual(months.map((m) => [m.month, m.expenses, m.financial, m.counted]), [
    ['2023-01', 4_000_000, 200_000, true],
    ['2023-02', 0, 200_000, true],
  ])
})

test('2023 with no expenses at all falls back to the recent averages', () => {
  const recent = recentMonths(CF, SALARY, '2026-01-31', '2026-03')
  const empty = YEAR.map((m) => ({ ...m, expenses: 0, expenseParts: { ...m.expenseParts, rent: 0 } }))
  assert.equal(yearHasExpenses(empty), false)
  assert.equal(yearHasExpenses(YEAR.map((m) => ({ ...m, expenses: null }))), false)
  assert.equal(yearHasExpenses(YEAR), true)
  assert.ok(koreaMonths(EARNED_2023, recent, empty).every((m) => m.expenses === 3_500_000))
})

test('a year whose only debits are rent has no expenses of its own', () => {
  assert.equal(yearHasExpenses([month('2023-01', 1, 0, 0, 2_000_000, 2_000_000, false)]), false)
})

test('the 2023 parts are 2023’s monthly averages', () => {
  const recent = recentMonths(CF, SALARY, '2026-01-31', '2026-03')
  const parts = recentParts(YEAR, koreaMonths(EARNED_2023, recent, YEAR))
  assert.equal(parts.rent, 250_000)
  assert.equal(parts.tax, 100_000)
})
