import fs from 'node:fs'
import { config } from '@/config'
import { GOLD_ETF_TICKERS } from '@/lib/gold-trend'

/** Why the planner shows no tax figure for a holding and never picks it by itself. */
export type NotComputedReason = 'fund_or_unknown' | 'listed_fund_list' | 'gold' | 'crypto'

const goldFunds = new Set<string>(GOLD_ETF_TICKERS)

/**
 * Tax is computed for a Korea-listed individual stock and for a USD security;
 * everything else is not. `currency` decides before `market`, because a USD
 * security can be stored with market 'KR'. Names are never used to guess a type.
 */
export function classifyInstrument(
  row: { market: string; currency: string; ticker: string; asset_class: string },
  refs: { krTypes: Map<string, string>; listedFunds: Set<string> },
): 'computed' | NotComputedReason {
  if (row.asset_class === 'gold') return 'gold'
  if (row.market === 'CRYPTO') return 'crypto'
  if (row.asset_class !== 'security') return 'fund_or_unknown'
  if (row.currency === 'USD') return goldFunds.has(row.ticker) ? 'gold' : 'computed'
  if (row.market !== 'KR') return 'fund_or_unknown'
  if (refs.listedFunds.has(row.ticker)) return 'listed_fund_list'
  return refs.krTypes.get(row.ticker) === 'EQUITY' ? 'computed' : 'fund_or_unknown'
}

/** The array under `key` of a JSON object file. Only a missing file is empty. */
function readList(filePath: string, key: string): unknown[] {
  let text: string
  try {
    text = fs.readFileSync(filePath, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw error
  }
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch (error) {
    throw new Error(`${filePath}: ${(error as Error).message}`)
  }
  const list = (raw as Record<string, unknown> | null)?.[key]
  if (!Array.isArray(list)) throw new Error(`${filePath}: "${key}" is not an array`)
  return list
}

/** Ticker to Yahoo's `instrumentType`, from the Korea price snapshot. */
export function readKrInstrumentTypes(filePath = config.stockKrPricesPath): Map<string, string> {
  return new Map(
    readList(filePath, 'prices').map((entry) => {
      const { ticker, instrumentType } = (entry ?? {}) as { ticker?: unknown; instrumentType?: unknown }
      if (typeof ticker !== 'string') throw new Error(`${filePath}: a price entry has no ticker`)
      return [ticker, typeof instrumentType === 'string' ? instrumentType : '']
    }),
  )
}

/** Korea tickers to treat as not computed even though Yahoo calls them `EQUITY`. */
export function readListedFundTickers(filePath = config.stockCashRaiseExclusionsPath): Set<string> {
  return new Set(
    readList(filePath, 'krTickers').map((ticker) => {
      if (typeof ticker !== 'string') throw new Error(`${filePath}: "krTickers" must hold strings`)
      return ticker.trim()
    }),
  )
}
