import assert from 'node:assert/strict'
import test from 'node:test'
import Database from 'better-sqlite3'
import { coverageReport } from '../scripts/report-returns-coverage.mjs'

// Invented figures; the repository is public.

function fixture() {
  const db = new Database(':memory:')
  db.exec(`
    create table position_snapshots (snapshot_date text, market text, ticker text);
    create table realized_lots (market text, sold_date text);
    create table dividends (market text, date text);
    create table holdings_all (account text, account_wrapper text, owner text, base_cost real, total_cost_krw real);
    create table pension_flows (account text, account_wrapper text, owner text, date text, kind text, amount_krw real);
    create table pension_points (account text, account_wrapper text, owner text, date text, value_krw real, derivation text);
    insert into position_snapshots values ('2026-01-31', 'US', 'AAA'), ('2025-06-30', 'US', 'AAA'), ('2026-02-28', 'KR', '000000');
    insert into realized_lots values ('US', '2024-03-01');
    insert into dividends values ('KR', '2023-05-01');
    insert into holdings_all values ('secret-account', 'irp', 'self', 0, 0), ('secret-account', 'irp', 'self', 123456, 123456),
      ('child', 'irp', 'child:x', 0, 0);
    insert into pension_flows values ('secret-account', 'irp', 'self', '2022-01-02', 'contribution', 123456);
    insert into pension_points values ('secret-account', 'irp', 'self', '2021-12-31', 123456, 'contributions'),
      ('secret-account', 'irp', 'self', '2023-12-31', 123456, null);
  `)
  return db
}

test('reports the earliest date per row and what each pension account is missing', () => {
  const report = coverageReport(fixture())
  const earliest = Object.fromEntries(report.rows.map((row) => [`${row.source}:${row.row}`, row.earliest]))
  assert.equal(earliest['positions:US'], '2025-06-30')
  assert.equal(earliest['positions:KR'], '2026-02-28')
  assert.equal(earliest['sales:US'], '2024-03-01')
  assert.equal(earliest['income:KR'], '2023-05-01')
  assert.deepEqual(report.pensions, [
    { wrapper: 'irp', index: 1, firstFlow: '2022-01-02', firstValuePoint: '2023-12-31', holdingsWithoutCost: 1 },
  ])
})

test('prints no amounts and no account labels', () => {
  const text = JSON.stringify(coverageReport(fixture()))
  assert.doesNotMatch(text, /123456|secret-account|child/)
})

test('a database without the tables gives an empty report', () => {
  assert.deepEqual(coverageReport(new Database(':memory:')), { rows: [], venues: [], pensions: [] })
})

test('a US ticker a Korean account holds is reported with US stocks, as the page counts it', () => {
  const db = fixture()
  db.exec("insert into position_snapshots values ('2019-03-31', 'KR', 'BBB')")
  const report = coverageReport(db)
  const earliest = Object.fromEntries(report.rows.map((row) => [`${row.source}:${row.row}`, row.earliest]))
  assert.equal(earliest['positions:US'], '2019-03-31')
  assert.equal(earliest['positions:KR'], '2026-02-28')
})

test('crypto and gold say where each venue’s records begin and how far back its export asked', () => {
  const db = new Database(':memory:')
  db.exec(`
    create table transactions_all (market text, brokerage text, asset_class text, date text, type text, source text, owner text);
    insert into transactions_all values
      ('CRYPTO', 'VenueA', 'security', '2024-11-30', 'BUY', 'venue-20240101-20261001.pdf', 'self'),
      ('CRYPTO', 'VenueA', 'security', '2025-02-01', 'SELL', 'venue-20250101-20261001.pdf', 'self'),
      ('KR', 'BrokerB', 'gold', '2025-01-10', 'BUY', 'gold-123456789012.pdf', 'self'),
      ('KR', 'BrokerB', 'security', '2019-01-10', 'BUY', 'stock-20190101-20261001.pdf', 'self');
  `)
  const report = coverageReport(db)
  assert.deepEqual(report.venues, [
    { row: 'CRYPTO', venue: 'VenueA', firstRecord: '2024-11-30', firstType: 'BUY', exportFrom: '2024-01-01' },
    { row: 'GOLD', venue: 'BrokerB', firstRecord: '2025-01-10', firstType: 'BUY', exportFrom: null },
  ])
})
