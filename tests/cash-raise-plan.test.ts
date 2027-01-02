import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import type { CashAccount, CashRaiseInput, HeldBack, SellablePosition } from '../lib/adapters/cash-raise-input'
import { buildCashRaisePlans, carryoverByCharacter, type CashRaisePlan, type CashRaiseResult } from '../lib/cash-raise/plan'
import { estimateSaleSet, type TaxPlanningLot } from '../lib/tax-planning'
import { blockedToShow, orderGroups, rowReason, saleYears } from '../lib/cash-raise/view'
import type { TaxPolicy } from '../lib/tax-policy'
import { netUsCapitalGains } from '../lib/us-tax-engine'

// Invented tickers, accounts and amounts throughout; the repository is public.

const RATE = 1400
const examplePolicy = (): TaxPolicy =>
  JSON.parse(readFileSync(path.join(import.meta.dirname, '..', 'data', 'tax-policy.example.json'), 'utf8')) as TaxPolicy

const withUs = (policy: TaxPolicy, values: Record<string, number>): TaxPolicy => {
  const copy = structuredClone(policy)
  const us = copy.jurisdictions.find((j) => j.code === 'US')!
  Object.assign(us.manualAssumptions, values)
  return copy
}

let nextId = 1
const krwLot = (ticker: string, qty: number, cost: number, price: number, acquired = '2024-01-02'): TaxPlanningLot => ({
  id: nextId++, market: 'KR', currency: 'KRW', brokerage: 'Invented Broker', account: 'T-1', ticker, name: ticker,
  acquired_date: acquired, open_quantity: qty, native_cost_basis: qty * cost, native_market_value: qty * price,
  native_unrealized_gl: qty * (price - cost), cost_basis_krw: qty * cost, holding_days: null, tax_term: null,
})
const usdLot = (ticker: string, qty: number, cost: number, price: number, acquired = '2020-01-02'): TaxPlanningLot => ({
  ...krwLot(ticker, qty, cost, price, acquired), market: 'US', currency: 'USD', cost_basis_krw: qty * cost * RATE,
})
const position = (ticker: string, lots: TaxPlanningLot[], id = ticker): SellablePosition => {
  const usd = lots[0].currency === 'USD'
  return {
    id, brokerage: 'Invented Broker', account: 'T-1', accountLabel: 'Sample', ticker, name: ticker,
    market: usd ? 'US' : 'KR', currency: usd ? 'USD' : 'KRW',
    quantity: lots.reduce((n, l) => n + l.open_quantity, 0), valueKrw: null, lots,
    rule: { lotMethod: 'fifo', fractional: false, managedBy: null, excludedCash: false },
  }
}
const cashAccount = (id: string, krw: number, excludedByPolicy = false, extra: Partial<CashAccount> = {}): CashAccount => ({
  id, label: id, currency: 'KRW', krw, asOf: '2026-12-05', excludedByPolicy, kind: 'cash', derived: false, offByDefault: null, ...extra,
})
const heldBack = (ticker: string, reason: HeldBack['reason'], valueKrw: number): HeldBack => ({
  id: ticker, brokerage: 'Invented Broker', account: 'T-1', accountLabel: 'Sample', ticker, name: ticker,
  market: 'KR', currency: 'KRW', quantity: 10, valueKrw, reason, atGain: false,
  rule: { lotMethod: 'fifo', fractional: false, managedBy: null, excludedCash: false },
})
const input = (extra: Partial<CashRaiseInput> = {}): CashRaiseInput => ({
  asOf: '2026-12-06', usdKrwRate: RATE, fxAsOf: '2026-12-05', priceAsOf: '2026-12-05',
  positions: [], heldBack: [], cash: [], recentBuys: [],
  ytd: { year: 2026, krTaxableGainKrw: 0, usShortUsd: 0, usLongUsd: 0, usSourceShortUsd: 0, usSourceLongUsd: 0, lotCount: 0 },
  staleAccounts: [], caveats: [], cashOmissions: [], outOfScope: [], ...extra,
})
const build = (cashRaiseInput: CashRaiseInput, extra: Partial<Parameters<typeof buildCashRaisePlans>[0]> = {}): CashRaiseResult =>
  buildCashRaisePlans({
    input: cashRaiseInput, policy: examplePolicy(), targetKrw: 0, keepBackKrw: 0, neededBy: '2027-03-01',
    excluded: new Set(), sellFirst: new Set(), excludedCash: new Set(), includedCash: new Set(), ...extra,
  })
const plan = (result: CashRaiseResult, kind: CashRaisePlan['kind']) => result.plans.find((p) => p.kind === kind)!
const picks = (p: CashRaisePlan) => p.years.flatMap((y) => y.picks)

test('splits a net loss carryover by character, short-term first against the deduction', () => {
  assert.deepEqual(carryoverByCharacter(netUsCapitalGains({ shortGainUsd: -5000, longGainUsd: 1000 })), { shortUsd: 1000, longUsd: 0 })
  assert.deepEqual(carryoverByCharacter(netUsCapitalGains({ shortGainUsd: -1000, longGainUsd: -5000 })), { shortUsd: 0, longUsd: 3000 })
  assert.deepEqual(carryoverByCharacter(netUsCapitalGains({ shortGainUsd: -5000, longGainUsd: -1000 })), { shortUsd: 2000, longUsd: 1000 })
  assert.deepEqual(carryoverByCharacter(netUsCapitalGains({ shortGainUsd: 1000, longGainUsd: -5000 })), { shortUsd: 0, longUsd: 1000 })
  assert.deepEqual(carryoverByCharacter(netUsCapitalGains({ shortGainUsd: 1000, longGainUsd: 500 })), { shortUsd: 0, longUsd: 0 })
})

test('cash that covers the target sells nothing and costs no tax', () => {
  const positions = [position('GAIN', [usdLot('GAIN', 100, 100, 1000)])]
  const cash = [cashAccount('a', 3_000_000), cashAccount('b', 2_000_000)]
  for (const targetKrw of [4_000_000, 0]) {
    const out = build(input({ positions, cash }), { targetKrw })
    assert.equal(out.countedCashKrw, 5_000_000)
    assert.equal(out.needKrw, 0)
    assert.deepEqual(out.plans.map((p) => p.kind), ['this_year', 'next_year', 'split'])
    for (const p of out.plans) {
      assert.deepEqual(picks(p), [])
      assert.equal(p.taxKrw, 0)
      assert.equal(p.unmetKrw, 0)
    }
  }
})

test('counts cash the policy or the reader excludes as not there, and keeps back what is asked', () => {
  const cash = [cashAccount('a', 3_000_000), cashAccount('b', 2_000_000, true), cashAccount('c', 1_000_000)]
  const out = build(input({ cash }), { targetKrw: 5_000_000, keepBackKrw: 500_000, excludedCash: new Set(['c']) })
  assert.equal(out.countedCashKrw, 3_000_000)
  assert.equal(out.needKrw, 2_500_000)
  assert.equal(build(input({ cash }), { targetKrw: 1_000_000, keepBackKrw: 9_000_000 }).needKrw, 1_000_000)
})

test('a needed-by date this year offers only this year', () => {
  const out = build(input({ positions: [position('GAIN', [usdLot('GAIN', 100, 100, 1000)])] }), {
    targetKrw: 10_000_000, neededBy: '2026-12-30',
  })
  assert.deepEqual(out.plans.map((p) => p.kind), ['this_year'])
  assert.equal(out.best, 'this_year')
})

test('each year sells inside a window that ends where a sale can still settle in time', () => {
  const positions = [position('GAIN', [usdLot('GAIN', 100, 100, 1000)])]
  const windows = (neededBy: string) =>
    build(input({ positions }), { targetKrw: 10_000_000, neededBy }).plans
      .filter((p) => p.kind !== 'split')
      .map((p) => [p.years[0].windowStart, p.years[0].saleDate])
  // Three weekdays before Tuesday 2027-06-01. This year ends on its last trading days.
  assert.deepEqual(windows('2027-06-01'), [['2026-12-06', '2026-12-30'], ['2027-01-04', '2027-05-27']])
  assert.deepEqual(windows('2029-06-01'), [['2026-12-06', '2026-12-30'], ['2027-01-04', '2027-12-30']])
  // Too early in January for a sale next year to settle: only this year is offered.
  assert.deepEqual(windows('2027-01-05'), [['2026-12-06', '2026-12-30']])
  assert.deepEqual(windows('2026-12-18'), [['2026-12-06', '2026-12-15']])
  // Needed at once: the window does not end before today.
  assert.deepEqual(windows('2026-12-07'), [['2026-12-06', '2026-12-06']])
})

test('a lot that turns long-term before the needed-by date is sold then, as long-term', () => {
  const data = input({ positions: [position('555111', [krwLot('555111', 10, 5000, 10_000, '2026-01-16')])] })
  const nextYear = plan(build(data, { targetKrw: 1_000_000, neededBy: '2027-06-01' }), 'next_year')
  assert.deepEqual(picks(nextYear).map((p) => [p.earliest, p.candidate.holdingBucket]), [['2027-01-17', 'long']])
  assert.deepEqual(nextYear.blocked, [])
})

test('splitting two large gains across the years is never worse than either single year', () => {
  const positions = [position('ALFA', [usdLot('ALFA', 100, 100, 1000)]), position('BRAV', [usdLot('BRAV', 100, 100, 1000)])]
  const out = build(input({ positions }), { targetKrw: 150_000 * RATE })
  const [thisYear, nextYear, split] = (['this_year', 'next_year', 'split'] as const).map((k) => plan(out, k))
  assert.ok(split.taxKrw <= Math.min(thisYear.taxKrw, nextYear.taxKrw) + 1)
  assert.ok(split.taxKrw < Math.min(thisYear.taxKrw, nextYear.taxKrw) - 1, 'two years of brackets and deductions cost less')
  assert.equal(split.unmetKrw, 0)
  assert.equal(split.years.length, 2)
  assert.ok(split.years.every((y) => y.picks.length > 0))
  assert.equal(out.best, 'split')
})

test('a loss realized this year carries into next year by character, and next year is taxed with it', () => {
  // Needed by 2027-01-18, so next year's sales end on 01-13.
  // Gains already realized this year, in Korea and in the US at a high wage's rate, make the loss worth
  // realizing this year. Without them next year, which nets it against GAIN, is at least as good.
  // GAIN turns long-term on 2027-01-03: held this year, long-term next year.
  const loss = position('LOSS', [usdLot('LOSS', 10, 8000, 1000, '2026-02-01')])
  const gain = position('GAIN', [usdLot('GAIN', 1000, 100, 1000, '2026-01-02')])
  // Large enough that selling GAIN short-term this year costs more than waiting.
  const highWage = () => withUs(examplePolicy(), { wageBaseUsd: 800_000 })
  const options = { targetKrw: 400_000 * RATE, neededBy: '2027-01-18', policy: highWage() }
  const ytd = { ...input().ytd, krTaxableGainKrw: 80_000 * RATE, usShortUsd: 40_000, lotCount: 1 }
  const out = build(input({ positions: [loss, gain], ytd }), options)

  const thisYear = plan(build(input({ positions: [loss], ytd }), options), 'this_year')
  // 27,000 is left at the end of this year (y1.carry below); next year's deduction uses 3,000 more.
  assert.deepEqual(thisYear.lossCarried, { shortUsd: 24_000, longUsd: 0 })
  assert.equal(thisYear.lossCarriedInto, 2028)
  assert.ok(thisYear.unmetKrw > 0)

  const split = plan(out, 'split')
  assert.equal(out.best, 'split')
  assert.equal(split.unmetKrw, 0)
  const [y1, y2] = split.years
  assert.deepEqual(y1.picks.map((p) => p.positionId), ['LOSS'])
  assert.deepEqual(y1.carry, { shortUsd: 27_000, longUsd: 0 })
  assert.deepEqual([...new Set(y2.picks.map((p) => p.positionId))], ['GAIN'])
  assert.deepEqual(split.lossCarried, { shortUsd: 0, longUsd: 0 })

  // The same January sales, taxed with and without the carryover.
  const january = (carry: number) => {
    const policy = withUs(highWage(), {
      taxInputYear: 2027, ytdRealizedShortGainLossUsd: 0, ytdRealizedLongGainLossUsd: 0,
      shortTermCapitalLossCarryoverUsd: carry, longTermCapitalLossCarryoverUsd: 0, foreignTaxCreditCarryoverUsd: 0,
    })
    const run = (rows: typeof y2.picks) => estimateSaleSet({
      candidates: rows.map((p) => p.candidate), policy, scenario: 'US_AND_KR', year: 2027, usdKrwRate: RATE,
    }).totalUsd
    return (run(y2.picks) - run([])) * RATE
  }
  assert.ok(Math.abs(y2.taxKrw - january(27_000)) <= 1)
  assert.ok(y2.taxKrw < january(0) - 1)
})

test('a loss already realized this year reaches next year when nothing is sold this year', () => {
  const gain = position('GAIN', [usdLot('GAIN', 200, 100, 1000)])
  const ytd = { ...input().ytd, usShortUsd: -20_000, lotCount: 1 }
  const withLoss = plan(build(input({ positions: [gain], ytd }), { targetKrw: 50_000 * RATE }), 'next_year')
  const without = plan(build(input({ positions: [gain] }), { targetKrw: 50_000 * RATE }), 'next_year')
  assert.ok(withLoss.taxKrw < without.taxKrw - 1)
})

test("a carryover in the policy counts only in its own input year", () => {
  const gain = position('GAIN', [usdLot('GAIN', 100, 100, 1000)])
  const tax = (policy: TaxPolicy) =>
    plan(build(input({ positions: [gain] }), { policy, targetKrw: 20_000 * RATE }), 'this_year').taxKrw
  const plain = tax(examplePolicy())
  assert.ok(plain > 0)
  const carry = { shortTermCapitalLossCarryoverUsd: 50_000, longTermCapitalLossCarryoverUsd: 50_000 }
  assert.ok(tax(withUs(examplePolicy(), { ...carry, taxInputYear: 2026 })) < plain - 1)
  assert.ok(Math.abs(tax(withUs(examplePolicy(), { ...carry, taxInputYear: 2025 })) - plain) <= 1)
})

test('a forced fund counts toward the need, marks the plan incomplete, and the picks raise the rest', () => {
  const stock = position('111111', [krwLot('111111', 1000, 5000, 10_000)])
  const etf = heldBack('222222', 'fund_or_unknown', 1_000_000)
  const managed = heldBack('333333', 'managed', 1_000_000)
  const out = build(input({ positions: [stock], heldBack: [etf, managed] }), {
    targetKrw: 3_000_000, sellFirst: new Set(['222222', '333333']),
  })
  assert.equal(out.needKrw, 3_000_000)
  for (const p of out.plans) {
    assert.equal(p.incomplete, true)
    const forcedYear = p.kind === 'next_year' ? p.years[p.years.length - 1] : p.years[0]
    assert.deepEqual(forcedYear.forced.map((h) => h.id), ['222222'])
    assert.equal(p.years.flatMap((y) => y.forced).length, 1)
    assert.equal(p.years.reduce((n, y) => n + y.proceedsKrw, 0), 2_000_000)
    assert.equal(p.unmetKrw, 0)
  }
  const plain = build(input({ positions: [stock], heldBack: [etf] }), { targetKrw: 3_000_000 })
  assert.ok(plain.plans.every((p) => !p.incomplete && p.years.every((y) => !y.forced.length)))
})

test('with no stored rate the tax cannot be had in won, and the plan says so', () => {
  const stock = position('111111', [{ ...krwLot('111111', 1000, 5000, 10_000), acquisition_cost_usd: 3000 }])
  const out = build(input({ positions: [stock], usdKrwRate: 0, fxAsOf: null, caveats: ['no_fx_rate'] }), { targetKrw: 2_000_000 })
  for (const p of out.plans) {
    assert.equal(p.incomplete, true)
    assert.ok(Number.isFinite(p.taxKrw))
    assert.ok(p.years.every((y) => Number.isFinite(y.netGainUsd) && Number.isFinite(y.carry.shortUsd)))
  }
})

test('builds the plans for 500 one-share lots in one fifo queue in under 3 seconds', () => {
  const lots = Array.from({ length: 500 }, (_, i) => {
    const month = String((i % 12) + 1).padStart(2, '0')
    return usdLot('MANY', 1, 100 + (i % 7) * 50, 300, `${1985 + Math.floor(i / 12)}-${month}-02`)
  })
  const started = performance.now()
  const out = build(input({ positions: [position('MANY', lots)] }), { targetKrw: 300 * 400 * RATE })
  const elapsed = performance.now() - started
  assert.ok(elapsed < 3000, `took ${Math.round(elapsed)} ms`)
  assert.equal(plan(out, 'split').unmetKrw, 0)
})

// About 1.3 s alone; the limit is generous because the full suite runs test files in parallel.
test('builds the plans for 30 positions of 40 lots each, half of their value needed, in under 15 seconds', () => {
  let seed = 7
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  const positions = Array.from({ length: 30 }, (_, p) =>
    position(`P${p}`, Array.from({ length: 40 }, (_, i) =>
      usdLot(`P${p}`, 3, 50 + random() * 100, 100, new Date(Date.UTC(2021, Math.floor(i * 70 / 40), 5)).toISOString().slice(0, 10))))
  )
  const started = performance.now()
  const out = build(input({ positions }), { targetKrw: 30 * 40 * 3 * 100 * RATE * 0.5 })
  const elapsed = performance.now() - started
  assert.ok(elapsed < 15_000, `took ${Math.round(elapsed)} ms`)
  assert.ok(out.plans.every((p) => p.unmetKrw === 0))
})

test('housing-subscription savings and the household transit pool count only when asked', () => {
  const cash = [
    cashAccount('bank', 1_000_000),
    cashAccount('housing', 2_000_000, false, { kind: 'housing-subscription', offByDefault: 'housing_subscription' }),
    cashAccount('transit', 4_000_000, false, { currency: 'USD', derived: true, offByDefault: 'household_transit' }),
  ]
  assert.equal(build(input({ cash }), { targetKrw: 10_000_000 }).countedCashKrw, 1_000_000)
  assert.equal(build(input({ cash }), { targetKrw: 10_000_000, includedCash: new Set(['housing']) }).countedCashKrw, 3_000_000)
  const both = build(input({ cash }), { targetKrw: 10_000_000, includedCash: new Set(['housing', 'transit']), excludedCash: new Set(['bank']) })
  assert.equal(both.countedCashKrw, 6_000_000)
})

test('every plan measures the loss carried at the same year-end', () => {
  // A loss already realized this year, and a sale at no gain.
  const flat = position('FLAT', [usdLot('FLAT', 100, 1000, 1000)])
  const ytd = { ...input().ytd, usShortUsd: -10_000, lotCount: 1 }
  const out = build(input({ positions: [flat], ytd }), { targetKrw: 10_000 * RATE })
  for (const p of out.plans) {
    assert.deepEqual(p.lossCarried, { shortUsd: 4000, longUsd: 0 }, p.kind)
    assert.equal(p.lossCarriedInto, 2028, p.kind)
  }
  const only = build(input({ positions: [flat], ytd }), { targetKrw: 10_000 * RATE, neededBy: '2026-12-30' })
  assert.deepEqual(only.plans[0].lossCarried, { shortUsd: 7000, longUsd: 0 })
  assert.equal(only.plans[0].lossCarriedInto, 2027)
})

test('on a tie in tax the split gives way to the single year, whatever its net gain', () => {
  // NOW turns long-term on 2027-01-21: sellable now, held near the January sale.
  // LATER turns long-term on 2026-12-21: held now, sellable in January. Both are losses, so no plan
  // pays tax, and the split realizes both losses.
  const now = position('NOW', [usdLot('NOW', 10, 200, 100, '2026-01-20')])
  const later = position('LATER', [usdLot('LATER', 10, 200, 100, '2025-12-20')])
  const flat = position('FLAT', [usdLot('FLAT', 100, 100, 100)])
  const out = build(input({ positions: [now, later, flat] }), { targetKrw: 2000 * RATE })
  const [thisYear, nextYear, split] = (['this_year', 'next_year', 'split'] as const).map((k) => plan(out, k))
  assert.ok(Math.abs(thisYear.taxKrw - nextYear.taxKrw) <= 1)
  assert.ok(Math.abs(split.taxKrw - thisYear.taxKrw) <= 1)
  assert.notEqual(out.best, 'split')
  assert.equal(split.years.length, 1)
})

test('a holding put first is washed by a recent buy unless it is known to be at a gain', () => {
  const stock = position('111111', [krwLot('111111', 1000, 5000, 10_000)])
  const etf = heldBack('222222', 'fund_or_unknown', 1_000_000)
  // Within 30 days of this year's last sale date, 12-30.
  const recentBuys = [{ ticker: '222222', date: '2026-12-05' }]
  const out = build(input({ positions: [stock], heldBack: [etf], recentBuys }), { targetKrw: 3_000_000, sellFirst: new Set(['222222']) })
  const thisYear = plan(out, 'this_year')
  assert.deepEqual(thisYear.years[0].forced, [])
  assert.deepEqual(thisYear.blocked, [{ positionId: '222222', reason: 'wash_sale', date: '2026-12-05', quantity: 10 }])
  assert.equal(thisYear.years[0].proceedsKrw, 3_000_000)
  // Next year's last sale date is more than 30 days after the buy.
  assert.deepEqual(plan(out, 'next_year').years[0].forced.map((h) => h.id), ['222222'])

  const atGain = build(input({ positions: [stock], heldBack: [{ ...etf, atGain: true }], recentBuys }), {
    targetKrw: 3_000_000, sellFirst: new Set(['222222']),
  })
  assert.deepEqual(plan(atGain, 'this_year').years[0].forced.map((h) => h.id), ['222222'])
  assert.deepEqual(plan(atGain, 'this_year').blocked, [])
})

test('no plan reports a holding as held back for long-term status', () => {
  const stock = position('444444', [
    krwLot('444444', 6, 5000, 10_000),
    krwLot('444444', 3, 5000, 10_000, '2026-01-04'),
    krwLot('444444', 1, 5000, 10_000, '2026-01-20'),
  ])
  // Two large gains make splitting the cheapest plan, so it is built from two years.
  const big = [position('ALFA', [usdLot('ALFA', 100, 100, 1000)]), position('BRAV', [usdLot('BRAV', 100, 100, 1000)])]
  const data = input({ positions: [stock, ...big] })
  const out = build(data, { targetKrw: 150_000 * RATE, neededBy: '2027-01-18' })
  assert.equal(out.best, 'split')
  for (const p of out.plans) assert.deepEqual(blockedToShow(p, data), [])
})

test('only the first year of a split waits for a lot to turn long-term', () => {
  // The newer lot turns long-term on 01-06, inside next year's sales and just after this year's.
  const soon = () => position('SOON', [usdLot('SOON', 100, 800, 1000, '2026-01-05')])
  const other = () => position('OTHR', [usdLot('OTHR', 100, 100, 1000)])
  const out = build(input({ positions: [soon(), other()] }), { targetKrw: 150_000 * RATE })
  const thisYear = plan(out, 'this_year')
  assert.deepEqual(picks(thisYear).map((p) => p.positionId).sort(), ['OTHR', 'SOON'])
  assert.equal(picks(thisYear).find((p) => p.positionId === 'SOON')!.longTermOn, '2027-01-06')
  const split = plan(out, 'split')
  assert.equal(split.years.length, 2)
  assert.deepEqual(split.years[0].picks.map((p) => p.positionId), ['OTHR'])
})

const withWages = () => withUs(examplePolicy(), { wageBaseUsd: 200_000, wageBaseYear: 2026, annualIncomeGrowthPct: 0 })

test('the losses-first plan sells every reachable loss this year and leaves every gain to next year', () => {
  const positions = [
    position('LOSS', [usdLot('LOSS', 100, 100, 50)]),
    position('GAIN', [usdLot('GAIN', 100, 100, 1000)]),
  ]
  // More than the holdings are worth: every plan sells all of both.
  const out = build(input({ positions }), { targetKrw: 1_000_000 * RATE, policy: withWages() })
  assert.deepEqual(out.plans.map((p) => p.kind), ['this_year', 'next_year', 'split', 'losses_first'])
  const losses = plan(out, 'losses_first')
  const [y1, y2] = losses.years
  assert.deepEqual([y1.year, y2.year], [2026, 2027])
  assert.deepEqual([...new Set(y1.picks.map((p) => p.positionId))], ['LOSS'])
  assert.deepEqual([...new Set(y2.picks.map((p) => p.positionId))], ['GAIN'])
  assert.ok(y1.taxKrw <= 0)
  // 5,000 lost this year: 3,000 deducted from wages, 2,000 carried in long-term and used by GAIN.
  assert.deepEqual(y1.carry, { shortUsd: 0, longUsd: 2_000 })
  assert.ok(losses.deductionSavingKrw > 0, 'a net loss this year is deducted from ordinary income')
  // Selling both in one year nets the loss against the gain, and no deduction is left.
  assert.ok(Math.abs(plan(out, 'this_year').deductionSavingKrw) < 1)
})

test('the losses-first plan reaches only the losses the lot method can sell without a gain', () => {
  const lots = () => [usdLot('MIX', 10, 100, 1000, '2020-01-02'), usdLot('MIX', 10, 5000, 1000, '2021-01-04')]
  const fifo = position('MIX', lots())
  // In a fifo account the loss lot sits behind a gain: there is no loss to sell first, so no such plan.
  const fifoOut = build(input({ positions: [fifo] }), { targetKrw: 100_000 * RATE })
  assert.ok(!fifoOut.plans.some((p) => p.kind === 'losses_first'))

  const specific = { ...position('MIX', lots()), rule: { ...fifo.rule, lotMethod: 'specific' as const } }
  const out = build(input({ positions: [specific] }), { targetKrw: 100_000 * RATE })
  const losses = plan(out, 'losses_first')
  assert.deepEqual(losses.years[0].picks.map((p) => p.lotId), [specific.lots[1].id])
  assert.deepEqual(losses.years[1].picks.map((p) => p.lotId), [specific.lots[0].id])
})

test('moving a holding to the other year changes the tax by what the other year would charge for it', () => {
  const positions = [position('GAIN', [usdLot('GAIN', 100, 100, 1000)])]
  const out = build(input({ positions }), { targetKrw: 1_000_000 * RATE })
  const thisYear = plan(out, 'this_year')
  const nextYear = plan(out, 'next_year')
  assert.deepEqual(thisYear.moves.map((m) => [m.positionId, m.fromYear, m.toYear, m.blocked]), [['GAIN', 2026, 2027, null]])
  const move = thisYear.moves[0]
  assert.ok(move.blocked === null)
  assert.ok(Math.abs(move.taxKrw - (nextYear.taxKrw - thisYear.taxKrw)) <= 1)
  const back = nextYear.moves[0]
  assert.ok(back.blocked === null)
  assert.ok(Math.abs(back.taxKrw - (thisYear.taxKrw - nextYear.taxKrw)) <= 1)
})

test('a move into a year where a recent buy washes the loss is not offered', () => {
  const positions = [position('LOSS', [usdLot('LOSS', 100, 100, 50)])]
  const out = build(input({ positions, recentBuys: [{ ticker: 'LOSS', date: '2026-12-01' }] }), { targetKrw: 1_000_000 * RATE })
  const nextYear = plan(out, 'next_year')
  assert.deepEqual(nextYear.years[0].picks.map((p) => p.positionId), ['LOSS'])
  assert.deepEqual(nextYear.moves.map((m) => [m.toYear, m.blocked]), [[2026, 'wash_sale']])
})

test('with only this year offered there is nothing to move to', () => {
  const positions = [position('GAIN', [usdLot('GAIN', 100, 100, 1000)])]
  const out = build(input({ positions }), { targetKrw: 1_000_000 * RATE, neededBy: '2026-12-30' })
  assert.deepEqual(out.plans.map((p) => p.moves), [[]])
})

/** Korea credits the US tax on US-market gains; the year's US tax caps it (lib/tax-planning.ts). */
const withSourceCredit = (policy: TaxPolicy): TaxPolicy => {
  const copy = structuredClone(policy)
  Object.assign(copy.jurisdictions.find((j) => j.code === 'KR')!.manualAssumptions, { foreignTaxCreditMode: 'estimated-us-source' })
  return copy
}

test('the breakdown shows Korea’s credit shrinking when a Korean gain leaves this year, and the row says why it stays', () => {
  // US-stock gains this year, partly offset in the US by Korean-stock losses: the year's whole US tax
  // is below the US tax on the US-stock gains, so it caps Korea's credit.
  const ytd = { ...input().ytd, krTaxableGainKrw: 60_000 * RATE, usLongUsd: 20_000, usSourceLongUsd: 60_000, lotCount: 2 }
  const gain = position('KRGAIN', [krwLot('KRGAIN', 100, 100_000, 380_000, '2020-01-02')])
  const out = build(input({ positions: [gain], ytd }), { targetKrw: 100 * 380_000, policy: withSourceCredit(withWages()) })
  const thisYear = plan(out, 'this_year')
  const [y1] = thisYear.years
  assert.deepEqual(y1.picks.map((p) => p.positionId), ['KRGAIN'])
  // Selling it raises this year's US tax, and with it the cap on Korea's credit.
  assert.ok(y1.breakdown.with.krCreditForUsTaxKrw > y1.breakdown.without.krCreditForUsTaxKrw + 1)
  assert.ok(Math.abs(y1.breakdown.with.totalKrw - y1.breakdown.without.totalKrw - y1.taxKrw) <= 1)
  assert.equal(y1.breakdown.without.krTaxKrw, y1.breakdown.with.krTaxKrw, 'a Korea-listed stock is not in Korea’s foreign-stock tax')

  // Moving it to next year lowers this year's credit by more than half of what the plan's tax rises.
  const [move] = thisYear.moves
  assert.ok(move.blocked === null)
  assert.ok(move.taxKrw > 1)
  assert.ok(-move.parts.krCreditForUsTaxKrw >= move.taxKrw / 2)
  const [year] = saleYears(thisYear, input({ positions: [gain], ytd }))
  const reason = rowReason(thisYear, year.rows[0], 2026, new Set())
  assert.equal(reason.kind, 'keeps_credit')
})

test('row reasons: a loss, the same tax either year, and a holding put first', () => {
  const positions = [position('LOSS', [usdLot('LOSS', 100, 100, 50)])]
  const single = build(input({ positions }), { targetKrw: 1_000_000 * RATE, neededBy: '2026-12-30' })
  const only = plan(single, 'this_year')
  const rows = saleYears(only, input({ positions }))[0].rows
  assert.equal(rowReason(only, rows[0], 2026, new Set()).kind, 'loss')
  assert.equal(rowReason(only, rows[0], 2026, new Set(['LOSS'])).kind, 'put_first')

  // With no wages and no other sales, a loss sold in either year leaves no tax either way.
  const both = build(input({ positions }), { targetKrw: 1_000_000 * RATE })
  const thisYear = plan(both, 'this_year')
  const reason = rowReason(thisYear, saleYears(thisYear, input({ positions }))[0].rows[0], 2026, new Set())
  assert.deepEqual(reason, { kind: 'same_either_year', year: 2027 })
})

test('orders are grouped by the first day they can be placed, the earliest first', () => {
  // GAIN turns long-term on 2027-03-02, inside next year's window: it waits for that day.
  const positions = [
    position('LATE', [usdLot('LATE', 10, 100, 1000, '2026-03-01')]),
    position('NOW', [usdLot('NOW', 10, 100, 1000, '2020-01-02')]),
  ]
  const out = build(input({ positions }), { targetKrw: 1_000_000 * RATE, neededBy: '2027-06-30' })
  const next = plan(out, 'next_year')
  const [year] = saleYears(next, input({ positions }))
  assert.deepEqual(orderGroups(year).map((g) => [g.from, g.waits, g.rows.map((r) => r.positionId)]), [
    [year.windowStart, false, ['NOW']],
    ['2027-03-02', true, ['LATE']],
  ])
  assert.equal(year.rows.find((r) => r.positionId === 'LATE')!.waitsFor, 'long_term')
})

test('moving a loss to next year changes the tax only when this year stops being a net-loss year', () => {
  // Korean-stock losses this year (a 10,000- and a 5,000-dollar loss), one large long-term gain next year.
  const positions = [
    position('LOSSA', [krwLot('LOSSA', 100, 300_000, 160_000, '2021-01-02')]),
    position('LOSSB', [krwLot('LOSSB', 100, 200_000, 130_000, '2021-01-02')]),
    position('BIG', [krwLot('BIG', 1000, 50_000, 300_000, '2020-01-02')]),
  ]
  const run = (ytd: Partial<CashRaiseInput['ytd']>) => {
    const cashRaiseInput = input({ positions, ytd: { ...input().ytd, ...ytd, lotCount: 1 } })
    const lossesFirst = plan(build(cashRaiseInput, { targetKrw: 400_000_000, neededBy: '2027-06-30', policy: withWages() }), 'losses_first')
    assert.deepEqual(lossesFirst.years.map((y) => [y.year, y.picks.map((p) => p.positionId).sort()]), [[2026, ['LOSSA', 'LOSSB']], [2027, ['BIG']]])
    const [year] = saleYears(lossesFirst, cashRaiseInput)
    const of = (id: string) => {
      const move = lossesFirst.moves.find((m) => m.positionId === id && m.fromYear === 2026)!
      assert.ok(move.blocked === null)
      return { move, reason: rowReason(lossesFirst, year.rows.find((r) => r.positionId === id)!, 2026, new Set()) }
    }
    return of
  }

  // 5,000 dollars of long-term gains to date: the losses leave this year at a net loss of 10,000.
  const netLoss = run({ usLongUsd: 5_000, usSourceLongUsd: 5_000 })
  // Without LOSSB the year is still a net loss: its loss reaches next year as carryover either way.
  const b = netLoss('LOSSB')
  assert.ok(Math.abs(b.move.taxKrw) < 1 && Math.abs(b.move.deductionSavingKrw) < 1)
  assert.deepEqual(b.reason, { kind: 'same_either_year', year: 2027 })
  // Without LOSSA this year nets to zero: next year's gain takes the whole loss, the year's ordinary
  // income deduction is lost, and the tax change and the deduction saving move in opposite ways.
  const a = netLoss('LOSSA')
  assert.ok(a.move.taxKrw < -1 && a.move.deductionSavingKrw < -1)
  assert.equal(a.reason.kind, 'cheaper_other')

  // 40,000 dollars of short-term gains to date: each loss offsets gains taxed at ordinary rates, so
  // moving it next to a long-term gain raises the plan's tax, with no deduction in either case.
  const netGain = run({ usShortUsd: 40_000, usSourceShortUsd: 40_000 })
  for (const id of ['LOSSA', 'LOSSB']) {
    const { move, reason } = netGain(id)
    assert.ok(move.taxKrw > 1 && Math.abs(move.deductionSavingKrw) < 1, id)
    assert.equal(reason.kind, 'loss_offsets', id)
  }
})

/** A loss that turns long-term on 2026-12-16, after the window opens, with gains of both terms to date. */
const lossWait = (ytd: Partial<CashRaiseInput['ytd']>, policy = withWages()) => {
  const positions = [position('DOWN', [usdLot('DOWN', 300, 150, 100, '2025-12-15')])]
  const out = build(input({ positions, ytd: { ...input().ytd, ...ytd, lotCount: 2 } }), { targetKrw: 300 * 100 * RATE, policy })
  const [pick] = picks(plan(out, 'this_year'))
  return [pick.earliest, pick.candidate.holdingBucket, pick.waitsFor ?? null]
}

test('a loss does not wait for the long term where the short-term sale costs no more', () => {
  // No net short-term gain: both terms cost the same. With gains of both terms, short is cheaper.
  for (const ytd of [{ usLongUsd: 45_000 }, { usShortUsd: 40_000, usLongUsd: 45_000 }]) {
    assert.deepEqual(lossWait(ytd), ['2026-12-06', 'short', null])
  }
})

test('a loss waits for the long term where Korea’s credit for US tax makes waiting cheaper', () => {
  const ytd = { krTaxableGainKrw: 60_000 * RATE, usShortUsd: 40_000, usLongUsd: 20_000, usSourceShortUsd: 10_000, usSourceLongUsd: 20_000 }
  assert.deepEqual(lossWait(ytd, withSourceCredit(withUs(examplePolicy(), { wageBaseUsd: 100_000, wageBaseYear: 2026, annualIncomeGrowthPct: 0 }))), ['2026-12-16', 'long', 'long_term'])
})
