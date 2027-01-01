/**
 * Realized, unrealized and dividend/interest gains per asset class, for all time
 * or since a month end, with a return on principal for all time. Pure: the
 * adapter reads the rows, the page formats the result. Money is in won, on the
 * exchange-rate treatment the rows already carry.
 *
 * A figure that cannot be computed is null, never zero, and the row says why.
 */
import { monthEndBefore, previousYearEnd } from '@/lib/total-assets-change'

export type Market = 'KR' | 'US' | 'CRYPTO'
export type RowKey = Market | 'GOLD' | 'PENSION_SAVINGS' | 'IRP'
export type Period = 'ytd' | '1y' | '3y' | 'all'
export type Gap = 'unpriced' | 'no_cost' | 'missing_disposal'
export type Reason = 'no_history' | 'contributions_incomplete' | 'no_data'

export type Position = { market: Market; ticker: string; costKrw: number; marketValueKrw: number | null }
export type Sale = { market: Market; ticker: string; currency: string; soldDate: string; costKrw: number | null; realizedKrw: number }
export type Income = { market: string; ticker: string | null; currency: string; date: string; amountKrw: number }
export type GoldState = { cost: number; pricedCost: number; marketValue: number }
export type PensionFlowKind = 'contribution' | 'employer_contribution' | 'transfer_in' | 'withdrawal' | 'transfer_out'
export type PensionInput = {
  wrapper: 'pension_savings' | 'irp'
  /** The owner has said this account's money-in records are complete. */
  confirmed: boolean
  valueKrw: number
  costKrw: number
  holdingWithoutCost: boolean
  asOf: string
  flows: { date: string; kind: PensionFlowKind; amountKrw: number }[]
  /** Market-value points only: a point derived from contributions is not a value. */
  points: { date: string; valueKrw: number }[]
}
export type ReturnsInput = {
  asOf: string
  now: Position[]
  /** Positions at the period start; null when the history does not reach it. */
  base: Position[] | null
  sales: Sale[]
  income: Income[]
  gold: { now: GoldState; base: GoldState | null; sales: Sale[] } | null
  pensions: PensionInput[]
  missingDisposalMarkets: Market[]
}
export type ReturnsRow = {
  key: RowKey
  principal: number | null
  value: number | null
  realized: number | null
  unrealized: number | null
  income: number | null
  /** Pensions only: realized gains and dividends inside the account, which cannot be told apart. */
  insideAccount: number | null
  total: number | null
  returnPct: number | null
  reason: Reason | null
  gaps: Gap[]
}
export type ReturnsTable = {
  rows: ReturnsRow[]
  total: Omit<ReturnsRow, 'key'> & { key: 'TOTAL'; omitted: RowKey[] }
  headline: { realized: number; unrealized: number; income: number; insideAccounts: number; total: number }
}

const GAP_ORDER: Gap[] = ['unpriced', 'no_cost', 'missing_disposal']
const MARKETS: Market[] = ['KR', 'US', 'CRYPTO']
const PENSION_ROWS = [['PENSION_SAVINGS', 'pension_savings'], ['IRP', 'irp']] as const
const MONEY_IN: Record<PensionFlowKind, 1 | -1> = { contribution: 1, employer_contribution: 1, transfer_in: 1, withdrawal: -1, transfer_out: -1 }

/** The market a security is listed on, whatever market a broker's file put it under. Korean codes carry digits. */
export function listingMarket(market: string, ticker: string | null, currency?: string): Market {
  if (market === 'CRYPTO') return 'CRYPTO'
  if (ticker ? /^[A-Z][A-Z.-]{0,9}$/.test(ticker) : currency === 'USD') return 'US'
  return market === 'US' ? 'US' : 'KR'
}

export function periodStart(period: Period, today: string): string | null {
  if (period === 'all') return null
  if (period === 'ytd') return previousYearEnd(today)
  return monthEndBefore(today, period === '1y' ? 12 : 36)
}

const sum = <T>(items: T[], value: (item: T) => number) => items.reduce((total, item) => total + value(item), 0)
const blank = (key: RowKey): ReturnsRow => ({
  key, principal: null, value: null, realized: null, unrealized: null, income: null, insideAccount: null, total: null, returnPct: null, reason: null, gaps: [],
})
const percent = (total: number | null, principal: number | null) => (total == null || !principal || principal <= 0 ? null : (total / principal) * 100)

/** A row of things bought and sold: stocks, crypto or physical gold. */
function tradedRow(
  key: RowKey,
  { now, base, sales, income, start, asOf, missingDisposal }: {
    now: GoldState
    base: GoldState | null
    sales: Sale[]
    income: number[]
    start: string | null
    asOf: string
    missingDisposal: boolean
  }
): ReturnsRow {
  const inPeriod = sales.filter((sale) => sale.soldDate <= asOf && (start == null || sale.soldDate > start))
  const gaps = new Set<Gap>()
  if (now.pricedCost < now.cost || (start != null && base != null && base.pricedCost < base.cost)) gaps.add('unpriced')
  if (inPeriod.some((sale) => sale.costKrw == null)) gaps.add('no_cost')
  if (missingDisposal) gaps.add('missing_disposal')

  const unrealizedNow = now.marketValue - now.pricedCost
  const unrealized = start == null ? unrealizedNow : base == null ? null : unrealizedNow - (base.marketValue - base.pricedCost)
  const realized = sum(inPeriod, (sale) => sale.realizedKrw)
  const earned = sum(income, (amount) => amount)
  const total = unrealized == null ? null : realized + unrealized + earned
  const principal = start == null ? now.pricedCost + sum(inPeriod, (sale) => sale.costKrw ?? 0) : null
  return {
    ...blank(key),
    principal,
    value: now.marketValue,
    realized,
    unrealized,
    income: earned,
    total,
    returnPct: percent(total, principal),
    reason: unrealized == null ? 'no_history' : null,
    gaps: GAP_ORDER.filter((gap) => gaps.has(gap)),
  }
}

const book = (positions: Position[]): GoldState => ({
  cost: sum(positions, (p) => p.costKrw),
  pricedCost: sum(positions, (p) => (p.marketValueKrw == null ? 0 : p.costKrw)),
  marketValue: sum(positions, (p) => p.marketValueKrw ?? 0),
})

function thirteenMonthsBefore(date: string) {
  return monthEndBefore(date, 13)
}

function pensionRow(key: RowKey, accounts: PensionInput[], start: string | null): ReturnsRow {
  if (accounts.length === 0) return { ...blank(key), reason: 'no_data' }
  const value = sum(accounts, (a) => a.valueKrw)
  const noCost = accounts.some((a) => a.holdingWithoutCost)
  const gaps: Gap[] = noCost ? ['no_cost'] : []
  const unrealized = start == null && !noCost ? value - sum(accounts, (a) => a.costKrw) : null
  const row: ReturnsRow = { ...blank(key), value, unrealized, gaps }

  const figures = accounts.map((account): { netIn: number; total: number } | Reason => {
    const firstFlow = account.flows.map((f) => f.date).sort()[0]
    const firstPoint = account.points.map((p) => p.date).sort()[0]
    if (!account.confirmed || !firstFlow || !firstPoint || firstFlow >= firstPoint) return 'contributions_incomplete'
    const netIn = sum(
      account.flows.filter((f) => f.date <= account.asOf && (start == null || f.date > start)),
      (f) => MONEY_IN[f.kind] * f.amountKrw
    )
    if (start == null) return { netIn, total: account.valueKrw - netIn }
    const opening = account.points
      .filter((p) => p.date <= start && p.date >= thirteenMonthsBefore(start))
      .sort((a, b) => a.date.localeCompare(b.date))
      .at(-1)
    return opening ? { netIn, total: account.valueKrw - opening.valueKrw - netIn } : 'no_history'
  })
  const reason = figures.find((f) => typeof f === 'string')
  if (reason) return { ...row, reason }

  const known = figures as { netIn: number; total: number }[]
  const total = sum(known, (f) => f.total)
  const principal = start == null ? sum(known, (f) => f.netIn) : null
  return { ...row, total, principal, insideAccount: total - (unrealized ?? 0), returnPct: percent(total, principal) }
}

export function buildReturnsTable(input: ReturnsInput, period: Period, today: string): ReturnsTable {
  const start = periodStart(period, today)
  const rows: ReturnsRow[] = MARKETS.map((market) => {
    const mine = <T extends { market: string; ticker: string | null; currency?: string }>(items: T[]) =>
      items.filter((item) => listingMarket(item.market, item.ticker, item.currency) === market)
    const now = mine(input.now)
    const base = input.base == null ? null : mine(input.base)
    const sales = mine(input.sales)
    const income = mine(input.income)
    if (!now.length && !base?.length && !sales.length && !income.length) return { ...blank(market), reason: 'no_data' }
    return tradedRow(market, {
      now: book(now),
      base: base == null ? null : book(base),
      sales,
      income: income.filter((i) => i.date <= input.asOf && (start == null || i.date > start)).map((i) => i.amountKrw),
      start,
      asOf: input.asOf,
      missingDisposal: input.missingDisposalMarkets.includes(market),
    })
  })
  rows.push(
    input.gold
      ? tradedRow('GOLD', { ...input.gold, income: [], start, asOf: input.asOf, missingDisposal: false })
      : { ...blank('GOLD'), reason: 'no_data' }
  )
  for (const [key, wrapper] of PENSION_ROWS) {
    rows.push(pensionRow(key, input.pensions.filter((p) => p.wrapper === wrapper), start))
  }

  const counted = rows.filter((row) => row.total != null)
  const add = (field: 'value' | 'realized' | 'unrealized' | 'income' | 'insideAccount' | 'total', from = counted) => sum(from, (row) => row[field] ?? 0)
  const rated = counted.filter((row) => row.principal != null && row.principal > 0)
  const principal = rated.length ? sum(rated, (row) => row.principal ?? 0) : null
  const headline = {
    realized: add('realized'),
    unrealized: add('unrealized'),
    income: add('income'),
    insideAccounts: add('insideAccount'),
    total: add('total'),
  }
  return {
    rows,
    headline,
    total: {
      key: 'TOTAL',
      principal,
      value: counted.length ? add('value') : null,
      realized: counted.length ? headline.realized : null,
      unrealized: counted.length ? headline.unrealized : null,
      income: counted.length ? headline.income : null,
      insideAccount: counted.length ? headline.insideAccounts : null,
      total: counted.length ? headline.total : null,
      returnPct: rated.length ? percent(add('total', rated), principal) : null,
      reason: null,
      gaps: GAP_ORDER.filter((gap) => counted.some((row) => row.gaps.includes(gap))),
      omitted: rows.filter((row) => row.total == null && row.reason !== 'no_data').map((row) => row.key),
    },
  }
}
