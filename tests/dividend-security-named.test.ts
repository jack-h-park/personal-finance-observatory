import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import Database from 'better-sqlite3'
import { runIngest } from './ingest-harness'
import { writeSheetPayloads } from './sheet-payloads'

// A broker statement can print a dividend with an empty security cell. The money
// is right, so every other check passes, but no position is ever credited with
// it. The parser's unresolved-symbol finding needs a name to complain about, so
// a row with neither name nor code has to be caught on the ingest side.

const TRANSACTION_COLUMNS = [
  'Date', 'Account', 'Type', 'Raw Type', 'Ticker', 'Name', 'Quantity',
  'Currency', 'Native Amount', 'FX Rate',
  'Amount (KRW)', 'Settlement (KRW)', 'Unit Price', 'Fee', 'Tax', 'Balance',
  'Source', 'Page',
]
const DIVIDEND_COLUMNS = [
  'Date', 'Account', 'Symbol', 'Name', 'Currency', 'Native Amount', 'FX Rate',
  'Amount (KRW)', 'Type', 'Source', 'Page',
]

type Row = Record<string, string | number>

function tsv(columns: string[], rows: Row[]) {
  return [columns.join('\t'), ...rows.map((r) => columns.map((c) => String(r[c] ?? '')).join('\t'))].join('\n') + '\n'
}

function row(date: string, mapped: string, rawType: string, ticker = '', name = '') {
  const shared = {
    Date: date, Account: '토스증권', Name: name, Currency: 'KRW', 'Native Amount': 1000,
    'Amount (KRW)': 1000, Source: 'toss-transactions-sample.pdf', Page: 1,
  }
  return {
    transaction: { ...shared, Type: mapped, 'Raw Type': rawType, Ticker: ticker, Quantity: 0 } as Row,
    income: { ...shared, Type: rawType, Symbol: ticker } as Row,
  }
}

function securityCheck(rows: ReturnType<typeof row>[]) {
  const dir = mkdtempSync(path.join(tmpdir(), 'dividend-security-'))
  writeSheetPayloads(dir)
  const kr = path.join(dir, 'kr-statements')
  mkdirSync(kr, { recursive: true })
  writeFileSync(path.join(kr, 'transactions.tsv'), tsv(TRANSACTION_COLUMNS, rows.map((r) => r.transaction)), 'utf8')
  writeFileSync(path.join(kr, 'dividends.tsv'), tsv(DIVIDEND_COLUMNS, rows.map((r) => r.income)), 'utf8')
  const dbPath = runIngest(dir, { env: { STOCK_KR_STATEMENTS_DIR: kr }, allowFailure: true })
  const db = new Database(dbPath, { readonly: true })
  return db.prepare('select status, severity, detail from validation_checks where name = ?').get('dividends_name_their_security') as
    | { status: string; severity: string; detail: string }
    | undefined
}

test('a dividend with neither a name nor a code raises a warning with its count and dates', () => {
  const check = securityCheck([
    row('2026-04-02', 'DIVIDEND', '분배금'),
    row('2026-04-08', 'DIVIDEND', '배당금입금'),
    row('2026-04-10', 'DIVIDEND', '배당금입금', '005930', '삼성전자'),
  ])
  assert.equal(check?.status, 'fail')
  assert.equal(check?.severity, 'warning')
  assert.match(String(check?.detail), /^2 dividend row\(s\)/)
  assert.match(String(check?.detail), /2026-04-02 to 2026-04-08/)
  assert.match(String(check?.detail), /토스증권 2/)
})

test('a named dividend and interest with no security pass', () => {
  const check = securityCheck([
    row('2026-04-10', 'DIVIDEND', '배당금입금', '005930', '삼성전자'),
    row('2026-04-11', 'INTEREST', '이자입금'),
  ])
  assert.equal(check?.status, 'pass')
})
