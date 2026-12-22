import assert from 'node:assert/strict'
import test from 'node:test'
import { DEFAULT_HOUSING_SETTINGS } from '../lib/housing/settings'
import { affordableHref, compareHref, DEFAULT_RETURN_PCT, detailsChanged, glanceParams, glanceReturnHref, parseAffordableParams, parseCompareParams, parseGlanceReturn } from '../lib/housing/params'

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
    [100_000_000, 2, 4.6, 80_000_000, 3, 0.2, 4.5, 5, 0]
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

test('the expected return defaults to 5%', () => {
  assert.equal(DEFAULT_RETURN_PCT, 5)
  assert.equal(parseCompareParams({}, DEFAULT_HOUSING_SETTINGS, TODAY).returnPct, 5)
})

test('details are unchanged with no query, or with every detail at its default', () => {
  const settings = { ...DEFAULT_HOUSING_SETTINGS, loanKrw: 400_000_000, loanRatePct: 2 }
  const defaults = parseCompareParams({}, settings, TODAY)
  assert.equal(detailsChanged(defaults, settings, TODAY), false)
  // A submitted form carries every field; the listing fields alone do not count as details.
  const submitted = parseCompareParams(queryOf(compareHref(defaults, { depositKrw: 500_000_000, wolseDepositKrw: 50_000_000, rentKrw: 1_500_000, returnPct: 7 })), settings, TODAY)
  assert.equal(detailsChanged(submitted, settings, TODAY), false)
  // A deposit below the saved loan caps the loan; that is not a change either.
  assert.equal(detailsChanged(parseCompareParams({ D: '300000000' }, settings, TODAY), settings, TODAY), false)
})

test('a changed detail is reported', () => {
  for (const query of [{ T: '3' }, { tax: '0' }, { by: '2027-09-01' }, { L: '100000000' }, { keep: '10000000' }, { ins: '0.1' }]) {
    assert.equal(detailsChanged(parseCompareParams(query, DEFAULT_HOUSING_SETTINGS, TODAY), DEFAULT_HOUSING_SETTINGS, TODAY), true, JSON.stringify(query))
  }
})

test('the table reads the defaults, so a listing below the saved loan does not move it', () => {
  const settings = { ...DEFAULT_HOUSING_SETTINGS, loanKrw: 400_000_000, loanRatePct: 2 }
  const listing = parseCompareParams({ D: '200000000', L: '200000000', T: '5', keep: '9000000' }, settings, TODAY)
  assert.equal(listing.loanKrw, 200_000_000)
  const g = glanceParams(settings, TODAY)
  assert.deepEqual(g, parseCompareParams({}, settings, TODAY))
  assert.equal(g.loanKrw, 400_000_000)
})

test('a detail that could not be read opens the details', () => {
  assert.equal(detailsChanged(parseCompareParams({ T: 'abc' }, DEFAULT_HOUSING_SETTINGS, TODAY), DEFAULT_HOUSING_SETTINGS, TODAY), true)
  assert.equal(detailsChanged(parseCompareParams({ D: 'abc' }, DEFAULT_HOUSING_SETTINGS, TODAY), DEFAULT_HOUSING_SETTINGS, TODAY), false)
})

test('the cards read one return at a time, the default unless g names one of the three', () => {
  assert.equal(parseGlanceReturn({}), DEFAULT_RETURN_PCT)
  assert.equal(parseGlanceReturn({ g: '3' }), 3)
  assert.equal(parseGlanceReturn({ g: '7' }), 7)
  for (const g of ['4', 'abc', '', '3.0x']) assert.equal(parseGlanceReturn({ g }), DEFAULT_RETURN_PCT, g)
  assert.equal(parseGlanceReturn({ g: ['7', '3'] }), 7)
})

test('switching the return keeps what the listing form holds', () => {
  const href = glanceReturnHref({ D: '500000000', R: '1500000', g: '5' }, 7)
  const url = new URL(href, 'http://x')
  assert.equal(url.pathname, '/housing/compare')
  assert.equal(url.searchParams.get('g'), '7')
  assert.equal(url.searchParams.get('D'), '500000000')
  assert.equal(url.searchParams.get('R'), '1500000')
  assert.equal(new URL(glanceReturnHref({}, 3), 'http://x').search, '?g=3')
})
