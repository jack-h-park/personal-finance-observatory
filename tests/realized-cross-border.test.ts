import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { readCrossBorderTax } from '../lib/adapters/realized-cross-border-store'
import {
  estimateUsTax,
  groupSales,
  readCrossBorderRecord,
  saleScope,
  summarizeCrossBorder,
  termGains,
  usTaxFigures,
} from '../lib/realized-cross-border'
import type { RealizedLotView } from '../lib/realized-lots'

// Every figure below is invented.
const REFS = { krTypes: new Map([['005930', 'EQUITY']]), listedFunds: new Set<string>() }
const RATES = { federalShortTerm: 0.24, federalLongTerm: 0.15, niit: 0.038, state: 0.093 }

function sale(over: Partial<RealizedLotView> = {}): RealizedLotView {
  return {
    market: 'US',
    currency: 'USD',
    brokerage: 'Invented Broker KR',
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

function record(us: Record<string, unknown> | null = { status: 'estimated', rates: RATES, stateCode: 'CA', rateSource: 'invented' }) {
  return readCrossBorderRecord({
    version: 1,
    years: [
      {
        year: 2025,
        koreaReturnBrokerages: ['Invented Broker KR'],
        korea: {
          status: 'filed',
          filedOn: '2026-05-01',
          reportedGainKrw: 1_000_000,
          basicDeductionKrw: 250_000,
          taxBaseKrw: 750_000,
          nationalTaxKrw: 150_000,
          localTaxKrw: 15_000,
          evidence: [{ label: 'Invented return', sha256: 'a'.repeat(64) }],
        },
        us,
        koreaRefundClaim: { status: 'planned', amountKrw: null },
      },
    ],
  })
}

test('nets short against long before applying marginal rates', () => {
  const figures = estimateUsTax({ shortTermUsd: -200, longTermUsd: 1200 }, RATES)
  assert.equal(figures.netShortTermUsd, 0)
  assert.equal(figures.netLongTermUsd, 1000)
  assert.equal(figures.federalUsd, 150)
  assert.equal(figures.niitUsd, 38)
  assert.equal(figures.stateUsd, 93)
  assert.equal(figures.totalUsd, 281)
})

test('a net loss overall is zero tax, not a negative one', () => {
  const figures = estimateUsTax({ shortTermUsd: -500, longTermUsd: 100 }, RATES)
  assert.equal(figures.totalUsd, 0)
})

test('rows without a dollar gain or a term are left out and counted', () => {
  const gains = termGains([sale(), sale({ gain_usd: null }), sale({ tax_term: null }), sale({ tax_term: 'Short-term', gain_usd: 50 })])
  assert.deepEqual(gains, { shortTermUsd: 50, longTermUsd: 300, excluded: 2 })
})

test('splits the year by return scope and reconciles the won gain with the Korean return', () => {
  const rows = [
    sale({ realized_gl_krw: 600_000 }),
    sale({ realized_gl_krw: 400_050 }),
    sale({ brokerage: 'Invented US Broker', gain_usd: 10 }),
    sale({ sold_year: '2024', sold_date: '2024-03-01' }),
  ]
  const summary = summarizeCrossBorder(rows, 2025, record(), REFS)
  assert.equal(summary.both.length, 2)
  assert.equal(summary.usOnly.length, 1)
  assert.equal(summary.koreaGainDifferenceKrw, 50)
  assert.equal(summary.koreaTaxKrw, 165_000)
  assert.equal(summary.us?.source, 'estimated')
  assert.equal(summary.us?.netLongTermUsd, 600)
})

test('crypto sales stay US-only even at a brokerage on the Korean return', () => {
  const entry = record().years[0]
  assert.equal(saleScope(sale(), entry, REFS), 'both')
  assert.equal(saleScope(sale({ market: 'CRYPTO', ticker: 'BTC' }), entry, REFS), 'us-only')
  assert.equal(saleScope(sale({ brokerage: 'Invented US Broker' }), entry, REFS), 'us-only')
  assert.equal(saleScope(sale(), null, REFS), 'us-only')
})

test('a Korea-listed share is not on the foreign-stock return, a US share sold there is', () => {
  const entry = record().years[0]
  const lot = { market: 'KR', currency: 'KRW' }
  assert.equal(saleScope(sale({ ...lot, ticker: '005930' }), entry, REFS), 'us-only')
  assert.equal(saleScope(sale({ ...lot, ticker: 'AAPL' }), entry, REFS), 'both')
})

test('recorded amended figures replace the estimate', () => {
  const entry = record({
    status: 'filed',
    rates: RATES,
    stateCode: 'CA',
    rateSource: 'invented',
    amended: { filedOn: '2027-01-15', federalUsd: 100, niitUsd: 20, stateUsd: 30 },
  }).years[0]
  const figures = usTaxFigures(entry.us!, { shortTermUsd: 0, longTermUsd: 99999, excluded: 0 })
  assert.equal(figures.source, 'filed')
  assert.equal(figures.totalUsd, 150)
})

test('rejects a record that would mislabel an estimate as filed, or carries bad values', () => {
  assert.throws(() => record({ status: 'filed', rates: RATES, stateCode: 'CA', rateSource: 'x' }), /amended/)
  assert.throws(() => record({ status: 'estimated', rates: { ...RATES, niit: 3.8 }, stateCode: 'CA', rateSource: 'x' }), /niit/)
  assert.throws(() => readCrossBorderRecord({ version: 2, years: [] }), /version/)
})

test('a year without a record puts every sale in US-only scope', () => {
  const summary = summarizeCrossBorder([sale()], 2025, null, REFS)
  assert.equal(summary.usOnly.length, 1)
  assert.equal(summary.us, null)
  assert.equal(summary.koreaTaxKrw, null)
})

test('the store reports a missing file and an unreadable one apart', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'cross-border-'))
  assert.equal(readCrossBorderTax(path.join(dir, 'absent.json')).kind, 'missing')
  const bad = path.join(dir, 'bad.json')
  writeFileSync(bad, '{"version":1,"years":[{"year":"x"}]}')
  const result = readCrossBorderTax(bad)
  assert.equal(result.kind, 'invalid')
})

test('groups a position\'s lots by term and scope, and blanks a dollar sum with a missing lot', () => {
  const rows = [
    sale({ acquired_date: '2023-01-02', sold_date: '2025-03-01' }),
    sale({ acquired_date: '2022-05-02', sold_date: '2025-06-01' }),
    sale({ tax_term: 'Short-term', acquired_date: '2025-01-02', gain_usd: null }),
  ].map((row) => ({ ...row, scope: 'both' as const }))
  const groups = groupSales(rows)
  assert.equal(groups.length, 2)
  const long = groups.find((g) => g.tax_term === 'Long-term')!
  assert.equal(long.lots, 2)
  assert.equal(long.firstAcquired, '2022-05-02')
  assert.equal(long.lastSold, '2025-06-01')
  assert.equal(long.gain_krw, 1_000_000)
  assert.equal(long.gain_usd, 600)
  assert.equal(groups.find((g) => g.tax_term === 'Short-term')!.gain_usd, null)
})
