import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { budgetMonth, budgetMonths, EMPTY_SPENDING_BUDGET, fixedGroupOf, type SpendingBudget } from '../lib/domain/spending-budget'
import type { SpendingViewRow } from '../lib/domain/spending-view'
import { getBudgetSettings, parseBudgetForm, saveBudgetSettings } from '../lib/spending/budget-settings'

// Synthetic rows only.
let seq = 0
const row = (activityDate: string, amountMinor: number, description: string, kind: SpendingViewRow['kind'] = 'purchase', currency: 'USD' | 'KRW' = 'USD'): SpendingViewRow => ({
  id: `b${++seq}`, accountId: 'a', postedDate: activityDate, activityDate, currency, amountMinor, kind, description,
})

const budget: SpendingBudget = {
  limits: { USD: 300_000, KRW: 500_000 },
  fixed: { housing: ['Example Rent'], utilities: ['ＰＯＷＥＲ co'], education: [], subscriptions: ['streamco'] },
}

test('fixed costs are matched by text, ignoring case and width', () => {
  assert.equal(fixedGroupOf({ description: 'EXAMPLE RENT  JAN' }, budget), 'housing')
  assert.equal(fixedGroupOf({ description: 'power CO bill' }, budget), 'utilities')
  assert.equal(fixedGroupOf({ description: 'x', merchantLabel: 'StreamCo' }, budget), 'subscriptions')
  assert.equal(fixedGroupOf({ description: 'grocer' }, budget), undefined)
  assert.equal(fixedGroupOf({ description: 'anything' }, { ...budget, fixed: { ...budget.fixed, education: ['  '] } }), undefined)
})

test('a month splits fixed from variable, nets refunds and keeps taxes and transfers out', () => {
  const rows = [
    row('2026-03-01', -550_000, 'Example Rent'), row('2026-03-03', -5_000, 'Power Co'),
    row('2026-03-04', -100_000, 'Grocer'), row('2026-03-05', 20_000, 'Grocer refund', 'refund'),
    row('2026-03-06', -9_500, 'Annual fee', 'fee'), row('2026-03-07', -50_000, 'IRS', 'tax'),
    row('2026-03-08', -70_000, 'Card payment', 'card_payment'), row('2026-02-28', -40_000, 'Grocer'),
    row('2026-03-09', -30_000, 'Market', 'purchase', 'KRW'),
  ]
  const result = budgetMonth(rows, budget, { month: '2026-03', today: '2026-03-10' })
  const usd = result.currencies.USD
  assert.equal(usd.variableMinor, 89_500)
  assert.equal(usd.fixedMinor, 555_000)
  assert.deepEqual(usd.fixedItems.map(item => [item.group, item.amountMinor]), [['housing', 550_000], ['utilities', 5_000]])
  assert.equal(usd.remainingMinor, 210_500)
  assert.equal(result.elapsedDays, 10)
  assert.equal(usd.paceMinor, Math.round(300_000 * 10 / 31))
  assert.equal(usd.projectedMinor, Math.round(89_500 / 10 * 31))
  assert.equal(usd.status, 'within')
  assert.equal(result.currencies.KRW.variableMinor, 30_000)
})

test('the verdict follows the pace in the month in progress and the total in a past month', () => {
  const rows = [row('2026-03-02', -150_000, 'Grocer')]
  assert.equal(budgetMonth(rows, budget, { month: '2026-03', today: '2026-03-05' }).currencies.USD.status, 'ahead')
  assert.equal(budgetMonth(rows, budget, { month: '2026-03', today: '2026-04-02' }).currencies.USD.status, 'within')
  assert.equal(budgetMonth([row('2026-03-02', -300_001, 'Grocer')], budget, { month: '2026-03', today: '2026-04-02' }).currencies.USD.status, 'over')
  assert.equal(budgetMonth(rows, EMPTY_SPENDING_BUDGET, { month: '2026-03', today: '2026-03-05' }).currencies.USD.status, 'unset')
})

test('the month choices run back from this month', () => {
  assert.deepEqual(budgetMonths('2026-02-14', 3), ['2026-02', '2026-01', '2025-12'])
})

test('the form takes dollars with cents, whole won and one pattern per line', () => {
  const form = (values: Record<string, string>) => (name: string) => values[name] ?? null
  const { budget: parsed, errors } = parseBudgetForm(form({
    limitUSD: '$6,000.50', limitKRW: '500,000', 'fixed-housing': 'Rent\n\n rent \nRent', 'fixed-subscriptions': 'StreamCo\r\nMusicCo',
  }))
  assert.deepEqual(errors, [])
  assert.deepEqual(parsed.limits, { USD: 600_050, KRW: 500_000 })
  assert.deepEqual(parsed.fixed.housing, ['Rent', 'rent'])
  assert.deepEqual(parsed.fixed.subscriptions, ['StreamCo', 'MusicCo'])
  assert.deepEqual(parsed.fixed.education, [])
  for (const [field, value, code] of [['limitUSD', '6,00', 'not_a_number'], ['limitKRW', '500.5', 'not_a_number'],
    ['limitUSD', '99999999', 'out_of_range'], ['fixed-education', 'x'.repeat(65), 'out_of_range'],
    ['fixed-education', Array.from({ length: 41 }, (_, i) => `p${i}`).join('\n'), 'too_many']]) {
    assert.deepEqual(parseBudgetForm(form({ [field]: value })).errors, [{ code, field }], `${field}=${value.slice(0, 12)}`)
  }
})

test('the saved budget reads back, and a damaged file is reported and not used', () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'spending-budget-'))
  const file = path.join(folder, 'nested', 'spending-budget.json')
  try {
    assert.deepEqual(getBudgetSettings(file), { budget: EMPTY_SPENDING_BUDGET, custom: false, error: null })
    saveBudgetSettings(budget, file)
    assert.deepEqual(getBudgetSettings(file), { budget, custom: true, error: null })
    assert.equal(fs.statSync(file).mode & 0o777, 0o600)
    fs.writeFileSync(file, JSON.stringify({ version: 1, limits: { USD: -1, KRW: 0 }, fixed: {} }))
    const damaged = getBudgetSettings(file)
    assert.equal(damaged.custom, false)
    assert.ok(damaged.error)
    assert.deepEqual(damaged.budget, EMPTY_SPENDING_BUDGET)
  } finally {
    fs.rmSync(folder, { recursive: true, force: true })
  }
})
