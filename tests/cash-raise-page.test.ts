import assert from 'node:assert/strict'
import test from 'node:test'
import type { CashRaiseInput, HeldBack, SellablePosition } from '../lib/adapters/cash-raise-input'
import { cashRaiseHref, parseCashRaiseParams } from '../lib/cash-raise/params'
import type { CashRaisePlan, YearPlan } from '../lib/cash-raise/plan'
import type { SalePick } from '../lib/cash-raise/select'
import { bestMark, blockedToShow, forcedOvershootKrw, saleYears, salesState } from '../lib/cash-raise/view'
import type { TaxPlanCandidate } from '../lib/tax-planning'

// Invented tickers, accounts and amounts throughout; the repository is public.

test('parses the query', () => {
  const p = parseCashRaiseParams({ target: '1,000,000', x: 'a', first: ['a', 'b'] }, '2026-12-06')
  assert.equal(p.targetKrw, 1_000_000)
  assert.equal(p.neededBy, '2027-06-06')
  assert.deepEqual([...p.excluded], ['a'])
  assert.deepEqual([...p.sellFirst], ['b'])
  assert.equal(p.error, null)
  assert.equal(p.plan, null)
  assert.equal(p.includeIsa, false)
  assert.equal(parseCashRaiseParams({ target: 'abc' }, '2026-12-06').targetKrw, 0)
  assert.equal(parseCashRaiseParams({ by: '2026-01-01' }, '2026-12-06').error, 'needed_by_past')
  assert.equal(parseCashRaiseParams({ by: 'soon' }, '2026-12-06').error, 'needed_by_invalid')
  assert.equal(parseCashRaiseParams({ by: '2027-02-30' }, '2026-12-06').error, 'needed_by_invalid')
  assert.equal(parseCashRaiseParams({ by: '2026-12-06' }, '2026-12-06').error, null)
})

test('reads the other parameters', () => {
  const p = parseCashRaiseParams(
    { keep: '₩200,000', isa: '1', xc: ['c1', 'c2'], plan: 'next_year', by: '2027-01-31', target: ['5000', '9'] },
    '2026-12-06'
  )
  assert.equal(p.keepBackKrw, 200_000)
  assert.equal(p.includeIsa, true)
  assert.deepEqual([...p.excludedCash], ['c1', 'c2'])
  assert.equal(p.plan, 'next_year')
  assert.equal(p.neededBy, '2027-01-31')
  assert.equal(p.targetKrw, 5000)
  assert.equal(parseCashRaiseParams({ plan: 'later', isa: '0' }, '2026-12-06').plan, null)
  assert.equal(parseCashRaiseParams({ isa: '0' }, '2026-12-06').includeIsa, false)
  assert.equal(parseCashRaiseParams({ target: '-5' }, '2026-12-06').targetKrw, 0)
})

test('six months after the end of a month lands on the last day of the shorter month', () => {
  assert.equal(parseCashRaiseParams({}, '2026-08-31').neededBy, '2027-02-28')
})

test('builds a link that reads back the same', () => {
  const p = parseCashRaiseParams({ target: '1,000,000', x: 'a', first: ['a', 'b'] }, '2026-12-06')
  const round = new URL(cashRaiseHref(p, { plan: 'split' }), 'http://x')
  assert.equal(round.pathname, '/tax-planning/cash-raise')
  assert.equal(round.searchParams.get('plan'), 'split')
  assert.deepEqual(round.searchParams.getAll('first'), ['b'])
  assert.deepEqual(round.searchParams.getAll('x'), ['a'])
  assert.equal(round.searchParams.get('target'), '1000000')
  assert.equal(round.searchParams.get('by'), '2027-06-06')
  assert.equal(round.searchParams.get('isa'), null)
  assert.equal(round.searchParams.get('keep'), null)
  const back = parseCashRaiseParams(Object.fromEntries([...new Set(round.searchParams.keys())].map((k) => [k, round.searchParams.getAll(k)])), '2026-12-06')
  assert.deepEqual([...back.sellFirst], ['b'])
  assert.equal(back.plan, 'split')
  // The patch does not change what it was given.
  assert.equal(p.plan, null)
  const isa = new URL(cashRaiseHref(p, { includeIsa: true, keepBackKrw: 10 }), 'http://x')
  assert.equal(isa.searchParams.get('isa'), '1')
  assert.equal(isa.searchParams.get('keep'), '10')
})

// --- view helpers

const RATE = 1400
const candidate = (proceedsKrw: number, gainKrw: number): TaxPlanCandidate =>
  ({ proceedsKrw, gainKrw, holdingBucket: 'long' }) as unknown as TaxPlanCandidate
const pick = (positionId: string, lotId: number, quantity: number, proceedsKrw: number, gainKrw: number): SalePick => ({
  positionId, lotId, quantity, candidate: candidate(proceedsKrw, gainKrw),
})
const rule = { lotMethod: 'average' as const, fractional: false, managedBy: null, excludedCash: false }
const sellable = (id: string): SellablePosition => ({
  id, brokerage: 'Invented Broker', account: 'T-1', accountLabel: 'Sample · 1', ticker: id, name: `${id} Co`,
  market: 'KR', currency: 'KRW', quantity: 3, valueKrw: 3000, rule, lots: [],
})
const held = (id: string, valueKrw: number | null): HeldBack => ({ ...sellable(id), valueKrw, reason: 'fund_or_unknown' })
const year = (y: number, picks: SalePick[], forced: HeldBack[] = []): YearPlan => ({
  year: y, saleDate: `${y}-12-06`, picks, forced, proceedsKrw: picks.reduce((n, p) => n + Number(p.candidate.proceedsKrw), 0),
  taxKrw: 10, netGainKrw: 0, netGainUsd: 0, carry: { shortUsd: 0, longUsd: 0 },
})
const plan = (years: YearPlan[], blocked: CashRaisePlan['blocked'] = []): CashRaisePlan => ({
  kind: 'split', years, taxKrw: 0, netGainKrw: 0, lossCarried: { shortUsd: 0, longUsd: 0 }, unmetKrw: 0, incomplete: false, blocked,
})
const input = (extra: Partial<CashRaiseInput> = {}): CashRaiseInput => ({
  asOf: '2026-12-06', usdKrwRate: RATE, fxAsOf: '2026-12-05', priceAsOf: '2026-12-05',
  positions: [sellable('A'), sellable('B')], heldBack: [held('ETF', 5000), held('FUND', null)], cash: [], recentBuys: [],
  ytd: { year: 2026, krTaxableGainKrw: 0, usShortUsd: 0, usLongUsd: 0, usSourceShortUsd: 0, usSourceLongUsd: 0, lotCount: 0 },
  staleAccounts: [], caveats: [], ...extra,
})

test('sums the sales of one position in a year, not per lot', () => {
  // Average cost gives each lot a fractional share of one whole-share sale.
  const shown = plan([
    year(2026, [pick('A', 1, 0.4, 400, 40), pick('A', 2, 1.6, 1600, -60), pick('B', 3, 1, 1000, 100)]),
    year(2027, [pick('A', 1, 0.6, 600, 60)]),
  ])
  const before = JSON.stringify(shown)
  const out = saleYears(shown, input())
  assert.equal(JSON.stringify(shown), before)
  assert.deepEqual(out.map((y) => y.year), [2026, 2027])
  const a = out[0].rows.find((r) => r.positionId === 'A')!
  assert.ok(Math.abs(a.quantity - 2) < 1e-9)
  assert.equal(a.proceedsKrw, 2000)
  assert.equal(a.gainKrw, -20)
  assert.equal(a.position.ticker, 'A')
  assert.equal(a.position.accountLabel, 'Sample · 1')
  assert.equal(a.forced, false)
  assert.equal(out[0].rows.length, 2)
  assert.equal(out[0].proceedsKrw, 3000)
  assert.ok(Math.abs(out[1].rows[0].quantity - 0.6) < 1e-9)
})

test('a forced holding is sold whole, and an unknown value stays unknown', () => {
  const shown = plan([year(2026, [], [held('ETF', 5000), held('FUND', null)]), year(2027, [])])
  const [only] = saleYears(shown, input())
  assert.equal(saleYears(shown, input()).length, 1) // a year with nothing to sell is not shown
  const etf = only.rows.find((r) => r.positionId === 'ETF')!
  assert.deepEqual([etf.forced, etf.quantity, etf.proceedsKrw, etf.gainKrw], [true, 3, 5000, null])
  assert.equal(only.rows.find((r) => r.positionId === 'FUND')!.proceedsKrw, null)
  assert.equal(only.forcedValueUnknown, true)
  assert.equal(forcedOvershootKrw(shown, 2000), 3000)
  assert.equal(forcedOvershootKrw(shown, 9000), 0)
})

test('a blocked row is not shown for a position the plan sells anyway', () => {
  const shown = plan(
    [year(2026, [pick('A', 1, 1, 1000, 10)]), year(2027, [])],
    [{ positionId: 'A', reason: 'near_long_term', date: '2027-01-02' }, { positionId: 'B', reason: 'wash_sale', date: '2026-11-30' }]
  )
  assert.deepEqual(blockedToShow(shown).map((b) => b.positionId), ['B'])
  assert.equal(shown.blocked.length, 2)
})

test('the sales card says nothing can be sold, not that cash covers the target, when an amount is still needed', () => {
  const nothing = plan([year(2026, []), year(2027, [])])
  assert.equal(salesState(nothing, 0), 'covered')
  assert.equal(salesState(nothing, 0.5), 'covered') // within a won of zero
  assert.equal(salesState(nothing, 1_000_000), 'none_sellable')
  assert.equal(salesState(plan([year(2026, [pick('A', 1, 1, 1000, 10)])]), 1_000_000), 'sales')
  assert.equal(salesState(plan([year(2026, [], [held('ETF', 5000)])]), 1_000_000), 'sales')
})

test('no plan is marked lowest when its tax is not measured', () => {
  const sells = plan([year(2026, [pick('A', 1, 1, 1000, 10)])])
  const forcedOnly = plan([year(2026, [], [held('ETF', 5000)])])
  const nothing = plan([year(2026, [])])
  assert.deepEqual(bestMark([sells], true), { mark: true, reason: null })
  assert.deepEqual(bestMark([sells], false), { mark: false, reason: 'no_rate' })
  // Forced holdings cover the whole need: every tax is not computed, even with a rate.
  assert.deepEqual(bestMark([forcedOnly, forcedOnly], true), { mark: false, reason: 'not_computed' })
  assert.deepEqual(bestMark([forcedOnly], false), { mark: false, reason: 'not_computed' })
  // Computed sales beside a forced holding are still compared (the plan is labeled incomplete).
  assert.deepEqual(bestMark([forcedOnly, sells], true), { mark: true, reason: null })
  assert.deepEqual(bestMark([nothing], false), { mark: true, reason: null })
})
