import assert from 'node:assert/strict'
import test from 'node:test'
import { withParam } from '../lib/table-filter'
import { legacySpendingRedirect, legacySpendingView, spendingFilterParams, spendingHref, spendingPath } from '../lib/spending-links'

test('each view has its own path under /spending', () => {
  assert.equal(spendingPath('summary'), '/spending')
  assert.equal(spendingPath('transactions'), '/spending/transactions')
  assert.equal(spendingPath('review'), '/spending/review')
})

test('a link keeps the period and account and drops empty options', () => {
  assert.equal(
    spendingHref('transactions', { period: 'ytd', account: 'card' }, { month: '2026-03', currency: undefined }),
    '/spending/transactions?period=ytd&account=card&month=2026-03',
  )
  assert.equal(spendingHref('summary', { period: 12 }), '/spending?period=12')
})

test('an empty account option clears the account', () => {
  assert.equal(spendingHref('review', { period: 24, account: 'card' }, { account: '' }), '/spending/review?period=24')
})

test('filter params carry every filter but not the tab, the page or the selected transaction', () => {
  assert.deepEqual(
    spendingFilterParams({ period: 'lastYear', account: 'card', month: '2025-03', category: 'Travel' }),
    { period: 'lastYear', account: 'card', month: '2025-03', category: 'Travel' },
  )
  assert.deepEqual(spendingFilterParams({ period: 12 }), {})
})

test('changing one filter through FilterBar keeps the tab path and the other filters', () => {
  const params = spendingFilterParams({ period: 'ytd', account: 'card' })
  assert.equal(withParam('/spending/transactions', params, 'period', 'lastYear'), '/spending/transactions?account=card&period=lastYear')
  assert.equal(withParam('/spending/transactions', params, 'account', null), '/spending/transactions?period=ytd')
})

test('filter params carry the transaction kind and sort only when they are not the defaults', () => {
  assert.deepEqual(spendingFilterParams({ period: 12, kinds: 'all', sort: 'largest' }), { kinds: 'all', sort: 'largest' })
  assert.deepEqual(spendingFilterParams({ period: 12, kinds: 'spending', sort: 'recent' }), {})
})

test('an old link names its view, and a month or page means transactions', () => {
  assert.equal(legacySpendingView(undefined, {}), 'summary')
  assert.equal(legacySpendingView('review', { month: '2026-03' }), 'review')
  assert.equal(legacySpendingView('transactions', {}), 'transactions')
  assert.equal(legacySpendingView(null, { month: '2026-03' }), 'transactions')
  assert.equal(legacySpendingView('summary', { page: '2' }), 'transactions')
  assert.equal(legacySpendingView('bogus', {}), 'summary')
})

const moved = (path: string) => {
  const url = new URL(path, 'http://x')
  return legacySpendingRedirect(url.pathname, url.searchParams)
}

test('the old Cash Flow tab moves to the matching tab and keeps the rest of its query', () => {
  assert.equal(moved('/cash-flow/spending'), '/spending')
  assert.equal(moved('/cash-flow/spending?view=summary&period=24'), '/spending?period=24')
  assert.equal(moved('/cash-flow/spending?view=transactions&period=ytd&account=card&month=2026-03&page=2'),
    '/spending/transactions?period=ytd&account=card&month=2026-03&page=2')
  assert.equal(moved('/cash-flow/spending?month=2026-03'), '/spending/transactions?month=2026-03')
  assert.equal(moved('/cash-flow/spending?view=review&month=2026-03&account=card'), '/spending/review?account=card')
})

test('/spending moves only while it carries an old view, month or page', () => {
  assert.equal(moved('/spending'), null)
  assert.equal(moved('/spending?period=24&account=card'), null)
  assert.equal(moved('/spending?view=review&period=12'), '/spending/review?period=12')
  assert.equal(moved('/spending?view=summary'), '/spending')
  assert.equal(moved('/spending?month=2026-03'), '/spending/transactions?month=2026-03')
  assert.equal(moved('/spending/transactions?month=2026-03'), null)
  assert.equal(moved('/spending/review?view=review'), null)
})
