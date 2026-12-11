import assert from 'node:assert/strict'
import test from 'node:test'
import { estimateUsCapitalGainTax } from '@/lib/us-tax-engine'

// Official 2027 MFJ figures: Rev. Proc. 2026-35 sections 3.01, 3.03 and 3.15.
const base = { filingStatus: 'MFJ', stateCode: 'NONE', fallbackStateRatePct: 0, niitRatePct: 0 }
const close = (actual: number, expected: number) => assert.ok(Math.abs(actual - expected) < 0.005, `${actual} != ${expected}`)

test('2027 short-term gains use the published MFJ brackets and standard deduction', () => {
  const estimate = estimateUsCapitalGainTax({ ...base, year: 2027, ordinaryIncomeUsd: 133_200, shortGainUsd: 20_000, longGainUsd: 0 })
  assert.equal(estimate.assumptions.federalStandardDeductionUsd, 33_200)
  assert.equal(estimate.federalTaxableIncomeBeforeGainsUsd, 100_000)
  // 4,050 at 12% up to the 104,050 ceiling, then 15,950 at 22%.
  close(estimate.federalShortTermTaxUsd, 4_050 * 0.12 + 15_950 * 0.22)
})

test('2027 long-term gains use the published 0% and 15% ceilings', () => {
  const estimate = estimateUsCapitalGainTax({ ...base, year: 2027, ordinaryIncomeUsd: 133_200, shortGainUsd: 0, longGainUsd: 50_000 })
  close(estimate.federalLongTermTaxUsd, 47_900 * 0.15)
  const top = estimateUsCapitalGainTax({ ...base, year: 2027, ordinaryIncomeUsd: 33_200 + 600_000, shortGainUsd: 0, longGainUsd: 100_000 })
  // 33,600 of the gain fits under the 633,600 ceiling at 15%; the rest is taxed at 20%.
  close(top.federalLongTermTaxUsd, 33_600 * 0.15 + 66_400 * 0.2)
})

test('years after 2027 project from the published 2027 figures, not from 2026', () => {
  const estimate = estimateUsCapitalGainTax({
    ...base, year: 2028, ordinaryIncomeUsd: 34_030 + 100_000, shortGainUsd: 20_000, longGainUsd: 0, federalBracketInflationPct: 2.5,
  })
  assert.equal(estimate.assumptions.federalStandardDeductionUsd, 33_200 * 1.025)
  const ceiling = 104_050 * 1.025
  close(estimate.federalShortTermTaxUsd, (ceiling - 100_000) * 0.12 + (20_000 - (ceiling - 100_000)) * 0.22)
  assert.match(estimate.assumptions.federalBracketBasis, /2027/)
})

test('2026 keeps the 2026 schedule', () => {
  const estimate = estimateUsCapitalGainTax({ ...base, year: 2026, ordinaryIncomeUsd: 132_200, shortGainUsd: 20_000, longGainUsd: 0 })
  assert.equal(estimate.assumptions.federalStandardDeductionUsd, 32_200)
  close(estimate.federalShortTermTaxUsd, 800 * 0.12 + 19_200 * 0.22)
  assert.match(estimate.assumptions.federalBracketBasis, /2026/)
})
