import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import Database from 'better-sqlite3'

// node --test runs each file in its own process, so this database is the only one the adapter sees.
const dbPath = path.join(mkdtempSync(path.join(tmpdir(), 'cash-flow-')), 'portfolio.db')
const db = new Database(dbPath)
const flowColumns = `institution text, account text, currency text, date text, amount real, description text,
  counterparty text, category text, rule text, usd_krw_rate real, usd_krw_rate_dated integer`
db.exec(`
create table bank_inflows (${flowColumns});
create table bank_outflows (${flowColumns});
create table dividends (
  date text, account text, ticker text, name text, currency text, native_amount real,
  native_tax_withheld real, type text, source_system text, income_category text,
  usd_krw_rate real, usd_krw_rate_dated integer
);
create table household_flows (currency text, date text, direction text, amount real, source text);
create table bank_statement_coverage (institution text, account text, source text, period_start text, period_end text, sha256 text);
create table cash_balances (institution text, account text, currency text, as_of_date text, balance real, source text, derived integer);
`)
const row = (table: string, date: string, currency: string, amount: number, category: string, description = 'invented', rate: number | null = 1400) =>
  db.prepare(`insert into ${table} values (?,?,?,?,?,?,?,?,?,?,?)`)
    .run('Invented Bank', '000-1', currency, date, amount, description, null, category, null, rate, 1)
// June 2025 is the current month; the household send sits in March, a window no other row touches.
row('bank_inflows', '2025-06-03', 'KRW', 3_000_000, 'salary')
row('bank_outflows', '2025-06-05', 'KRW', 900_000, 'rent')
row('bank_outflows', '2025-06-06', 'KRW', 45_000, 'unclassified', 'INVENTED SHOP')
db.prepare('insert into household_flows values (?,?,?,?,?)').run('KRW', '2025-03-17', 'out', 700_000, 'bank')
db.prepare('insert into bank_statement_coverage values (?,?,?,?,?,?)').run('Invented Bank', '000-1', 'pdf', '2025-05-01', '2025-06-10', 'x')
db.prepare('insert into cash_balances values (?,?,?,?,?,?,?)').run('Invented Bank', '000-1', 'KRW', '2025-06-12', 1, 'pdf', 0)
db.prepare('insert into cash_balances values (?,?,?,?,?,?,?)').run('Invented Bank', '000-2', 'KRW', '2025-06-01', 1, 'pdf', 0)
db.prepare('insert into cash_balances values (?,?,?,?,?,?,?)').run('Invented Bank', '000-3', 'KRW', '2025-06-14', 1, 'est', 1)
db.close()

process.env.STOCK_DB_PATH = dbPath
const NOW = new Date('2025-06-15T12:00:00Z')

test('reads all sources into one result', async () => {
  const { getCashFlow } = await import('../lib/adapters/cash-flow')
  const result = getCashFlow('thisMonth', 'KRW', NOW)
  assert.deepEqual(result.window, { start: '2025-06', end: '2025-06', months: ['2025-06'] })
  assert.equal(result.totals.income, 3_000_000)
  assert.equal(result.totals.expenseParts.rent, 900_000)
  assert.equal(result.totals.expenses, null)
  assert.equal(result.spendingState, 'notPublished')
  assert.equal(result.unclassifiedGroups.length, 1)
  assert.deepEqual(result.unclassifiedGroups[0], { account: result.unclassifiedGroups[0].account, description: 'INVENTED SHOP', currency: 'KRW', count: 1, amount: 45_000 })
  assert.equal(result.unclassified.count, 1)
  // The derived balance row is not a statement; the other two give the account's own reach.
  assert.equal(result.completeThrough, '2025-06-01')
})

test('household flows reach the pool', async () => {
  const { getCashFlow } = await import('../lib/adapters/cash-flow')
  const result = getCashFlow('12m', 'KRW', NOW)
  const march = result.months.find((m) => m.month === '2025-03')!
  assert.equal(march.expenseParts.household, 700_000)
})
