import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import type { CashRaiseInput, SellablePosition } from '../lib/adapters/cash-raise-input'
import { sellingCostPct } from '../lib/cash-raise/costs'
import { buildCashRaisePlans, type CashRaisePlan } from '../lib/cash-raise/plan'
import type { TaxPlanningLot } from '../lib/tax-planning'
import type { TaxPolicy } from '../lib/tax-policy'

// Invented tickers, accounts and amounts throughout; the repository is public.

const RATE = 1400

const policy = (kr: Record<string, number> = {}, us: Record<string, number> = {}): TaxPolicy => {
  const out = JSON.parse(readFileSync(path.join(import.meta.dirname, '..', 'data', 'tax-policy.example.json'), 'utf8')) as TaxPolicy
  Object.assign(out.jurisdictions.find((j) => j.code === 'KR')!.manualAssumptions, kr)
  Object.assign(out.jurisdictions.find((j) => j.code === 'US')!.manualAssumptions, us)
  return out
}

const lot = (ticker: string, usd: boolean, qty: number, cost: number, price: number): TaxPlanningLot => ({
  id: usd ? 1 : 2, market: usd ? 'US' : 'KR', currency: usd ? 'USD' : 'KRW', brokerage: 'Invented Broker', account: 'T-1', ticker, name: ticker,
  acquired_date: '2020-01-02', open_quantity: qty, native_cost_basis: qty * cost, native_market_value: qty * price,
  native_unrealized_gl: qty * (price - cost), cost_basis_krw: qty * cost * (usd ? RATE : 1), holding_days: null, tax_term: null,
})
const position = (l: TaxPlanningLot): SellablePosition => ({
  id: l.ticker, brokerage: 'Invented Broker', account: 'T-1', accountLabel: 'Sample', ticker: l.ticker, name: l.ticker,
  market: l.market as 'US' | 'KR', currency: l.currency, quantity: l.open_quantity, valueKrw: null, lots: [l],
  rule: { lotMethod: 'fifo', fractional: false, managedBy: null, excludedCash: false },
})

const plans = (l: TaxPlanningLot, p: TaxPolicy, targetKrw: number) => {
  const input: CashRaiseInput = {
    asOf: '2026-12-06', usdKrwRate: RATE, fxAsOf: '2026-12-05', priceAsOf: '2026-12-05',
    positions: [position(l)], heldBack: [], cash: [], recentBuys: [],
    ytd: { year: 2026, krTaxableGainKrw: 0, usShortUsd: 0, usLongUsd: 0, usSourceShortUsd: 0, usSourceLongUsd: 0, lotCount: 0 },
    staleAccounts: [], caveats: [], cashOmissions: [], outOfScope: [],
  }
  const result = buildCashRaisePlans({
    input, policy: p, targetKrw, keepBackKrw: 0, neededBy: '2026-12-30',
    excluded: new Set(), sellFirst: new Set(), excludedCash: new Set(), includedCash: new Set(),
  })
  return result.plans.find((x) => x.kind === 'this_year') as CashRaisePlan
}
const close = (actual: number, expected: number) => assert.ok(Math.abs(actual - expected) < 0.5, `${actual} != ${expected}`)

test('a Korea-listed sale pays the securities transaction tax and the commission; a US sale only its commission', () => {
  const kr = { market: 'KR', currency: 'KRW' }
  const us = { market: 'US', currency: 'USD' }
  // 2026 rate: 0.20% (KOSPI 0.05% plus the 0.15% rural development tax; KOSDAQ 0.20%), and a 0.015% commission.
  close(sellingCostPct(kr, policy()), 0.215)
  close(sellingCostPct(us, policy()), 0)
  close(sellingCostPct(kr, policy({ securitiesTransactionTaxPct: 0.15, brokerCommissionPct: 0.1 })), 0.25)
  close(sellingCostPct(us, policy({}, { brokerCommissionPct: 0.25 })), 0.25)
})

test('a plan reports its selling costs and leaves the tax change, the picks and the totals alone', () => {
  const l = lot('555111', false, 100, 50_000, 100_000)
  const priced = plans(l, policy(), 5_000_000)
  const free = plans(l, policy({ securitiesTransactionTaxPct: 0, brokerCommissionPct: 0 }), 5_000_000)
  close(priced.costsKrw, priced.years[0].proceedsKrw * 0.00215)
  assert.equal(free.costsKrw, 0)
  assert.equal(priced.taxKrw, free.taxKrw)
  assert.equal(priced.netGainKrw, free.netGainKrw)
  assert.equal(priced.unmetKrw, free.unmetKrw)
  assert.deepEqual(priced.years[0].picks.map((p) => p.quantity), free.years[0].picks.map((p) => p.quantity))
})

test('the tax effect is what the tax falls by when the costs come off the gain', () => {
  const l = lot('USAAA', true, 100, 100, 1000)
  const withCosts = plans(l, policy({}, { brokerCommissionPct: 0.5 }), 30_000 * RATE)
  const none = plans(l, policy(), 30_000 * RATE)
  const proceeds = withCosts.years[0].proceedsKrw
  close(withCosts.costsKrw, proceeds * 0.005)
  assert.equal(none.costsTaxEffectKrw, 0)
  assert.ok(withCosts.costsTaxEffectKrw > 0, 'a taxed gain is smaller by the costs')
  assert.ok(withCosts.costsTaxEffectKrw < withCosts.costsKrw, 'the tax saved is part of the cost')
  assert.equal(withCosts.taxKrw, none.taxKrw, 'the tax change itself does not include it')
})

test('a Korea-listed stock sale lowers only the US tax with its costs, as Korea charges no capital gains tax on it', () => {
  const sale = plans(lot('555111', false, 100, 50_000, 100_000), policy(), 5_000_000)
  assert.ok(sale.costsKrw > 0)
  assert.ok(sale.costsTaxEffectKrw >= 0 && sale.costsTaxEffectKrw < sale.costsKrw)
})
