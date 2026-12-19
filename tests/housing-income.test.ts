import assert from 'node:assert/strict'
import test from 'node:test'
import { attributionYearEarned, incentiveRuleFrom } from '../lib/housing/income'
import { DEFAULT_HOUSING_SETTINGS } from '../lib/housing/settings'

// Invented deposits: a year-end incentive paid each January for the year before.

const row = (date: string, category: 'salary' | 'bonus', label: string, amount: number) => ({ date, category, label, amount })
const ROWS = [
  row('2023-01-20', 'salary', 'EXAMPLE PAYROLL', 6_000_000),
  row('2023-01-18', 'bonus', 'EXAMPLE HOLIDAY BONUS', 4_000_000),
  row('2023-01-31', 'bonus', 'EXAMPLE YEAR-END INCENTIVE', 20_000_000), // the year before's
  row('2023-05-19', 'bonus', 'EXAMPLE TEAM BONUS', 10_000_000),
  row('2024-01-19', 'salary', 'EXAMPLE PAYROLL', 7_000_000), // next year's, ignored
  row('2024-01-31', 'bonus', 'EXAMPLE YEAR-END INCENTIVE', 40_000_000), // this year's
]
const RULE = { pattern: 'year-end', month: 1 }

test('the year-end incentive counts toward the year it was earned', () => {
  const r = attributionYearEarned(ROWS, 2023, RULE)
  assert.equal(r.totalKrw, 6_000_000 + 4_000_000 + 10_000_000 + 40_000_000)
  assert.equal(r.shiftedOutKrw, 20_000_000)
  assert.equal(r.shiftedInKrw, 40_000_000)
})

test('with no rule the year is the plain calendar year', () => {
  const r = attributionYearEarned(ROWS, 2023, null)
  assert.equal(r.totalKrw, 6_000_000 + 4_000_000 + 20_000_000 + 10_000_000)
  assert.equal(r.shiftedOutKrw, 0)
  assert.equal(r.shiftedInKrw, 0)
})

test('a January bonus that does not match the pattern stays in its own year', () => {
  const holidayOnly = [ROWS[1], row('2024-01-10', 'bonus', 'EXAMPLE HOLIDAY BONUS', 5_000_000)]
  assert.equal(attributionYearEarned(holidayOnly, 2023, RULE).totalKrw, 4_000_000)
})

test('a matching salary row, or a match in another month, is not shifted', () => {
  const rows = [row('2023-01-25', 'salary', 'EXAMPLE YEAR-END PAYROLL', 1_000_000), row('2023-02-28', 'bonus', 'EXAMPLE YEAR-END INCENTIVE', 2_000_000)]
  assert.equal(attributionYearEarned(rows, 2023, RULE).totalKrw, 3_000_000)
})

test('expense payouts count as earned income, as on Cash Flow; financial rows do not', () => {
  const rows = [...ROWS, { date: '2023-03-01', category: 'expense', label: 'EXAMPLE EMPLOYER', amount: 900_000 }, { date: '2023-03-02', category: 'interest', label: 'EXAMPLE', amount: 50_000 }]
  assert.equal(attributionYearEarned(rows, 2023, null).totalKrw, 40_900_000)
  assert.equal(attributionYearEarned(rows, 2023, null).months[2].payouts, 900_000)
})

test('the 2023 months keep the incentive in the month it is paid', () => {
  const { months } = attributionYearEarned(ROWS, 2023, RULE)
  assert.equal(months.length, 12)
  assert.deepEqual(months.map((m) => m.month), Array.from({ length: 12 }, (_, i) => `2023-${String(i + 1).padStart(2, '0')}`))
  // January loses the year before's incentive and gains this year's, paid the next January.
  assert.deepEqual(months[0], { month: '2023-01', earned: 6_000_000 + 4_000_000 + 40_000_000, salary: 6_000_000, payouts: 0 })
  assert.deepEqual(months[4], { month: '2023-05', earned: 10_000_000, salary: 0, payouts: 0 })
  assert.deepEqual(months[1], { month: '2023-02', earned: 0, salary: 0, payouts: 0 })
  assert.equal(months.reduce((s, m) => s + m.earned, 0), attributionYearEarned(ROWS, 2023, RULE).totalKrw)
})

test('with no rule the months are by deposit date', () => {
  const { months } = attributionYearEarned(ROWS, 2023, null)
  assert.equal(months[0].earned, 6_000_000 + 4_000_000 + 20_000_000)
})

test('months without salary make the year partial', () => {
  assert.equal(attributionYearEarned(ROWS, 2023, null).salaryMonths, 1)
})

test('the rule comes from settings and an empty pattern means no rule', () => {
  assert.equal(incentiveRuleFrom(DEFAULT_HOUSING_SETTINGS), null)
  assert.deepEqual(incentiveRuleFrom({ ...DEFAULT_HOUSING_SETTINGS, incentivePattern: 'EXAMPLE', incentiveMonth: 2 }), { pattern: 'EXAMPLE', month: 2 })
})
