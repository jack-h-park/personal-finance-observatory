import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import Database from 'better-sqlite3'
import { config } from '@/config'
import { getPensionConfirmations, savePensionConfirmations } from '@/lib/pension-confirmations'
import { runIngest } from './ingest-harness'
import { IRP, writeScenario } from './pension-fixtures'

// Invented figures throughout; the repository is public.

const TODAY = '2026-10-08'

function ingest() {
  const dir = mkdtempSync(path.join(tmpdir(), 'returns-adapter-'))
  const env = writeScenario(dir, { withPensions: true, withChildren: true })
  return runIngest(dir, { env, allowFailure: true })
}

function edit(dbPath: string, sql: string) {
  const db = new Database(dbPath)
  db.exec(sql)
  db.close()
}

async function read(dbPath: string, period: 'all' | 'ytd' = 'all', confirmed = new Set<string>(), usdKrwRate: number | null = 1400) {
  config.stockDbPath = dbPath
  const { getInvestmentReturnInput } = await import('../lib/adapters/portfolio-db')
  return getInvestmentReturnInput(period, TODAY, confirmed, usdKrwRate)
}

test('reads the owner’s positions, sales, income, gold and pensions', async () => {
  const dbPath = ingest()
  const found = await read(dbPath, 'all', new Set([IRP]))
  assert.ok(found)
  const { input, earliest } = found

  const db = new Database(dbPath, { readonly: true })
  const snapshot = db.prepare('select global_base_unrealized_gl as gl from portfolio_snapshots order by snapshot_date desc limit 1').get() as { gl: number }
  db.close()
  const unrealized = input.now.reduce((sum, p) => sum + (p.marketValueKrw == null ? 0 : p.marketValueKrw - p.costKrw), 0)
  assert.ok(input.now.length > 0)
  assert.equal(Math.round(unrealized), Math.round(snapshot.gl))

  assert.deepEqual(input.sales.map((s) => [s.ticker, s.soldDate, s.costKrw, s.realizedKrw]), [['005930', '2026-02-10', 100000, 40000]])
  assert.deepEqual(input.income.filter((i) => i.ticker === '005930').map((i) => i.amountKrw), [3610])
  // 10 g bought for 1,500,000, priced at 160,000 per gram.
  assert.deepEqual(input.gold?.now, { cost: 1500000, pricedCost: 1500000, marketValue: 1600000 })
  // The child's pension account is not the owner's.
  assert.deepEqual(input.pensions.map((p) => p.wrapper).sort(), ['irp', 'pension_savings'])
  const irp = input.pensions.find((p) => p.wrapper === 'irp')!
  assert.equal(irp.confirmed, true)
  assert.equal(input.pensions.find((p) => p.wrapper === 'pension_savings')!.confirmed, false)
  // The fixture's cash row has no cost: cash is carried at its value, never as a gain.
  assert.equal(irp.valueKrw - irp.costKrw, 360_000 + 1_100_000 - 1_300_000)
  assert.equal(irp.holdingWithoutCost, false)
  assert.deepEqual(irp.flows.map((f) => [f.kind, f.amountKrw]), [['contribution', 1000000]])
  assert.ok(earliest.KR && earliest.KR <= '2025-11-20')
  assert.equal(earliest.GOLD, '2026-01-15')
  assert.equal(earliest.IRP, '2026-03-02')
})

test('a superseded lot is not counted', async () => {
  const dbPath = ingest()
  edit(dbPath, "update realized_lots_all set superseded_by = 'filing'")
  assert.deepEqual((await read(dbPath))!.input.sales, [])
})

test('a period with no history before its start has no base', async () => {
  const dbPath = ingest()
  edit(dbPath, "delete from position_snapshots where snapshot_date < (select max(snapshot_date) from position_snapshots); delete from long_period_position_snapshots")
  assert.equal((await read(dbPath, 'ytd'))!.input.base, null)
})

test('the base is the position history at the period start', async () => {
  const dbPath = ingest()
  edit(dbPath, `insert or replace into position_snapshots (snapshot_date, market, ticker, name, quantity, cost_krw, market_value_krw)
    values ('2025-12-31', 'KR', '005930', 'EXAMPLE CO', 10, 500000, 600000)`)
  assert.deepEqual((await read(dbPath, 'ytd'))!.input.base, [{ market: 'KR', ticker: '005930', costKrw: 500000, marketValueKrw: 600000 }])
})

test('a database without position history gives nothing', async () => {
  const dbPath = ingest()
  edit(dbPath, 'drop table position_snapshots; drop table long_period_position_snapshots')
  assert.equal(await read(dbPath), null)
})

test('pension confirmations round-trip and an absent file means none', () => {
  const file = path.join(mkdtempSync(path.join(tmpdir(), 'confirm-')), 'pension-confirmations.json')
  assert.deepEqual([...getPensionConfirmations(file)], [])
  savePensionConfirmations([IRP, IRP], file)
  assert.deepEqual([...getPensionConfirmations(file)], [IRP])
})

test('income is converted at each row’s own rate, as the dividends page does', async () => {
  const dbPath = ingest()
  edit(dbPath, "update dividends_all set currency = 'USD', native_amount = 2, usd_krw_rate = 1000, amount_krw = 9999 where ticker = '005930'")
  assert.deepEqual((await read(dbPath))!.input.income.filter((i) => i.ticker === '005930').map((i) => i.amountKrw), [2000])
})

test('a US value at the period start is restated at today’s rate, like its cost', async () => {
  const dbPath = ingest()
  edit(dbPath, `insert or replace into position_snapshots (snapshot_date, market, ticker, name, quantity, cost_krw, market_value_krw)
      values ('2025-12-31', 'US', 'AAA', 'EXAMPLE', 1, 900, 1000);
    insert into historical_prices (market, ticker, symbol, currency, price_date, close, source) values ('US', 'AAA', 'AAA', 'USD', '2025-12-31', 1, 'test');
    delete from historical_fx_rates; insert into historical_fx_rates (price_date, rate, source) values ('2025-12-31', 1000, 'test')`)
  const value = (found: Awaited<ReturnType<typeof read>>) => found!.input.base!.find((p) => p.ticker === 'AAA')!.marketValueKrw
  assert.equal(value(await read(dbPath, 'ytd', new Set(), 1200)), 1200)
  assert.equal(value(await read(dbPath, 'ytd', new Set(), null)), null)
})

test('gold first traded after the period start has no start value', async () => {
  const found = (await read(ingest(), 'ytd'))!
  assert.equal(found.input.gold?.base, null)
  assert.ok(found.input.historyFrom?.KR)
})
