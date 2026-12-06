import assert from 'node:assert/strict'
import test from 'node:test'
import fs from 'node:fs'
import path from 'node:path'
import { tmpdir } from 'node:os'
import Database from 'better-sqlite3'
import { execFileSync } from 'node:child_process'
import { summarizeFinanceAssets } from '../lib/domain/assets/overview'
import { getFinanceOverview } from '../lib/application/finance-overview'

test('one inclusion path per asset prevents duplicate cash and pension wrapper counting', () => {
  const base = {
    owner: 'self',
    accountId: 'example',
    assetKey: 'cash:USD',
    assetClass: 'cash' as const,
    asOf: '2026-10-01',
    valueKrw: 1300,
    method: 'market' as const,
  }
  const result = summarizeFinanceAssets([
    base,
    { ...base },
    { ...base, owner: 'child:sample', valueKrw: 99999 },
    { ...base, accountId: 'pension', assetKey: 'fund', assetClass: 'pensions', valueKrw: 2000 },
  ])
  assert.equal(result.totalKrw, 3300)
  assert.equal(result.byClass.cash, 1300)
  assert.equal(result.byClass.pensions, 2000)
  assert.equal(result.scope, 'self')
})
test('legacy net-worth reader uses the scoped current summary rather than stock-wide totals', async (t) => {
  const dir = fs.mkdtempSync(path.join(tmpdir(), 'finance-reader-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      ([key]) => !['STOCK_', 'FINANCE_', 'SAMPLE_'].some((prefix) => key.startsWith(prefix)),
    ),
  )
  execFileSync(process.execPath, [path.resolve('scripts/seed-sample.mjs')], {
    cwd: dir,
    env: env as NodeJS.ProcessEnv,
    stdio: 'pipe',
  })
  const file = path.join(dir, 'private-data/personal-finance-sample/runtime/observatory.db'),
    db = new Database(file)
  db.exec(`insert into holdings_all(market,currency,base_currency,account,ticker,name,quantity,native_cost,total_cost_krw,base_market_value,base_cost,account_wrapper,asset_class,owner,as_of_date) values
 ('US','USD','KRW','child','CHILD','Synthetic child',1,1,1,99999,1,'taxable','security','child:sample','2026-10-01'),
 ('KR','KRW','KRW','pension','GOLD','Synthetic pension gold',1,1900,1900,2000,1900,'irp','gold','self','2026-10-01');`)
  db.close()
  const { config } = await import('../config')
  const original = { dbPath: config.stockDbPath, stateDir: config.finance.stateDir, mode: config.finance.mode }
  try {
    config.stockDbPath = file
    config.finance.stateDir = dir
    config.finance.mode = 'private'
    const { getNetWorth, getAssetAllocation, getTotalAssetsSeries } = await import('../lib/adapters/portfolio-db')
    const baseline = getNetWorth()
    assert.equal(baseline.totalKrw, 14352000)
    fs.writeFileSync(path.join(dir, 'approved-first-balances.json'), JSON.stringify({
      schemaVersion: 1,
      observations: [
        { institution: 'Fixture Bank', account: 'Housing', kind: 'housing-subscription', balanceWon: 11000, asOf: '2026-10-01', sourceSha256: 'a'.repeat(64) },
        { institution: 'Fixture Cooperative', account: 'Shares', kind: 'membership-capital', balanceWon: 800, asOf: '2026-10-01', sourceSha256: 'b'.repeat(64) },
      ],
    }), { mode: 0o600 })
    const current = getNetWorth()
    assert.equal(current.totalKrw - baseline.totalKrw, 11800)
    assert.equal(current.byClass.cash - baseline.byClass.cash, 11000)
    assert.equal(current.byClass.memberCapital, 800)
    assert.equal(current.cash.some(row => row.account === 'Shares'), false)
    const allocation = getAssetAllocation(current)
    assert.equal(allocation.totalKrw, current.totalKrw)
    assert.equal(allocation.classes.find(row => row.key === 'memberCapital')?.valueKrw, 800)
    const series = getTotalAssetsSeries(['2026-09-01'], current)
    assert.equal(series.points[0]?.memberCapital, undefined)
    assert.equal(series.points.at(-1)?.memberCapital, 800)
    assert.equal(series.points.at(-1)?.total, current.totalKrw)
  } finally {
    config.stockDbPath = original.dbPath
    config.finance.stateDir = original.stateDir
    config.finance.mode = original.mode
  }
})
test('missing prices and conflicting same-date sources stay out of a covered subtotal', () => {
  const base = {
    owner: 'self',
    accountId: 'example',
    assetKey: 'cash:USD',
    assetClass: 'cash' as const,
    asOf: '2026-10-01',
    valueKrw: null,
    method: 'unpriced' as const,
  }
  const result = summarizeFinanceAssets([
    base,
    { ...base, assetKey: 'conflict', valueKrw: 100, method: 'market' },
    { ...base, assetKey: 'conflict', valueKrw: 200, method: 'market' },
  ])
  assert.equal(result.totalKrw, 0)
  assert.equal(result.omissions.length, 2)
  assert.equal(result.complete, false)
})
test('the DB query scopes owners, classifies pension gold once, and reconciles cash sweeps', (t) => {
  const dir = fs.mkdtempSync(path.join(tmpdir(), 'finance-scope-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const file = path.join(dir, 'portfolio.db'),
    db = new Database(file)
  db.exec(`
 create table holdings_all(id integer,brokerage text,account text,owner text,market text,ticker text,account_wrapper text,asset_class text,base_market_value real,base_cost real,quantity real,as_of_date text);
 insert into holdings_all values(1,'Example','taxable','self','US','AAA','taxable','security',1000,900,1,'2026-10-01'),(2,'Example','child','child:sample','US','BBB','taxable','security',99999,1,1,'2026-10-01'),(3,'Example','pension','self','KR','GOLD','irp','gold',2000,1900,1,'2026-10-01'),(4,'Example','cash','self','US','SPAXX','taxable','security',1300,1300,1,'2026-10-01'),(5,'Example','missing','self','US','MISS','taxable','security',null,500,1,'2026-10-01');
 create table cash_balances(id integer,institution text,account text,owner text,currency text,as_of_date text,balance real);
 insert into cash_balances values(1,'Bank','checking','self','KRW','2026-10-01',500),(2,'Bank','checking','self','KRW','2026-09-01',100),(3,'Bank','child','child:sample','KRW','2026-10-01',99999);
 create table brokerage_cash(id integer,institution text,account text,pool text,currency text,as_of_date text,balance real,account_wrapper text,asset_class text);
 insert into brokerage_cash values(1,'Example','cash','usd','USD','2026-10-01',1,'taxable','security');
 create table fx_rates(from_currency text,to_currency text,rate real,as_of_date text);
 insert into fx_rates values('USD','KRW',1300,'2026-10-01');
 `)
  db.close()
  const result = getFinanceOverview(file)
  assert.equal(result.totalKrw, 4800)
  assert.equal(result.byClass.cash, 1800)
  assert.equal(result.byClass.pensions, 2000)
  assert.equal(result.byClass.gold, 0)
  assert.equal(result.omissions.length, 1)
  assert.equal(result.liabilitiesSupported, false)
})

test('approved connector observations replace existing current assets without affecting unrelated cash or the database', (t) => {
  const dir = fs.mkdtempSync(path.join(tmpdir(), 'approved-current-assets-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const file = path.join(dir, 'portfolio.db')
  const db = new Database(file)
  db.exec(`
    create table holdings_all(brokerage text,account text,owner text,market text,ticker text,currency text,quantity real,native_market_value real,base_market_value real,as_of_date text);
    insert into holdings_all values('Broker','Taxable','self','US','ETF','USD',2,20,26000,'2026-10-01');
    create table cash_balances(id integer,institution text,account text,owner text,currency text,as_of_date text,balance real);
    insert into cash_balances values(1,'Bank','Checking','self','USD','2026-10-01',100),(2,'Broker','Taxable','self','USD','2026-10-01',31.2);
    create table fx_rates(from_currency text,to_currency text,rate real,as_of_date text);
    insert into fx_rates values('USD','KRW',1300,'2026-10-02');`)
  db.close()
  const original = fs.readFileSync(file)
  const approved = [
    { institution: 'Bank', account: 'Checking', kind: 'cash', amount: 125, asOf: '2026-10-02', sourceSha256: 'a'.repeat(64) },
    { institution: 'Broker', account: 'Taxable', kind: 'holding', ticker: 'ETF', quantity: 3, asOf: '2026-10-02', sourceSha256: 'b'.repeat(64) },
  ]
  const sidecar = path.join(dir, 'approved-current-assets.json')
  fs.writeFileSync(sidecar, JSON.stringify({ schemaVersion: 1, observations: approved }), { mode: 0o600 })
  const s = getFinanceOverview(file, dir)
  assert.equal(s.approvedConnectorRows, 2)
  assert.equal(s.included.length, 3)
  assert.ok(Math.abs(s.byClass.cash - (125 + 31.2) * 1300) < 1e-7)
  assert.equal(s.byClass.stocks, 39000)
  assert.deepEqual(getFinanceOverview(file, dir), s)
  assert.deepEqual(fs.readFileSync(file), original)

  fs.writeFileSync(sidecar, JSON.stringify({ schemaVersion: 1, observations: approved.map(row => ({ ...row, asOf: '2026-09-30' })) }))
  const old = getFinanceOverview(file, dir)
  assert.equal(old.approvedConnectorRows, 0)
  assert.equal(old.byClass.stocks, 26000)

  fs.writeFileSync(sidecar, JSON.stringify({ schemaVersion: 1, observations: [...approved, approved[0]] }))
  const invalid = getFinanceOverview(file, dir)
  assert.equal(invalid.approvedConnectorRows, 0)
  assert.equal(invalid.byClass.stocks, 26000)
  assert.ok(Math.abs(invalid.byClass.cash - (100 + 31.2) * 1300) < 1e-7)
})

test('first KRW balances increase the current total once and keep member capital outside cash', (t) => {
  const dir = fs.mkdtempSync(path.join(tmpdir(), 'first-krw-balances-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const file = path.join(dir, 'portfolio.db')
  const db = new Database(file)
  db.exec(`
    create table cash_balances(id integer, institution text, account text, owner text, currency text, as_of_date text, balance real);
    insert into cash_balances values(1,'Example Bank','Existing joint label','self','KRW','2026-10-01',500);
  `)
  const sidecar = path.join(dir, 'approved-first-balances.json')
  const observations = [
    { institution: 'Example Bank', account: 'Housing savings', kind: 'housing-subscription', asOf: '2026-10-02', balanceWon: 40000, sourceSha256: 'a'.repeat(64) },
    { institution: 'Example Cooperative', account: 'Member shares', kind: 'membership-capital', asOf: '2026-10-02', balanceWon: 6000, sourceSha256: 'b'.repeat(64) },
  ]
  const write = (rows: unknown[]) => fs.writeFileSync(sidecar, JSON.stringify({ schemaVersion: 1, observations: rows }), { mode: 0o600 })
  write(observations)
  const bytes = fs.readFileSync(file)
  const result = getFinanceOverview(file, dir)
  assert.equal(result.totalKrw, 46500)
  assert.equal(result.byClass.cash, 40500)
  assert.equal(result.byClass.memberCapital, 6000)
  assert.equal(result.included.find(row => row.account === 'Existing joint label')?.valueKrw, 500)
  assert.deepEqual(fs.readFileSync(file), bytes)
  assert.equal(getFinanceOverview(file).totalKrw, 500)
  write([...observations, observations[0]])
  assert.equal(getFinanceOverview(file, dir).totalKrw, 500)
  write([observations[0], { ...observations[1], balanceWon: 0.5 }])
  assert.equal(getFinanceOverview(file, dir).totalKrw, 500)
  write([observations[0], { ...observations[1], asOf: '2199-01-01' }])
  assert.equal(getFinanceOverview(file, dir).totalKrw, 500)
  write(observations)
  fs.chmodSync(sidecar, 0o644)
  assert.equal(getFinanceOverview(file, dir).totalKrw, 500)
  fs.chmodSync(sidecar, 0o600)

  // A first-balance receipt cannot overwrite a later recorded account or add a duplicate.
  db.exec("insert into cash_balances values(2,'Example Bank','Housing savings','self','KRW','2026-10-03',45000)")
  db.close()
  assert.equal(getFinanceOverview(file, dir).byClass.cash, 45500)
  assert.equal(getFinanceOverview(file, dir).byClass.memberCapital, 6000)
  const updated = new Database(file)
  updated.exec("alter table cash_balances add column kind text; insert into cash_balances values(3,'Example Cooperative','Member shares','self','KRW','2026-10-03',8000,'membership-capital')")
  updated.close()
  const refreshed = getFinanceOverview(file, dir)
  assert.equal(refreshed.byClass.cash, 45500)
  assert.equal(refreshed.byClass.memberCapital, 8000)
  assert.equal(refreshed.totalKrw, 53500)
})
