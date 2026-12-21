import { strict as assert } from 'node:assert'
import { test } from 'node:test'

import CashInflowPage from '@/app/cash-inflow/page'
import CostBasisPage from '@/app/cost-basis/page'
import DataConnectionsPage from '@/app/data-connections/page'
import DataMapPage from '@/app/data-map/page'
import DividendsPage from '@/app/dividends/page'
import IncomePage from '@/app/income/page'
import PensionPage from '@/app/pension/page'
import ReconciliationPage from '@/app/reconciliation/page'
import LegacySpendingTab from '@/app/cash-flow/spending/page'
import { redirectWithQuery } from '@/lib/table-filter'

/** Runs a page and returns the digest of the redirect it throws. */
async function redirectDigest(run: () => unknown): Promise<string> {
  try {
    await run()
  } catch (error) {
    const digest = (error as { digest?: unknown }).digest
    if (typeof digest === 'string' && digest.startsWith('NEXT_REDIRECT')) return digest
    throw error
  }
  assert.fail('the page rendered instead of redirecting')
}

test('redirectWithQuery keeps every parameter and repeats arrays', () => {
  const url = redirectWithQuery('/holdings', { status: 'missing', market: 'KR', q: 'x' })
  const [path, query] = url.split('?')
  assert.equal(path, '/holdings')
  const params = new URLSearchParams(query)
  assert.equal(params.get('status'), 'missing')
  assert.equal(params.get('market'), 'KR')
  assert.equal(params.get('q'), 'x')
  assert.deepEqual(new URLSearchParams(redirectWithQuery('/holdings', { market: ['KR', 'US'] }).split('?')[1]).getAll('market'), ['KR', 'US'])
  assert.equal(redirectWithQuery('/holdings', {}), '/holdings')
  assert.equal(redirectWithQuery('/holdings', { q: undefined }), '/holdings')
})

test('/cost-basis redirects to /holdings with its query intact', async () => {
  const digest = await redirectDigest(() => CostBasisPage({ searchParams: Promise.resolve({ status: 'missing', market: 'KR' }) }))
  assert.match(digest, /\/holdings\?/)
  assert.match(digest, /status=missing/)
  assert.match(digest, /market=KR/)
})

test('/dividends redirects to the Dividends & Interest tab of Cash Flow', async () => {
  const digest = await redirectDigest(() => DividendsPage())
  assert.match(digest, /;\/cash-flow\/dividends-interest;/)
})

test('/cash-inflow redirects to /cash-flow/inflow with its query intact', async () => {
  const digest = await redirectDigest(() => CashInflowPage({ searchParams: Promise.resolve({ category: 'unclassified', year: '2026' }) }))
  assert.match(digest, /\/cash-flow\/inflow\?/)
  assert.match(digest, /category=unclassified/)
  assert.match(digest, /year=2026/)
})

test('/cash-flow/spending redirects to its tab under /spending with its query intact', async () => {
  const digest = await redirectDigest(() => LegacySpendingTab({ searchParams: Promise.resolve({ view: 'transactions', month: '2026-01', account: 'x' }) }))
  assert.match(digest, /;\/spending\/transactions\?/)
  assert.match(digest, /month=2026-01/)
  assert.match(digest, /account=x/)
  assert.doesNotMatch(digest, /view=/)
})

test('/income redirects to /cash-flow/dividends-interest', async () => {
  const digest = await redirectDigest(() => IncomePage({ searchParams: Promise.resolve({}) }))
  assert.match(digest, /;\/cash-flow\/dividends-interest;/)
})

test('/pension redirects to /net-worth/pension with its query intact', async () => {
  const digest = await redirectDigest(() => PensionPage({ searchParams: Promise.resolve({ account: 'x' }) }))
  assert.match(digest, /\/net-worth\/pension\?/)
  assert.match(digest, /account=x/)
})

test('/reconciliation redirects to /data-ops/reconciliation with its query intact', async () => {
  const digest = await redirectDigest(() => ReconciliationPage({ searchParams: Promise.resolve({ account: 'x' }) }))
  assert.match(digest, /;\/data-ops\/reconciliation\?account=x;/)
})

test('/data-connections redirects to /accounts/connections and keeps the country', async () => {
  const digest = await redirectDigest(() => DataConnectionsPage({ searchParams: Promise.resolve({ country: 'kr' }) }))
  assert.match(digest, /;\/accounts\/connections\?country=kr;/)
})

test('/data-map redirects to /accounts/sources', async () => {
  const digest = await redirectDigest(() => DataMapPage({ searchParams: Promise.resolve({}) }))
  assert.match(digest, /;\/accounts\/sources;/)
})
