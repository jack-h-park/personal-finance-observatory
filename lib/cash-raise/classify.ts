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

/**
 * Types of sold Korea codes, which the snapshot lists apart from its prices. A snapshot
 * written before that list existed has none.
 */
export function readKrSoldTypes(filePath = config.stockKrPricesPath): Map<string, string> {
  let text: string
  try {
    text = fs.readFileSync(filePath, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return new Map()
    throw error
  }
  const list = (JSON.parse(text) as { soldTypes?: unknown } | null)?.soldTypes
  return new Map(
    (Array.isArray(list) ? list : []).flatMap((entry) => {
      const { ticker, instrumentType } = (entry ?? {}) as { ticker?: unknown; instrumentType?: unknown }
      return typeof ticker === 'string' && typeof instrumentType === 'string' ? [[ticker, instrumentType] as const] : []
    }),
  )
}

/** The exclusion list could not be used. The page shows this instead of a plan; the message names the file. */
export class ExclusionListError extends Error {
  override name = 'ExclusionListError'
}

/**
 * A Korea exchange code: six characters, digits or the newer alphanumeric codes, as
 * scripts/fetch-historical-prices.mjs recognizes them. Anything else (a Yahoo suffix, a leading `A`)
 * would never match a stored ticker, so it is refused rather than silently ignored.
 */
const KR_CODE = /^[0-9A-Z]{6}$/

/** Korea tickers to treat as not computed even though Yahoo calls them `EQUITY`. */
export function readListedFundTickers(filePath = config.stockCashRaiseExclusionsPath): Set<string> {
  let list: unknown[]
  try {
    list = readList(filePath, 'krTickers')
  } catch (error) {
    const message = (error as Error).message
    throw new ExclusionListError(message.includes(filePath) ? message : `${filePath}: ${message}`)
  }
  return new Set(
    list.map((ticker) => {
      if (typeof ticker !== 'string') throw new ExclusionListError(`${filePath}: "krTickers" must hold strings`)
      const code = ticker.trim()
      if (!KR_CODE.test(code)) {
        throw new ExclusionListError(`${filePath}: "krTickers" entry ${JSON.stringify(ticker)} is not a six-character Korea code such as "000000"`)
      }
      return code
    }),
  )
}
