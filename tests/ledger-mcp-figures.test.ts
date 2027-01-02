import assert from 'node:assert/strict'
import test from 'node:test'
import { budgetMonth } from '../lib/domain/spending-budget'
import { analyzeSpending } from '../lib/domain/spending-view'
import { matchCategory, sumCategory, sumMerchant, sumRange } from '../lib/ledger-mcp/figures'
import { comparisonRange, resolvePeriod } from '../lib/ledger-mcp/period'
import { fixture } from './ledger-mcp-fixture'

const march = { first: '2026-03-01', last: '2026-03-31' }

test('period words become dates, weeks start on Monday', () => {
  assert.deepEqual(resolvePeriod('today', '2026-03-31'), { kind: 'day', first: '2026-03-31', last: '2026-03-31' })
  assert.deepEqual(resolvePeriod('yesterday', '2026-03-01'), { kind: 'day', first: '2026-02-28', last: '2026-02-28' })
  assert.deepEqual(resolvePeriod('this_week', '2026-03-31'), { kind: 'week', first: '2026-03-30', last: '2026-03-31' })
  assert.deepEqual(resolvePeriod('last_week', '2026-03-31'), { kind: 'week', first: '2026-03-23', last: '2026-03-29' })
  assert.deepEqual(resolvePeriod('this_month', '2026-03-10'), { kind: 'month', first: '2026-03-01', last: '2026-03-10' })
  assert.deepEqual(resolvePeriod('last_month', '2026-01-05'), { kind: 'month', first: '2025-12-01', last: '2025-12-31' })
  assert.deepEqual(resolvePeriod('2026-02', '2026-03-31'), { kind: 'month', first: '2026-02-01', last: '2026-02-28' })
  assert.deepEqual(resolvePeriod('2026-03-05', '2026-03-31'), { kind: 'day', first: '2026-03-05', last: '2026-03-05' })
  for (const bad of ['2026-04', '2026-04-01', '2026-02-30', '2026-13', 'next_month', '']) {
    assert.equal(resolvePeriod(bad, '2026-03-31'), null, bad)
  }
})

test('the month in progress compares the same days, capped at the shorter month', () => {
  const compare = (word: string, today: string) => comparisonRange(resolvePeriod(word, today)!, today)
  assert.deepEqual(compare('this_month', '2026-03-31'), { first: '2026-02-01', last: '2026-02-28' })
  assert.deepEqual(compare('this_month', '2026-03-10'), { first: '2026-02-01', last: '2026-02-10' })
  assert.deepEqual(compare('2026-02', '2026-03-31'), { first: '2026-01-01', last: '2026-01-31' })
  assert.equal(compare('today', '2026-03-31'), null)
})

test('a month sums like the spending page and the budget', () => {
  const d = fixture()
  const sum = sumRange(d.snapshot.rows, march, d.rates)
  assert.deepEqual(sum.paid, { USD: 1500, KRW: 40000 })
  assert.equal(sum.krw, 55000)
  assert.deepEqual(sum.tax, { USD: null, KRW: 5000 })
  const page = analyzeSpending(d.snapshot.rows, { today: d.today, period: 12, rates: d.rates, to: 'KRW' })
  assert.equal(sum.krw, page.combined.months[0].amount)
  const only = analyzeSpending(d.snapshot.rows.filter(r => r.activityDate.startsWith('2026-03')), { today: d.today, period: 12, rates: d.rates })
  assert.deepEqual(sum.categories, only.combined.categories)
  const budget = budgetMonth(d.snapshot.rows, d.budget.budget, { month: '2026-03', today: d.today })
  for (const c of ['USD', 'KRW'] as const) {
    assert.equal(sum.paid[c], budget.currencies[c].variableMinor + budget.currencies[c].fixedMinor)
  }
})

test('a purchase without a rate is counted out of the won total and reported', () => {
  const d = fixture()
  const sum = sumRange(d.snapshot.rows, march, new Map())
  assert.equal(sum.krw, 40000)
  assert.equal(sum.missingFx, 2)
  assert.equal(sum.paid.USD, 1500)
})

test('a category is matched by either language and a merchant by part of its name', () => {
  assert.equal(matchCategory('식비'), 'food')
  assert.equal(matchCategory('Groceries'), 'groceries')
  assert.equal(matchCategory('transport'), 'transport')
  assert.equal(matchCategory('배달'), null)
  const d = fixture()
  assert.equal(sumCategory(d.snapshot.rows, march, d.rates, 'food').krw, 50000)
  assert.equal(sumCategory(d.snapshot.rows, march, d.rates, 'groceries').krw, 20000)
  const shop = sumMerchant(d.snapshot.rows, march, d.rates, 'corner market')
  assert.deepEqual([shop.krw, shop.count, shop.names], [20000, 1, 1])
  assert.equal(sumMerchant(d.snapshot.rows, { first: '2026-02-01', last: '2026-03-31' }, d.rates, 'corner market').names, 2)
})
