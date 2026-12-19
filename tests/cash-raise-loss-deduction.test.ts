import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import type { CashRaiseInput, SellablePosition } from '../lib/adapters/cash-raise-input'
import { buildCashRaisePlans, type CashRaisePlan } from '../lib/cash-raise/plan'
import type { TaxPlanningLot } from '../lib/tax-planning'
import type { TaxPolicy } from '../lib/tax-policy'
import { lossDeductionSavingUsd } from '../lib/us-tax-engine'

// Invented tickers, accounts and amounts throughout; the repository is public.

const RATE = 1400
const WAGES = 200_000

const policy = (): TaxPolicy => {
  const out = JSON.parse(readFileSync(path.join(import.meta.dirname, '..', 'data', 'tax-policy.example.json'), 'utf8')) as TaxPolicy
  Object.assign(out.jurisdictions.find((j) => j.code === 'US')!.manualAssumptions, {
    wageBaseUsd: WAGES, wageBaseYear: 2026, annualIncomeGrowthPct: 0,
  })
  return out
}

const saving = (year: number, deductionUsd: number) =>
  lossDeductionSavingUsd({ year, filingStatus: 'MFJ', stateCode: 'CA', ordinaryIncomeUsd: WAGES, deductionUsd })

const usdPosition = (ticker: string, cost: number, price: number): SellablePosition => {
  const lot: TaxPlanningLot = {
    id: 1, market: 'US', currency: 'USD', brokerage: 'Invented Broker', account: 'T-1', ticker, name: ticker,
    acquired_date: '2020-01-02', open_quantity: 100, native_cost_basis: 100 * cost, native_market_value: 100 * price,
    native_unrealized_gl: 100 * (price - cost), cost_basis_krw: 100 * cost * RATE, holding_days: null, tax_term: null,
  }
  return {
    id: ticker, brokerage: 'Invented Broker', account: 'T-1', accountLabel: 'Sample', ticker, name: ticker,
    market: 'US', currency: 'USD', quantity: 100, valueKrw: null, lots: [lot],
    rule: { lotMethod: 'fifo', fractional: false, managedBy: null, excludedCash: false },
  }
}

const plans = (position: SellablePosition, extra: { ytdShortUsd?: number; neededBy?: string } = {}) => {
  const input: CashRaiseInput = {
    asOf: '2026-12-06', usdKrwRate: RATE, fxAsOf: '2026-12-05', priceAsOf: '2026-12-05',
    positions: [position], heldBack: [], cash: [], recentBuys: [],
    ytd: {
      year: 2026, krTaxableGainKrw: 0, usShortUsd: extra.ytdShortUsd ?? 0, usLongUsd: 0,
      usSourceShortUsd: 0, usSourceLongUsd: 0, lotCount: 0,
    },
    staleAccounts: [], caveats: [], cashOmissions: [], outOfScope: [],
  }
  const result = buildCashRaisePlans({
    input, policy: policy(), targetKrw: 1_000_000_000, keepBackKrw: 0, neededBy: extra.neededBy ?? '2027-03-01',
    excluded: new Set(), sellFirst: new Set(), excludedCash: new Set(), includedCash: new Set(),
  })
  return (kind: CashRaisePlan['kind']) => result.plans.find((p) => p.kind === kind)!
}

const close = (actual: number, expected: number) => assert.ok(Math.abs(actual - expected) < 0.5, `${actual} != ${expected}`)

test('a deduction saves the federal and California tax on the income it removes', () => {
  // 2027: taxable 166,800 is in the 22% bracket; California is at 9.3%.
  close(saving(2027, 3_000), 3_000 * 0.22 + 3_000 * 0.093)
  assert.equal(saving(2027, 0), 0)
})

test('a plan ending in a net loss shows what the deduction saves through the same year-end', () => {
  // A 10,000 dollar loss: 3,000 is deducted each year and the rest is carried on.
  const plan = plans(usdPosition('LOSS', 1000, 900))
  close(plan('this_year').deductionSavingKrw, (saving(2026, 3_000) + saving(2027, 3_000)) * RATE)
  close(plan('next_year').deductionSavingKrw, saving(2027, 3_000) * RATE)
  // The tax change still counts capital gains tax only.
  assert.equal(plan('this_year').taxKrw, 0)
})

test('with only this year offered, the saving is this year’s alone', () => {
  const plan = plans(usdPosition('LOSS', 1000, 900), { neededBy: '2026-12-30' })
  close(plan('this_year').deductionSavingKrw, saving(2026, 3_000) * RATE)
})

test('gains that absorb a realized loss give up the deduction it would have had', () => {
  // 5,000 already lost this year: 3,000 deducted now and 2,000 next year, unless the gain uses it up.
  const plan = plans(usdPosition('GAIN', 100, 1000), { ytdShortUsd: -5_000 })
  close(plan('this_year').deductionSavingKrw, -(saving(2026, 3_000) + saving(2027, 2_000)) * RATE)
})

test('a plan with no net loss has no deduction to show', () => {
  const plan = plans(usdPosition('GAIN', 100, 1000))
  assert.equal(plan('this_year').deductionSavingKrw, 0)
  assert.equal(plan('next_year').deductionSavingKrw, 0)
})
