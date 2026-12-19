import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import Database from 'better-sqlite3'
import { datedArrivals, expectedArrival, matchPropertyArrivals, unfiledProceeds, validPropertyEntries } from '../scripts/property-ledger.mjs'
import { runIngest } from './ingest-harness'
import { writeSheetPayloads } from './sheet-payloads'

// Every figure, name and group below is invented.

const M = 1_000_000
const SOLD = {
  id: 'flat-a',
  label: 'Flat A',
  acquired: '2018-04-01',
  acquisitionCostKrw: 500 * M,
  improvementsKrw: 20 * M,
  loanAtPurchaseKrw: 200 * M,
  sold: '2025-06-30',
  proceedsKrw: 800 * M,
  saleCostsKrw: 8 * M,
  taxPaidKrw: 30 * M,
  taxPaidFromProceeds: false,
  loanRepaidAtSaleKrw: 150 * M,
  inflowGroups: [{ group: 'counterparty:Example Buyer', from: '2025-05-01' }],
}

test('a valid ledger keeps every entry and fills the optional amounts with zero', () => {
  const { entries, problems } = validPropertyEntries({ properties: [SOLD, { id: 'flat-b', label: 'Flat B', acquired: '2024-02-01', acquisitionCostKrw: 300 * M }] })
  assert.deepEqual(problems, [])
  assert.equal(entries.length, 2)
  assert.equal(entries[1].sold, null)
  assert.equal(entries[1].improvementsKrw, 0)
  assert.equal(entries[1].loanAtPurchaseKrw, 0)
})

test('an invalid entry is skipped with a problem that names it and never an amount', () => {
  const { entries, problems } = validPropertyEntries({
    properties: [
      { ...SOLD, sold: '2017-01-01' },
      { ...SOLD, id: 'no-groups', inflowGroups: [] },
      { id: 'unsold-with-proceeds', label: 'X', acquired: '2020-01-01', acquisitionCostKrw: 1, proceedsKrw: 5 },
      { ...SOLD, id: 'flat-a' },
      { ...SOLD, id: 'flat-a' },
      'not an object',
    ],
  })
  assert.equal(entries.length, 1)
  assert.deepEqual(problems, [
    'flat-a: sold is before acquired',
    'no-groups: inflowGroups must name the external inflows that carry the proceeds',
    'unsold-with-proceeds: proceedsKrw is set but sold is not',
    'flat-a: id is used twice',
    'properties[5]: not an object',
  ])
  for (const problem of problems) assert.doesNotMatch(problem, /\d{4,}/)
})

test('the expected arrival is proceeds less sale costs, the loan paid off and tax only when paid from proceeds', () => {
  const [entry] = validPropertyEntries({ properties: [SOLD] }).entries
  assert.equal(expectedArrival(entry), 642 * M)
  const [taxed] = validPropertyEntries({ properties: [{ ...SOLD, taxPaidFromProceeds: true }] }).entries
  assert.equal(expectedArrival(taxed), 612 * M)
})

test('arrivals are the named groups within their bounds, and a gap beyond the tolerance is a mismatch', () => {
  const [entry] = validPropertyEntries({ properties: [SOLD] }).entries
  const inflows = [
    { group: 'counterparty:Example Buyer', firstDate: '2025-04-01', lastDate: '2025-04-01', amountKrw: 50 * M },
    { group: 'counterparty:Example Buyer', firstDate: '2025-05-10', lastDate: '2025-06-30', amountKrw: 642 * M },
    { group: 'counterparty:Someone Else', firstDate: '2025-05-10', lastDate: '2025-05-10', amountKrw: 1 * M },
  ]
  const matched = matchPropertyArrivals([entry], inflows)
  assert.deepEqual(matched.arrivals.map((a) => [a.date, a.amountKrw]), [['2025-05-10', 642 * M]])
  assert.deepEqual(matched.mismatches, [])

  const short = matchPropertyArrivals([entry], [{ ...inflows[1], amountKrw: 600 * M }])
  assert.deepEqual(short.mismatches, ['flat-a: arrivals are below what the ledger implies by 6.5%'])
  assert.deepEqual(matchPropertyArrivals([entry], []).mismatches, ['flat-a: no external inflow matches its inflowGroups'])
})

test('bank inflows from a sale counterparty that are not filed as asset_sale are reported', () => {
  const arrivals = [{ propertyId: 'flat-a', date: '2025-05-10', lastDate: '2025-06-30', amountKrw: 642 * M, group: 'counterparty:Example Buyer' }]
  const rows = [
    { counterparty: 'Example Buyer', date: '2025-05-10', category: 'asset_sale' },
    { counterparty: 'Example Buyer', date: '2025-06-30', category: 'other' },
    { counterparty: 'Example Buyer', date: '2025-07-01', category: 'other' },
    { counterparty: 'Someone Else', date: '2025-06-01', category: 'other' },
  ]
  assert.deepEqual(unfiledProceeds(arrivals, rows), [rows[1]])
})

test('an arrival is split into the deposits behind it, and stays whole when they do not add up', () => {
  const arrival = { propertyId: 'flat-a', date: '2025-05-10', lastDate: '2025-06-30', amountKrw: 642 * M, group: 'counterparty:Example Buyer' }
  const row = (date: string, amount: number, over = {}) => ({ counterparty: 'Example Buyer', currency: 'KRW', date, amount, ...over })
  const rows = [row('2025-05-10', 42 * M), row('2025-06-30', 600 * M), row('2025-07-01', M), row('2025-06-01', M, { counterparty: 'Someone Else' })]
  assert.deepEqual(datedArrivals([arrival], rows).map((a: any) => [a.propertyId, a.date, Math.round(a.amountKrw)]), [['flat-a', '2025-05-10', 42 * M], ['flat-a', '2025-06-30', 600 * M]])
  // Within the tolerance the amount stays the arrival's own, shared in proportion.
  const near = datedArrivals([{ ...arrival, amountKrw: 641 * M }], rows)
  assert.equal(near.length, 2)
  assert.ok(Math.abs(near.reduce((sum: number, a: any) => sum + a.amountKrw, 0) - 641 * M) < 1)
  assert.deepEqual(datedArrivals([arrival], rows.slice(1)), [arrival])
  assert.deepEqual(datedArrivals([{ ...arrival, group: 'term|mg' }], rows), [{ ...arrival, group: 'term|mg' }])
})

test('the ingest stores the ledger and its arrivals, and leaves asset_sale out of nothing it should keep', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'property-ledger-'))
  writeSheetPayloads(dir)
  const bank = {
    accounts: [], estimatedAccounts: [], findings: [], notes: [], outflows: [],
    inflows: [
      { institution: 'mg', account: 'Checking', currency: 'KRW', date: '2025-05-10', amount: 642 * M, description: 'sale', counterparty: 'Example Buyer', ownTransfer: false },
    ],
    externalInflows: [{ group: 'counterparty:Example Buyer', firstDate: '2025-05-10', lastDate: '2025-05-10', amountKrw: 642 * M, arrivals: 1 }],
  }
  writeFileSync(path.join(dir, 'bank-balances.json'), JSON.stringify(bank))
  writeFileSync(
    path.join(dir, 'manual-mappings.json'),
    JSON.stringify({ version: 1, incomeRules: [], dividendOverrides: [], bankInflowRules: [{ id: 'sale', match: { counterpartyIncludes: 'Example Buyer' }, category: 'asset_sale' }] })
  )
  writeFileSync(path.join(dir, 'property-ledger.local.json'), JSON.stringify({ properties: [SOLD] }))
  const db = new Database(
    runIngest(dir, {
      allowFailure: true,
      env: {
        STOCK_BANK_BALANCES_PATH: path.join(dir, 'bank-balances.json'),
        STOCK_MANUAL_MAPPINGS_PATH: path.join(dir, 'manual-mappings.json'),
        STOCK_PROPERTY_LEDGER_PATH: path.join(dir, 'property-ledger.local.json'),
      },
    }),
    { readonly: true }
  )
  const ledger = db.prepare('select id, sold, loan_repaid_at_sale_krw as loan from property_ledger').all()
  assert.deepEqual(ledger, [{ id: 'flat-a', sold: '2025-06-30', loan: 150 * M }])
  assert.deepEqual(db.prepare('select property_id, date, amount_krw from property_arrivals').all(), [{ property_id: 'flat-a', date: '2025-05-10', amount_krw: 642 * M }])
  assert.equal((db.prepare('select category from bank_inflows').get() as { category: string }).category, 'asset_sale')
  const status = (name: string) => (db.prepare('select status from validation_checks where name = ?').get(name) as { status: string }).status
  assert.equal(status('property_ledger_valid'), 'pass')
  assert.equal(status('property_ledger_matches_inflows'), 'pass')
  assert.equal(status('property_proceeds_filed'), 'pass')
})
