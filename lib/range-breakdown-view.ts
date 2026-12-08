import type { PositionSnapshotRow, RealizedGainRow } from '@/lib/adapters/portfolio-db'
import { attribute } from '@/lib/market-attribution'
import type { TotalAssetsPoint } from '@/lib/net-worth'
import { costBasisGap, rangeBreakdown, topDrivers, type SecurityDriver, type Unpriced } from '@/lib/range-breakdown'
import {
  investmentResultBetween,
  totalAssetsChangeBetween,
  type ClassDriver,
  type InvestmentPoint,
  type InvestmentResult,
  type TotalAssetsChange,
} from '@/lib/total-assets-change'

const STOCK_MARKETS = ['KR', 'US']
const CRYPTO_MARKETS = ['CRYPTO']

export type RangeBreakdownView = {
  change: TotalAssetsChange | null
  investment: InvestmentResult | null
  gap: number | null
  byClass: ClassDriver[]
  stocks: ReturnType<typeof topDrivers> | null
  crypto: ReturnType<typeof topDrivers> | null
  unpriced: Unpriced[]
}

/** Largest gain or loss first: ranking by value change would rank by money put in. */
const byEffect = (drivers: SecurityDriver[]) => [...drivers].sort((x, y) => Math.abs(y.marketEffect) - Math.abs(x.marketEffect))

const inStockMarkets = <T extends { market: string }>(items: readonly T[]) => items.filter((item) => STOCK_MARKETS.includes(item.market))

/**
 * Everything the /net-worth breakdown panel shows for a selected period, from
 * the two snapped dates and what the adapters read. `from` and `to` are plotted
 * snapshot dates (resolveRangeSelection). The security sections are null when
 * either date is not covered by per-security records: the table is missing, or
 * the date held stocks or crypto but has no rows (written before the table
 * existed). The header's investment result is then the snapshot-level one;
 * otherwise it is the breakdown's own, so it adds up to the bars below it.
 */
export function rangeBreakdownView(input: {
  from: string
  to: string
  totalPoints: TotalAssetsPoint[]
  investmentPoints: InvestmentPoint[]
  /** Rows at `from` and `to`, or null when the database has no position_snapshots table. */
  snapshots: PositionSnapshotRow[] | null
  /** Realized gains sold after `from` and on or before `to`. */
  realized: RealizedGainRow[]
  /** Current holdings' market and ticker: decides which market a security's rows belong to. */
  held?: { market: string; ticker: string }[]
  topN?: number
}): RangeBreakdownView {
  const { from, to, totalPoints, investmentPoints, snapshots, realized, held = [], topN = 8 } = input
  const change = totalAssetsChangeBetween(totalPoints, from, to)
  const byClass = change?.byClass ?? []
  const kpiInvestment = investmentResultBetween(investmentPoints, from, to)

  const covered = (date: string) => {
    if (snapshots === null) return false
    if (snapshots.some((row) => row.date === date)) return true
    const point = totalPoints.find((p) => p.date === date)
    return !point || (!point.stocks && !point.crypto)
  }
  if (!covered(from) || !covered(to)) {
    return { change, investment: kpiInvestment, gap: null, byClass, stocks: null, crypto: null, unpriced: [] }
  }

  const rows = snapshots ?? []
  // A security with lots under both stock markets is one row (see rowMarket).
  // Crypto stays out, so a coin never joins a stock that shares its ticker.
  const stocks = attribute({ from, to, rows: inStockMarkets(rows), realized: inStockMarkets(realized), held: inStockMarkets(held) }).breakdown
  const crypto = rangeBreakdown({ from, to, rows, realized, markets: CRYPTO_MARKETS })
  const marketEffect = stocks.marketEffectTotal + crypto.marketEffectTotal
  const realizedTotal = [...stocks.securities, ...crypto.securities].reduce((sum, d) => sum + d.realized, 0)
  // Only a period ending today can differ by cost basis: today's KPI uses the
  // broker's average cost, past snapshots and this breakdown use lot cost.
  const endsToday = totalPoints[totalPoints.length - 1]?.date === to
  return {
    change,
    investment: { unrealized: marketEffect - realizedTotal, realized: realizedTotal, total: marketEffect },
    gap: endsToday ? costBasisGap(marketEffect, kpiInvestment?.total ?? null) : null,
    byClass,
    stocks: topDrivers(byEffect(stocks.securities), topN),
    crypto: topDrivers(byEffect(crypto.securities), topN),
    unpriced: [...stocks.unpriced, ...crypto.unpriced],
  }
}
