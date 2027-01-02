import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { readCrossBorderRecord, type CrossBorderRecord } from '../lib/realized-cross-border'
import type { RealizedLotView } from '../lib/realized-lots'
import type { BucketTotals, YearLedger } from '../lib/tax-years/ledger'
import { buildYearViews, recordChecks, usEstimates } from '../lib/tax-years/view'

// Every figure below is invented.
const RATES = { federalShortTerm: 0.24, federalLongTerm: 0.15, niit: 0.038, state: 0.093 }
const EVIDENCE = [{ label: 'Invented receipt', sha256: null }]
const KOREA = {
  status: 'filed',
  filedOn: '2026-05-01',
  reportedGainKrw: 1_000_000,
  basicDeductionKrw: 250_000,
  taxBaseKrw: 750_000,
  nationalTaxKrw: 150_000,
  localTaxKrw: 15_000,
  evidence: EVIDENCE,
}
const PAID = { nationalOn: '2026-05-10', localOn: '2026-05-11', evidence: EVIDENCE }
const US = { status: 'estimated', rates: RATES, stateCode: 'CA', rateSource: 'invented' }
const AMENDED = { filedOn: '2027-01-15', federalUsd: 100, niitUsd: 20, stateUsd: 30, evidence: EVIDENCE }
const SCHEDULE_D = { netShortUsd: -5000, netLongUsd: 1000, deductionUsd: 3000, carryOutShortUsd: 1000, carryOutLongUsd: 0 }

function record(year: Record<string, unknown>): CrossBorderRecord {
  return readCrossBorderRecord({
    version: 1,
    years: [{ year: 2025, koreaReturnBrokerages: ['Invented Broker KR'], korea: null, us: null, koreaRefundClaim: null, ...year }],
  })
}

const bucket: BucketTotals = {
  bucket: 'foreign_stock',
  shortUsd: 0,
  longUsd: 100,
  collectibleLongUsd: 0,
  krGainKrw: 1_000_000,
  lots: 1,
  missingUsd: 0,
  missingKrw: 0,
  krMeasuredKrw: 1_000_000,
  krTreatments: ['taxed'],
}
const ledger: YearLedger = { year: 2025, buckets: [bucket], leftOut: [] }
const viewOf = (data: CrossBorderRecord | null, estimates = new Map<number, { totalUsd: number; excluded: number }>()) => buildYearViews([ledger], 2026, data, estimates)[0]

test('a record without the new fields is still read', () => {
  const [entry] = record({ korea: KOREA, us: US }).years
  assert.equal(entry.korea?.paid, null)
  assert.equal(entry.us?.scheduleD, null)
  assert.equal(entry.us?.ordinaryIncomeUsd, null)
  assert.deepEqual(entry.choices, [])
})

test('reads the recorded Schedule D figures, income and choices, with signed nets', () => {
  const [entry] = record({
    us: { ...US, scheduleD: SCHEDULE_D, ordinaryIncomeUsd: 90_000 },
    choices: [{ id: 'refund', label: 'Invented choice', status: 'planned', amountKrw: null }],
  }).years
  assert.deepEqual(entry.us?.scheduleD, SCHEDULE_D)
  assert.equal(entry.us?.ordinaryIncomeUsd, 90_000)
  assert.equal(entry.choices[0].amountKrw, null)
})

test('rejects a payment with no evidence, a negative carryover and an unknown choice status', () => {
  assert.throws(() => record({ korea: { ...KOREA, paid: { ...PAID, evidence: [] } } }), /paid\.evidence/)
  assert.throws(() => record({ korea: { ...KOREA, paid: { ...PAID, nationalOn: 'May' } } }), /nationalOn/)
  assert.throws(() => record({ us: { ...US, scheduleD: { ...SCHEDULE_D, carryOutShortUsd: -1 } } }), /carryOutShortUsd/)
  assert.throws(() => record({ choices: [{ id: 'a', label: 'b', status: 'maybe', amountKrw: null }] }), /status/)
})

test('Korea tax is paid only with a recorded payment, else filed', () => {
  assert.deepEqual(viewOf(record({ korea: KOREA })).korea.tax, { value: 165_000, status: 'filed' })
  assert.deepEqual(viewOf(record({ korea: { ...KOREA, paid: PAID } })).korea.tax, { value: 165_000, status: 'paid' })
  assert.equal(viewOf(record({ korea: KOREA })).korea.filedGainKrw, 1_000_000)
})

test('a filed US figure is computed from the return, never called paid', () => {
  const view = viewOf(record({ us: { ...US, status: 'filed', amended: AMENDED } }))
  assert.deepEqual(view.us.tax, { value: 150, status: 'filed_basis' })
  assert.equal(view.us.amendmentPending, false)
})

test('an estimated US side stays an estimate, and an original return without an amendment is flagged', () => {
  const data = record({ us: { ...US, originalReturn: { filedOn: '2026-04-01', foreignTaxCreditUsd: null }, amended: AMENDED } })
  const view = viewOf(data, new Map([[2025, { totalUsd: 281, excluded: 0 }]]))
  assert.deepEqual(view.us.tax, { value: 281, status: 'estimate' })
  assert.equal(view.us.amendmentPending, true)
  assert.deepEqual(viewOf(data).us.tax, { value: null, status: 'not_recorded' })
})

test('the recorded carryover is shown as filed, and none is null', () => {
  assert.deepEqual(viewOf(record({ us: { ...US, scheduleD: SCHEDULE_D } })).carryOut, { shortUsd: 1000, longUsd: 0, status: 'filed' })
  assert.equal(viewOf(record({ us: US })).carryOut, null)
})

test('without a record every tax figure is not recorded', () => {
  const view = viewOf(null)
  for (const figure of [view.korea.tax, view.us.tax]) assert.deepEqual(figure, { value: null, status: 'not_recorded' })
})

test('a filed gain that differs from the ledger is a thing to check, naming both', () => {
  assert.deepEqual(recordChecks(viewOf(record({ korea: KOREA }))), [])
  assert.deepEqual(recordChecks(viewOf(record({ korea: { ...KOREA, reportedGainKrw: 900_000 } }))), [
    { kind: 'koreaGain', filedKrw: 900_000, ledgerKrw: 1_000_000 },
  ])
})

const sale = (over: Partial<RealizedLotView> = {}) =>
  ({
    market: 'US',
    currency: 'USD',
    brokerage: 'Invented Broker KR',
    ticker: 'AAA',
    asset_class: 'security',
    sold_year: '2025',
    tax_term: 'Long-term',
    gain_usd: 1000,
    realized_gl_krw: 0,
    ...over,
  }) as RealizedLotView

test('an estimate covers only sales both countries tax, and none gives no figure', () => {
  const refs = { krTypes: new Map<string, string>(), listedFunds: new Set<string>() }
  const data = record({ us: US })
  const estimates = usEstimates([sale(), sale({ brokerage: 'Invented US Broker' }), sale({ gain_usd: null })], data, refs, null)
  assert.deepEqual(estimates.get(2025), { totalUsd: 281, excluded: 1 })
  assert.equal(usEstimates([sale({ brokerage: 'Invented US Broker' })], data, refs, null).size, 0)
})

test('the synthetic example is a valid record', () => {
  const example = JSON.parse(readFileSync(new URL('../examples/realized-cross-border-tax.synthetic.json', import.meta.url), 'utf8'))
  assert.ok(readCrossBorderRecord(example).years[0].korea?.paid)
})
