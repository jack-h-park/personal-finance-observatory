import assert from 'node:assert/strict'
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test, { after } from 'node:test'
import Database from 'better-sqlite3'

// Invented tickers, accounts and amounts throughout; the repository is public.

const dir = mkdtempSync(path.join(tmpdir(), 'cash-raise-input-'))
after(() => rmSync(dir, { recursive: true, force: true }))
const file = (name: string) => path.join(dir, name)
const example = (name: string) => path.join(process.cwd(), 'data', name)

// Set before anything imports the config.
process.env.STOCK_KR_PRICES_PATH = file('kr-prices.json')
process.env.STOCK_TAX_POLICY_PATH = file('tax-policy.json')
process.env.STOCK_ALLOCATION_POLICY_PATH = file('allocation-policy.json')
process.env.STOCK_CASH_RAISE_EXCLUSIONS_PATH = file('exclusions.json')
copyFileSync(example('tax-policy.example.json'), file('tax-policy.json'))
writeFileSync(
  file('kr-prices.json'),
  JSON.stringify({ prices: ['111111', '333333', '444444', '555555', '666666'].map((ticker) => ({ ticker, instrumentType: 'EQUITY' })).concat({ ticker: '222222', instrumentType: 'ETF' }) })
)
writeFileSync(file('exclusions.json'), JSON.stringify({ krTickers: [] }))

const dbPath = file('portfolio.db')
const db = new Database(dbPath)
const common = `market text, currency text, base_currency text, brokerage text, account text, ticker text, name text,
  asset_class text default 'security', account_wrapper text default 'taxable', owner text default 'self'`
db.exec(`
create table fx_rates (id integer primary key, from_currency text, to_currency text, rate real, as_of_date text, source text);
create table cash_balances (id integer primary key, institution text, account text, owner text default 'self', kind text,
  currency text, as_of_date text, balance real, source text);
create table brokerage_cash (id integer primary key, institution text, account text, pool text, currency text,
  as_of_date text, balance real, source text, account_wrapper text, asset_class text);
create table account_owners (account text, owner text, owner_label text);
create table holdings_all (id integer primary key, ${common}, quantity real, base_cost real, base_market_value real,
  total_cost_krw real, as_of_date text, native_price real, current_price real, native_market_value real);
create table tax_lots_all (id integer primary key, ${common}, fx_rate_to_base real, open_quantity real, native_cost_basis real,
  native_market_value real, native_unrealized_gl real, cost_basis_krw real, acquired_date text, holding_days integer, tax_term text);
create table realized_lots_all (id integer primary key, ${common}, sold_date text, tax_term text, realized_gl_krw real,
  native_realized_gl real, quantity_sold real, acquired_date text, superseded_by text);
create table transactions_all (id integer primary key, ${common}, date text, type text, quantity real, placed_agent text);
create view realized_lots as select * from realized_lots_all where account_wrapper in ('taxable', 'isa') and asset_class = 'security';
create view transactions as select * from transactions_all where account_wrapper in ('taxable', 'isa') and asset_class = 'security';
create table validation_checks (id integer primary key, name text, status text, detail text, severity text, scope text default 'stock');
`)

type Seed = { ticker: string; account?: string; brokerage?: string; wrapper?: string; owner?: string; market?: string; currency?: string }
const holding = db.prepare(
  `insert into holdings_all (market,currency,base_currency,brokerage,account,ticker,name,account_wrapper,owner,quantity,
     base_cost,base_market_value,total_cost_krw,as_of_date,native_price)
   values (@market,@currency,'KRW',@brokerage,@account,@ticker,@ticker,@wrapper,@owner,@quantity,500,1000,500,@asOf,@price)`
)
const lot = db.prepare(
  `insert into tax_lots_all (market,currency,base_currency,brokerage,account,ticker,name,account_wrapper,owner,fx_rate_to_base,
     open_quantity,native_cost_basis,native_market_value,cost_basis_krw,acquired_date)
   values (@market,@currency,'KRW',@brokerage,@account,@ticker,@ticker,@wrapper,@owner,1,@quantity,50,@value,50,@acquired)`
)
const defaults = { account: 'T-1', brokerage: 'Invented Broker', wrapper: 'taxable', owner: 'self', market: 'KR', currency: 'KRW' }
const hold = (s: Seed & { quantity?: number; asOf?: string; price?: number | null }) =>
  holding.run({ ...defaults, quantity: 10, asOf: '2026-12-04', price: 100, ...s })
const buyLot = (s: Seed & { quantity?: number; value?: number | null; acquired?: string }) =>
  lot.run({ ...defaults, quantity: 10, value: 1000, acquired: '2024-01-02', ...s })
/** A holding of ten and one lot that covers it. */
const both = (s: Seed) => { hold(s); buyLot(s) }

both({ ticker: '111111' })
// A USD security whose sheet lot says KR and carries no value of its own, as the ingest writes it.
hold({ ticker: 'USDX', market: 'US', currency: 'USD', asOf: '2026-12-01' })
buyLot({ ticker: 'USDX', currency: 'USD', value: null, quantity: 4, acquired: '2025-03-01' })
buyLot({ ticker: 'USDX', currency: 'USD', value: null, quantity: 6, acquired: '2024-03-01' })
both({ ticker: 'RHX', brokerage: 'Robinhood', account: 'R-1', market: 'US', currency: 'USD' })
both({ ticker: '333333', account: 'I-1', wrapper: 'irp' })
both({ ticker: '666666', account: 'C-1', owner: 'child:kid' })
both({ ticker: '555555', account: 'S-1', wrapper: 'isa' })
hold({ ticker: '444444' })
buyLot({ ticker: '444444', quantity: 8 })
both({ ticker: '222222' })

db.exec(`
insert into account_owners values ('C-1','child:kid','Kid');
insert into fx_rates values (1,'USD','KRW',1400,'2026-12-04','x');
insert into cash_balances (institution,account,owner,kind,currency,as_of_date,balance,source) values
  ('Invented Bank','B-1','self','cma','KRW','2026-12-03',500000,'x'),
  ('Invented Bank','B-9','child:kid','savings','KRW','2026-12-03',9000000,'x'),
  ('chase','CH-1','self','checking','USD','2026-12-03',1000,'x');
insert into brokerage_cash (institution,account,pool,currency,as_of_date,balance,source,account_wrapper,asset_class) values
  ('Invented Broker','T-1','krw','KRW','2026-12-02',700000,'x','taxable','security'),
  ('Invented Broker','I-1','krw','KRW','2026-12-02',8000000,'x','irp','security'),
  ('Invented Broker','S-1','krw','KRW','2026-12-02',60000,'x','isa','security'),
  ('Invented Broker','C-1','krw','KRW','2026-12-02',3000000,'x','taxable','security'),
  ('Robinhood','R-1','usd','USD','2026-12-02',100,'x','taxable','security');
insert into transactions_all (market,currency,base_currency,brokerage,account,ticker,name,account_wrapper,owner,date,type,quantity)
  values ('KR','KRW','KRW','Invented Broker','T-1','111111','111111','taxable','self','2026-11-30','BUY',1);
-- A sale of a USD security that the sheet files under KR.
insert into realized_lots_all (market,currency,base_currency,brokerage,account,ticker,name,account_wrapper,owner,sold_date,tax_term,
  realized_gl_krw,native_realized_gl,quantity_sold,acquired_date)
  values ('KR','USD','KRW','Invented Broker','T-1','SOLDX','SOLDX','taxable','self','2026-05-01','long',14000,10,1,'2024-01-02'),
         ('US','KRW','KRW','Invented Broker','T-1','WONX','WONX','taxable','self','2026-05-01','long',28000,28000,1,'2024-01-02');
`)
db.close()

const load = async (opts: { includeIsa?: boolean; dbPath?: string } = {}) =>
  (await import('../lib/adapters/cash-raise-input')).getCashRaiseInput({ today: '2026-12-06', includeIsa: false, dbPath, ...opts })

function variant(name: string, sql: string) {
  const copy = file(name)
  copyFileSync(dbPath, copy)
  const conn = new Database(copy)
  conn.exec(sql)
  conn.close()
  return copy
}
const reasons = (rows: { ticker: string; reason: string }[]) => rows.map((p) => [p.ticker, p.reason]).sort()
const total = (rows: { krw: number }[]) => rows.reduce((n, c) => n + c.krw, 0)

test('own taxable holdings outside the US institutions are split into sellable and held back', async () => {
  const base = await load()
  assert.deepEqual(base.positions.map((p) => p.ticker).sort(), ['111111', 'USDX'])
  assert.deepEqual(reasons(base.heldBack), [['222222', 'fund_or_unknown'], ['444444', 'lot_mismatch']])
  assert.equal(total(base.cash), 500_000 + 700_000) // bank + Korea brokerage cash once
  assert.deepEqual(base.cash.map((c) => c.excludedByPolicy), [false, false])
  assert.deepEqual(base.caveats, [])
  assert.equal(base.asOf, '2026-12-06')
  assert.equal(base.usdKrwRate, 1400)
  assert.equal(base.fxAsOf, '2026-12-04')
  assert.equal(base.priceAsOf, '2026-12-01')
  assert.deepEqual(base.recentBuys, [{ ticker: '111111', date: '2026-11-30' }])
  assert.deepEqual(base.staleAccounts, [])
})

test('a USD security stored with market KR is a priced US position with its oldest lot first', async () => {
  const { createHash } = await import('node:crypto')
  const usd = (await load()).positions.find((p) => p.ticker === 'USDX')!
  assert.equal(usd.market, 'US')
  assert.equal(usd.id, createHash('sha256').update('Invented Broker::T-1|USDX').digest('hex').slice(0, 16))
  assert.deepEqual(usd.lots.map((l) => [l.market, l.acquired_date, l.native_market_value, l.native_unrealized_gl]), [
    ['US', '2024-03-01', 600, 550],
    ['US', '2025-03-01', 400, 350],
  ])
  const ytd = (await load()).ytd
  assert.equal(ytd.usSourceLongUsd, 10 + 28_000 / 1400) // the KR-filed USD sale counts as US-market
})

test('each holding is compared with its highest stored close of the past year, in its own currency', async () => {
  const closes = `create table historical_prices (id integer primary key, market text, ticker text, currency text, price_date text, close real);
insert into historical_prices (market,ticker,currency,price_date,close) values
  ('KR','111111','KRW','2025-12-05',900),('KR','111111','KRW','2025-12-08',150),('KR','111111','KRW','2026-03-04',200),('KR','111111','KRW','2026-12-04',100),
  ('KR','USDX','KRW','2026-05-01',999999),('KR','USDX','USD','2025-12-08',110),('KR','USDX','USD','2026-12-04',100);`
  const { positions, heldBack } = await load({ dbPath: variant('closes.db', closes) })
  const peak = (ticker: string) => [...positions, ...heldBack].find((p) => p.ticker === ticker)!.peak
  // The close before the past year does not count.
  assert.deepEqual(peak('111111'), { high: 200, date: '2026-03-04', currency: 'KRW', belowPct: 50, since: null })
  // A US stock's dollar closes filed under KR are found, and its won series is not read as dollars.
  assert.equal(peak('USDX')?.high, 110)
  assert.equal(peak('USDX')?.currency, 'USD')
  assert.equal(peak('222222'), null)
  // No stored closes at all.
  assert.ok((await load()).positions.every((p) => p.peak === null))
})

test('ISA joins only when asked and when the tax policy measures it', async () => {
  const withIsa = await load({ includeIsa: true })
  assert.ok(withIsa.positions.some((p) => p.ticker === '555555'))
  assert.equal(total(withIsa.cash), 500_000 + 700_000 + 60_000)
  assert.deepEqual(withIsa.caveats, [])

  const original = readFileSync(file('tax-policy.json'), 'utf8')
  try {
    const policy = JSON.parse(original)
    policy.wrapperTreatment = { ...policy.wrapperTreatment, US: { ...policy.wrapperTreatment?.US, isa: 'undecided' } }
    writeFileSync(file('tax-policy.json'), JSON.stringify(policy))
    const unmeasured = await load({ includeIsa: true })
    assert.deepEqual(unmeasured.caveats, ['isa_not_measurable'])
    assert.ok(!unmeasured.positions.some((p) => p.ticker === '555555'))
    assert.equal(total(unmeasured.cash), 500_000 + 700_000)
    assert.deepEqual((await load()).caveats, [])
  } finally {
    writeFileSync(file('tax-policy.json'), original)
  }
})

test('with no stored rate, USD positions are held back and no fallback rate is used', async () => {
  const input = await load({ dbPath: variant('no-fx.db', 'delete from fx_rates') })
  assert.deepEqual(input.caveats, ['no_fx_rate'])
  assert.equal(input.fxAsOf, null)
  assert.equal(input.usdKrwRate, 0)
  assert.ok(!input.positions.some((p) => p.ticker === 'USDX'))
  assert.equal(input.heldBack.find((p) => p.ticker === 'USDX')!.reason, 'unpriced')
  assert.equal(input.ytd.usSourceLongUsd, 10) // the won sale is not converted at an invented rate
})

test('a lot with no value and no holding price is unpriced', async () => {
  const input = await load({ dbPath: variant('no-price.db', "update holdings_all set native_price = null where ticker = 'USDX'") })
  assert.equal(input.heldBack.find((p) => p.ticker === 'USDX')!.reason, 'unpriced')
})

test('a missing listed-fund list is a caveat', async () => {
  const original = readFileSync(file('exclusions.json'), 'utf8')
  try {
    rmSync(file('exclusions.json'))
    assert.deepEqual((await load()).caveats, ['no_fund_list'])
  } finally {
    writeFileSync(file('exclusions.json'), original)
  }
})

test('the allocation policy keeps a managed account and excluded cash out', async () => {
  const policy = JSON.parse(readFileSync(example('allocation-policy.example.json'), 'utf8'))
  const rule = { lotMethod: 'fifo', fractional: false, managedBy: null, excludedCash: false }
  policy.accounts = {
    'Invented Broker::T-1': { ...rule, managedBy: 'Someone Else' },
    'Invented Bank::B-1': { ...rule, excludedCash: true },
  }
  policy.bounds.staleDataDays = 1
  try {
    writeFileSync(file('allocation-policy.json'), JSON.stringify(policy))
    const input = await load()
    assert.equal(input.heldBack.find((p) => p.ticker === '111111')!.reason, 'managed')
    assert.deepEqual(input.positions, [])
    assert.equal(input.priceAsOf, null)
    assert.deepEqual(input.cash.map((c) => [c.label, c.excludedByPolicy]).sort(), [
      ['Invented Bank · B-1', true],
      ['Invented Broker · T-1', false],
    ])
    assert.deepEqual(input.staleAccounts, ['Invented Broker · T-1'])

    writeFileSync(file('allocation-policy.json'), '{')
    await assert.rejects(load(), /invalid allocation policy/)
  } finally {
    rmSync(file('allocation-policy.json'), { force: true })
  }
})

test('cash carries its kind and derived status, and locked or household money is off by default', async () => {
  const input = await load({
    dbPath: variant('cash-kinds.db', `
      insert into cash_balances (institution,account,owner,kind,currency,as_of_date,balance,source) values
        ('Invented Bank','H-1','self','housing-subscription','KRW','2026-12-03',3000000,'x');
      insert into brokerage_cash (institution,account,pool,currency,as_of_date,balance,source,account_wrapper,asset_class) values
        ('Household','Household transit','transit','USD','2026-12-02',50,'derived:household_transit','taxable','security'),
        ('Invented Broker','D-1','krw','KRW','2026-12-02',90000,'derived:invented_account_opening','taxable','security');
    `),
  })
  const byLabel = new Map(input.cash.map((c) => [c.label, c]))
  assert.deepEqual(
    ['Invented Bank · B-1', 'Invented Bank · H-1', 'Household · Household transit', 'Invented Broker · D-1', 'Invented Broker · T-1'].map((label) => {
      const c = byLabel.get(label)!
      return [label, c.kind, c.derived, c.offByDefault]
    }),
    [
      ['Invented Bank · B-1', 'cma', false, null],
      ['Invented Bank · H-1', 'housing-subscription', false, 'housing_subscription'],
      ['Household · Household transit', 'cash', true, 'household_transit'],
      ['Invented Broker · D-1', 'cash', true, null],
      ['Invented Broker · T-1', 'cash', false, null],
    ]
  )
})

test('a malformed exclusion entry is an ExclusionListError naming the file', async () => {
  const { ExclusionListError } = await import('../lib/cash-raise/classify')
  const original = readFileSync(file('exclusions.json'), 'utf8')
  try {
    writeFileSync(file('exclusions.json'), JSON.stringify({ krTickers: ['088980.KS'] }))
    await assert.rejects(load(), (error: Error) => error instanceof ExclusionListError && error.message.includes(file('exclusions.json')))
  } finally {
    writeFileSync(file('exclusions.json'), original)
  }
})

test('a not-computed holding is at a gain only when every lot is priced, covers the holding and gains', async () => {
  const base = await load()
  assert.equal(base.heldBack.find((p) => p.ticker === '222222')!.atGain, true)
  assert.equal(base.heldBack.find((p) => p.ticker === '444444')!.atGain, false)
  const losing = await load({ dbPath: variant('etf-loss.db', "update tax_lots_all set native_cost_basis = 5000, cost_basis_krw = 5000 where ticker = '222222'") })
  assert.equal(losing.heldBack.find((p) => p.ticker === '222222')!.atGain, false)
})

test('open lots with no holding row are listed as a mismatch, never sold', async () => {
  const input = await load({ dbPath: variant('orphan-lots.db', "delete from holdings_all where ticker = '111111'") })
  assert.ok(!input.positions.some((p) => p.ticker === '111111'))
  const orphan = input.heldBack.find((p) => p.ticker === '111111')!
  assert.equal(orphan.reason, 'lot_mismatch')
  assert.equal(orphan.quantity, 0)
  assert.equal(orphan.valueKrw, null)
})

test('cash the overview leaves out for a negative or conflicting balance is listed, in scope only', async () => {
  const input = await load({
    dbPath: variant('cash-omitted.db', `
      insert into cash_balances (institution,account,owner,kind,currency,as_of_date,balance,source) values
        ('Invented Bank','N-1','self','checking','KRW','2026-12-03',-5000,'x'),
        ('chase','CH-2','self','checking','USD','2026-12-03',-10,'x'),
        ('Invented Broker','T-1','self','cash','KRW','2026-12-02',1,'x');
      insert into brokerage_cash (institution,account,pool,currency,as_of_date,balance,source,account_wrapper,asset_class) values
        ('Invented Broker','I-2','krw','KRW','2026-12-02',-7000,'x','irp','security');
    `),
  })
  assert.deepEqual(input.cashOmissions, [
    { label: 'Invented Bank · N-1', currency: 'KRW', reason: 'negative' },
    { label: 'Invented Broker · T-1', currency: 'KRW', reason: 'conflicting' },
  ])
  assert.deepEqual((await load()).cashOmissions, [])
})

test('each position carries its wrapper, and holdings the plan never reads are summed by why', async () => {
  const base = await load()
  assert.deepEqual([...new Set(base.positions.map((p) => p.wrapper))], ['taxable'])
  // The child's account is not the maintainer's own, so it is not listed at all.
  assert.deepEqual(base.outOfScope, [
    { kind: 'isa', accounts: 1, holdings: 1, valueKrw: 1000 },
    { kind: 'pension', accounts: 1, holdings: 1, valueKrw: 1000 },
    { kind: 'us_brokerage', accounts: 1, holdings: 1, valueKrw: 1000 },
  ])
  const withIsa = await load({ includeIsa: true })
  assert.equal(withIsa.positions.find((p) => p.ticker === '555555')?.wrapper, 'isa')
  assert.deepEqual(withIsa.outOfScope.map((row) => row.kind), ['pension', 'us_brokerage'])
})
