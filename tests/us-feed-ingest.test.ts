import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { connectorFixture } from './connector-fixture.mjs'
import { runIngest } from './ingest-harness'
import { writeSheetPayloads } from './sheet-payloads'

const HOLDINGS = [
  'Asset Class,Account name,Account number,Account type,Ticker,Description,Quantity,Value,Cost,Acquisition Date,As of,Base CCY',
  'Equity,SAMPLE,...1234,Brokerage,AAA,Example Co,2,12,10,11/02/2026,11/05/2026,USD',
  'Cash & Money Market,SAMPLE,...1234,Brokerage,QACDS,Sweep,100,100,100,,11/05/2026,USD',
]
const TRANSACTIONS = [
  'Trade Date,Account Name,Account Number,Account Type,Type,Ticker,Description,Quantity,Price USD,Amount USD',
  '11/02/2026,SAMPLE,...1234,Brokerage,Buy,AAA,Example Co,2,5,-10',
  '11/06/2026,SAMPLE,...1234,Brokerage,Dividend,AAA,Example Co,,,1',
]
const activity = (id: string, type: string, date: string, extra: object) => ({
  id, type, trade_date: `${date}T00:00:00Z`, symbol: { symbol: 'AAA' }, description: 'Example Co', units: 0, price: 0, amount: 0, ...extra,
})
const TABLES = ['transactions_all', 'dividends_all', 'tax_lots_all', 'holdings_all', 'brokerage_cash']

test('the feed comparison adds checks and changes no figure', (t) => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'us-feed-ingest-')))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  writeSheetPayloads(dir)
  for (const [folder, name, lines] of [
    ['us-holdings', 'chase-holdings-20261105.csv', HOLDINGS],
    ['us-transactions', 'chase-transactions-20261101-20261109.csv', TRANSACTIONS],
  ] as const) {
    fs.mkdirSync(path.join(dir, folder), { recursive: true })
    fs.writeFileSync(path.join(dir, folder, name), lines.join('\n') + '\n')
  }
  // The fixture module is plain JavaScript, so its defaults type its options too narrowly.
  const build = connectorFixture as unknown as (t: object, options: object) => { accountRef: string; config: object }
  const run = build(t, {
    fetchedAt: new Date(Date.now() - 3_600_000).toISOString(),
    activities: [
      activity('a1', 'BUY', '2026-11-02', { units: 2, price: 5, amount: -10 }),
      activity('a2', 'DIVIDEND', '2026-11-06', { amount: 1 }),
    ],
    positions: [{ ticker: 'AAA', quantity: '2' }],
    cash: '101',
  })
  const map = path.join(dir, 'us-feed-accounts.local.json')
  const state = path.join(dir, 'us-feed-state.json')
  const ingest = (mapPath?: string) => {
    const env: Record<string, string> = { STOCK_US_FEED_STATE_PATH: state }
    if (mapPath) env.STOCK_US_FEED_MAP_PATH = mapPath
    const db = new DatabaseSync(runIngest(dir, { env, allowFailure: true }), { readOnly: true })
    const read = {
      tables: TABLES.map((name) => db.prepare(`select * from ${name}`).all()),
      checks: db.prepare("select name, status, severity, detail from validation_checks where name like 'us_feed_%' order by name").all() as
        { name: string; status: string; severity: string; detail: string }[],
    }
    db.close()
    return read
  }

  const without = ingest()
  assert.deepEqual(without.checks, [])
  assert.equal(fs.existsSync(state), false)

  fs.writeFileSync(map, JSON.stringify({
    schemaVersion: 1,
    connections: { test: run.config },
    accounts: [{
      connection: 'test', accountRef: run.accountRef, brokerage: 'Chase',
      fileAccounts: { transactions: 'Chase SAMPLE ...1234', positions: 'Chase SAMPLE ...1234' }, mode: 'shadow', cutover: null,
    }],
  }))
  const compared = ingest(map)
  assert.deepEqual(compared.tables, without.tables)
  assert.ok(compared.tables[0].length > 0 && compared.tables[2].length > 0)
  assert.deepEqual(
    compared.checks.map((c) => [c.name, c.status, c.detail]),
    [
      ['us_feed_chase_cash', 'pass', 'Rolled cash matches the provider'],
      ['us_feed_chase_collection', 'pass', 'Collected run verified'],
      ['us_feed_chase_positions', 'pass', 'Rolled quantities match the provider'],
      ['us_feed_chase_rows', 'pass', 'Feed rows match the files'],
    ],
  )
  assert.equal(fs.existsSync(state), true)

  fs.writeFileSync(map, '{')
  const broken = ingest(map)
  assert.deepEqual(broken.tables, without.tables)
  assert.deepEqual(broken.checks.map((c) => [c.name, c.status, c.severity]), [['us_feed_map', 'fail', 'warning']])
})
