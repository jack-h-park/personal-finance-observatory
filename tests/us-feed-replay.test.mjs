// Replays saved provider reads against the issuer files. Both stay on the
// owner's machine, so this is skipped wherever they are not named:
//   STOCK_TRIAL_DIR          the saved SnapTrade reads
//   STOCK_TRIAL_MERRILL_DIR  the saved Merrill read
//   STOCK_TRIAL_RECORDS_DIR  the folder holding us-transactions/ and us-holdings/
//   STOCK_TRIAL_RENAMES      optional, "OLD:NEW,OLD2:NEW2"
// Failures name dates, types and tickers, never an amount.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { DatabaseSync } from 'node:sqlite'
import { CORE_SWEEP_TICKERS, feedRows } from '../scripts/us-feed/activities.mjs'
import { rollForwardLots } from '../scripts/us-feed/lots.mjs'
import { compareFeedToFiles } from '../scripts/us-feed/merge.mjs'
import { runIngest } from './ingest-harness.ts'
import { writeSheetPayloads } from './sheet-payloads.ts'

const { STOCK_TRIAL_DIR: trialDir, STOCK_TRIAL_MERRILL_DIR: merrillDir, STOCK_TRIAL_RECORDS_DIR: recordsDir } = process.env
const skip = !(trialDir && merrillDir && recordsDir) && 'trial data folders are not configured'

const renames = new Map(
  String(process.env.STOCK_TRIAL_RENAMES ?? '')
    .split(',')
    .filter(Boolean)
    .map((pair) => pair.split(':')),
)
const rename = (ticker) => renames.get(ticker) ?? ticker
const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'))

const trialActivities = (kind) => {
  const file = fs
    .readdirSync(trialDir)
    .filter((name) => name.endsWith('.json'))
    .map((name) => readJson(path.join(trialDir, name)))
    .find((read) => read.kind === kind)
  assert.ok(file, `no saved read of kind ${kind}`)
  return file.activities
}
const ACCOUNTS = [
  ['Chase', () => trialActivities('BROKERAGE')],
  ['Fidelity', () => trialActivities('TODI')],
  ['Merrill', () => readJson(path.join(merrillDir, 'activities.json'))],
]

// One ingest over the issuer files, with the newest `dropHoldings` Chase lot
// exports left out.
function ingest(dropHoldings = 0) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'us-feed-replay-'))
  try {
    for (const folder of ['us-transactions', 'us-holdings']) {
      fs.cpSync(path.join(recordsDir, folder), path.join(dir, folder), { recursive: true })
    }
    const chaseExports = fs.readdirSync(path.join(dir, 'us-holdings')).filter((n) => /^chase-holdings-\d{8}\.csv$/.test(n)).sort()
    for (const name of chaseExports.slice(chaseExports.length - dropHoldings)) {
      fs.rmSync(path.join(dir, 'us-holdings', name))
    }
    writeSheetPayloads(dir)
    const mappings = path.join(dir, 'manual-mappings.json')
    fs.writeFileSync(mappings, JSON.stringify({ tickerRenames: [...renames].map(([from, to]) => ({ from, to })) }))
    // Other sources are absent here, so failing checks are expected.
    const dbPath = runIngest(dir, { env: { STOCK_MANUAL_MAPPINGS_PATH: mappings }, allowFailure: true })
    const db = new DatabaseSync(dbPath, { readOnly: true })
    const all = (sql) => db.prepare(sql).all().map((row) => ({ ...row }))
    const read = {
      rows: all("select brokerage, account, date, type, ticker, quantity, native_amount from transactions_all where market = 'US'"),
      chaseLots: all("select ticker, acquired_date, open_quantity quantity, native_cost_basis cost from tax_lots_all where brokerage = 'Chase'"),
      chaseExport: chaseExports.at(-1 - dropHoldings)?.match(/\d{8}/)[0].replace(/(\d{4})(\d{2})(\d{2})/, '$1-$2-$3'),
    }
    db.close()
    return read
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

const notSweep = (row) => !(CORE_SWEEP_TICKERS.has(row.ticker) && !['DIVIDEND', 'INTEREST'].includes(row.type))
const brief = (row) => `${row.date} ${row.type} ${row.ticker}`
const quantities = (rows) => {
  const total = {}
  for (const row of rows) if (Number(row.quantity)) total[row.ticker] = (total[row.ticker] ?? 0) + Math.abs(row.quantity)
  return Object.fromEntries(Object.entries(total).map(([ticker, value]) => [ticker, Math.round(value * 1e4) / 1e4]))
}

test('saved feed reads give the rows and quantities of the issuer files', { skip }, async (t) => {
  const { rows } = ingest()
  for (const [brokerage, activities] of ACCOUNTS) {
    await t.test(brokerage, (check) => {
      const file = rows.filter((row) => row.brokerage === brokerage && notSweep(row))
      const accounts = [...new Set(file.map((row) => row.account))]
      assert.equal(accounts.length, 1, `${brokerage}: expected one account in the files`)
      const dates = file.map((row) => row.date).sort()
      const feed = feedRows(activities(), { brokerage, account: accounts[0], rename })
      assert.deepEqual(feed.findings.map((f) => `${f.code} ${f.date} ${f.ticker}`), [])
      const inRange = feed.rows.filter((row) => notSweep(row) && row.date >= dates[0] && row.date <= dates.at(-1))
      const { feedOnly, fileOnly } = compareFeedToFiles({ feedRows: inRange, fileRows: file })
      assert.deepEqual({ feedOnly: feedOnly.map(brief), fileOnly: fileOnly.map(brief) }, { feedOnly: [], fileOnly: [] })
      assert.deepEqual(quantities(inRange), quantities(file))
      assert.ok(file.length > 0)
      check.diagnostic(`${brokerage}: ${file.length} file rows matched`)
    })
  }
})

test('Chase lots rolled from an export equal the next export', { skip }, (t) => {
  const earlier = ingest(1)
  const latest = ingest()
  const feed = feedRows(trialActivities('BROKERAGE'), { brokerage: 'Chase', account: 'Chase', rename })
  const since = feed.rows.filter((row) => row.date >= earlier.chaseExport && row.date <= latest.chaseExport)
  const rolled = rollForwardLots({ baseline: earlier.chaseLots, baselineDate: earlier.chaseExport, rows: since, method: 'fifo' })
  const transferred = new Set(since.filter((row) => row.type === 'TRANSFER_IN').map((row) => row.ticker))
  const table = (lots) => {
    const total = {}
    for (const lot of lots) {
      if (CORE_SWEEP_TICKERS.has(lot.ticker) || transferred.has(lot.ticker)) continue
      const key = `${lot.ticker} ${lot.acquired_date}`
      total[key] = (total[key] ?? 0) + lot.quantity
    }
    return Object.fromEntries(Object.entries(total).map(([key, value]) => [key, Math.round(value * 1e4) / 1e4]).sort())
  }
  assert.ok(since.length > 0, 'no feed rows between the two exports')
  assert.deepEqual(table(rolled.lots), table(latest.chaseLots))
  t.diagnostic(`${since.length} feed rows rolled, ${Object.keys(table(latest.chaseLots)).length} lots compared, ${transferred.size} tickers left out as transferred in`)
  assert.ok(Object.keys(table(latest.chaseLots)).length > 0)
})
