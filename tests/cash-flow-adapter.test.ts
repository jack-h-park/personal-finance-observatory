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
// May 2025 (lastMonth) holds the conversion rows; each carries its own rate except the last.
row('bank_outflows', '2025-05-10', 'USD', 100, 'rent', 'invented', 1400)
row('bank_outflows', '2025-05-11', 'KRW', 280_000, 'rent', 'invented', 1400)
row('bank_outflows', '2025-05-12', 'USD', 50, 'tax', 'invented', null)
// A premium debited on the last day of May that the ledger posts on 2 June: the same money.
row('bank_outflows', '2025-05-31', 'KRW', 77_000, 'insurance')
// Close enough to May to be read for overlap, but not May's.
row('bank_outflows', '2025-04-29', 'KRW', 12_000, 'unclassified', 'APRIL SHOP')
const hf = db.prepare('insert into household_flows values (?,?,?,?,?)')
hf.run('USD', '2025-03-18', 'out', 500, 'bank')
hf.run('USD', '2025-06-02', 'out', 100, 'bank')
db.prepare('insert into household_flows values (?,?,?,?,?)').run('KRW', '2025-03-17', 'out', 700_000, 'bank')
db.prepare('insert into bank_statement_coverage values (?,?,?,?,?,?)').run('Invented Bank', '000-1', 'pdf', '2025-05-01', '2025-06-10', 'x')
db.prepare('insert into cash_balances values (?,?,?,?,?,?,?)').run('Invented Bank', '000-1', 'KRW', '2025-06-12', 1, 'pdf', 0)
db.prepare('insert into cash_balances values (?,?,?,?,?,?,?)').run('Invented Bank', '000-2', 'KRW', '2025-06-01', 1, 'pdf', 0)
db.prepare('insert into cash_balances values (?,?,?,?,?,?,?)').run('Invented Bank', '000-3', 'KRW', '2025-06-14', 1, 'est', 1)
db.close()

process.env.STOCK_DB_PATH = dbPath
const NOW = new Date('2025-06-15T12:00:00Z')
const fx = (entries: Record<string, number>) =>
  new Map(Object.entries(entries).map(([date, rate]) => [date, { date, rate, source: 'invented' }]))
const disabled = { status: 'disabled' } as const
const available = (publicationDate?: string) => ({
  status: 'available', accounts: { en: new Map(), ko: new Map() }, publicationDate,
  snapshot: { rows: [], coverage: [], holds: [], reviewIncomplete: false },
}) as never

test('reads all sources into one result', async () => {
  const { getCashFlow } = await import('../lib/adapters/cash-flow')
  const result = getCashFlow('thisMonth', 'KRW', NOW, { spending: disabled })
  assert.deepEqual(result.window, { start: '2025-06', end: '2025-06', months: ['2025-06'] })
  assert.equal(result.totals.income, 3_000_000)
  assert.equal(result.totals.expenseParts.rent, 900_000)
  assert.equal(result.totals.expenses, null)
  assert.equal(result.spendingState, 'notPublished')
  assert.equal(result.unclassifiedGroups.length, 1)
  assert.deepEqual(result.unclassifiedGroups[0], { account: 'Invented Bank · 000-1', description: 'INVENTED SHOP', currency: 'KRW', count: 1, amount: 45_000 })
  assert.equal(result.unclassified.count, 1)
  // The derived balance row is not a statement; the other two give the account's own reach.
  assert.equal(result.completeThrough, '2025-06-01')
})

test('household flows reach the pool', async () => {
  const { getCashFlow } = await import('../lib/adapters/cash-flow')
  const result = getCashFlow('12m', 'KRW', NOW, { spending: disabled, rates: fx({}) })
  const march = result.months.find((m) => m.month === '2025-03')!
  assert.equal(march.expenseParts.household, 700_000)
})

test('a USD outflow under KRW display is amount times its own rate, and one with no rate is counted and left out', async () => {
  const { getCashFlow } = await import('../lib/adapters/cash-flow')
  const result = getCashFlow('lastMonth', 'KRW', NOW, { spending: disabled, rates: fx({}) })
  assert.equal(result.totals.expenseParts.rent, 100 * 1400 + 280_000)
  assert.equal(result.totals.expenseParts.tax, 0)
  assert.equal(result.missingFx, 1)
})

test('a KRW outflow under USD display is amount divided by its own rate', async () => {
  const { getCashFlow } = await import('../lib/adapters/cash-flow')
  const result = getCashFlow('lastMonth', 'USD', NOW, { spending: disabled, rates: fx({}) })
  assert.equal(result.totals.expenseParts.rent, 100 + 280_000 / 1400)
  assert.equal(result.totals.expenseParts.tax, 50)
})

test('household months convert at the month-end rate, and the month in progress at today', async () => {
  const { getCashFlow } = await import('../lib/adapters/cash-flow')
  const rates = fx({ '2025-03-31': 1450, '2025-06-15': 1500, '2025-06-30': 9999 })
  const krw = getCashFlow('12m', 'KRW', NOW, { spending: disabled, rates })
  assert.equal(krw.months.find((m) => m.month === '2025-03')!.expenseParts.household, 700_000 + 500 * 1450)
  assert.equal(krw.pendingHousehold, 100 * 1500)
  const usd = getCashFlow('12m', 'USD', NOW, { spending: disabled, rates })
  assert.equal(usd.months.find((m) => m.month === '2025-03')!.expenseParts.household, Math.round((500 + 700_000 / 1450) * 100) / 100)
})

test('spendingState follows the spending read, and its publication date bounds completeThrough', async () => {
  const { getCashFlow } = await import('../lib/adapters/cash-flow')
  const base = { rates: fx({}) }
  assert.equal(getCashFlow('thisMonth', 'KRW', NOW, { ...base, spending: disabled }).spendingState, 'notPublished')
  assert.equal(getCashFlow('thisMonth', 'KRW', NOW, { ...base, spending: { status: 'unavailable' } }).spendingState, 'unreadable')
  const ok = getCashFlow('thisMonth', 'KRW', NOW, { ...base, spending: available('2025-05-20') })
  assert.equal(ok.spendingState, 'available')
  assert.equal(ok.completeThrough, '2025-05-20')
  assert.notEqual(ok.totals.expenses, null)
})

test('an outflow just before the window still pairs with a ledger purchase inside it', async () => {
  const { getCashFlow } = await import('../lib/adapters/cash-flow')
  const purchase = { id: 'p1', accountId: 'a', postedDate: '2025-06-02', activityDate: '2025-06-02', currency: 'KRW', amountMinor: -77_000, kind: 'purchase', description: 'x' }
  const spending = {
    status: 'available', accounts: { en: new Map(), ko: new Map() }, publicationDate: '2025-06-10',
    snapshot: { rows: [purchase], coverage: [], holds: [], reviewIncomplete: false },
  } as never
  const deps = { rates: fx({}), spending }
  const month = getCashFlow('thisMonth', 'KRW', NOW, deps)
  const year = getCashFlow('12m', 'KRW', NOW, deps)
  const june = year.months.find((m) => m.month === '2025-06')!
  assert.equal(month.months[0].expenses, june.expenses)
  assert.equal(month.months[0].expenseParts.consumption, 0)
  assert.equal(month.droppedOverlaps, 1)
  // The pairing outflow outside the window is not counted in it, nor listed.
  assert.equal(month.totals.expenseParts.insurance, 0)
})

test('unclassified groups list only rows inside the window', async () => {
  const { getCashFlow } = await import('../lib/adapters/cash-flow')
  const result = getCashFlow('lastMonth', 'KRW', NOW, { spending: disabled, rates: fx({}) })
  assert.deepEqual(result.unclassifiedGroups, [])
  assert.deepEqual(result.unclassified, { count: 0, amount: 0 })
})

test('the earliest ledger coverage date reaches the domain', async () => {
  const { getCashFlow } = await import('../lib/adapters/cash-flow')
  const spending = {
    status: 'available', accounts: { en: new Map(), ko: new Map() }, publicationDate: '2025-06-10',
    snapshot: {
      rows: [], holds: [], reviewIncomplete: false,
      coverage: [
        { accountId: 'a', currency: 'KRW', first: '2025-05-20', last: '2025-06-09', count: 3 },
        { accountId: 'b', currency: 'USD', first: '2025-05-10', last: '2025-06-09', count: 2 },
      ],
    },
  } as never
  const result = getCashFlow('3m', 'KRW', NOW, { rates: fx({}), spending })
  const complete = Object.fromEntries(result.months.map((m) => [m.month, m.complete]))
  assert.deepEqual(complete, { '2025-04': false, '2025-05': true, '2025-06': false })
})
