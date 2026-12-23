import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import type { CashRaiseInput } from '../lib/adapters/cash-raise-input'
import { buildCashRaisePlans } from '../lib/cash-raise/plan'
import { fundingFrom } from '../lib/housing/compare'
import { createFundingSource, createTurns, type FundingArgs } from '../lib/housing/funding'
import type { TaxPolicy } from '../lib/tax-policy'

// Invented tickers, accounts and amounts throughout; the repository is public.

const policy = (): TaxPolicy =>
  JSON.parse(readFileSync(path.join(import.meta.dirname, '..', 'data', 'tax-policy.example.json'), 'utf8')) as TaxPolicy
const input = (cashKrw = 1_000_000): CashRaiseInput => ({
  asOf: '2026-12-06', usdKrwRate: 1400, fxAsOf: '2026-12-05', priceAsOf: '2026-12-05', heldBack: [], recentBuys: [],
  cash: [{ id: 'c', label: 'c', currency: 'KRW', krw: cashKrw, asOf: '2026-12-05', excludedByPolicy: false, kind: 'cash', derived: false, offByDefault: null }],
  positions: [{
    id: 'P', brokerage: 'Invented Broker', account: 'T-1', accountLabel: 'Sample', ticker: 'AAA', name: 'AAA', market: 'US', currency: 'USD',
    quantity: 100, valueKrw: null, rule: { lotMethod: 'fifo', fractional: false, managedBy: null, excludedCash: false },
    lots: [{
      id: 1, market: 'US', currency: 'USD', brokerage: 'Invented Broker', account: 'T-1', ticker: 'AAA', name: 'AAA', acquired_date: '2020-01-02',
      open_quantity: 100, native_cost_basis: 5_000, native_market_value: 20_000, native_unrealized_gl: 15_000, cost_basis_krw: 7_000_000, holding_days: null, tax_term: null,
    }],
  }],
  ytd: { year: 2026, krTaxableGainKrw: 0, usShortUsd: 0, usLongUsd: 0, usSourceShortUsd: 0, usSourceLongUsd: 0, lotCount: 0 },
  staleAccounts: [], caveats: [], cashOmissions: [], outOfScope: [],
})
const args = (extra: Partial<FundingArgs> = {}): FundingArgs =>
  ({ input: input(), policy: policy(), targetKrw: 9_000_000, keepBackKrw: 0, neededBy: '2027-03-01', ...extra })
const none = () => ({ excluded: new Set<string>(), sellFirst: new Set<string>(), excludedCash: new Set<string>(), includedCash: new Set<string>() })

/** The planner, counted; `fail` makes the next calls throw. */
function counted() {
  const state = { calls: 0, fail: 0 }
  const plan: typeof buildCashRaisePlans = (a) => {
    state.calls += 1
    if (state.fail > 0) { state.fail -= 1; throw new Error('planner failed') }
    return buildCashRaisePlans(a)
  }
  return { state, plan }
}

test('it gives what the planner gives', async () => {
  const fund = createFundingSource()
  for (const targetKrw of [500_000, 9_000_000, 90_000_000]) {
    const a = args({ targetKrw })
    const direct = fundingFrom(buildCashRaisePlans({ ...a, ...none() }), targetKrw, a.keepBackKrw)
    assert.deepEqual(await fund(a), direct)
    assert.deepEqual(await fund(a), direct)
  }
  assert.ok((await fund(args())).soldKrw > 0)
})

test('nothing to raise runs no planner', async () => {
  const { state, plan } = counted()
  assert.deepEqual(await createFundingSource({ plan })(args({ targetKrw: 0 })), fundingFrom(null, 0, 0))
  assert.equal(state.calls, 0)
})

test('equal inputs compute once, also when asked at the same time', async () => {
  const { state, plan } = counted()
  const fund = createFundingSource({ plan })
  await Promise.all([fund(args()), fund(args())])
  await fund(args())
  assert.equal(state.calls, 1)
})

test('changing any one input computes again', async () => {
  const { state, plan } = counted()
  let year = 2026
  const fund = createFundingSource({ plan, year: () => year })
  await fund(args())
  const changed = policy()
  changed.jurisdictions[0].manualAssumptions = { ...changed.jurisdictions[0].manualAssumptions, invented: 1 }
  const cases: Partial<FundingArgs>[] = [
    { input: input(2_000_000) }, { policy: changed }, { targetKrw: 9_000_001 }, { keepBackKrw: 1 }, { neededBy: '2027-03-02' },
  ]
  for (const [i, extra] of cases.entries()) {
    await fund(args(extra))
    assert.equal(state.calls, i + 2, Object.keys(extra)[0])
  }
  year = 2027
  await fund(args())
  assert.equal(state.calls, cases.length + 2, 'year')
})

test('a failure is not kept', async () => {
  const { state, plan } = counted()
  state.fail = 1
  const fund = createFundingSource({ plan })
  await assert.rejects(fund(args()), /planner failed/)
  assert.ok((await fund(args())).soldKrw > 0)
  assert.equal(state.calls, 2)
})

test('the least recently used entry is dropped at the limit, and a result cannot be changed', async () => {
  const { state, plan } = counted()
  const fund = createFundingSource({ plan, limit: 2 })
  await fund(args({ keepBackKrw: 1 }))
  await fund(args({ keepBackKrw: 2 }))
  await fund(args({ keepBackKrw: 1 })) // used again, so 2 is the oldest
  await fund(args({ keepBackKrw: 3 }))
  assert.equal(state.calls, 3)
  await fund(args({ keepBackKrw: 1 }))
  assert.equal(state.calls, 3)
  await fund(args({ keepBackKrw: 2 }))
  assert.equal(state.calls, 4)
  assert.ok(Object.isFrozen(await fund(args())))
})

test('it pauses before computing and not when the answer is known', async () => {
  let pauses = 0
  const fund = createFundingSource({ turn: createTurns(async () => { pauses += 1 }) })
  await fund(args())
  await fund(args())
  assert.equal(pauses, 1)
})

test('two callers at once still leave a gap before every calculation', async () => {
  const order: string[] = []
  const turn = createTurns(async () => { order.push('gap'); await new Promise((resolve) => setTimeout(resolve, 5)) })
  const fund = createFundingSource({ turn, plan: (a) => { order.push('plan'); return buildCashRaisePlans(a) } })
  const section = async (first: number) => { for (const keepBackKrw of [first, first + 1]) await fund(args({ keepBackKrw })) }
  await Promise.all([section(1), section(11)])
  assert.deepEqual(order, Array.from({ length: 4 }, () => ['gap', 'plan']).flat())
})

test('a failed turn does not hold up the next', async () => {
  const turn = createTurns(async () => {})
  const failed = turn(() => { throw new Error('first') })
  const next = turn(() => 2)
  await assert.rejects(failed, /first/)
  assert.equal(await next, 2)
})

test('time the server spends blocked does not use up the pause', async () => {
  const block = (ms: number) => { const until = performance.now() + ms; while (performance.now() < until); }
  const order: string[] = []
  const long = createTurns()(() => { order.push('long work') })
  // The rest of the page holds the thread for longer than the whole pause, then is sent in steps.
  await new Promise<void>((resolve) => setTimeout(resolve, 0))
  block(120)
  const send = (step: number) => {
    order.push(`page ${step}`)
    if (step < 3) setImmediate(send, step + 1)
  }
  setImmediate(send, 1)
  await long
  assert.deepEqual(order, ['page 1', 'page 2', 'page 3', 'long work'])
})
