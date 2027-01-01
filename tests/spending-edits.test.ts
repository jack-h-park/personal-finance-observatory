import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test, { type TestContext } from 'node:test'
import { initOwnerStore, saveAllocation } from '../lib/adapters/spending-owner-store'
import { loadSpendingPilot, spendingOwnerStorePath } from '../lib/adapters/spending-view'
import type { AllocationPart } from '../lib/domain/spending-allocation'
import { budgetMonth, EMPTY_SPENDING_BUDGET } from '../lib/domain/spending-budget'
import { analyzeSpending, spendingInKrw, type SpendingViewRow } from '../lib/domain/spending-view'
import { sumSpendingWindow } from '../lib/domain/spending-window'
import { withCanonicalCategories } from '../lib/spending-categories'
import { visibleTransactions } from '../lib/spending-transactions'

const today = '2027-01-31'
const row = (id: string, amountMinor: number, over: Partial<SpendingViewRow> = {}): SpendingViewRow => ({
  id, accountId: 'card', postedDate: '2027-01-02', activityDate: '2027-01-02', currency: 'USD', amountMinor,
  kind: 'purchase', description: `EXAMPLE ${id}`, ...over,
})
const threeWays: AllocationPart[] = [
  { category: 'groceries', amountMinor: -1840 }, { category: 'dining', amountMinor: -2172 }, { category: 'kids', amountMinor: -1400 },
]

/** A private production root holding a publication of `rows`; the process environment points at it. */
function pilot(t: TestContext, rows: SpendingViewRow[]) {
  const state = mkdtempSync(path.join(tmpdir(), 'spending-edits-'))
  const directory = path.join(state, 'spending-readonly')
  mkdirSync(directory)
  const publish = (next: SpendingViewRow[]) => writeFileSync(path.join(directory, 'snapshot.json'), JSON.stringify({
    version: 1, asOf: '2027-01-05', accounts: { en: {}, ko: {} },
    snapshot: { rows: next, coverage: [], holds: [], reviewIncomplete: false },
  }))
  publish(rows)
  const saved = { ...process.env }
  Object.assign(process.env, { NODE_ENV: 'production', FINANCE_MODE: 'private', FINANCE_STATE_DIR: state })
  delete process.env.SPENDING_OWNER_DB
  t.after(() => {
    for (const name of Object.keys(process.env)) if (!(name in saved)) delete process.env[name]
    Object.assign(process.env, saved)
    rmSync(state, { recursive: true, force: true })
  })
  const store = path.join(state, 'spending-owner.sqlite')
  const edit = (transactionId: string, ledgerAmountMinor: number, parts: AllocationPart[]) => {
    initIfMissing()
    assert.equal(saveAllocation(store, { transactionId, ledgerAmountMinor, actor: 'owner', parts, expectedRevision: 0 }).ok, true)
  }
  let initialized = false
  const initIfMissing = () => {
    if (!initialized) initOwnerStore(store)
    initialized = true
  }
  const load = () => {
    const loaded = loadSpendingPilot()
    assert.equal(loaded.status, 'available')
    return loaded.status === 'available' ? loaded.snapshot : assert.fail()
  }
  return { directory, store, publish, edit, load }
}

const totals = (rows: SpendingViewRow[]) => analyzeSpending(withCanonicalCategories(rows), { today, period: 'ytd' }).USD.categories

test('the store sits in the private state root, or beside the development ledger', () => {
  assert.equal(spendingOwnerStorePath({ NODE_ENV: 'production', FINANCE_MODE: 'private', FINANCE_STATE_DIR: '/state' }), '/state/spending-owner.sqlite')
  assert.equal(spendingOwnerStorePath({ NODE_ENV: 'development', SPENDING_PILOT_DB: '/pilot/db/spending.sqlite' }), '/pilot/db/spending-owner.sqlite')
  assert.equal(spendingOwnerStorePath({ NODE_ENV: 'test', SPENDING_OWNER_DB: '/elsewhere/edits.sqlite' }), '/elsewhere/edits.sqlite')
  assert.equal(spendingOwnerStorePath({ NODE_ENV: 'production', FINANCE_MODE: 'sample' }), undefined)
  assert.equal(spendingOwnerStorePath({ NODE_ENV: 'test' }), undefined)
})

test('without a store the rows are the publication', (t) => {
  const rows = [row('a', -5412)]
  const { load } = pilot(t, rows)
  assert.deepEqual(load().rows, rows)
  assert.equal(load().orphanedEdits, undefined)
})

test('a split and an exclusion reach every total, and the excluded purchase stays listed', (t) => {
  const { edit, load } = pilot(t, [row('a', -5412), row('b', -3000, { category: 'Shopping', categorySource: 'issuer' })])
  edit('a', -5412, threeWays)
  edit('b', -3000, [{ category: 'excluded', amountMinor: -3000 }])
  const { rows } = load()
  const analysis = analyzeSpending(withCanonicalCategories(rows), { today, period: 'ytd' })
  assert.deepEqual(analysis.USD.categories, [
    { name: 'food', amountMinor: 4012, count: 1 }, { name: 'education', amountMinor: 1400, count: 1 },
  ])
  assert.deepEqual(analysis.USD.uncategorized, { amountMinor: 0, count: 0 })
  assert.deepEqual(analysis.USD.categorySources, { issuer: 0, notion: 0, banksalad: 0, edited: 1 })
  assert.equal(analysis.totals.USD.net, 5412)
  assert.equal(budgetMonth(rows, EMPTY_SPENDING_BUDGET, { month: '2027-01', today }).currencies.USD.variableMinor, 5412)
  assert.equal(sumSpendingWindow({ rows, window: { start: '2027-01', end: '2027-01' }, today, display: 'USD', rates: new Map() }).native.USD.netMinor, 5412)
  const listed = visibleTransactions(rows, { kinds: 'spending', sort: 'recent' }, () => null)
  assert.deepEqual(listed.rows.map((item) => item.id), ['a', 'b'])
  assert.equal(listed.hidden, 0)
})

test('the won amounts of a split dollar purchase add up to the purchase', (t) => {
  const { edit, load } = pilot(t, [row('a', -5412)])
  edit('a', -5412, threeWays)
  const rates = new Map([['2027-01-02', { date: '2027-01-02', rate: 1459.7, source: 'example' }]])
  const { rows } = load()
  const won = analyzeSpending(rows, { today, period: 'ytd', rates }).combined.categories
  assert.equal(won.length, 2)
  assert.equal(won.reduce((sum, item) => sum + item.amountMinor, 0), -spendingInKrw(rows[0], rates).amount!)
})

test('an edit on a purchase later corrected to a transfer is ignored and listed', (t) => {
  const { edit, load, directory } = pilot(t, [row('a', -5412), row('b', -1000)])
  edit('a', -5412, threeWays)
  writeFileSync(path.join(directory, 'kind-corrections.json'), JSON.stringify({ version: 1, rows: { a: { kind: 'own_transfer' } } }))
  const snapshot = load()
  assert.deepEqual(snapshot.orphanedEdits, ['a'])
  assert.deepEqual(totals(snapshot.rows), [])
  assert.equal(analyzeSpending(snapshot.rows, { today, period: 'ytd' }).totals.USD.net, 1000)
})

test('a damaged store makes spending unavailable rather than showing totals without the edits', (t) => {
  const { store } = pilot(t, [row('a', -5412)])
  writeFileSync(store, 'x')
  assert.equal(loadSpendingPilot().status, 'unavailable')
})

test('a rewritten publication keeps the edit on its purchase', (t) => {
  const { edit, publish, load } = pilot(t, [row('a', -5412)])
  edit('a', -5412, [{ category: 'household', amountMinor: -5412 }])
  publish([row('new', -100), row('a', -5412)])
  assert.equal(load().rows.find((item) => item.id === 'a')?.category, 'household')
})
