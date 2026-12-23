import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test, { after } from 'node:test'
import Database from 'better-sqlite3'
import { readCash } from '../lib/adapters/rebalance-input'

// Invented accounts and amounts throughout; the repository is public.

const dir = mkdtempSync(path.join(tmpdir(), 'rebalance-cash-latest-'))
const db = new Database(path.join(dir, 'portfolio.db'))
after(() => { db.close(); rmSync(dir, { recursive: true, force: true }) })
db.exec(`
create table brokerage_cash (id integer primary key, institution text not null, account text not null, pool text not null,
  currency text not null, as_of_date text not null, balance real not null, source text not null, account_wrapper text not null, asset_class text not null);
create table holdings_all (id integer primary key, brokerage text, account text, owner text);
create table transactions_all (id integer primary key, brokerage text, account text, owner text);
insert into holdings_all (brokerage, account, owner) values ('Broker A', 'KID-1', 'child:kid'), ('Broker A', 'T-1', 'self');
insert into transactions_all (brokerage, account, owner) values ('Broker B', 'KID-2', 'child:kid'), ('Broker A', 'T-1', null);
insert into brokerage_cash (id, institution, account, pool, currency, as_of_date, balance, source, account_wrapper, asset_class) values
  (1, 'Broker B', 'T-2', 'krw', 'KRW', '2026-01-02', 1, 'x', 'taxable', 'security'),
  (2, 'Broker A', 'T-1', 'usd', 'USD', '2026-01-03', 2, 'x', 'taxable', 'security'),
  (3, 'Broker A', 'T-1', 'usd', 'USD', '2026-01-01', 3, 'x', 'taxable', 'security'),
  (4, 'Broker A', 'T-1', 'krw', 'KRW', '2026-01-02', 4, 'x', 'taxable', 'security'),
  (5, 'Broker A', 'T-1', 'krw', 'KRW', '2026-01-02', 5, 'x', 'taxable', 'security'),
  (6, 'Broker A', 'T-1', 'krw', 'USD', '2026-01-01', 6, 'x', 'taxable', 'security'),
  (7, 'Broker A', 'T-1', 'krw', 'KRW', '2026-01-09', 7, 'x', 'taxable', 'gold'),
  (8, 'Broker A', 'T-1', 'krw', 'KRW', '2026-01-08', 8, 'x', 'isa', 'security'),
  (9, 'Broker A', 'KID-1', 'krw', 'KRW', '2026-01-02', 9, 'x', 'taxable', 'security'),
  (10, 'Broker B', 'KID-2', 'krw', 'KRW', '2026-01-02', 10, 'x', 'taxable', 'security'),
  (11, 'Broker B', 'KID-1', 'krw', 'KRW', '2026-01-02', 11, 'x', 'taxable', 'security');
`)

const row = (brokerage: string, account: string, currency: string, balance: number, asOf: string) =>
  ({ brokerage, account, currency, balance, asOf, krw: currency === 'USD' ? balance * 1000 : balance })

test('each pool gives its latest balance: by date, then by id, per currency and wrapper', () => {
  assert.deepEqual(readCash(db, 1000, ['taxable']), [
    row('Broker A', 'T-1', 'KRW', 5, '2026-01-02'),
    row('Broker A', 'T-1', 'USD', 6, '2026-01-01'),
    row('Broker A', 'T-1', 'USD', 2, '2026-01-03'),
    row('Broker B', 'KID-1', 'KRW', 11, '2026-01-02'),
    row('Broker B', 'T-2', 'KRW', 1, '2026-01-02'),
  ])
})

test('another wrapper is ranked apart and is left out unless asked for', () => {
  assert.deepEqual(readCash(db, 1000, ['isa']), [row('Broker A', 'T-1', 'KRW', 8, '2026-01-08')])
})
