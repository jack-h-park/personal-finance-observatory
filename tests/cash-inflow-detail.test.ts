import test from 'node:test'
import assert from 'node:assert/strict'
import { cashInflowCountrySplit, groupCashInflowRows } from '../lib/cash-inflow-detail'
import type { CashInflowRow } from '../lib/adapters/portfolio-db'

const row = (over: Partial<CashInflowRow>): CashInflowRow => ({
  date: '2025-04-01', source: 'dividend', category: 'dividend', label: '', account: 'A', currency: 'KRW',
  native: 0, amount: 0, reason: null, reasonKind: 'none', ticker: null, gross: null, withheld: null, country: 'KR', ...over,
})

test('one security from two brokers is one group under one name, largest first', () => {
  const groups = groupCashInflowRows(
    [
      row({ ticker: '000001', label: 'Short', amount: 100, account: 'A' }),
      row({ ticker: '000001', label: 'Longer Name', amount: 200, account: 'B' }),
      row({ ticker: 'ZZZ', label: 'Cash Div: 5 shares', currency: 'USD', amount: 700 }),
    ],
    new Map([['000001', 'Acme']]),
  )
  assert.deepEqual(groups.map((g) => [g.name, g.ticker, g.amount, g.count, g.share]), [
    ['ZZZ', null, 700, 1, 0.7],
    ['Acme', '000001', 300, 2, 0.3],
  ])
})

test('interest groups by account, other bank credits by description, an unnamed dividend apart', () => {
  const groups = groupCashInflowRows(
    [
      row({ source: 'bank', category: 'interest', label: 'Interest', account: 'Bank 1', amount: 5 }),
      row({ source: 'bank', category: 'interest', label: 'Interest', account: 'Bank 2', amount: 4 }),
      row({ source: 'bank', category: 'other', label: 'Refund', amount: 3 }),
      row({ amount: 2 }),
    ],
    new Map(),
  )
  assert.deepEqual(groups.map((g) => [g.name, g.kind]), [
    ['Bank 1', 'account'], ['Bank 2', 'account'], ['Refund', 'description'], ['', 'unnamed'],
  ])
})

test('a total of zero has no share', () => {
  assert.equal(groupCashInflowRows([row({ ticker: 'AAA', amount: 0 })], new Map())[0].share, null)
})

test('a KRW code with no known name keeps the source name', () => {
  assert.equal(groupCashInflowRows([row({ ticker: '000002', label: 'Beta', amount: 1 })], new Map())[0].name, 'Beta')
})

test('the country split counts only rows with a country', () => {
  assert.deepEqual(
    cashInflowCountrySplit([row({ amount: 3 }), row({ country: 'US', amount: 4 }), row({ country: null, amount: 9 })]),
    { KR: 3, US: 4 },
  )
})
