import assert from 'node:assert/strict'
import test from 'node:test'
import { buildYearLedgers, krMeasuredGain } from '../lib/tax-years/ledger'
import type { ClassifyRefs } from '../lib/tax-years/classify'
import type { RealizedLotView } from '../lib/realized-lots'
import type { TaxPolicy } from '../lib/tax-policy'

// Every figure below is invented.
const refs: ClassifyRefs = { krTypes: new Map([['005930', 'EQUITY']]), listedFunds: new Set() }

function lot(over: Partial<RealizedLotView> = {}): RealizedLotView {
  return {
    market: 'US',
    currency: 'USD',
    brokerage: 'Invented Broker',
    account: 'Invented',
    ticker: 'AAA',
    name: 'AAA Corp',
    acquired_date: '2023-01-02',
    sold_date: '2025-06-01',
    quantity_sold: 1,
    cost_basis_krw: 1_000_000,
    proceeds_krw: 1_500_000,
    realized_gl_krw: 500_000,
    acquisition_cost_usd: 800,
    native_proceeds: 1100,
    native_realized_gl: null,
    holding_days: 880,
    tax_term: 'Long-term',
    basis: 'replay',
    asset_class: 'security',
    account_wrapper: 'taxable',
    form_8949_box: null,
    covered_status: null,
    superseded_by: null,
    collectible: false,
    sold_year: '2025',
    cost_usd: 800,
    proceeds_usd: 1100,
    gain_usd: 300,
    rate_approximate: false,
    ...over,
  }
}

const isaTaxable = (treatment: string) => ({ jurisdictions: [], wrapperTreatment: { US: { isa: treatment } } }) as unknown as TaxPolicy
const bucket = (rows: RealizedLotView[], name: string, policy: TaxPolicy | null = null) =>
  buildYearLedgers(rows, refs, policy)[0].buckets.find((item) => item.bucket === name)

test("Korea's figure uses the acquisition-date cost, never the ledger's won gain", () => {
  const row = lot({ cost_basis_krw: 1_000_000, acquisition_cost_krw: 900_000, realized_gl_krw: 1 })
  assert.equal(krMeasuredGain(row), 600_000)
  assert.equal(krMeasuredGain(lot({ acquisition_cost_krw: null })), 500_000)
  assert.equal(krMeasuredGain(lot({ proceeds_krw: null })), null)
  assert.equal(bucket([row], 'foreign_stock')!.krGainKrw, 600_000)
})

test('totals dollars by term and keeps collectible long-term gains apart', () => {
  const rows = [
    lot({ tax_term: 'Short-term', gain_usd: -100 }),
    lot({ gain_usd: 300 }),
    lot({ ticker: 'IAU', gain_usd: 50 }),
    lot({ ticker: 'IAU', tax_term: 'Short-term', gain_usd: 7 }),
  ]
  const stock = bucket(rows, 'foreign_stock')!
  assert.equal(stock.shortUsd, -100)
  assert.equal(stock.longUsd, 300)
  assert.equal(stock.lots, 2)
  const gold = bucket(rows, 'gold')!
  assert.equal(gold.longUsd, 0)
  assert.equal(gold.collectibleLongUsd, 50)
  assert.equal(gold.shortUsd, 7)
})

test('a lot without a dollar gain or a term is counted and adds nothing', () => {
  const stock = bucket([lot(), lot({ gain_usd: null }), lot({ tax_term: null })], 'foreign_stock')!
  assert.equal(stock.longUsd, 300)
  assert.equal(stock.missingUsd, 2)
  assert.equal(stock.lots, 3)
})

test('a lot without proceeds or cost in won is counted on the Korea side', () => {
  const stock = bucket([lot(), lot({ proceeds_krw: null })], 'foreign_stock')!
  assert.equal(stock.krGainKrw, 500_000)
  assert.equal(stock.missingKrw, 1)
})

test('a bucket Korea does not tax has no Korea figure', () => {
  const domestic = bucket([lot({ market: 'KR', currency: 'KRW', ticker: '005930' })], 'kr_stock')!
  assert.equal(domestic.krGainKrw, null)
  assert.equal(bucket([lot({ market: 'CRYPTO', ticker: 'BTC' })], 'crypto')!.krGainKrw, null)
})

test('retirement wrappers are left out and counted', () => {
  const [year] = buildYearLedgers([lot({ account_wrapper: 'irp' }), lot({ account_wrapper: 'pension_savings' }), lot({ account_wrapper: 'irp' })], refs, null)
  assert.deepEqual(year.buckets, [])
  assert.deepEqual(year.leftOut, [{ wrapper: 'irp', lots: 2 }, { wrapper: 'pension_savings', lots: 1 }])
})

test('an ISA counts for the US when the policy says so, and never for Korea', () => {
  const row = lot({ account_wrapper: 'isa' })
  const counted = bucket([row], 'foreign_stock', isaTaxable('taxable'))!
  assert.equal(counted.longUsd, 300)
  assert.equal(counted.krGainKrw, null)
  const [year] = buildYearLedgers([row], refs, isaTaxable('undecided'))
  assert.deepEqual(year.buckets, [])
  assert.deepEqual(year.leftOut, [{ wrapper: 'isa', lots: 1 }])
})

test('years come ascending and a lot with no sale date is not a year', () => {
  const years = buildYearLedgers([lot(), lot({ sold_year: '2022' }), lot({ sold_year: '' })], refs, null).map((item) => item.year)
  assert.deepEqual(years, [2022, 2025])
})
