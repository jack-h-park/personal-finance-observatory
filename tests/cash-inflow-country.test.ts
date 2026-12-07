import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import Database from 'better-sqlite3'

// Invented credits at a flat 1,000 KRW/USD. A country is where the account is.
const dbPath = path.join(mkdtempSync(path.join(tmpdir(), 'cash-inflow-country-')), 'portfolio.db')
const db = new Database(dbPath)
db.exec(`
create table bank_inflows (
  institution text, account text, currency text, date text, amount real, description text,
  counterparty text, category text, rule text, rule_note text, usd_krw_rate real, usd_krw_rate_dated integer
);
create table dividends (
  market text, date text, account text, ticker text, name text, currency text, native_amount real,
  native_tax_withheld real, type text, source_system text, income_category text,
  usd_krw_rate real, usd_krw_rate_dated integer, brokerage text
);
`)
const bank = db.prepare('insert into bank_inflows values (?,?,?,?,?,?,?,?,?,?,?,?)')
const put = (institution: string, currency: string, amount: number, category: string, description = 'EXAMPLE') =>
  bank.run(institution, `Invented ${institution}`, currency, '2025-03-20', amount, description, '', category, null, null, 1000, 1)
put('hana', 'USD', 3, 'interest')
put('chase', 'USD', 4, 'interest')
put('tossbank', 'KRW', 500, 'unclassified', 'KR SENDER')
put('boa', 'USD', 1, 'unclassified', 'US SENDER')
put('invented-bank', 'KRW', 7, 'interest')
const div = db.prepare('insert into dividends values (?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
// A US stock held at a Korean broker is Korean here: the account is in Korea.
div.run('KR', '2025-03-15', 'Invented KR Broker', 'AAA', 'Invented ETF', 'USD', 10, null, null, 'invented', 'dividend', 1000, 1, 'Invented KR Broker')
div.run('US', '2025-03-16', 'Invented US Broker', 'BBB', 'Invented Fund', 'USD', 20, null, null, 'invented', 'dividend', 1000, 1, 'Invented US Broker')
// A crypto row's market names neither country, so its venue does. These sit in April, outside the figures above.
div.run('CRYPTO', '2025-04-02', 'Bithumb', 'KRW', 'KRW', 'KRW', 100, null, 'INTEREST', 'invented', 'interest', 1000, 1, 'Bithumb')
div.run('CRYPTO', '2025-04-03', 'Robinhood 0000', 'USD', 'USD', 'USD', 2, null, 'INTEREST', 'invented', 'interest', 1000, 1, 'Robinhood')
db.close()

process.env.STOCK_DB_PATH = dbPath
const NOW = new Date('2025-04-30T12:00:00Z')

test('financial income is split by the country of the account, not by currency', async () => {
  const { getCashInflow } = await import('../lib/adapters/portfolio-db')
  const { totals } = getCashInflow('month', 'KRW', NOW)
  assert.deepEqual([totals.financialByCountry.KR.amount, totals.financialByCountry.US.amount], [13_100, 26_000])
  assert.equal(totals.financialByCountry.KR.monthlyAverage, 13_000 / 11)
  // A bank with no known country counts in the total and in neither country.
  assert.equal(totals.groups.financial.amount, 13_100 + 26_000 + 7)
})

test('the country scope narrows totals, rows, counts and the unclassified list', async () => {
  const { getCashInflow, getCashInflowRows, getCashInflowUnclassified } = await import('../lib/adapters/portfolio-db')
  const kr = getCashInflow('month', 'KRW', NOW, 'All', { country: 'KR' })
  assert.equal(kr.totals.rangeTotal, 13_100)
  assert.equal(kr.unclassifiedCount, 1)
  assert.equal(getCashInflow('month', 'KRW', NOW, 'All', { country: 'US' }).totals.rangeTotal, 26_000)
  assert.deepEqual(getCashInflowRows('2025-03', 'KRW', ['dividend', 'interest'], { country: 'US' }).map((r) => r.account), ['Invented US Broker', 'Invented chase'])
  assert.deepEqual(getCashInflowUnclassified('KRW', { country: 'KR' }, NOW).map((g) => g.description), ['KR SENDER'])
  assert.deepEqual(getCashInflowUnclassified('KRW', { country: 'US' }, NOW).map((g) => g.description), ['US SENDER'])
})

test('a crypto venue gives its rows a country', async () => {
  const { getCashInflowRows } = await import('../lib/adapters/portfolio-db')
  const accounts = (country: 'KR' | 'US') => getCashInflowRows('2025-04', 'KRW', ['interest'], { country }).map((r) => r.account)
  assert.deepEqual(accounts('KR'), ['Bithumb'])
  assert.deepEqual(accounts('US'), ['Robinhood 0000'])
})

test('every institution the bank extractor writes has a country', async () => {
  const { BANK_INSTITUTION_COUNTRY } = await import('../lib/adapters/portfolio-db')
  const source = readFileSync(path.join(process.cwd(), 'scripts/extract-bank-statements.py'), 'utf8')
  const families = source.slice(source.indexOf('FAMILIES = ['), source.indexOf('# Which files a family reads'))
  const institutions = [...families.matchAll(/^\s*\(["'][a-z-]+-["'], ["']([a-z-]+)["']/gm)].map((m) => m[1])
  assert.ok(institutions.length >= 10)
  assert.deepEqual(institutions.filter((name) => !BANK_INSTITUTION_COUNTRY[name]), [])
})
