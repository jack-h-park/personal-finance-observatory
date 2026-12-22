import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import Database from 'better-sqlite3'
import { config } from '@/config'
import { childTaxYear, pficBlocks, type ChildTaxInput } from '../lib/child-tax'
import { CHILD_TAX_FILES, childTaxFile } from '../lib/child-tax-export'
import { runIngest } from './ingest-harness'
import { CHILD_LABEL, CHILD_OWNER, CHILD_PENSION, writeScenario } from './pension-fixtures'

// A child's US filing checks. Every account, fund and amount here is invented.

const ACCOUNT = 'Example pension'
const FUND = { account: ACCOUNT, ticker: '000001', name: 'Example fund' }
const buy = (date: string, quantity: number) => ({ ...FUND, date, type: 'BUY', quantity })
const paid = (date: string, amountKrw: number, krwPerUsd: number | null = 1000) => ({ ...FUND, date, kind: 'dividend' as const, amountKrw, krwPerUsd })
const context = { year: 2025, rate: { krwPerUsd: 1000, date: '2025-12-31', treasury: true }, priceAt: () => ({ close: 10_000, date: '2025-12-30' }) }

function input(over: Partial<ChildTaxInput> = {}): ChildTaxInput {
  return {
    owner: 'child:a', label: 'Child A',
    accounts: [{ account: ACCOUNT, fromOpening: true, points: [{ date: '2024-02-01', valueKrw: 1_000_000 }, { date: '2025-06-01', valueKrw: 9_000_000 }, { date: '2026-03-01', valueKrw: 8_000_000 }] }],
    income: [paid('2024-06-01', 100_000), paid('2025-06-01', 100_000)],
    trades: [buy('2024-02-01', 100)],
    funds: [{ ...FUND, quantity: 100 }],
    dataThrough: '2026-03-01',
    ...over,
  }
}
const verdicts = (value: ReturnType<typeof childTaxYear>) => Object.fromEntries(value.checks.map((check) => [check.key, check.verdict]))
const check = (value: ReturnType<typeof childTaxYear>, key: string) => value.checks.find((row) => row.key === key)!

test('a finished year below every threshold needs nothing', () => {
  const year = childTaxYear(input(), context)
  assert.equal(year.complete, true)
  assert.deepEqual(verdicts(year), { income: 'under', kiddie: 'under', pfic: 'under', fbar: 'under' })
  assert.equal(check(year, 'income').valueUsd, 100)
  assert.equal(check(year, 'pfic').valueUsd, 1000)
  assert.equal(check(year, 'fbar').valueUsd, 9000)
})

test('each threshold is exceeded only above it, and the kiddie-tax one is twice the filing one', () => {
  const at = (usd: number) => verdicts(childTaxYear(input({ income: [paid('2025-06-01', usd * 1000)], trades: [buy('2025-01-02', 100)] }), context))
  assert.deepEqual([at(1350).income, at(1351).income], ['under', 'over'])
  assert.deepEqual([at(2700).kiddie, at(2701).kiddie], ['under', 'over'])
  const held = (quantity: number) => verdicts(childTaxYear(input({ income: [], trades: [buy('2024-02-01', quantity)], funds: [{ ...FUND, quantity }] }), context)).pfic
  assert.deepEqual([held(2500), held(2501)], ['under', 'over'])
  const balance = (valueKrw: number) => verdicts(childTaxYear(input({ accounts: [{ account: ACCOUNT, fromOpening: true, points: [{ date: '2025-01-01', valueKrw }, { date: '2025-12-31', valueKrw: 1 }] }] }), context)).fbar
  assert.deepEqual([balance(10_000_000), balance(10_000_001)], ['under', 'over'])
})

test('a year the data does not finish is only "so far", and a missing figure is never "under"', () => {
  assert.deepEqual(verdicts(childTaxYear(input({ dataThrough: '2025-10-01' }), context)), { income: 'so_far', kiddie: 'so_far', pfic: 'so_far', fbar: 'so_far' })
  assert.equal(verdicts(childTaxYear(input({ income: [paid('2025-06-01', 100_000, null)] }), context)).income, 'unknown')
  assert.equal(verdicts(childTaxYear(input(), { ...context, priceAt: () => null })).pfic, 'unknown')
  assert.deepEqual(verdicts(childTaxYear(input(), { ...context, rate: null })).fbar, 'unknown')
  // Trades that do not add up to the holding cannot date the shares.
  assert.equal(verdicts(childTaxYear(input({ funds: [{ ...FUND, quantity: 120 }] }), context)).pfic, 'unknown')
  // A history that starts part-way through a finished year may have missed the maximum.
  const late = [{ account: ACCOUNT, fromOpening: false, points: [{ date: '2025-05-01', valueKrw: 1_000 }, { date: '2026-01-02', valueKrw: 1_000 }] }]
  assert.equal(verdicts(childTaxYear(input({ accounts: late }), context)).fbar, 'unknown')
  assert.equal(verdicts(childTaxYear(input({ accounts: [{ ...late[0], fromOpening: true }] }), context)).fbar, 'under')
  assert.equal(verdicts(childTaxYear(input({ dataThrough: '2031-01-01' }), { ...context, year: 2030 })).income, 'unknown')
})

test('an excess distribution or a sale needs Form 8621 below the value threshold', () => {
  const excess = childTaxYear(input({ income: [paid('2024-06-01', 100_000), paid('2025-06-01', 200_000)] }), context)
  assert.deepEqual([check(excess, 'pfic').verdict, check(excess, 'pfic').reason], ['over', 'excess'])
  // 200,000 against 125% of 100,000.
  assert.equal(excess.funds[0].excessKrw, 75_000)
  const sale = childTaxYear(input({ trades: [buy('2024-02-01', 100), { ...buy('2025-03-01', 40), type: 'SELL' }], funds: [{ ...FUND, quantity: 60 }] }), context)
  assert.deepEqual([check(sale, 'pfic').verdict, check(sale, 'pfic').reason, sale.funds[0].quantity], ['over', 'sale', 60])
  assert.equal(sale.blocks.length, 0)
})

test('line 15 is worked out for each purchase date, so growing a position is not an excess distribution', () => {
  // The same 100 won a share each year; the second block doubles the total paid.
  const purchases = [{ date: '2024-02-01', quantity: 100 }, { date: '2025-01-10', quantity: 100 }]
  const [first, second] = pficBlocks(FUND, purchases, [paid('2024-06-01', 10_000), paid('2025-06-01', 20_000)], 2025)
  assert.deepEqual([first.line15aKrw, first.line15bKrw, first.priorYears, first.line15dKrw, first.excessKrw], [10_000, 10_000, 1, 12_500, 0])
  assert.deepEqual([second.line15aKrw, second.line15bKrw, second.priorYears, second.line15dKrw, second.excessKrw], [10_000, 0, 0, null, 0])
})

test('line 15b reaches back three years, and a 31 December purchase starts its holding period the next year', () => {
  const years = [2021, 2022, 2023, 2024, 2025].map((year) => paid(`${year}-06-01`, 1_000 * (year - 2020)))
  const [block] = pficBlocks(FUND, [{ date: '2020-02-01', quantity: 10 }], years, 2025)
  assert.deepEqual([block.line15bKrw, block.priorYears, block.line15cKrw, block.excessKrw], [9_000, 3, 3_000, 1_250])
  assert.equal(block.excessUsd, 1.25)
  assert.equal(pficBlocks(FUND, [{ date: '2024-12-31', quantity: 10 }], [], 2025)[0].priorYears, 0)
})

test('the files name no account or child, and the notes carry each result', () => {
  const year = childTaxYear(input({ income: [paid('2024-06-01', 100_000), { ...paid('2025-06-01', 200_000), name: '=Example, fund' }] }), context)
  for (const file of CHILD_TAX_FILES) {
    const text = childTaxFile(year, file)
    assert.ok(!text.includes(ACCOUNT) && !text.includes('Child A') && !text.includes('child:a'), file)
  }
  assert.match(childTaxFile(year, 'income'), /2025-06-01,dividend,000001,"'=Example, fund",200000,1000,200\.00,Account A\r\n$/)
  assert.match(childTaxFile(year, 'blocks'), /2024-02-01,100,200000,200\.00,100000,1,100000,125000,75000,75\.00,Account A/)
  assert.match(childTaxFile(year, 'notes'), /Form 8621, year-end PFIC value: USD 1000\.00, threshold USD 25000: needed \(needed because of an excess distribution\)/)
})

test("the adapter reads the child's rows only", async () => {
  const { getChildTax } = await import('../lib/adapters/child-tax')
  const dir = mkdtempSync(path.join(tmpdir(), 'child-tax-'))
  const env = writeScenario(dir, { withPensions: true, withChildren: true, childHistory: true, childPrices: true })
  config.stockDbPath = runIngest(dir, { env, allowFailure: true })
  const { children, years } = getChildTax(2026)
  assert.deepEqual(years, [2026])
  assert.deepEqual(children.map((child) => [child.owner, child.label, child.complete]), [[CHILD_OWNER, CHILD_LABEL, false]])
  const [child] = children
  assert.deepEqual(child.income.map((row) => [row.date, row.kind, row.amountKrw]), [['2026-06-01', 'dividend', 10_100]])
  assert.deepEqual(child.funds.map((fund) => [fund.ticker, fund.quantity, fund.distributionsKrw, fund.excessKrw]), [['069500', 5, 10_100, 0]])
  assert.deepEqual(child.accounts.map((account) => account.account), [CHILD_PENSION])
  const db = new Database(config.stockDbPath)
  db.exec("update holdings_all set owner = 'self'; update pension_points set owner = 'self'; update transactions_all set owner = 'self'; update dividends_all set owner = 'self'")
  db.close()
  assert.deepEqual(getChildTax(2026).children, [])
})

test('the export route serves each file and refuses anything else', async () => {
  const { GET } = await import('../app/taxes/children/export/route')
  const dir = mkdtempSync(path.join(tmpdir(), 'child-tax-route-'))
  const env = writeScenario(dir, { withPensions: true, withChildren: true, childHistory: true, childPrices: true })
  config.stockDbPath = runIngest(dir, { env, allowFailure: true })
  const get = (query: string) => GET(new Request(`http://localhost/taxes/children/export?${query}`))
  for (const file of CHILD_TAX_FILES) {
    const response = await get(`child=1&year=2026&file=${file}`)
    assert.equal(response.status, 200, file)
    assert.equal(response.headers.get('cache-control'), 'no-store')
    assert.match(response.headers.get('content-disposition') ?? '', new RegExp(`child-1-tax-2026-${file}\\.(csv|txt)`))
  }
  for (const query of ['', 'child=2&year=2026&file=income', 'child=1&year=2019&file=income', 'child=1&year=2026&file=other', 'child=0&year=2026&file=income']) {
    assert.equal((await get(query)).status, 404, query)
  }
})
