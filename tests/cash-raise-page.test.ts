import assert from 'node:assert/strict'
import test from 'node:test'
import type { CashRaiseInput, HeldBack, SellablePosition } from '../lib/adapters/cash-raise-input'
import { cashRaiseHref, parseCashRaiseParams, toggles } from '../lib/cash-raise/params'
import { NO_TAX, type CashRaisePlan, type YearPlan } from '../lib/cash-raise/plan'
import type { SalePick } from '../lib/cash-raise/select'
import { accountName, bestMark, blockedToShow, byAccount, choicesToUndo, forcedOvershootKrw, lotsHref, missingWonCost, moveFor, raiseParts, taxAfterDeductionKrw, whyBest, saleYears, salesState, shortfallSources, taxEffect, yearTax } from '../lib/cash-raise/view'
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
  positionId, lotId, quantity, candidate: candidate(proceedsKrw, gainKrw), earliest: '2026-12-06',
})
const rule = { lotMethod: 'average' as const, fractional: false, managedBy: null, excludedCash: false }
const sellable = (id: string): SellablePosition => ({
  id, brokerage: 'Invented Broker', account: 'T-1', accountLabel: 'Sample · 1', ticker: id, name: `${id} Co`,
  market: 'KR', currency: 'KRW', quantity: 3, valueKrw: 3000, rule, lots: [],
})
const held = (id: string, valueKrw: number | null, reason: HeldBack['reason'] = 'fund_or_unknown'): HeldBack => ({ ...sellable(id), valueKrw, reason, atGain: false })
const year = (y: number, picks: SalePick[], forced: HeldBack[] = []): YearPlan => ({
  year: y, windowStart: `${y}-12-06`, saleDate: `${y}-12-30`, picks, forced, proceedsKrw: picks.reduce((n, p) => n + Number(p.candidate.proceedsKrw), 0),
  taxKrw: 10, netGainKrw: 0, netGainUsd: 0, costsKrw: 0, costsTaxEffectKrw: 0, carry: { shortUsd: 0, longUsd: 0 }, breakdown: { without: NO_TAX, with: NO_TAX },
})
const plan = (years: YearPlan[], blocked: CashRaisePlan['blocked'] = []): CashRaisePlan => ({
  kind: 'split', years, taxKrw: 0, netGainKrw: 0, lossCarried: { shortUsd: 0, longUsd: 0 }, lossCarriedInto: 2028, deductionSavingKrw: 0, costsKrw: 0, costsTaxEffectKrw: 0, unmetKrw: 0, incomplete: false, blocked, moves: [],
})
const input = (extra: Partial<CashRaiseInput> = {}): CashRaiseInput => ({
  asOf: '2026-12-06', usdKrwRate: RATE, fxAsOf: '2026-12-05', priceAsOf: '2026-12-05',
  positions: [sellable('A'), sellable('B')], heldBack: [held('ETF', 5000), held('FUND', null)], cash: [], recentBuys: [],
  ytd: { year: 2026, krTaxableGainKrw: 0, usShortUsd: 0, usLongUsd: 0, usSourceShortUsd: 0, usSourceLongUsd: 0, lotCount: 0 },
  staleAccounts: [], caveats: [], cashOmissions: [], outOfScope: [], ...extra,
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

test('a held-back row stays while the plan leaves some of the holding unsold, one row per holding', () => {
  // Each sample holding is 3 shares.
  const data = input({ positions: [sellable('A'), sellable('B'), sellable('C')] })
  const shown = plan(
    [year(2026, [pick('A', 1, 1, 1000, 10), pick('C', 3, 1, 1000, 10)]), year(2027, [pick('C', 3, 2, 2000, 20)])],
    [
      { positionId: 'A', reason: 'wash_sale', date: '2026-11-28', quantity: 3 },
      { positionId: 'B', reason: 'wash_sale', date: '2026-11-30', quantity: 1 },
      { positionId: 'C', reason: 'wash_sale', date: '2026-11-30', quantity: 2 },
    ]
  )
  // A is partly sold, so no more than the 2 left can be held back. C is sold in full by next year.
  assert.deepEqual(blockedToShow(shown, data), [
    { positionId: 'A', quantity: 2, reasons: [{ reason: 'wash_sale', date: '2026-11-28' }] },
    { positionId: 'B', quantity: 1, reasons: [{ reason: 'wash_sale', date: '2026-11-30' }] },
  ])
  assert.equal(shown.blocked.length, 3)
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

test('an amount is a plain number with comma or space separators, or it was not understood', () => {
  const parse = (target: string) => parseCashRaiseParams({ target }, '2026-12-06')
  for (const [text, krw] of [['1,000,000', 1_000_000], ['1 000 000', 1_000_000], ['2500000', 2_500_000], ['₩200,000', 200_000], ['12.5', 12.5]] as const) {
    assert.equal(parse(text).targetKrw, krw, text)
    assert.deepEqual(parse(text).unreadable, [], text)
  }
  for (const text of ['1.5e6', '5만', '-5', 'abc', '1,0,0', '0x10', '5-3']) {
    assert.equal(parse(text).targetKrw, 0, text)
    assert.deepEqual(parse(text).unreadable, [['target', text]], text)
  }
  assert.deepEqual(parse('').unreadable, [])
  assert.deepEqual(parseCashRaiseParams({ keep: '1e3' }, '2026-12-06').unreadable, [['keep', '1e3']])
  assert.equal(parseCashRaiseParams({ keep: '1e3' }, '2026-12-06').keepBackKrw, 0)
})

test('cash off by default is counted through its own parameter, and clearing drops every choice', () => {
  const p = parseCashRaiseParams({ target: '1000', x: 'a', first: 'b', xc: 'c', ic: ['d', 'e'] }, '2026-12-06')
  assert.deepEqual([...p.includedCash], ['d', 'e'])
  const round = new URL(cashRaiseHref(p, toggles.notCountOffCash(p, 'd')), 'http://x')
  assert.deepEqual(round.searchParams.getAll('ic'), ['e'])
  assert.deepEqual(new URL(cashRaiseHref(p, toggles.countOffCash(p, 'f')), 'http://x').searchParams.getAll('ic'), ['d', 'e', 'f'])
  const cleared = new URL(cashRaiseHref(p, toggles.clear()), 'http://x')
  for (const name of ['x', 'first', 'xc', 'ic']) assert.deepEqual(cleared.searchParams.getAll(name), [], name)
  assert.equal(cleared.searchParams.get('target'), '1000')
})

test('a tax figure says whether the sales add tax, reduce it or neither', () => {
  assert.deepEqual(taxEffect(1500.4), { kind: 'more', krw: 1500.4 })
  assert.deepEqual(taxEffect(-1500), { kind: 'less', krw: 1500 })
  // Within a won of zero, either side.
  assert.deepEqual(taxEffect(0.4), { kind: 'none', krw: 0 })
  assert.deepEqual(taxEffect(-0.4), { kind: 'none', krw: 0 })
})

test('the best plan is called lowest in tax only when no other plan has less', () => {
  // Plans are ranked by what is left unraised before tax, so the best one can carry more tax.
  const of = (kind: CashRaisePlan['kind'], taxKrw: number) => ({ ...plan([]), kind, taxKrw })
  assert.equal(whyBest([of('this_year', 100), of('split', 90)], 'split'), 'tax')
  assert.equal(whyBest([of('this_year', 90.4), of('split', 90)], 'this_year'), 'tax')
  assert.equal(whyBest([of('this_year', 63), of('next_year', 73)], 'next_year'), 'raises_most')
})

test('a year of sales says what it does to the tax in the same words as the plan', () => {
  const picked = { forced: false }
  const forced = { forced: true }
  assert.deepEqual(yearTax(-1500, [picked], true), { effect: { kind: 'less', krw: 1500 }, partial: false })
  assert.deepEqual(yearTax(1500, [picked, forced], true), { effect: { kind: 'more', krw: 1500 }, partial: true })
  // With no stored rate a computed sale's tax is unmeasured, and a year of forced holdings only has none.
  assert.equal(yearTax(0, [picked], false), null)
  assert.equal(yearTax(0, [forced], true), null)
})

test('splits the amount needed into cash used, each year of sales and what is not raised', () => {
  const shown = { ...plan([year(2026, [pick('A', 1, 1, 1000, 10)]), year(2027, [pick('B', 2, 1, 500, 5)])]), unmetKrw: 300 }
  assert.deepEqual(raiseParts(shown, input(), { targetKrw: 10_000, needKrw: 1_800 }), {
    cashKrw: 8_200,
    years: [{ year: 2026, krw: 1000 }, { year: 2027, krw: 500 }],
    unmetKrw: 300,
  })
  // Cash beyond the target is not used.
  assert.deepEqual(raiseParts(plan([year(2026, [])]), input(), { targetKrw: 10_000, needKrw: 0 }), { cashKrw: 10_000, years: [], unmetKrw: 0 })
})

test('groups a year of sales by account, in the order first sold, with each account total', () => {
  const other = { ...sellable('C'), account: 'T-2' }
  const [only] = saleYears(
    plan([year(2026, [pick('A', 1, 1, 1000, 10), pick('C', 3, 1, 700, 7), pick('B', 2, 1, 500, 5)])]),
    input({ positions: [sellable('A'), sellable('B'), other] })
  )
  const groups = byAccount(only.rows)
  assert.deepEqual(groups.map((g) => [g.name, g.proceedsKrw, g.rows.map((r) => r.positionId)]), [
    ['Invented Broker · T-1', 1500, ['A', 'B']],
    ['Invented Broker · T-2', 700, ['C']],
  ])
})

test('an account name says a repeated broker once and masks an account number', () => {
  assert.equal(accountName('Invented Broker', 'Invented Broker'), 'Invented Broker')
  assert.equal(accountName(null, 'Main'), 'Main')
  assert.equal(accountName('Invented Broker', 'AB-12345678'), 'Invented Broker · …5678')
})

test('names the sold holdings whose won cost at the acquisition-date rate is missing', () => {
  const warned = (positionId: string, lotId: number) => ({
    ...pick(positionId, lotId, 1, 100, 10),
    candidate: { ...candidate(100, 10), warnings: [{ code: 'NO_ACQUISITION_DATE_KRW_COST', message: '' }] } as unknown as TaxPlanCandidate,
  })
  const p = plan([year(2026, [warned('A', 1), warned('A', 2), pick('B', 3, 1, 100, 10)]), year(2027, [warned('B', 4)])])
  assert.deepEqual(missingWonCost(p), ['A', 'B'])
  assert.deepEqual(missingWonCost(plan([year(2026, [pick('A', 1, 1, 100, 10)])])), [])
})

test('a choice the sales table does not show gets its undo in the left-out card', () => {
  const params = parseCashRaiseParams({ target: '1000', x: ['A', 'ETF', 'GONE'], first: ['B', 'FUND', 'MGD', 'WASHED'] }, '2026-12-06')
  const data = input({
    positions: [sellable('A'), sellable('B'), sellable('WASHED'), sellable('SOLD')],
    heldBack: [held('ETF', 5000), held('FUND', null), held('MGD', 100, 'managed')],
  })
  const soldFirst = parseCashRaiseParams({ target: '1000', first: ['SOLD'] }, '2026-12-06')
  const p = plan([year(2026, [pick('SOLD', 1, 1, 100, 10)])], [{ positionId: 'WASHED', reason: 'wash_sale', date: '2026-11-26', quantity: 3 }])
  // ETF and FUND are undone from the not-computed card; WASHED from its blocked row; GONE matches nothing.
  assert.deepEqual(choicesToUndo(params, data, p).map((c) => [c.position.id, c.choice]), [['A', 'excluded'], ['B', 'sell_first'], ['MGD', 'sell_first']])
  assert.deepEqual(choicesToUndo(soldFirst, data, p), [])
})

test('a sale row waits until its latest pick may be sold, and says when it goes short-term', () => {
  const late = { ...pick('A', 2, 1, 100, 10), earliest: '2026-12-21', longTermOn: '2027-01-11' }
  const [only] = saleYears(plan([year(2026, [pick('A', 1, 1, 100, 10), late, pick('B', 3, 1, 100, 10)])]), input())
  const rows = new Map(only.rows.map((row) => [row.positionId, row]))
  assert.deepEqual([rows.get('A')!.earliest, rows.get('A')!.waits, rows.get('A')!.longTermOn], ['2026-12-21', true, '2027-01-11'])
  assert.deepEqual([rows.get('B')!.waits, rows.get('B')!.longTermOn], [false, undefined])
  assert.equal(only.windowStart, '2026-12-06')
})

// --- lot disclosure, accounts and the losses-first plan

const lotCandidate = (acquired: string, term: 'short' | 'long', proceedsKrw: number, gainKrw: number, costUsd: number): TaxPlanCandidate =>
  ({ acquired_date: acquired, holdingBucket: term, proceedsKrw, gainKrw, currency: 'KRW', acquisition_cost_usd: costUsd, native_market_value: proceedsKrw }) as unknown as TaxPlanCandidate

test('a sale row lists its lots oldest first, with the term, both gains and how the lot method reaches them', () => {
  const fifo = { ...sellable('A'), rule: { ...rule, lotMethod: 'fifo' as const }, wrapper: 'isa' }
  const lots: SalePick[] = [
    { positionId: 'A', lotId: 7, quantity: 2, candidate: lotCandidate('2025-06-02', 'short', 2_800, 800, 1), earliest: '2026-12-06' },
    { positionId: 'A', lotId: 3, quantity: 1, candidate: lotCandidate('2023-01-05', 'long', 1_400, -600, 1.5), earliest: '2026-12-06' },
  ]
  const shown = plan([year(2026, lots)])
  const [row] = saleYears(shown, input({ positions: [fifo] }))[0].rows
  assert.equal(row.reach, 'fifo')
  assert.deepEqual(row.lots.map((l) => [l.lotId, l.acquired, l.quantity, l.term, l.gainKrw]), [
    [3, '2023-01-05', 1, 'long', -600],
    [7, '2025-06-02', 2, 'short', 800],
  ])
  // The US gain is measured in dollars against the dollar cost at the purchase date.
  assert.ok(row.lots.every((l) => l.gainUsd != null))
  assert.ok(Math.abs(row.lots[0].gainUsd! - (1_400 / RATE - 1.5)) < 1e-9)
  // With no stored rate there is no dollar gain to show.
  const noRate = saleYears(shown, input({ positions: [fifo], usdKrwRate: 0 }))[0].rows[0]
  assert.deepEqual(noRate.lots.map((l) => l.gainUsd), [null, null])
  // A forced holding's lots are not computed.
  const forced = saleYears(plan([year(2026, [], [held('ETF', 5000)])]), input())[0].rows[0]
  assert.deepEqual(forced.lots, [])
})

test('sales by account carry the wrapper, and the lots link filters to the holding and account', () => {
  const isa = { ...sellable('A'), account: 'S-1', wrapper: 'isa' }
  const taxable = { ...sellable('B') }
  const rows = saleYears(plan([year(2026, [pick('A', 1, 1, 1000, 10), pick('B', 2, 1, 500, 5)])]), input({ positions: [isa, taxable] }))[0].rows
  assert.deepEqual(byAccount(rows).map((g) => [g.wrapper, g.rows.map((r) => r.positionId)]), [['isa', ['A']], ['taxable', ['B']]])
  const href = new URL(lotsHref(isa), 'http://x')
  assert.equal(href.pathname, '/lots')
  assert.deepEqual([...href.searchParams], [['ticker', 'A'], ['brokerage', 'Invented Broker'], ['account', 'S-1']])
})

test('a plan’s tax with the loss deduction takes the saving off, and moves are found by holding and year', () => {
  const shown: CashRaisePlan = {
    ...plan([year(2026, [pick('A', 1, 1, 1000, 10)])]),
    taxKrw: 1_000,
    deductionSavingKrw: 1_500,
    moves: [{ positionId: 'A', fromYear: 2026, toYear: 2027, blocked: null, taxKrw: -200, deductionSavingKrw: -900, parts: { ...NO_TAX, totalKrw: -200 } }],
  }
  assert.equal(taxAfterDeductionKrw(shown), -500)
  assert.equal(moveFor(shown, 'A', 2026)?.toYear, 2027)
  assert.equal(moveFor(shown, 'A', 2027), null)
  assert.equal(moveFor(shown, 'B', 2026), null)
  assert.equal(parseCashRaiseParams({ plan: 'losses_first' }, '2026-12-06').plan, 'losses_first')
})

test('lists where the money the plan does not reach sits, largest first', () => {
  const cash = (id: string, krw: number, extra: Partial<CashRaiseInput['cash'][number]> = {}): CashRaiseInput['cash'][number] => ({
    id, label: id, currency: 'KRW', krw, asOf: '2026-12-05', excludedByPolicy: false, kind: 'cash', derived: false, offByDefault: null, ...extra,
  })
  const shown = plan([year(2026, [pick('A', 1, 1, 1000, 10)], [held('ETF', 5000)])], [{ positionId: 'A', reason: 'wash_sale', date: '2026-12-01', quantity: 3 }])
  const choices = { excluded: new Set(['B']), sellFirst: new Set(['ETF']), excludedCash: new Set(['c2']), includedCash: new Set<string>(), keepBackKrw: 700 }
  const out = shortfallSources(
    shown,
    input({
      heldBack: [held('ETF', 5000), held('FUND', null), held('M', 400, 'managed')],
      cash: [cash('c1', 900, { offByDefault: 'housing_subscription' }), cash('c2', 100), cash('c3', 50, { excludedByPolicy: true })],
      outOfScope: [{ kind: 'isa', accounts: 1, holdings: 2, valueKrw: 8000 }],
    }),
    choices,
    500
  )
  assert.deepEqual(out, [
    { kind: 'out_of_scope', scope: 'isa', count: 1, valueKrw: 8000 },
    // Held B (excluded) at 3000; A is sold but 2 of its 3 shares are still unsold and held back.
    { kind: 'excluded', count: 1, valueKrw: 3000 },
    { kind: 'wash_sale', count: 1, valueKrw: 2000 },
    { kind: 'cash_off', count: 3, valueKrw: 1050 },
    // Only the cash actually counted can be kept back.
    { kind: 'keep_back', valueKrw: 500 },
    { kind: 'held_other', count: 1, valueKrw: 400 },
    // ETF is put first and sold; FUND has no value, so its source has none.
    { kind: 'not_computed', count: 1, valueKrw: null },
  ])
})

test('has no source when nothing is left out', () => {
  const none = { excluded: new Set<string>(), sellFirst: new Set<string>(), excludedCash: new Set<string>(), includedCash: new Set<string>(), keepBackKrw: 0 }
  assert.deepEqual(shortfallSources(plan([]), input({ heldBack: [] }), none, 0), [])
})
