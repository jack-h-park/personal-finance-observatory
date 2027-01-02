import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import Database from 'better-sqlite3'
import { krPriceTickers, realizedKrCodes, soldKrTypes } from '../scripts/kr-price-tickers.mjs'

const EMPTY_MAP = { accounts: {}, bankAccounts: [], anchors: [], pensionAccounts: [], brokerageAccounts: [] }

test('pension ETF tickers are priced; the gold code and fund rows are not', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'kr-price-tickers-'))
  const pension = path.join(dir, 'pension')
  mkdirSync(pension)
  writeFileSync(
    path.join(pension, 'irp-holdings-20261008.csv'),
    'type,name,ticker,quantity,cost_krw,value_krw\nETF,Example 200 ETF,069500,10,300000,350000\nFUND,"Example fund, class C",,,1000,1100\nCASH,Example cash,,,0,5\n'
  )
  // A legacy snapshot has no ticker column, so nothing in it can be priced.
  writeFileSync(path.join(pension, 'pension-savings-holdings-20251231.csv'), 'type,name,quantity,cost_krw,value_krw\nETF,Legacy ETF,1,1,1\n')
  writeFileSync(path.join(pension, 'notes.csv'), 'type,name,ticker\nETF,Not a snapshot,999999\n')

  const tickers = krPriceTickers({
    holdingsRows: [
      { Account: '미래에셋증권(종합)', Ticker: "'005930" },
      { Account: '미래에셋증권(금현물)', Ticker: 'M04020000' },
      { Account: 'Total', Ticker: '' },
    ],
    pensionDir: pension,
    accountMap: EMPTY_MAP,
  })
  assert.deepEqual(tickers, ['005930', '069500'])
})

test('a missing pension directory is not an error', () => {
  assert.deepEqual(
    krPriceTickers({ holdingsRows: [{ Account: 'A', Ticker: '000660' }], pensionDir: '/nonexistent/pension', accountMap: EMPTY_MAP }),
    ['000660']
  )
})

test('Korea codes with a closed lot are read from the ledger; a missing ledger holds none', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'kr-sold-codes-'))
  const dbPath = path.join(dir, 'observatory.db')
  const db = new Database(dbPath)
  db.exec('create table realized_lots_all (market text, currency text, ticker text, asset_class text)')
  const insert = db.prepare('insert into realized_lots_all values (?, ?, ?, ?)')
  for (const row of [
    ['KR', 'KRW', '005930', 'security'],
    ['KR', 'KRW', '005930', 'security'],
    ['KR', 'KRW', '00104K', 'security'],
    ['KR', 'KRW', 'NVDA', 'security'],
    ['KR', 'USD', '123456', 'security'],
    ['KR', 'KRW', '040200', 'gold'],
  ]) insert.run(...row)
  db.close()
  assert.deepEqual(realizedKrCodes(dbPath), ['00104K', '005930'])
  assert.deepEqual(realizedKrCodes(path.join(dir, 'none.db')), [])
})

test('a sold code keeps the type seen before and is looked up only when there is none', async () => {
  const asked = []
  const lookup = async (ticker) => {
    asked.push(ticker)
    if (ticker === '333333') throw new Error('network')
    return ticker === '222222' ? { instrumentType: 'ETF' } : null
  }
  const types = await soldKrTypes({
    codes: ['111111', '222222', '333333', '444444', '555555', '666666'],
    priced: ['111111'],
    previous: { prices: [{ ticker: '555555', instrumentType: 'EQUITY' }], soldTypes: [{ ticker: '666666', instrumentType: 'ETF' }] },
    lookup,
  })
  assert.deepEqual(types, [
    { ticker: '222222', instrumentType: 'ETF' },
    { ticker: '555555', instrumentType: 'EQUITY' },
    { ticker: '666666', instrumentType: 'ETF' },
  ])
  assert.deepEqual(asked, ['222222', '333333', '444444'])
})
