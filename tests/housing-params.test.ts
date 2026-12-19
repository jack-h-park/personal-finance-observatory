import assert from 'node:assert/strict'
import test from 'node:test'
import { DEFAULT_HOUSING_SETTINGS } from '../lib/housing/settings'
import { affordableHref, compareHref, parseAffordableParams, parseCompareParams } from '../lib/housing/params'

// Invented figures only.

const TODAY = '2026-12-18'
const queryOf = (href: string) => Object.fromEntries(new URLSearchParams(href.split('?')[1] ?? ''))

test('the basis defaults to 2023 and the ratio and spending come from settings', () => {
  const p = parseAffordableParams({}, { ...DEFAULT_HOUSING_SETTINGS, ratioPct: 30, expectedSpendKrw: 4_000_000 })
  assert.deepEqual([p.basis, p.ratioPct, p.expectedSpendKrw], ['2023', 30, 4_000_000])
  assert.equal(parseAffordableParams({}, DEFAULT_HOUSING_SETTINGS).expectedSpendKrw, null)
})

test('the recent basis is chosen only by name, and the query overrides settings', () => {
  const p = parseAffordableParams({ basis: 'recent', ratio: '20', spend: '3,500,000' }, DEFAULT_HOUSING_SETTINGS)
  assert.deepEqual([p.basis, p.ratioPct, p.expectedSpendKrw], ['recent', 20, 3_500_000])
  assert.equal(parseAffordableParams({ basis: 'other' }, DEFAULT_HOUSING_SETTINGS).basis, '2023')
})

test('an unreadable affordable entry is reported and falls back to settings', () => {
  const p = parseAffordableParams({ ratio: 'abc', spend: '3백만' }, DEFAULT_HOUSING_SETTINGS)
  assert.equal(p.ratioPct, 25)
  assert.equal(p.expectedSpendKrw, null)
  assert.deepEqual(p.unreadable, [['ratio', 'abc'], ['spend', '3백만']])
})

test('an unreadable amount is reported, never guessed', () => {
  const p = parseCompareParams({ D: '5억', R: '1,500,000' }, DEFAULT_HOUSING_SETTINGS, TODAY)
  assert.equal(p.depositKrw, 0)
  assert.equal(p.rentKrw, 1_500_000)
  assert.deepEqual(p.unreadable, [['D', '5억']])
})

test('the loan is capped at the deposit and the tax is on by default', () => {
  const p = parseCompareParams({ D: '200000000', L: '300000000' }, DEFAULT_HOUSING_SETTINGS, TODAY)
  assert.equal(p.loanKrw, 200_000_000)
  assert.equal(p.loanTax, true)
  assert.equal(p.taxableBaseKrw, null)
  assert.equal(p.neededBy, '2027-06-18')
  assert.equal(p.years, 2)
  assert.equal(p.error, null)
})

test('compare defaults come from settings', () => {
  const settings = { ...DEFAULT_HOUSING_SETTINGS, loanKrw: 100_000_000, loanRatePct: 2, taxableBaseKrw: 80_000_000, cashRatePct: 3, insuranceRatePct: 0.2, conversionRatePct: 4.5 }
  const p = parseCompareParams({ D: '400000000' }, settings, TODAY)
  assert.deepEqual(
    [p.loanKrw, p.loanRatePct, p.officialRatePct, p.taxableBaseKrw, p.cashRatePct, p.insuranceRatePct, p.conversionRatePct, p.returnPct, p.lossAllowancePct],
    [100_000_000, 2, 4.6, 80_000_000, 3, 0.2, 4.5, 0, 0]
  )
})

test('the tax can be turned off, years are whole and bounded, and a past date is an error', () => {
  const p = parseCompareParams({ tax: '0', T: '3', by: '2026-01-01' }, DEFAULT_HOUSING_SETTINGS, TODAY)
  assert.equal(p.loanTax, false)
  assert.equal(p.years, 3)
  assert.equal(p.error, 'needed_by_past')
  const q = parseCompareParams({ T: '0', by: '2027-02-30', e: '7.5x' }, DEFAULT_HOUSING_SETTINGS, TODAY)
  assert.equal(q.years, 2)
  assert.equal(q.error, 'needed_by_invalid')
  assert.deepEqual(q.unreadable, [['T', '0'], ['e', '7.5x']])
})

test('compareHref round-trips through parseCompareParams', () => {
  const p = parseCompareParams(
    { D: '500000000', d: '50000000', R: '1500000', L: '250000000', rl: '2.0', off: '4.6', B: '180000000', e: '6', c: '3', T: '2', ins: '0.15', loss: '0.1', conv: '4.5', by: '2027-03-01', keep: '20000000', tax: '0' },
    DEFAULT_HOUSING_SETTINGS,
    TODAY
  )
  assert.deepEqual(parseCompareParams(queryOf(compareHref(p, {})), DEFAULT_HOUSING_SETTINGS, TODAY), p)
  assert.ok(compareHref(p, {}).startsWith('/housing/compare?'))
})

test('affordableHref round-trips through parseAffordableParams', () => {
  const p = parseAffordableParams({ basis: 'recent', ratio: '30', spend: '4000000' }, DEFAULT_HOUSING_SETTINGS)
  assert.deepEqual(parseAffordableParams(queryOf(affordableHref(p, {})), DEFAULT_HOUSING_SETTINGS), p)
  assert.equal(affordableHref(p, { basis: '2023' }).includes('basis=2023'), true)
})
