import assert from 'node:assert/strict'
import test from 'node:test'
import { krIncomeTaxWithLocalKrw, loanBenefitTax } from '../lib/housing/tax'

// Invented bases and loans; the table is the national one plus 10% local.

test('the tax table is the current national table plus 10% local', () => {
  assert.equal(krIncomeTaxWithLocalKrw(0), 0)
  assert.equal(krIncomeTaxWithLocalKrw(14_000_000), 924_000) // 6%
  assert.equal(krIncomeTaxWithLocalKrw(200_000_000), 61_666_000) // 38% band: (76,000,000 − 19,940,000) × 1.1
})

test('the loan benefit is taxed at the margin above the base', () => {
  const r = loanBenefitTax({ loanKrw: 250_000_000, loanRatePct: 2.0, officialRatePct: 4.6, taxableBaseKrw: 180_000_000, daysUsed: 365, daysInYear: 365 })
  assert.equal(r.gapPct, 2.6)
  assert.equal(r.imputedKrw, 6_500_000)
  assert.equal(r.taxKrw, 2_717_000) // 6,500,000 × 38% × 1.1
})

test('a benefit that crosses a bracket is taxed in both', () => {
  const r = loanBenefitTax({ loanKrw: 1_000_000_000, loanRatePct: 3.6, officialRatePct: 4.6, taxableBaseKrw: 145_000_000, daysUsed: 365, daysInYear: 365 })
  assert.equal(r.imputedKrw, 10_000_000)
  assert.equal(r.taxKrw, 4_015_000) // tax(155M) − tax(145M)
})

test('a loan at or above the official rate has no benefit', () => {
  const r = loanBenefitTax({ loanKrw: 300_000_000, loanRatePct: 5, officialRatePct: 4.6, taxableBaseKrw: 100_000_000, daysUsed: 365, daysInYear: 365 })
  assert.equal(r.gapPct, 0)
  assert.equal(r.taxKrw, 0)
})

test('part of a year is taxed for the days used', () => {
  const r = loanBenefitTax({ loanKrw: 250_000_000, loanRatePct: 2.0, officialRatePct: 4.6, taxableBaseKrw: 180_000_000, daysUsed: 73, daysInYear: 365 })
  assert.equal(r.imputedKrw, 1_300_000)
})
