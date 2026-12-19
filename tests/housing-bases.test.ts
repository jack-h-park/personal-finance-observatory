import assert from 'node:assert/strict'
import test from 'node:test'
import { koreaMonths, recentMonths, recentParts } from '../lib/housing/bases'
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
