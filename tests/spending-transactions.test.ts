import assert from 'node:assert/strict'
import test from 'node:test'
import type { SpendingViewRow } from '../lib/domain/spending-view'
import {
  matchesSpendingCategory,
  resolveTransactionOptions,
  spendingAmountMinor,
  spendingAmountText,
  spendingCategoryText,
  visibleTransactions,
} from '../lib/spending-transactions'

const row = (id: string, kind: SpendingViewRow['kind'], amountMinor: number, activityDate = '2026-07-10', currency: 'USD' | 'KRW' = 'KRW'): SpendingViewRow => ({
  id, accountId: 'a', postedDate: activityDate, activityDate, currency, amountMinor, kind, description: id,
})

const rows = [
  row('buy', 'purchase', -5000, '2026-07-01'),
  row('refund', 'refund', 1000, '2026-07-03'),
  row('fee', 'fee', -200, '2026-07-02'),
  row('autopay', 'card_payment', -9000, '2026-07-04'),
  row('move', 'own_transfer', 40000, '2026-07-05'),
  row('misc', 'other', -10, '2026-07-06'),
  row('big', 'purchase', -12000, '2026-06-20'),
]

test('options default to spending rows, newest first, and accept only known values', () => {
  assert.deepEqual(resolveTransactionOptions({}), { kinds: 'spending', sort: 'recent' })
  assert.deepEqual(resolveTransactionOptions({ kinds: 'all', sort: 'largest' }), { kinds: 'all', sort: 'largest' })
  assert.deepEqual(resolveTransactionOptions({ kinds: 'bogus', sort: 'bogus' }), { kinds: 'spending', sort: 'recent' })
})

test('by default payments, transfers and other rows are hidden and counted', () => {
  const result = visibleTransactions(rows, { kinds: 'spending', sort: 'recent' }, () => null)
  assert.deepEqual(result.rows.map(r => r.id), ['refund', 'fee', 'buy', 'big'])
  assert.equal(result.hidden, 3)
})

test('the toggle shows every ledger row', () => {
  const result = visibleTransactions(rows, { kinds: 'all', sort: 'recent' }, () => null)
  assert.equal(result.rows.length, 7)
  assert.equal(result.hidden, 0)
  assert.equal(result.rows[0].id, 'misc')
})

test('largest first orders by the KRW amount spent, and rows without a rate go last', () => {
  const krw = (r: SpendingViewRow) => (r.currency === 'KRW' ? r.amountMinor : null)
  const mixed = [...rows, row('usd', 'purchase', -999999, '2026-07-07', 'USD')]
  const result = visibleTransactions(mixed, { kinds: 'spending', sort: 'largest' }, krw)
  assert.deepEqual(result.rows.map(r => r.id), ['big', 'buy', 'fee', 'refund', 'usd'])
})

test('a purchase marked not household spending stays in the spending list', () => {
  const excluded = { ...row('excluded', 'other', -700, '2026-07-08'), excluded: true }
  const result = visibleTransactions([...rows, excluded], { kinds: 'spending', sort: 'recent' }, () => null)
  assert.equal(result.rows[0].id, 'excluded')
  assert.equal(result.hidden, 3)
})

test('a category filter matches any part, a sub-category under its parent, and never an excluded purchase', () => {
  const split = { ...row('split', 'purchase', -5000), parts: [{ category: 'groceries' as const, amountMinor: -3000 }, { category: 'kids' as const, amountMinor: -2000 }] }
  for (const filter of ['food', 'groceries', 'education', 'kids']) assert.equal(matchesSpendingCategory(split, filter), true, filter)
  assert.equal(matchesSpendingCategory(split, 'school'), false)
  assert.equal(matchesSpendingCategory({ ...row('one', 'purchase', -1), category: 'dining' }, 'food'), true)
  assert.equal(matchesSpendingCategory(row('none', 'purchase', -1), 'food'), false)
  assert.equal(matchesSpendingCategory({ ...row('out', 'other', -1), category: 'food', excluded: true }, 'food'), false)
})

test('the category column names each part once, or says the purchase is not household spending', () => {
  const names = (value: string) => value.toUpperCase()
  const split = { ...row('split', 'purchase', -5000), parts: [{ category: 'groceries' as const, amountMinor: -2000 }, { category: 'groceries' as const, amountMinor: -1000 }, { category: 'kids' as const, amountMinor: -2000 }] }
  assert.equal(spendingCategoryText(split, names, 'excluded'), 'GROCERIES, KIDS')
  assert.equal(spendingCategoryText({ ...row('one', 'purchase', -1), category: 'dining' }, names, 'excluded'), 'DINING')
  assert.equal(spendingCategoryText({ ...row('out', 'other', -1), excluded: true }, names, 'excluded'), 'excluded')
  assert.equal(spendingCategoryText(row('none', 'purchase', -1), names, 'excluded'), undefined)
  // Part of it was taken out, so the amount shown is not the statement's: the column says why.
  const some = { ...row('some', 'purchase', -3412), ledgerAmountMinor: -5412, category: 'groceries' }
  assert.equal(spendingCategoryText(some, names, 'excluded'), 'GROCERIES, excluded')
})

test('a spending amount is money out as positive, so a purchase reads positive and a refund negative', () => {
  assert.equal(spendingAmountMinor(row('p', 'purchase', -5000)), 5000)
  assert.equal(spendingAmountMinor(row('r', 'refund', 1000)), -1000)
  assert.equal(spendingAmountMinor(row('t', 'own_transfer', 40000)), -40000)
})

test('a partly excluded purchase shows what counts of what was paid', () => {
  const format = (amountMinor: number) => `${amountMinor}`
  const of = (counted: string, paid: string) => `${counted} of ${paid}`
  assert.equal(spendingAmountText(row('a', 'purchase', -5412), format, of), '5412')
  assert.equal(spendingAmountText({ ...row('b', 'purchase', -3412), ledgerAmountMinor: -5412 }, format, of), '3412 of 5412')
})
