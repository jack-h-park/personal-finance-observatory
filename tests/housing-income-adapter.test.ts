import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import Database from 'better-sqlite3'

// Invented deposits: 2023 salary every month, a year-end incentive each January for the year
// before, recent salary, and monthly interest.

const dbPath = path.join(mkdtempSync(path.join(tmpdir(), 'housing-income-')), 'portfolio.db')
const db = new Database(dbPath)
db.exec(`
create table bank_inflows (
  institution text, account text, currency text, date text, amount real, description text,
  counterparty text, category text, rule text, rule_note text, usd_krw_rate real, usd_krw_rate_dated integer
);
create table dividends (
  date text, account text, ticker text, name text, currency text, native_amount real,
  native_tax_withheld real, type text, source_system text, income_category text,
  usd_krw_rate real, usd_krw_rate_dated integer
);
`)
const bank = db.prepare('insert into bank_inflows values (?,?,?,?,?,?,?,?,?,?,?,?)')
for (let m = 1; m <= 12; m++) {
  bank.run('mg', 'Invented Checking', 'KRW', `2023-${String(m).padStart(2, '0')}-21`, 5_000_000, 'EXAMPLE PAYROLL', '', 'salary', 'salary', null, 1000, 1)
}
bank.run('mg', 'Invented Checking', 'KRW', '2023-01-31', 10_000_000, 'EXAMPLE YEAR-END INCENTIVE', '', 'bonus', 'bonus', null, 1000, 1)
bank.run('mg', 'Invented Checking', 'KRW', '2024-01-31', 30_000_000, 'EXAMPLE YEAR-END INCENTIVE', '', 'bonus', 'bonus', null, 1000, 1)
for (let m = 1; m <= 12; m++) {
  const month = m <= 11 ? `2026-${String(m).padStart(2, '0')}` : '2025-12'
  bank.run('mg', 'Invented Checking', 'KRW', `${month}-21`, 8_000_000, 'EXAMPLE PAYROLL', '', 'salary', 'salary', null, 1000, 1)
  bank.run('mg', 'Invented Checking', 'KRW', `${month}-25`, 100_000, '이자 지급', '', 'interest', null, null, 1000, 1)
}
db.close()

process.env.STOCK_DB_PATH = dbPath
const NOW = new Date('2026-12-18T12:00:00Z')
// Both modules are imported inside each test, after the database path is set: config reads it when it loads.
const load = async () => ({ ...(await import('../lib/adapters/housing-income')), ...(await import('../lib/housing/settings')) })

test('the 2023 basis counts the year-end incentive in the year it was earned', async () => {
  const { getHousingIncome, DEFAULT_HOUSING_SETTINGS } = await load()
  const income = getHousingIncome(NOW, { ...DEFAULT_HOUSING_SETTINGS, incentivePattern: 'YEAR-END' })
  assert.equal(income.korea.earnedMonthlyKrw, (60_000_000 + 30_000_000) / 12)
  assert.equal(income.korea.partial, false)
  assert.equal(income.korea.salaryMonths, 12)
  assert.equal(income.korea.ruleSet, true)
  assert.equal(income.korea.shiftedOutKrw, 10_000_000)
  assert.equal(income.korea.shiftedInKrw, 30_000_000)
})

test('with no rule the 2023 basis is the calendar year, and says so', async () => {
  const { getHousingIncome, DEFAULT_HOUSING_SETTINGS } = await load()
  const income = getHousingIncome(NOW, DEFAULT_HOUSING_SETTINGS)
  assert.equal(income.korea.ruleSet, false)
  assert.equal(income.korea.earnedMonthlyKrw, (60_000_000 + 10_000_000) / 12)
})

test('the recent basis and financial income are the last 12 completed months', async () => {
  const { getHousingIncome, DEFAULT_HOUSING_SETTINGS } = await load()
  const income = getHousingIncome(NOW, DEFAULT_HOUSING_SETTINGS)
  assert.equal(income.recent.months, 11)
  assert.equal(income.recent.earnedMonthlyKrw, 8_000_000)
  assert.equal(income.financial.monthlyKrw, 100_000)
})

test('a recent window with no salary or bonus is no earned income, not zero', async () => {
  const { getHousingIncome, DEFAULT_HOUSING_SETTINGS } = await load()
  // Two years after the invented deposits: the window has months and interest, but no pay.
  const income = getHousingIncome(new Date('2028-12-18T12:00:00Z'), DEFAULT_HOUSING_SETTINGS)
  assert.equal(income.recent.earnedMonthlyKrw, null)
})
