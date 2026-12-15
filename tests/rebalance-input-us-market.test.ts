import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import Database from 'better-sqlite3'

// A Korean broker's sheet files its US securities under market KR; the currency says what they are.
// Invented tickers and amounts throughout; the repository is public.

const dbPath = path.join(mkdtempSync(path.join(tmpdir(), 'rebalance-us-market-')), 'portfolio.db')
const db = new Database(dbPath)
const common = `market text, currency text, base_currency text, brokerage text, account text, ticker text, name text,
  asset_class text default 'security', account_wrapper text default 'taxable', owner text default 'self'`
db.exec(`
create table fx_rates (id integer primary key, from_currency text, to_currency text, rate real, as_of_date text, source text);
create table holdings_all (id integer primary key, ${common}, quantity real, base_cost real, base_market_value real,
  total_cost_krw real, as_of_date text, native_price real, current_price real, native_market_value real);
create table tax_lots_all (id integer primary key, ${common}, fx_rate_to_base real, open_quantity real, native_cost_basis real,
  native_market_value real, native_unrealized_gl real, cost_basis_krw real, acquired_date text, holding_days integer, tax_term text);
create table realized_lots_all (id integer primary key, ${common}, sold_date text, tax_term text, realized_gl_krw real,
  native_realized_gl real, quantity_sold real, acquired_date text, superseded_by text);
create table transactions_all (id integer primary key, ${common}, date text, type text, quantity real, placed_agent text);
create view realized_lots as select * from realized_lots_all where account_wrapper in ('taxable', 'isa') and asset_class = 'security';
create view transactions as select * from transactions_all where account_wrapper in ('taxable', 'isa') and asset_class = 'security';
insert into fx_rates values (1,'USD','KRW',1400,'2026-10-10','x');
`)
const ins = (table: string, columns: string, values: unknown[]) =>
  db.prepare(`insert into ${table} (${columns}) values (${values.map(() => '?').join(',')})`).run(...values)
const who = ['Invented Broker', 'T-1', 'taxable', 'self']
// One US security held under both markets, as a re-imported sheet leaves it, and one filed only under KR.
ins('holdings_all', 'market,currency,base_currency,brokerage,account,ticker,name,account_wrapper,owner,quantity,base_cost,base_market_value,total_cost_krw,as_of_date',
  ['KR', 'USD', 'KRW', 'Invented Broker', 'T-1', 'USAAA', 'USAAA', 'taxable', 'self', 4, 100, 400, 100, '2026-10-14'])
ins('holdings_all', 'market,currency,base_currency,brokerage,account,ticker,name,account_wrapper,owner,quantity,base_cost,base_market_value,total_cost_krw,as_of_date',
  ['US', 'USD', 'KRW', 'Invented Broker', 'T-1', 'USAAA', 'USAAA', 'taxable', 'self', 6, 150, 600, 150, '2026-10-14'])
ins('holdings_all', 'market,currency,base_currency,brokerage,account,ticker,name,account_wrapper,owner,quantity,base_cost,base_market_value,total_cost_krw,as_of_date',
  ['KR', 'KRW', 'KRW', 'Invented Broker', 'T-1', 'KRX1', 'KRX1', 'taxable', 'self', 10, 500, 1000, 500, '2026-10-14'])
ins('tax_lots_all', 'market,currency,base_currency,brokerage,account,ticker,name,account_wrapper,owner,fx_rate_to_base,open_quantity,native_cost_basis,native_market_value,cost_basis_krw,acquired_date,tax_term',
  ['KR', 'USD', 'KRW', ...who.slice(0, 2), 'USAAA', 'USAAA', 'taxable', 'self', 1400, 4, 100, 200, 140_000, '2025-01-02', 'long'])
ins('tax_lots_all', 'market,currency,base_currency,brokerage,account,ticker,name,account_wrapper,owner,fx_rate_to_base,open_quantity,native_cost_basis,native_market_value,cost_basis_krw,acquired_date,tax_term',
  ['KR', 'KRW', 'KRW', ...who.slice(0, 2), 'KRX1', 'KRX1', 'taxable', 'self', 1, 10, 100, 200, 100, '2025-01-02', 'long'])
// A sale of a US security filed under KR, and a purchase of one.
ins('realized_lots_all', 'market,currency,base_currency,brokerage,account,ticker,name,account_wrapper,owner,sold_date,tax_term,realized_gl_krw,native_realized_gl,quantity_sold,acquired_date',
  ['KR', 'USD', 'KRW', ...who.slice(0, 2), 'USSOLD', 'USSOLD', 'taxable', 'self', '2026-03-05', 'long', 280_000, 200, 1, '2025-01-01'])
ins('transactions_all', 'market,currency,base_currency,brokerage,account,ticker,name,account_wrapper,owner,date,type,quantity',
  ['KR', 'USD', 'KRW', ...who.slice(0, 2), 'USAAA', 'USAAA', 'taxable', 'self', '2026-10-01', 'BUY', 1])
ins('transactions_all', 'market,currency,base_currency,brokerage,account,ticker,name,account_wrapper,owner,date,type,quantity',
  ['KR', 'KRW', 'KRW', ...who.slice(0, 2), 'KRX1', 'KRX1', 'taxable', 'self', '2026-10-02', 'BUY', 1])
db.close()

const load = async () => (await import('../lib/adapters/rebalance-input')).getRebalanceInput('2026-10-15', dbPath)

test('a US security filed under market KR is a US position, one per ticker', async () => {
  const input = await load()
  const us = input.positions.filter((p) => p.ticker === 'USAAA')
  assert.deepEqual(us.map((p) => [p.market, p.currency, p.quantity]), [['US', 'USD', 10]])
  assert.equal(input.positions.find((p) => p.ticker === 'KRX1')!.market, 'KR')
})

test('its tax lots, recent buys and realized sales are US-market too', async () => {
  const input = await load()
  assert.deepEqual(input.lots.map((l) => [l.ticker, l.market]), [['USAAA', 'US'], ['KRX1', 'KR']])
  assert.deepEqual(input.recentBuys.map((b) => [b.ticker, b.market]), [['USAAA', 'US'], ['KRX1', 'KR']])
  // The KR-filed US sale feeds Korea's pool and the US-source totals, as a US-market sale does.
  assert.equal(input.ytd.usSourceLongUsd, 200)
  assert.equal(input.ytd.krTaxableGainKrw, 280_000)
})
