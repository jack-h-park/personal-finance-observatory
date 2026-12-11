import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import Database from 'better-sqlite3'

const dir = mkdtempSync(path.join(tmpdir(), 'security-names-'))
const dbPath = path.join(dir, 'portfolio.db')
const pricesPath = path.join(dir, 'us-prices.json')
const db = new Database(dbPath)
db.exec(`
create table holdings_all (ticker text, name text, native_market_value real);
create table realized_lots_all (ticker text, name text);
`)
const hold = db.prepare('insert into holdings_all values (?,?,?)')
hold.run('AAA', 'AAA', 900)
hold.run('BBB', 'BBB', 800)
hold.run('CCC', 'INVENTED CCC TRUST', 700)
hold.run('DDD', 'DDD', 600)
hold.run('005930', '발명전자', 500)
hold.run('SPAXX', 'HELD IN MONEY MARKET', 400)
db.prepare('insert into realized_lots_all values (?,?)').run('BBB', 'Invented BBB Fund')
db.close()
writeFileSync(pricesPath, JSON.stringify({
  prices: [
    { ticker: 'AAA', longName: 'Invented AAA Income ETF', shortName: 'Invented AAA' },
    { ticker: 'CCC', longName: '', shortName: 'Invented CCC' },
    { ticker: 'DDD', longName: '', shortName: '' },
  ],
}))

process.env.STOCK_DB_PATH = dbPath
process.env.STOCK_US_PRICES_PATH = pricesPath

test('a US security takes the quote name; a record name that only repeats the code is no name', async () => {
  const { getSecurityNames } = await import('../lib/adapters/portfolio-db')
  const names = getSecurityNames()
  assert.equal(names.get('AAA'), 'Invented AAA Income ETF')
  assert.equal(names.get('CCC'), 'Invented CCC')
  assert.equal(names.get('BBB'), 'Invented BBB Fund')
  assert.equal(names.get('DDD'), undefined)
  assert.equal(names.get('005930'), '발명전자')
  assert.equal(names.get('SPAXX'), 'Fidelity Government Money Market Fund')
})
