// kr-price-tickers.mjs — which tickers fetch-kr-prices asks Yahoo about.
//
// Two sources: the KR holdings payload, and the ETF rows of the hand-made pension
// snapshots (`pension/<token>-holdings-<YYYYMMDD>.csv`), whose ETFs are marked
// at the KR price when one exists. Rows of a non-security asset class (the
// 미래에셋 금현물 account's KRX gold code) are left out: Yahoo has no quote for
// them, and gold is priced by its own step.
//
// A position that has been sold is not priced, but its instrument type is still
// needed to tell a Korea-listed share from a fund (`/tax-years`). Those codes
// come from the ledger's closed lots and are written beside the prices.
import Database from 'better-sqlite3'
import fs from 'node:fs'
import path from 'node:path'
import { assetClassFor } from './account-map.mjs'

const SNAPSHOT_NAME = /-holdings-\d{8}\.csv$/

function text(value) {
  return value == null ? '' : String(value).trim()
}

/** Minimal RFC 4180 reader: quoted cells may hold commas and doubled quotes. */
function parseCsv(raw) {
  const rows = []
  let row = []
  let cell = ''
  let quoted = false
  const src = raw.replace(/^﻿/, '')
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') {
        cell += '"'
        i++
      } else if (ch === '"') quoted = false
      else cell += ch
    } else if (ch === '"') quoted = true
    else if (ch === ',') {
      row.push(cell.trim())
      cell = ''
    } else if (ch === '\n') {
      row.push(cell.trim())
      rows.push(row)
      row = []
      cell = ''
    } else if (ch !== '\r') cell += ch
  }
  if (cell.length || row.length) {
    row.push(cell.trim())
    rows.push(row)
  }
  return rows.filter((r) => r.some((c) => c))
}

/** ETF tickers in every pension snapshot under `pensionDir`. A missing directory holds none. */
export function pensionEtfTickers(pensionDir) {
  if (!pensionDir || !fs.existsSync(pensionDir)) return []
  const tickers = []
  for (const name of fs.readdirSync(pensionDir)) {
    if (!SNAPSHOT_NAME.test(name)) continue
    const [header = [], ...rows] = parseCsv(fs.readFileSync(path.join(pensionDir, name), 'utf8'))
    const columns = header.map((h) => h.toLowerCase())
    const typeAt = columns.indexOf('type')
    const tickerAt = columns.indexOf('ticker')
    if (typeAt < 0 || tickerAt < 0) continue
    for (const cells of rows) {
      if (text(cells[typeAt]).toUpperCase() !== 'ETF') continue
      const ticker = text(cells[tickerAt]).replace(/^'/, '')
      if (ticker) tickers.push(ticker)
    }
  }
  return tickers
}

/** Sorted, de-duplicated tickers to price. `holdingsRows` are the payload's TSV rows. */
export function krPriceTickers({ holdingsRows, pensionDir, accountMap }) {
  const fromHoldings = holdingsRows
    .filter((r) => text(r.Account).toLowerCase() !== 'total')
    .filter((r) => assetClassFor({ account: text(r.Account) }, accountMap) === 'security')
    .map((r) => text(r.Ticker).replace(/^'/, ''))
  return [...new Set([...fromHoldings, ...pensionEtfTickers(pensionDir)].filter(Boolean))].sort()
}

/** A Korea exchange code: six characters starting with a digit. */
const KR_CODE = /^\d[0-9A-Z]{5}$/

/** Korea codes with a closed security lot in the ledger, sorted. No ledger yet means none. */
export function realizedKrCodes(dbPath) {
  if (!dbPath || !fs.existsSync(dbPath)) return []
  const db = new Database(dbPath, { readonly: true, fileMustExist: true })
  try {
    const found = (name) => db.prepare("select 1 from sqlite_master where type in ('table', 'view') and name = ?").get(name)
    const table = ['realized_lots_all', 'realized_lots'].find(found)
    if (!table) return []
    const columns = db.prepare(`pragma table_info(${table})`).all().map((c) => c.name)
    const securities = columns.includes('asset_class') ? " and asset_class = 'security'" : ''
    return db
      .prepare(`select distinct ticker from ${table} where market = 'KR' and currency = 'KRW'${securities}`)
      .all()
      .map((row) => text(row.ticker))
      .filter((ticker) => KR_CODE.test(ticker))
      .sort()
  } finally {
    db.close()
  }
}

/**
 * The instrument type of each sold code that has no quote this run. A type seen by an
 * earlier run is kept (it does not change, and a delisted code can no longer be asked
 * about). A lookup that fails or finds nothing leaves the code out until a later run.
 */
export async function soldKrTypes({ codes, priced, previous, lookup }) {
  const have = new Set(priced)
  const known = new Map(
    [...(previous?.soldTypes ?? []), ...(previous?.prices ?? [])]
      .filter((entry) => entry?.ticker && entry.instrumentType)
      .map((entry) => [entry.ticker, entry.instrumentType])
  )
  const types = []
  for (const ticker of codes) {
    if (have.has(ticker)) continue
    let instrumentType = known.get(ticker)
    if (!instrumentType) instrumentType = (await lookup(ticker).catch(() => null))?.instrumentType
    if (instrumentType) types.push({ ticker, instrumentType })
  }
  return types
}
