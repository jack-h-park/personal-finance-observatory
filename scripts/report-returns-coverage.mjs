/**
 * What history the returns view can use: the earliest date behind each row, and
 * whether each pension account's money-in records reach back far enough. Prints
 * dates and counts only, never an amount or an account label.
 *
 *   node scripts/report-returns-coverage.mjs <database-path>
 */
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import Database from 'better-sqlite3'

const PENSION_ROWS = "account_wrapper in ('irp', 'pension_savings')"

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
  earliest('positions', 'position_snapshots', 'snapshot_date')
  earliest('long_period_positions', 'long_period_position_snapshots', 'snapshot_date')
  earliest('sales', 'realized_lots', 'sold_date')
  earliest('income', 'dividends', 'date')
  earliest('gold_trades', 'transactions_all', 'date', "asset_class = 'gold' and type in ('BUY', 'SELL')", "'GOLD'")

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
  return { rows, pensions }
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
