import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { isCollectible } from '../lib/collectibles'
import { deriveYtdRealized, withDerivedYtd, type RealizedLotRow } from '../lib/rebalance/ytd-realized'
import { compactSaleSet, repriceForSaleDate, summarizeTaxCandidates, type TaxPlanningLot } from '../lib/tax-planning'
import type { TaxPolicy } from '../lib/tax-policy'
import { estimateUsCapitalGainTax, netUsCapitalGains } from '../lib/us-tax-engine'

// Invented tickers and amounts throughout; the repository is public. 2026 MFJ schedule: standard
// deduction 32,200, 12% up to 100,800 of taxable income, then 22%; the 15% rate starts at 98,900;
// the 20% rate above 613,700.
const base = { year: 2026, filingStatus: 'MFJ', stateCode: 'NONE', fallbackStateRatePct: 0, niitRatePct: 0, shortGainUsd: 0 }
const close = (actual: number, expected: number) => assert.ok(Math.abs(actual - expected) < 0.005, `${actual} != ${expected}`)

test('a collectible gain is taxed at the ordinary rates it falls in, and the rest of the long-term gain sits above it', () => {
  // Taxable income before gains 100,000: 800 of the collectible gain at 12%, 9,200 at 22%.
  const estimate = estimateUsCapitalGainTax({ ...base, ordinaryIncomeUsd: 132_200, longGainUsd: 20_000, collectibleLongGainUsd: 10_000 })
  // The other 10,000 starts at 110,000, past the 0% ceiling, so it is taxed at 15%.
  close(estimate.federalLongTermTaxUsd, 800 * 0.12 + 9_200 * 0.22 + 10_000 * 0.15)
})

test('a collectible gain is capped at 28%, where a stock gain stops at 20%', () => {
  const estimate = estimateUsCapitalGainTax({ ...base, ordinaryIncomeUsd: 1_032_200, longGainUsd: 20_000, collectibleLongGainUsd: 10_000 })
  close(estimate.federalLongTermTaxUsd, 10_000 * 0.28 + 10_000 * 0.2)
})

test('the cap applies per bracket: a gain that crosses into a 32% bracket pays 28% only on that part', () => {
  // Taxable income before gains 400,000: 3,550 left in the 24% bracket, then 32% capped to 28%.
  const estimate = estimateUsCapitalGainTax({ ...base, ordinaryIncomeUsd: 432_200, longGainUsd: 10_000, collectibleLongGainUsd: 10_000 })
  close(estimate.federalLongTermTaxUsd, 3_550 * 0.24 + 6_450 * 0.28)
})

test('with no collectible gain the estimate is what it was', () => {
  const plain = estimateUsCapitalGainTax({ ...base, ordinaryIncomeUsd: 132_200, longGainUsd: 20_000 })
  const zero = estimateUsCapitalGainTax({ ...base, ordinaryIncomeUsd: 132_200, longGainUsd: 20_000, collectibleLongGainUsd: 0, ytdCollectibleLongGainUsd: 0 })
  assert.deepEqual(zero, plain)
})

test('a collectible gain is still long-term gain for the NIIT and the state', () => {
  const withState = { ...base, stateCode: 'CA', fallbackStateRatePct: 9.3, niitRatePct: 3.8 }
  const plain = estimateUsCapitalGainTax({ ...withState, ordinaryIncomeUsd: 300_000, longGainUsd: 20_000 })
  const split = estimateUsCapitalGainTax({ ...withState, ordinaryIncomeUsd: 300_000, longGainUsd: 20_000, collectibleLongGainUsd: 20_000 })
  assert.equal(split.niitTaxUsd, plain.niitTaxUsd)
  assert.equal(split.stateTaxUsd, plain.stateTaxUsd)
  assert.ok(split.federalLongTermTaxUsd > plain.federalLongTermTaxUsd)
})

test('a gain realized earlier in the year is taxed with the planned one', () => {
  const together = estimateUsCapitalGainTax({ ...base, ordinaryIncomeUsd: 1_032_200, longGainUsd: 4_000, collectibleLongGainUsd: 4_000, ytdLongGainUsd: 6_000, ytdCollectibleLongGainUsd: 6_000 })
  close(together.federalLongTermTaxUsd, 10_000 * 0.28)
})

test('a long-term loss carryover and a net short-term loss reduce the collectible gain first', () => {
  const carry = netUsCapitalGains({ shortGainUsd: 0, longGainUsd: 15_000, collectibleLongGainUsd: 10_000, longLossCarryoverUsd: 4_000 })
  assert.equal(carry.taxableLongGainUsd, 11_000)
  assert.equal(carry.taxableCollectibleGainUsd, 6_000)

  const shortLoss = netUsCapitalGains({ shortGainUsd: -3_000, longGainUsd: 15_000, collectibleLongGainUsd: 10_000 })
  assert.equal(shortLoss.taxableLongGainUsd, 12_000)
  assert.equal(shortLoss.taxableCollectibleGainUsd, 7_000)
})

test('the collectible part never exceeds the long-term gain that is taxed', () => {
  // A stock loss in the long-term group leaves 4,000 of long-term gain to tax.
  const net = netUsCapitalGains({ shortGainUsd: 0, longGainUsd: 4_000, collectibleLongGainUsd: 10_000 })
  assert.equal(net.taxableLongGainUsd, 4_000)
  assert.equal(net.taxableCollectibleGainUsd, 4_000)
  // A collectible loss is not a collectible gain.
  assert.equal(netUsCapitalGains({ shortGainUsd: 0, longGainUsd: 2_000, collectibleLongGainUsd: -5_000 }).taxableCollectibleGainUsd, 0)
})

test('without the progressive schedule the collectible rate is the lower of 28% and the short-term rate', () => {
  const fallback = { ...base, filingStatus: 'SINGLE', ordinaryIncomeUsd: 100_000, longGainUsd: 10_000, collectibleLongGainUsd: 10_000 }
  close(estimateUsCapitalGainTax({ ...fallback, fallbackFederalShortRatePct: 24 }).federalLongTermTaxUsd, 2_400)
  close(estimateUsCapitalGainTax({ ...fallback, fallbackFederalShortRatePct: 35 }).federalLongTermTaxUsd, 2_800)
})

test('which securities are collectibles', () => {
  assert.equal(isCollectible({ ticker: 'IAU', currency: 'USD' }), true)
  assert.equal(isCollectible({ ticker: 'sgol', currency: 'USD' }), true)
  assert.equal(isCollectible({ ticker: 'XYZ', currency: 'USD', asset_class: 'gold' }), true)
  // A gold-miner fund is a stock, and so is a fund of the same ticker listed in won.
  assert.equal(isCollectible({ ticker: 'GDX', currency: 'USD' }), false)
  assert.equal(isCollectible({ ticker: 'IAU', currency: 'KRW' }), false)
  assert.equal(isCollectible({ ticker: 'AAA', currency: 'USD', asset_class: 'security' }), false)
})

function realized(over: Partial<RealizedLotRow> = {}): RealizedLotRow {
  return {
    market: 'US', sold_date: '2026-03-10', tax_term: 'long', realized_gl_krw: 1_400_000, native_realized_gl: 1000, currency: 'USD',
    account_wrapper: 'taxable', superseded_by: null, ticker: 'AAA', asset_class: 'security', ...over,
  }
}

test('year-to-date: long-term gold and gold-fund gains are counted as collectibles, inside the long-term total', () => {
  const out = deriveYtdRealized(
    [
      realized({ native_realized_gl: 100 }),
      realized({ ticker: 'IAU', native_realized_gl: 200 }),
      realized({ market: 'KR', currency: 'KRW', ticker: 'GOLD-SPOT', asset_class: 'gold', realized_gl_krw: 2_800_000, native_realized_gl: 2_800_000 }),
      // Short-term gold is ordinary income, not a 28% gain.
      realized({ ticker: 'IAU', tax_term: 'short', native_realized_gl: 50 }),
      realized({ ticker: 'GDX', native_realized_gl: 70 }),
    ],
    2026,
    1400
  )
  assert.equal(out.usLongUsd, 100 + 200 + 2000 + 70)
  assert.equal(out.usCollectibleLongUsd, 200 + 2000)
  assert.equal(out.usShortUsd, 50)
})

test('year-to-date collectible figure reaches the policy', () => {
  const policy = { version: 1, activeScenario: 'US_AND_KR', baseCurrency: 'KRW', jurisdictions: [], manualAdjustments: [] } as unknown as TaxPolicy
  const out = withDerivedYtd(policy, {
    year: 2026, krTaxableGainKrw: 0, usShortUsd: 0, usLongUsd: 5, usSourceShortUsd: 0, usSourceLongUsd: 0, usCollectibleLongUsd: 4, lotCount: 1,
  })
  assert.equal(out.jurisdictions.find((j) => j.code === 'US')!.manualAssumptions.ytdRealizedCollectibleLongGainLossUsd, 4)
})

const examplePolicy = (): TaxPolicy =>
  JSON.parse(readFileSync(path.join(import.meta.dirname, '..', 'data', 'tax-policy.example.json'), 'utf8')) as TaxPolicy

function lot(id: number, ticker: string): TaxPlanningLot {
  return {
    id, market: 'US', currency: 'USD', brokerage: 'Invented Broker', account: 'T-1', ticker, name: 'Sample', acquired_date: '2023-02-01',
    open_quantity: 10, native_cost_basis: 1_000, native_market_value: 21_000, native_unrealized_gl: null, cost_basis_krw: 1_400_000, holding_days: null, tax_term: null,
  }
}

function usFederalLongKrw(ticker: string) {
  const candidates = repriceForSaleDate([lot(1, ticker)], { saleDate: '2026-12-06', usdKrwRate: 1400 })
  const policy = examplePolicy()
  return summarizeTaxCandidates({ candidates, policy, scenario: 'US_AND_KR', year: 2026 }).usFederalLongTermTaxKrw
}

test('a planned sale of a gold fund is taxed at the collectible rate, a stock of the same gain is not', () => {
  assert.ok(usFederalLongKrw('IAU') > usFederalLongKrw('AAA'))
})

test('a compacted sale set keeps gold funds apart from stocks', () => {
  const rows = repriceForSaleDate([lot(1, 'IAU'), lot(2, 'AAA')], { saleDate: '2026-12-06', usdKrwRate: 1400 })
  assert.equal(compactSaleSet(rows).length, 2)
})
