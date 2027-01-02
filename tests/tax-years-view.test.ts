import assert from 'node:assert/strict'
import test from 'node:test'
import { buildYearViews, checkItems, gainRows, krTaxedTotal, usTotal, krLeftOut, usLeftOut } from '../lib/tax-years/view'
import type { BucketTotals, YearLedger } from '../lib/tax-years/ledger'

// Every figure below is invented.
function bucket(over: Partial<BucketTotals> = {}): BucketTotals {
  return {
    bucket: 'foreign_stock',
    shortUsd: 0,
    longUsd: 100,
    collectibleLongUsd: 0,
    krGainKrw: 120_000,
    lots: 1,
    missingUsd: 0,
    missingKrw: 0,
    krMeasuredKrw: 120_000,
    krTreatments: ['taxed'],
    ...over,
  }
}
const ledger = (year: number, buckets: BucketTotals[] = []): YearLedger => ({ year, buckets, leftOut: [] })

test('with no record every tax figure is not recorded and has no value', () => {
  const [view] = buildYearViews([ledger(2025, [bucket()])], 2026)
  for (const figure of [view.korea.tax, view.us.tax, view.saved]) assert.deepEqual(figure, { value: null, status: 'not_recorded' })
  assert.equal(view.carryOut, null)
})

test('the next year and the gaps between years appear with empty ledgers', () => {
  const views = buildYearViews([ledger(2022, [bucket()]), ledger(2025, [bucket()])], 2027)
  assert.deepEqual(views.map((view) => view.ledger.year), [2022, 2023, 2024, 2025, 2026, 2027])
  assert.deepEqual(views.at(-1)!.ledger.buckets, [])
  assert.deepEqual(buildYearViews([], 2027).map((view) => view.ledger.year), [2027])
})

test('a year with no sales of a kind stays null on the charts, not zero', () => {
  const views = buildYearViews(
    [
      ledger(2025, [
        bucket({ shortUsd: -40 }),
        bucket({ bucket: 'kr_stock', longUsd: 5, krGainKrw: null, krTreatments: ['not_taxed'] }),
        bucket({ bucket: 'gold', longUsd: 0, collectibleLongUsd: 9, krGainKrw: null, krTreatments: ['check'] }),
      ]),
    ],
    2026
  )
  const { usd, krw } = gainRows(views)
  assert.deepEqual(usd, [
    { year: '2025', stock: 65, crypto: null, gold: 9 },
    { year: '2026', stock: null, crypto: null, gold: null },
  ])
  assert.deepEqual(krw[0], { year: '2025', stock: 120_000, crypto: null, gold: null })
})

test('a dollar total leaves out funds, unclassified lots and lots without a figure', () => {
  const year = ledger(2025, [
    bucket(),
    bucket({ bucket: 'kr_fund', longUsd: 900, krGainKrw: null }),
    bucket({ bucket: 'unclassified', longUsd: 800, krGainKrw: null }),
    bucket({ bucket: 'crypto', longUsd: 0, lots: 2, missingUsd: 2, krGainKrw: null }),
  ])
  assert.equal(usTotal(year), 100)
  assert.equal(krTaxedTotal(year), 120_000)
  assert.equal(usTotal(ledger(2025)), null)
  assert.equal(krTaxedTotal(ledger(2025)), null)
})

test('lists what has to be checked before the year can be trusted', () => {
  const items = checkItems(
    ledger(2025, [
      bucket({ missingUsd: 2, missingKrw: 1 }),
      bucket({ bucket: 'kr_fund', lots: 3, krGainKrw: null, krTreatments: ['dividend_income'] }),
      bucket({ bucket: 'gold', krGainKrw: null, krTreatments: ['check'] }),
      bucket({ bucket: 'unclassified', lots: 4, krGainKrw: null, krTreatments: ['check'] }),
    ])
  )
  assert.deepEqual(items, [
    { kind: 'missingUsd', lots: 2 },
    { kind: 'missingKrw', lots: 1 },
    { kind: 'funds', lots: 3 },
    { kind: 'goldKorea', lots: 1 },
    { kind: 'unclassified', lots: 4 },
  ])
  assert.deepEqual(checkItems(ledger(2025, [bucket()])), [])
})

test('a total says how many lots it does not hold', () => {
  const year = ledger(2025, [
    bucket({ lots: 3, missingUsd: 1, missingKrw: 2 }),
    bucket({ bucket: 'kr_fund', lots: 4, missingUsd: 4, krGainKrw: null, krTreatments: ['dividend_income'] }),
    bucket({ bucket: 'unclassified', lots: 5, krGainKrw: null, krTreatments: ['check'] }),
  ])
  assert.equal(usLeftOut(year), 10)
  assert.equal(krLeftOut(year), 7)
  assert.equal(usLeftOut(ledger(2025, [bucket()])), 0)
  assert.equal(krLeftOut(ledger(2025, [bucket()])), 0)
})
