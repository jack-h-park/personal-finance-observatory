/**
 * What history the returns view can use: the earliest date behind each row, and
 * whether each pension account's money-in records reach back far enough. Prints
 * dates, counts and venue names only, never an amount or an account label.
 *
 *   node scripts/report-returns-coverage.mjs <database-path>
 */
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import Database from 'better-sqlite3'

const PENSION_ROWS = "account_wrapper in ('irp', 'pension_savings')"

/** listingMarket in lib/investment-returns.ts: Korean codes carry digits, whatever market a broker's file put the ticker under. */
const listedUnder = (market, ticker) => (market !== 'CRYPTO' && /^[A-Z][A-Z.-]{0,9}$/.test(ticker ?? '') ? 'US' : market)

export function coverageReport(db) {
  const has = (name) => Boolean(db.prepare("select 1 from sqlite_master where type in ('table', 'view') and name = ?").get(name))
  const self = (table) => (db.prepare(`pragma table_info(${table})`).all().some((c) => c.name === 'owner') ? " and coalesce(owner, 'self') = 'self'" : '')
  const rows = []
  const earliest = (source, table, dateColumn, where = '1 = 1', rowExpression = 'market') => {
    if (!has(table)) return
    for (const row of db
      .prepare(`select ${rowExpression} as row, min(substr(${dateColumn}, 1, 10)) as earliest from ${table} where ${where}${self(table)} group by 1 order by 1`)
      .all()) {
      rows.push({ source, row: row.row, earliest: row.earliest })
    }
  }
  const positions = (source, table) => {
    if (!has(table)) return
    const first = new Map()
    for (const row of db.prepare(`select market, ticker, min(snapshot_date) as earliest from ${table} group by market, ticker`).all()) {
      const market = listedUnder(row.market, row.ticker)
      if (!first.has(market) || row.earliest < first.get(market)) first.set(market, row.earliest)
    }
    for (const [row, date] of [...first].sort()) rows.push({ source, row, earliest: date })
  }
  positions('positions', 'position_snapshots')
  positions('long_period_positions', 'long_period_position_snapshots')
  earliest('sales', 'realized_lots', 'sold_date')
  earliest('income', 'dividends', 'date')
  earliest('gold_trades', 'transactions_all', 'date', "asset_class = 'gold' and type in ('BUY', 'SELL')", "'GOLD'")

  // Crypto and gold by venue: a first record well after the export's own start date
  // means nothing came before it; one at the start date leaves that open.
  const venues = new Map()
  if (has('transactions_all')) {
    for (const t of db
      .prepare(`select case when asset_class = 'gold' then 'GOLD' else market end as row, brokerage, substr(date, 1, 10) as date, type, source
                  from transactions_all where (market = 'CRYPTO' or asset_class = 'gold')${self('transactions_all')} order by date`)
      .all()) {
      const key = `${t.row}\t${t.brokerage}`
      if (!venues.has(key)) venues.set(key, { row: t.row, venue: t.brokerage, firstRecord: t.date, firstType: t.type, exportFrom: null })
      const found = venues.get(key)
      // Only a dated range is read from a file name, so an account number never is.
      const range = /(?:^|\D)(20\d{2})(\d{2})(\d{2})-20\d{6}(?:\D|$)/.exec(t.source ?? '')
      const from = range ? `${range[1]}-${range[2]}-${range[3]}` : null
      if (from && (!found.exportFrom || from < found.exportFrom)) found.exportFrom = from
    }
  }

  const accounts = new Map()
  const account = (row) => {
    const key = `${row.wrapper}\t${row.account}`
    if (!accounts.has(key)) accounts.set(key, { wrapper: row.wrapper, firstFlow: null, firstValuePoint: null, holdingsWithoutCost: 0 })
    return accounts.get(key)
  }
  const grouped = (table, select, where = '') => {
    if (!has(table)) return []
    return db
      .prepare(`select account, account_wrapper as wrapper, ${select} as found from ${table} where ${PENSION_ROWS}${self(table)}${where} group by account, account_wrapper`)
      .all()
  }
  for (const row of grouped('holdings_all', 'sum(coalesce(base_cost, total_cost_krw, 0) = 0)')) account(row).holdingsWithoutCost = row.found
  for (const row of grouped('pension_flows', 'min(date)')) account(row).firstFlow = row.found
  for (const row of grouped('pension_points', 'min(date)', " and coalesce(derivation, '') != 'contributions'")) account(row).firstValuePoint = row.found

  const counts = new Map()
  const pensions = [...accounts.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([, found]) => {
      const index = (counts.get(found.wrapper) ?? 0) + 1
      counts.set(found.wrapper, index)
      return { wrapper: found.wrapper, index, firstFlow: found.firstFlow, firstValuePoint: found.firstValuePoint, holdingsWithoutCost: found.holdingsWithoutCost }
    })
  return { rows, venues: [...venues.values()].sort((a, b) => `${a.row}${a.venue}`.localeCompare(`${b.row}${b.venue}`)), pensions }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const target = process.argv[2]
  if (!target) {
    console.error('usage: node scripts/report-returns-coverage.mjs <database-path>')
    process.exit(1)
  }
  const db = new Database(target, { readonly: true, fileMustExist: true })
  console.log(JSON.stringify(coverageReport(db), null, 2))
}
