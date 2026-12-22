import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import type { CashRaiseInput, HeldBack, SellablePosition } from '../lib/adapters/cash-raise-input'
import { NO_TAX, type CashRaisePlan, type Move, type YearPlan } from '../lib/cash-raise/plan'
import type { SalePick } from '../lib/cash-raise/select'
import { gainPct, gainTotals, orderConditions, orderGroups, reasonGroups, rowReason, saleYears } from '../lib/cash-raise/view'
import { estimateSaleSet, type TaxPlanCandidate } from '../lib/tax-planning'
import type { TaxPolicy } from '../lib/tax-policy'

// The order sheet of /tax-planning/cash-raise. Invented tickers, accounts and amounts throughout.

const RATE = 1400
const position = (id: string, quantity: number, extra: Partial<SellablePosition> = {}): SellablePosition => ({
  id, brokerage: 'Invented Broker', account: 'T-1', accountLabel: 'Sample', ticker: id, name: `${id} Co`, market: 'KR', currency: 'KRW',
  quantity, valueKrw: null, lots: [], rule: { lotMethod: 'fifo', fractional: false, managedBy: null, excludedCash: false }, ...extra,
})
/** A won lot whose dollar cost makes its US gain `gainUsd`. */
const pick = (positionId: string, lotId: number, quantity: number, proceedsKrw: number, gainKrw: number, extra: Partial<SalePick> = {}, gainUsd = gainKrw / RATE): SalePick => ({
  positionId, lotId, quantity, earliest: '2026-12-07',
  candidate: {
    acquired_date: '2024-01-02', holdingBucket: 'long', proceedsKrw, gainKrw, currency: 'KRW', native_market_value: proceedsKrw,
    acquisition_cost_usd: proceedsKrw / RATE - gainUsd,
  } as unknown as TaxPlanCandidate,
  ...extra,
})
const year = (y: number, picks: SalePick[], extra: Partial<YearPlan> = {}): YearPlan => ({
  year: y, windowStart: `${y}-12-07`, saleDate: `${y}-12-30`, picks, forced: [], proceedsKrw: 0, taxKrw: 0, netGainKrw: 0, netGainUsd: 0,
  costsKrw: 0, costsTaxEffectKrw: 0, carry: { shortUsd: 0, longUsd: 0 }, breakdown: { without: NO_TAX, with: NO_TAX }, ...extra,
})
const plan = (years: YearPlan[], moves: Move[] = []): CashRaisePlan => ({
  kind: 'split', years, taxKrw: 0, netGainKrw: 0, lossCarried: { shortUsd: 0, longUsd: 0 }, lossCarriedInto: 2028, deductionSavingKrw: 0,
  costsKrw: 0, costsTaxEffectKrw: 0, unmetKrw: 0, incomplete: false, blocked: [], moves,
})
const input = (positions: SellablePosition[], extra: Partial<CashRaiseInput> = {}): CashRaiseInput => ({
  asOf: '2026-12-07', usdKrwRate: RATE, fxAsOf: '2026-12-05', priceAsOf: '2026-12-05', positions, heldBack: [], cash: [], recentBuys: [],
  ytd: { year: 2026, krTaxableGainKrw: 0, usShortUsd: 0, usLongUsd: 0, usSourceShortUsd: 0, usSourceLongUsd: 0, lotCount: 0 },
  staleAccounts: [], caveats: [], cashOmissions: [], outOfScope: [], ...extra,
})

test('a row says what was held before the sale and what is left, year by year', () => {
  const shown = plan([year(2026, [pick('A', 1, 4, 400, 0), pick('B', 2, 5, 500, 0)]), year(2027, [pick('A', 1, 6, 600, 0)])])
  const [first, second] = saleYears(shown, input([position('A', 10), position('B', 5)]))
  assert.deepEqual(first.rows.map((r) => [r.quantity, r.held, r.left]), [[4, 10, 6], [5, 5, 0]])
  assert.deepEqual(second.rows.map((r) => [r.quantity, r.held, r.left]), [[6, 6, 0]])
})

test('a lot sold in several steps is one line', () => {
  const [only] = saleYears(plan([year(2026, [pick('A', 1, 2, 200, 20), pick('A', 2, 1, 100, 5), pick('A', 1, 2, 200, 20)])]), input([position('A', 9)]))
  const [row] = only.rows
  assert.deepEqual(row.lots.map((l) => [l.lotId, l.quantity, l.proceedsKrw, l.gainKrw]), [[1, 4, 400, 40], [2, 1, 100, 5]])
  assert.equal(row.quantity, 5)
})

test('orders are grouped by weekday span, then account, the largest amount first', () => {
  const other = { account: 'T-2' }
  const picks = [
    pick('SMALL', 1, 1, 100, 0), pick('BIG', 2, 1, 900, 0), pick('ELSE', 3, 1, 300, 0),
    // A Saturday and a Sunday: neither is a day an order can be placed, so both are the Monday after.
    pick('SAT', 4, 1, 200, 0, { earliest: '2026-12-12', waitsFor: 'long_term' }),
    pick('SUN', 5, 1, 250, 0, { earliest: '2026-12-13', waitsFor: 'wash_sale' }),
  ]
  const [only] = saleYears(plan([year(2026, picks)]), input([position('SMALL', 1), position('BIG', 1), position('ELSE', 1, other), position('SAT', 1), position('SUN', 1)]))
  assert.deepEqual(
    orderGroups(only).map((g) => [g.from, g.to, g.waits, g.rows.map((r) => r.positionId), g.proceedsKrw, g.waitsFor]),
    [
      ['2026-12-07', '2026-12-30', false, ['BIG', 'SMALL'], 1000, []],
      ['2026-12-07', '2026-12-30', false, ['ELSE'], 300, []],
      ['2026-12-14', '2026-12-30', true, ['SUN', 'SAT'], 450, ['long_term', 'wash_sale']],
    ]
  )
})

test('a wait gives the reason of the pick that sets the day, and none when none is known', () => {
  const picks = [
    pick('A', 1, 1, 100, 0, { earliest: '2026-12-10', waitsFor: 'wash_sale' }),
    pick('A', 2, 1, 100, 0, { earliest: '2026-12-21', waitsFor: 'long_term' }),
    pick('B', 3, 1, 100, 0, { earliest: '2026-12-21' }),
    pick('C', 4, 1, 100, 0, { earliest: '2026-12-21', waitsFor: 'wash_sale' }),
    pick('C', 5, 1, 100, 0, { earliest: '2026-12-21', waitsFor: 'long_term' }),
  ]
  const [only] = saleYears(plan([year(2026, picks)]), input([position('A', 2), position('B', 1), position('C', 2)]))
  assert.deepEqual(only.rows.map((r) => [r.positionId, r.waitsFor]), [['A', 'long_term'], ['B', null], ['C', 'wash_sale']])
})

test('a recent buy keeps its own date on a row that waits longer for the long term', () => {
  const picks = [
    pick('A', 1, 1, 100, -10, { earliest: '2026-12-10', waitsFor: 'wash_sale', washClear: '2026-12-10' }),
    pick('A', 2, 1, 100, -10, { earliest: '2026-12-11', waitsFor: 'long_term', washClear: '2026-12-10' }),
    pick('B', 3, 1, 100, -10, { earliest: '2026-12-11', waitsFor: 'long_term' }),
  ]
  const [only] = saleYears(plan([year(2026, picks)]), input([position('A', 2), position('B', 1)]))
  assert.deepEqual(only.rows.map((r) => [r.positionId, r.earliest, r.waitsFor, r.washClear]), [
    ['A', '2026-12-11', 'long_term', '2026-12-10'],
    ['B', '2026-12-11', 'long_term', null],
  ])
})

test('the conditions name the last trade day and how long a loss may not be bought back', () => {
  const lossInDollars = pick('DOLLAR', 2, 1, 100, 10, {}, -1)
  const sold = [pick('LOSS', 1, 1, 100, -50), lossInDollars, pick('GAIN', 3, 1, 100, 50)]
  const held = [position('LOSS', 1), position('DOLLAR', 1), position('GAIN', 1)]
  const [only] = saleYears(plan([year(2026, sold)]), input(held))
  assert.deepEqual(orderConditions(only), { lastDay: '2026-12-30', yearEnd: true, overseas: false, lossCount: 2, noBuyUntil: '2027-01-29' })

  // A needed-by date ends the window before the year does; a gain alone has no buying rule.
  const early = saleYears(plan([year(2026, [pick('GAIN', 3, 1, 100, 50)], { saleDate: '2026-12-15' })]), input([position('GAIN', 1, { market: 'US' })]))[0]
  assert.deepEqual(orderConditions(early), { lastDay: '2026-12-15', yearEnd: false, overseas: true, lossCount: 0, noBuyUntil: null })

  // A holding put first has no computed gain, so it counts as a possible loss unless every lot is at a gain.
  const fund = (atGain: boolean): HeldBack => ({ ...position('FUND', 3), reason: 'fund_or_unknown', atGain })
  const forced = (atGain: boolean) => saleYears(plan([year(2026, [], { forced: [fund(atGain)] })]), input([], { heldBack: [fund(atGain)] }))[0]
  assert.equal(orderConditions(forced(false)).lossCount, 1)
  assert.equal(orderConditions(forced(true)).lossCount, 0)
})

test('the total loss adds up the losses the rows show and nets no gain into it', () => {
  const shown = plan([year(2026, [pick('A', 1, 1, 60, -40), pick('B', 2, 1, 90, -10), pick('G', 3, 1, 150, 50)]), year(2027, [pick('C', 4, 1, 50, -50)])])
  const years = saleYears(shown, input([position('A', 1), position('B', 1), position('G', 1), position('C', 1)]))
  assert.deepEqual(gainTotals(years), { lossKrw: -100, lossPct: (-100 / 300) * 100, gainKrw: 50 })
  assert.equal(gainPct(60, -40), -40)
  // A holding whose tax is not computed has no gain, and shares with no cost have no percentage.
  assert.equal(gainPct(60, null), null)
  assert.equal(gainPct(60, 60), null)
  assert.deepEqual(gainTotals([]), { lossKrw: 0, lossPct: null, gainKrw: 0 })
})

test('a row’s gain is summed in one currency', () => {
  // The first lot has no dollar gain; adding its won to the other's dollars would read as a gain.
  const [only] = saleYears(plan([year(2026, [pick('A', 1, 1, 100, 500), pick('A', 2, 1, 100, -2_000_000)])]), input([position('A', 2)]))
  const [row] = only.rows
  row.lots[0].gainUsd = null
  assert.equal(rowReason(plan([]), row, 2026, new Set()).kind, 'loss')
})

test('rows sold for one reason share one group, whatever their amounts', () => {
  const move = (positionId: string, taxKrw: number): Move => ({ positionId, fromYear: 2026, toYear: 2027, blocked: null, taxKrw, deductionSavingKrw: 0, parts: NO_TAX })
  const shown = plan([year(2026, [pick('G', 9, 1, 100, 50), pick('A', 1, 1, 100, -50), pick('B', 2, 1, 100, -60)])], [move('A', 1000), move('B', 2000), move('G', 0)])
  const [only] = saleYears(shown, input([position('A', 1), position('B', 1), position('G', 1)]))
  assert.deepEqual(reasonGroups(shown, only, new Set()).map((g) => [g.kind, g.rows.map((r) => r.row.positionId)]), [
    ['loss_offsets', ['A', 'B']],
    ['same_either_year', ['G']],
  ])
})

// --- why a loss lot keeps its long-term date (lib/cash-raise/select.ts, `timed`)

const loss = (usd: number, holdingBucket: 'short' | 'long'): TaxPlanCandidate =>
  ({
    id: 1, ticker: 'LOSS', market: 'US', currency: 'USD', holdingBucket, gainKrw: usd * RATE, gainNative: usd, proceedsKrw: 100_000 * RATE,
    open_quantity: 1, acquired_date: '2025-12-20', native_market_value: 100_000, native_cost_basis: 100_000 - usd, warnings: [], fx_rate_to_base: RATE,
  }) as unknown as TaxPlanCandidate
/** What the tax on a loss sold short-term is over the tax on it sold long-term, in dollars. */
const shortOverLong = (us: Record<string, number>, kr: Record<string, unknown> = {}, usd = -15_000) => {
  const policy = JSON.parse(readFileSync(path.join(import.meta.dirname, '..', 'data', 'tax-policy.example.json'), 'utf8')) as TaxPolicy
  Object.assign(policy.jurisdictions.find((j) => j.code === 'US')!.manualAssumptions, us)
  Object.assign(policy.jurisdictions.find((j) => j.code === 'KR')!.manualAssumptions, kr)
  const tax = (term: 'short' | 'long') => estimateSaleSet({ candidates: [loss(usd, term)], policy, scenario: 'US_AND_KR', year: 2026, usdKrwRate: RATE }).totalUsd
  return tax('short') - tax('long')
}

test('the term of a loss changes the tax only while net short-term gains are left', () => {
  const wages = { wageBaseUsd: 100_000 }
  // Net short-term and long-term gains: a short-term loss comes off the dearer short-term ones.
  assert.ok(shortOverLong({ ...wages, ytdRealizedShortGainLossUsd: 40_000, ytdRealizedLongGainLossUsd: 45_000 }) < -1)
  for (const short of [0, -10_000]) {
    assert.ok(Math.abs(shortOverLong({ ...wages, ytdRealizedShortGainLossUsd: short, ytdRealizedLongGainLossUsd: 45_000 })) < 0.01)
  }
})

test('waiting for the long term can lower the tax on a loss, through Korea’s credit for US tax', () => {
  const difference = shortOverLong(
    { wageBaseUsd: 100_000, ytdRealizedShortGainLossUsd: 40_000, ytdRealizedLongGainLossUsd: 45_000, ytdRealizedUsSourceShortGainLossUsd: 25_000, ytdRealizedUsSourceLongGainLossUsd: 25_000 },
    { foreignTaxCreditMode: 'estimated-us-source', ytdRealizedTaxableGainKrw: 60_000 * RATE }
  )
  assert.ok(difference > 1, String(difference))
})
