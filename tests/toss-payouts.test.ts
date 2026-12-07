import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import Database from 'better-sqlite3'
import { nameTossPayouts } from '../scripts/toss-payouts.mjs'
import { runIngest, REPO_ROOT } from './ingest-harness'
import { writeSheetPayloads } from './sheet-payloads'

// Toss statements stopped naming the security on dividend rows. The Open API's
// transaction history still does, but files ETF distributions and fractional
// cash under DEPOSIT, and the two sources share no identifier: a row is matched
// on date, gross amount and tax, and left blank whenever that is not decisive.

const payout = (symbol: string, over: Record<string, unknown> = {}) => ({
  transactionType: 'DIVIDEND', symbol, assetClass: 'STOCK', currency: 'KRW',
  amount: '1000', tax: '150', settlementDate: '2026-04-02', isCancellation: false, ...over,
})
const blank = (over: Record<string, unknown> = {}) => ({
  account: '토스증권', source_system: 'korea_statement', currency: 'KRW', type: '배당금입금',
  date: '2026-04-02', ticker: '', name: '', native_amount: 1000, native_tax_withheld: 150, ...over,
})
const snapshot = (payouts: unknown[]) => ({
  accounts: [{ payouts, securities: [{ symbol: '005930', name: '삼성전자' }] }],
})
const named = (rows: ReturnType<typeof blank>[], payouts: unknown[]) => {
  nameTossPayouts(rows, snapshot(payouts), '토스증권')
  return rows.map((r) => r.ticker)
}

test('a blank dividend takes the symbol and name of the one payout that matches it', () => {
  const rows = [blank()]
  assert.equal(nameTossPayouts(rows, snapshot([payout('005930')]), '토스증권'), 1)
  assert.equal(rows[0].ticker, '005930')
  assert.equal(rows[0].name, '삼성전자')
})

test('a distribution filed as a deposit with a security matches too', () => {
  assert.deepEqual(named([blank({ type: '분배금' })], [payout('069500', { transactionType: 'DEPOSIT' })]), ['069500'])
})

test('a transaction row is matched on its raw type and tax column', () => {
  const row = blank({ type: 'DIVIDEND', raw_type: '배당금입금', native_tax_withheld: undefined, tax: 150 })
  assert.deepEqual(named([row], [payout('005930')]), ['005930'])
})

test('anything less than decisive stays blank', () => {
  // Two securities paid the same figures that day.
  assert.deepEqual(named([blank(), blank()], [payout('005930'), payout('000660')]), ['', ''])
  // One payout cannot answer for two statement rows.
  assert.deepEqual(named([blank(), blank()], [payout('005930')]), ['', ''])
  assert.deepEqual(named([blank()], [payout('005930', { tax: '0' })]), [''])
  assert.deepEqual(named([blank()], [payout('005930', { isCancellation: true })]), [''])
  assert.deepEqual(named([blank()], [payout('005930', { transactionType: 'BUY' })]), [''])
  assert.deepEqual(named([blank()], [payout('AAPL', { currency: 'USD' })]), [''])
  // Deposit interest has no security, whatever happens to match its figures.
  assert.deepEqual(named([blank({ type: '이자입금' })], [payout('005930')]), [''])
  assert.deepEqual(named([blank({ account: '다른계좌' })], [payout('005930')]), [''])
  // A snapshot written before payouts were fetched.
  assert.equal(nameTossPayouts([blank()], { accounts: [{}] }, '토스증권'), 0)
})

const tsv = (columns: string[], rows: Record<string, unknown>[]) =>
  [columns.join('\t'), ...rows.map((r) => columns.map((c) => String(r[c] ?? '')).join('\t'))].join('\n') + '\n'

test('the ingest names both copies of the row and records where the name came from', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'toss-payouts-'))
  writeSheetPayloads(dir)
  const kr = path.join(dir, 'kr-statements')
  mkdirSync(kr, { recursive: true })
  const shared = {
    Date: '2026-04-02', Account: '토스증권', Currency: 'KRW', 'Native Amount': 1000, 'Amount (KRW)': 1000,
    Tax: 150, Source: 'toss-transactions-sample.pdf', Page: 1, Quantity: 0,
  }
  writeFileSync(path.join(kr, 'transactions.tsv'), tsv(
    ['Date', 'Account', 'Type', 'Raw Type', 'Ticker', 'Name', 'Quantity', 'Currency', 'Native Amount', 'Amount (KRW)', 'Tax', 'Source', 'Page'],
    [{ ...shared, Type: 'DIVIDEND', 'Raw Type': '배당금입금' }],
  ))
  writeFileSync(path.join(kr, 'dividends.tsv'), tsv(
    ['Date', 'Account', 'Symbol', 'Name', 'Currency', 'Native Amount', 'Amount (KRW)', 'Tax', 'Type', 'Source', 'Page'],
    [{ ...shared, Type: '배당금입금' }],
  ))
  const snapshotPath = path.join(dir, 'toss-snapshot.json')
  writeFileSync(snapshotPath, JSON.stringify({ fetchedAt: '2026-04-03T00:00:00Z', ...snapshot([payout('005930')]) }))

  const dbPath = runIngest(dir, { env: { STOCK_KR_STATEMENTS_DIR: kr, STOCK_TOSS_SNAPSHOT_PATH: snapshotPath }, allowFailure: true })
  const db = new Database(dbPath, { readonly: true })
  assert.deepEqual(db.prepare('select ticker, name, mapping_note from dividends').get(), {
    ticker: '005930', name: '삼성전자', mapping_note: 'security named by the Toss Open API',
  })
  assert.deepEqual(db.prepare("select ticker, name from transactions where type = 'DIVIDEND'").get(), { ticker: '005930', name: '삼성전자' })
  assert.equal((db.prepare("select status from validation_checks where name = 'dividends_name_their_security'").get() as { status: string }).status, 'pass')
})

// The fetch runs as its own process against a stubbed API.
function fetchSnapshot(transactionsResponse: string) {
  const dir = mkdtempSync(path.join(tmpdir(), 'toss-fetch-'))
  const preload = path.join(dir, 'preload.mjs')
  writeFileSync(preload, `globalThis.fetch = async (url) => {
    const { pathname, searchParams } = new URL(url)
    const ok = (body) => ({ ok: true, status: 200, text: async () => JSON.stringify(body) })
    if (pathname === '/oauth2/token') return ok({ access_token: 'synthetic' })
    if (pathname === '/api/v1/accounts') return ok({ result: [{ accountSeq: 1, accountNo: '000000' }] })
    if (pathname === '/api/v1/holdings') return ok({ result: { items: [] } })
    if (pathname === '/api/v1/orders') return ok({ result: { orders: [], hasNext: false } })
    if (pathname === '/api/v1/stocks') return ok({ result: searchParams.get('symbols').split(',').map((symbol) => ({ symbol, name: 'sample ' + symbol })) })
    if (pathname === '/api/v1/transactions') { ${transactionsResponse} }
    throw new Error('unexpected request ' + pathname)
  }`)
  const run = spawnSync(process.execPath, ['--import', preload, path.join(REPO_ROOT, 'scripts/fetch-toss.mjs')], {
    cwd: dir,
    encoding: 'utf8',
    timeout: 20000,
    env: {
      NODE_ENV: 'test', PATH: process.env.PATH, HOME: dir, TOSS_OPENAPI_CLIENT_ID: 'fake', TOSS_OPENAPI_CLIENT_SECRET: 'fake',
      TOSS_TOKEN_CACHE: path.join(dir, 'token.json'), STOCK_TOSS_SNAPSHOT_PATH: path.join(dir, 'snapshot.json'),
    },
  })
  assert.equal(run.status, 0, run.stderr)
  return { account: JSON.parse(readFileSync(path.join(dir, 'snapshot.json'), 'utf8')).accounts[0], stderr: run.stderr }
}

test('the fetch keeps every page of transactions that name a security, and looks their names up', () => {
  const { account } = fetchSnapshot(`
    return searchParams.get('cursor')
      ? ok({ result: { transactions: [{ transactionType: 'DEPOSIT', symbol: '069500' }], hasNext: false, nextCursor: null } })
      : ok({ result: { transactions: [{ transactionType: 'DIVIDEND', symbol: '005930' }, { transactionType: 'DEPOSIT', symbol: null }], hasNext: true, nextCursor: 'p2' } })`)
  assert.deepEqual(account.payouts.map((p: { symbol: string }) => p.symbol), ['005930', '069500'])
  assert.deepEqual(account.securities.map((s: { symbol: string }) => s.symbol).sort(), ['005930', '069500'])
})

test('a transaction history that cannot be read does not cost the positions', () => {
  const { account, stderr } = fetchSnapshot(`return { ok: false, status: 500, text: async () => 'down' }`)
  assert.equal(account.payouts, null)
  assert.match(stderr, /WARNING: dividend history unavailable/)
})
