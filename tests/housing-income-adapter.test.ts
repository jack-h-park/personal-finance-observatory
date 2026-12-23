import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import Database from 'better-sqlite3'

// Invented deposits and debits: 2023 salary every month and a year-end incentive each January for
// the year before; recent salary, a bonus, interest, rent and living costs; one statement whose
// reach makes January to September 2026 complete.

const dbPath = path.join(mkdtempSync(path.join(tmpdir(), 'housing-income-')), 'portfolio.db')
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
create table bank_statement_coverage (institution text, account text, source text, period_start text, period_end text, sha256 text);
create table cash_balances (institution text, account text, currency text, as_of_date text, balance real, source text, derived integer);
`)
const row = (table: string, date: string, amount: number, category: string, description = 'EXAMPLE') =>
  db.prepare(`insert into ${table} values (?,?,?,?,?,?,?,?,?,?,?)`).run('Invented Bank', '000-1', 'KRW', date, amount, description, null, category, null, 1000, 1)
for (let m = 1; m <= 12; m++) row('bank_inflows', `2023-${String(m).padStart(2, '0')}-21`, 5_000_000, 'salary', 'EXAMPLE PAYROLL')
row('bank_inflows', '2023-01-31', 10_000_000, 'bonus', 'EXAMPLE YEAR-END INCENTIVE')
row('bank_inflows', '2024-01-31', 30_000_000, 'bonus', 'EXAMPLE YEAR-END INCENTIVE')
for (let m = 1; m <= 12; m++) row('bank_outflows', `2023-${String(m).padStart(2, '0')}-10`, 4_000_000, 'card_bill')
for (let m = 1; m <= 11; m++) {
  const month = `2026-${String(m).padStart(2, '0')}`
  row('bank_inflows', `${month}-21`, 8_000_000, 'salary', 'EXAMPLE PAYROLL')
  row('bank_inflows', `${month}-25`, 100_000, 'interest', '이자 지급')
  row('bank_outflows', `${month}-05`, 2_000_000, 'rent')
  row('bank_outflows', `${month}-06`, 3_000_000, 'living')
}
row('bank_inflows', '2026-01-15', 9_000_000, 'bonus', 'EXAMPLE TEAM BONUS')
row('bank_inflows', '2026-02-27', 400_000, 'expense', 'EXAMPLE EMPLOYER')
db.prepare('insert into bank_statement_coverage values (?,?,?,?,?,?)').run('Invented Bank', '000-1', 'pdf', '2026-01-01', '2026-10-12', 'x')
db.prepare('insert into cash_balances values (?,?,?,?,?,?,?)').run('Invented Bank', '000-1', 'KRW', '2026-10-12', 1, 'pdf', 0)
db.close()

process.env.STOCK_DB_PATH = dbPath
const recordPath = path.join(path.dirname(dbPath), 'housing-spending.json')
process.env.STOCK_HOUSING_SPENDING_PATH = recordPath
const NOW = new Date('2026-12-18T12:00:00Z')
const spending = {
  status: 'available', accounts: { en: new Map(), ko: new Map() }, publicationDate: undefined,
  snapshot: { rows: [], coverage: [], holds: [], reviewIncomplete: false },
} as never
const deps = { spending, rates: new Map() }
// Both modules are imported inside each test, after the database path is set: config reads it when it loads.
const load = async () => ({ ...(await import('../lib/adapters/housing-income')), ...(await import('../lib/housing/settings')) })

test('the recent basis is Cash Flow’s last 12 months, complete months counted, rent left out', async () => {
  const { getHousingBases, DEFAULT_HOUSING_SETTINGS } = await load()
  const b = getHousingBases(NOW, DEFAULT_HOUSING_SETTINGS, deps)
  assert.equal(b.completeThrough, '2026-10-12')
  assert.equal(b.completeCounted, true)
  assert.deepEqual(b.recent.filter((m) => m.counted).map((m) => m.month), ['2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06', '2026-07', '2026-08', '2026-09'])
  const jan = b.recent[0]
  assert.deepEqual(jan, { month: '2026-01', earned: 17_000_000, salary: 8_000_000, payouts: 0, financial: 100_000, expenses: 3_000_000, counted: true })
  assert.equal(b.recent[1].payouts, 400_000)
  assert.equal(b.parts.rent, 2_000_000)
  assert.equal(b.parts.consumption, 3_000_000)
})

test('the 2023 basis carries the average incentive and the recent averages', async () => {
  const { getHousingBases, DEFAULT_HOUSING_SETTINGS } = await load()
  const b = getHousingBases(NOW, { ...DEFAULT_HOUSING_SETTINGS, incentivePattern: 'YEAR-END' }, deps)
  assert.equal(b.korea.length, 12)
  assert.deepEqual(b.korea[0], { month: '2023-01', earned: 25_000_000, salary: 5_000_000, payouts: 0, financial: 100_000, expenses: 4_000_000, counted: true })
  assert.equal(b.korea.reduce((s, m) => s + m.earned, 0), 60_000_000 + 20_000_000)
  assert.deepEqual(b.koreaInfo, { salaryMonths: 12, partial: false, ruleSet: true, ruleMonth: 1, shiftedOutKrw: 10_000_000, shiftedInKrw: 30_000_000, expensesFrom: 'year', cardDetail: false, oneOffKrw: 0, oneOffs: [], recordUnreadable: false,
    incentives: { payments: 2, averageKrw: 20_000_000, low: { year: 2023, krw: 10_000_000 }, high: { year: 2024, krw: 30_000_000 } } })
  assert.equal(b.koreaParts.consumption, 4_000_000)
  assert.equal(b.koreaParts.rent, 0)
})

test('with no rule the 2023 basis is by deposit date, and says so', async () => {
  const { getHousingBases, DEFAULT_HOUSING_SETTINGS } = await load()
  const b = getHousingBases(NOW, DEFAULT_HOUSING_SETTINGS, deps)
  assert.equal(b.koreaInfo.ruleSet, false)
  assert.equal(b.koreaInfo.incentives, null)
  assert.equal(b.korea[0].earned, 15_000_000)
})

test('without a spending snapshot the expenses are unknown', async () => {
  const { getHousingBases, DEFAULT_HOUSING_SETTINGS } = await load()
  const b = getHousingBases(NOW, DEFAULT_HOUSING_SETTINGS, { spending: { status: 'disabled' } as const, rates: new Map() })
  assert.equal(b.spendingState, 'notPublished')
  assert.ok(b.recent.every((m) => m.expenses === null))
  assert.ok(b.korea.every((m) => m.expenses === null))
  assert.equal(b.koreaInfo.expensesFrom, 'recent')
})

test('the spending record corrects 2023 and leaves the recent basis alone', async () => {
  const { getHousingBases, DEFAULT_HOUSING_SETTINGS } = await load()
  const before = getHousingBases(NOW, DEFAULT_HOUSING_SETTINGS, deps)
  const months = Object.fromEntries(before.korea.map((m) => [m.month, 3_000_000]))
  writeFileSync(recordPath, JSON.stringify({ cards: [{ billIncludes: 'EXAMPLE', months }], oneOffs: [{ month: '2023-09', amountKrw: 1_200_000, label: 'Example event' }] }))
  try {
    const b = getHousingBases(NOW, DEFAULT_HOUSING_SETTINGS, deps)
    assert.equal(b.korea[0].expenses, 3_000_000)
    assert.equal(b.korea[8].expenses, 1_800_000)
    assert.equal(b.koreaParts.consumption, 2_900_000)
    assert.equal(b.koreaInfo.cardDetail, true)
    assert.equal(b.koreaInfo.oneOffKrw, 1_200_000)
    assert.deepEqual(b.recent, before.recent)
  } finally {
    rmSync(recordPath)
  }
})
