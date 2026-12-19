import { investmentResultBetween, type InvestmentPoint } from '@/lib/total-assets-change'

/**
 * Where the total came from (docs/superpowers/specs/2026-12-18-asset-sources-design.md).
 *
 * Money is fungible, so no balance can be labelled by source. This shows
 * contributions instead: per month, the change in total assets less pensions,
 * split into the sources that added to it, the expenses that took from it, and
 * whatever the two leave unexplained. The remainder is always its own figure,
 * so the bars add up to the change by construction.
 *
 * Pure: the adapter loads month ends, investment points, income and expenses
 * per month, and the dollar exposure; this combines them. Amounts are won.
 */

/**
 * What added money (or took it away, when negative). `realEstate` is the gain on properties sold;
 * `received` is money given or left to the owner (gifts and inheritances), the one source not earned.
 */
export const SOURCE_KEYS = ['earned', 'financial', 'investment', 'fx', 'realEstate', 'received', 'other'] as const
/** The sources the owner earned: everything but money received and the unsorted remainder. */
export const EARNED_KEYS = ['earned', 'financial', 'investment', 'fx', 'realEstate'] as const
export type SourceKey = (typeof SOURCE_KEYS)[number]
export type Sources = Record<SourceKey, number>

/**
 * Money that moved between the measured accounts and real estate without being earned: the
 * principal a sale returned, and what was put into a property bought inside the bridge (negative).
 * Kept apart from the sources, so the share of money added never counts old money.
 */
export const MOVE_KEYS = ['propertyPrincipal', 'propertyPurchase'] as const
export type MoveKey = (typeof MOVE_KEYS)[number]
export type Moves = Record<MoveKey, number>

/** One month's real estate figures, from the property ledger. */
export type PropertyMonth = { gain: number; principal: number; purchase: number }

/** A property ledger entry, as the ingest stores it (amounts won; sale fields null when not sold). */
export type PropertyEntry = {
  id: string
  label: string
  acquired: string
  acquisitionCostKrw: number
  improvementsKrw: number
  loanAtPurchaseKrw: number
  sold: string | null
  proceedsKrw: number | null
  saleCostsKrw: number | null
  taxPaidKrw: number | null
  taxPaidFromProceeds: boolean
  loanRepaidAtSaleKrw: number | null
}
export type PropertyArrival = { propertyId: string; date: string; amountKrw: number }

/** A gift ledger entry, as the ingest stores it. */
export type GiftEntry = { id: string; label: string; date: string; amountKrw: number; kind: 'gift' | 'inheritance' }

/**
 * Money received, by month, for a bridge whose base month end is `startDate`: the bank inflows filed
 * as gifts, plus the gift ledger's entries dated after the start. Entries on or before the start are
 * already inside the assets at the start; they are returned apart, so the view can say how much of the
 * start was received.
 */
export function receivedMonths(
  bankByMonth: ReadonlyMap<string, number>,
  ledger: readonly GiftEntry[],
  startDate: string
): { byMonth: Map<string, number>; beforeStart: GiftEntry[] } {
  const byMonth = new Map(bankByMonth)
  const beforeStart: GiftEntry[] = []
  for (const entry of ledger) {
    if (entry.date <= startDate) beforeStart.push(entry)
    else byMonth.set(entry.date.slice(0, 7), (byMonth.get(entry.date.slice(0, 7)) ?? 0) + entry.amountKrw)
  }
  return { byMonth, beforeStart }
}

/**
 * The ledger as real estate figures per month, for a bridge whose base month end is `startDate`.
 *
 * A sale's gain is proceeds less sale costs, acquisition cost, improvements and, when it was paid
 * out of the proceeds, the tax. The principal returned is acquisition cost plus improvements less the
 * loan paid off at closing, so the two add up to what reached the accounts. Both are spread over the
 * months the proceeds arrived, in proportion to each arrival; with no arrival on file they sit in the
 * sale month. A property bought after the start puts in acquisition cost plus improvements less the
 * loan taken out, in its purchase month: the loan principal repaid while it was held is then the
 * difference between the two, and it was counted as expenses (loan repayments) when paid.
 *
 * A property sold on or before the start date is ignored: its proceeds are already inside the assets
 * at the start, and an entry would count them twice. Its id is returned so the page can say so.
 */
export function propertyMonths(entries: readonly PropertyEntry[], arrivals: readonly PropertyArrival[], startDate: string): { byMonth: Map<string, PropertyMonth>; ignored: string[] } {
  const byMonth = new Map<string, PropertyMonth>()
  const add = (date: string, part: Partial<PropertyMonth>) => {
    const month = date.slice(0, 7)
    const current = byMonth.get(month) ?? { gain: 0, principal: 0, purchase: 0 }
    byMonth.set(month, { gain: current.gain + (part.gain ?? 0), principal: current.principal + (part.principal ?? 0), purchase: current.purchase + (part.purchase ?? 0) })
  }
  const ignored: string[] = []
  for (const entry of entries) {
    if (entry.sold && entry.sold <= startDate) {
      ignored.push(entry.id)
      continue
    }
    const cost = entry.acquisitionCostKrw + entry.improvementsKrw
    if (entry.acquired > startDate) add(entry.acquired, { purchase: -(cost - entry.loanAtPurchaseKrw) })
    if (!entry.sold) continue
    const gain = (entry.proceedsKrw ?? 0) - (entry.saleCostsKrw ?? 0) - cost - (entry.taxPaidFromProceeds ? entry.taxPaidKrw ?? 0 : 0)
    const principal = cost - (entry.loanRepaidAtSaleKrw ?? 0)
    const mine = arrivals.filter((arrival) => arrival.propertyId === entry.id && arrival.date > startDate)
    const total = mine.reduce((sum, arrival) => sum + arrival.amountKrw, 0)
    if (!mine.length || total <= 0) add(entry.sold, { gain, principal })
    else for (const arrival of mine) add(arrival.date, { gain: (gain * arrival.amountKrw) / total, principal: (principal * arrival.amountKrw) / total })
  }
  return { byMonth, ignored }
}

/** An open stock lot at today's price, in won. `valueKrw` is null when the lot has no price. */
export type OpenStockLot = { acquired: string; costKrw: number; valueKrw: number | null }

/** What was bought with stocks held now since a property's sale money arrived, and an estimate of the sale's part in it. */
export type SaleFunding = {
  id: string
  label: string
  /** The first day sale money arrived; lots bought from then on are counted. */
  from: string
  proceedsKrw: number
  /** Priced stock lots bought since `from` and still held. */
  costKrw: number
  gainKrw: number
  /** Unrealized gain of every priced stock lot held now, whenever it was bought. */
  totalGainKrw: number
  /** Lots left out because they have no price. */
  unpriced: number
  /**
   * The sale's part of `gainKrw`, shared by cost. `allInvested` takes every won of the proceeds as
   * invested; `cashUnspent` takes all cash held now as proceeds not invested yet.
   */
  allInvested: FundingShare
  cashUnspent: FundingShare
}
/** `ofTotal` is the part of `totalGainKrw`, as a fraction; null when that total is not a gain. */
export type FundingShare = { ofCost: number; gainKrw: number; ofTotal: number | null }

/**
 * An estimate, by a stated convention, of how much of today's unrealized stock gain the proceeds of
 * each property sale account for. Money is pooled, so which lot a won of proceeds bought is not
 * knowable; the proceeds are spread over every lot bought since they arrived, in proportion to cost.
 * Spending the proceeds first or last instead would swing the result with the order of purchases.
 *
 * Each sale is measured on its own, so the parts of two sales close together can overlap. A sale
 * the bridge ignores (on or before `startDate`) or with no arrival on file has no row.
 */
export function saleFunding(input: {
  entries: readonly PropertyEntry[]
  arrivals: readonly PropertyArrival[]
  lots: readonly OpenStockLot[]
  cashKrw: number
  startDate: string
}): SaleFunding[] {
  const priced = input.lots.filter((lot): lot is OpenStockLot & { valueKrw: number } => lot.valueKrw != null)
  const gainOf = (lots: typeof priced) => lots.reduce((sum, lot) => sum + lot.valueKrw - lot.costKrw, 0)
  const totalGainKrw = gainOf(priced)
  return input.entries.flatMap((entry) => {
    if (!entry.sold || entry.sold <= input.startDate) return []
    const arrivals = input.arrivals.filter((arrival) => arrival.propertyId === entry.id && arrival.date > input.startDate)
    const proceedsKrw = arrivals.reduce((sum, arrival) => sum + arrival.amountKrw, 0)
    if (proceedsKrw <= 0) return []
    const from = arrivals.map((arrival) => arrival.date).sort()[0]
    const since = priced.filter((lot) => lot.acquired >= from)
    const costKrw = since.reduce((sum, lot) => sum + lot.costKrw, 0)
    const gainKrw = gainOf(since)
    const share = (investedKrw: number): FundingShare => {
      const ofCost = costKrw > 0 ? Math.min(1, Math.max(0, investedKrw) / costKrw) : 0
      return { ofCost, gainKrw: gainKrw * ofCost, ofTotal: totalGainKrw > 0 ? (gainKrw * ofCost) / totalGainKrw : null }
    }
    return [
      {
        id: entry.id,
        label: entry.label,
        from,
        proceedsKrw,
        costKrw,
        gainKrw,
        totalGainKrw,
        unpriced: input.lots.filter((lot) => lot.valueKrw == null).length,
        allInvested: share(proceedsKrw),
        cashUnspent: share(proceedsKrw - Math.max(0, input.cashKrw)),
      },
    ]
  })
}

export type MonthEnd = { month: string; date: string; total: number; pensions: number | null }

/**
 * One month's income parts and expenses, as `/cash-flow` counts them. `other`
 * holds other income and household money beyond what the pool holds.
 * `expenses` is positive; `complete` is the cash-flow month's own flag.
 */
export type MonthFlows = { earned: number; financial: number; other: number; expenses: number | null; complete: boolean }

/** Dollars held at a month end (US stock cost plus dollar cash) and the USD/KRW rate that day. */
export type UsdExposure = { date: string; usd: number | null; rate: number | null }

export type BridgeMonth = {
  month: string
  /** Total assets less pensions at the previous month end and at this one. */
  startTotal: number
  endTotal: number
  sources: Sources
  moves: Moves
  /** Spent in the month, positive. Null when spending data does not cover it: then `notExplained` holds the expenses too. */
  expenses: number | null
  notExplained: number
  /** True when expenses are unknown and `notExplained` is expenses and not explained, together. */
  combined: boolean
  /** Sources whose input was unavailable this month; each counts as zero and its money lands in the remainder. */
  missing: SourceKey[]
  pensions: { start: number | null; end: number | null }
}

const zeroSources = (): Sources => ({ earned: 0, financial: 0, investment: 0, fx: 0, realEstate: 0, received: 0, other: 0 })
const zeroMoves = (): Moves => ({ propertyPrincipal: 0, propertyPurchase: 0 })
const withoutPensions = (m: MonthEnd) => m.total - (m.pensions ?? 0)

/** The calendar months after `from` up to and including `to`, both 'YYYY-MM'. */
function monthsAfter(from: string, to: string): string[] {
  const out: string[] = []
  let [year, month] = from.split('-').map(Number)
  for (;;) {
    month += 1
    if (month > 12) [year, month] = [year + 1, 1]
    const key = `${year}-${String(month).padStart(2, '0')}`
    if (key > to) return out
    out.push(key)
  }
}

function latestOnOrBefore<T extends { date: string }>(points: readonly T[], date: string): T | undefined {
  let found: T | undefined
  for (const point of points) if (point.date <= date) found = point
  return found
}

/**
 * The index of the month end the bridge starts from: the earliest one that has
 * an investment figure and is followed by a month the income data reaches.
 * Earlier history that only some inputs reach is not used, or a month without
 * income data would put its salary into the remainder. Null when there is none.
 */
export function bridgeStartIndex(months: readonly MonthEnd[], investment: readonly InvestmentPoint[], firstIncomeMonth: string | null): number | null {
  if (!firstIncomeMonth) return null
  for (let index = 0; index + 1 < months.length; index++) {
    if (months[index + 1].month < firstIncomeMonth) continue
    const point = latestOnOrBefore(investment, months[index].date)
    if (point && point.unrealized != null) return index
  }
  return null
}

/** Oldest month first, as given. The first month is the base and has no row of its own. */
export function monthlyBridge(input: {
  months: readonly MonthEnd[]
  investment: readonly InvestmentPoint[]
  flows: ReadonlyMap<string, MonthFlows>
  usd: readonly UsdExposure[]
  property?: ReadonlyMap<string, PropertyMonth>
  received?: ReadonlyMap<string, number>
}): BridgeMonth[] {
  const { months, investment, flows, usd, property = new Map(), received = new Map() } = input
  return months.slice(1).map((current, offset) => {
    const previous = months[offset]
    const startTotal = withoutPensions(previous)
    const endTotal = withoutPensions(current)
    const sources = zeroSources()
    const missing: SourceKey[] = []

    // Month ends can skip months (a gap in the history): the step then carries
    // the flows of every calendar month it spans.
    const spanned = monthsAfter(previous.month, current.month).map((month) => flows.get(month))
    for (const flow of spanned) {
      if (!flow) continue
      sources.earned += flow.earned
      sources.financial += flow.financial
      sources.other += flow.other
    }
    if (spanned.some((flow) => !flow)) missing.push('earned', 'financial', 'other')

    // The property ledger has no gaps: a month without an entry had no real estate money. Nor has
    // money received: a month without a gift had none.
    const moves = zeroMoves()
    for (const month of monthsAfter(previous.month, current.month)) {
      sources.received += received.get(month) ?? 0
      const figures = property.get(month)
      if (!figures) continue
      sources.realEstate += figures.gain
      moves.propertyPrincipal += figures.principal
      moves.propertyPurchase += figures.purchase
    }

    const result = investmentResultBetween([...investment], previous.date, current.date)
    if (result) sources.investment = result.total
    else missing.push('investment')

    const from = latestOnOrBefore(usd, previous.date)
    const to = latestOnOrBefore(usd, current.date)
    if (from?.usd != null && from.rate != null && to?.rate != null) sources.fx = from.usd * (to.rate - from.rate)
    else missing.push('fx')

    const expenses = spanned.every((flow) => flow?.complete && flow.expenses != null)
      ? spanned.reduce((sum, flow) => sum + (flow?.expenses ?? 0), 0)
      : null
    const added = SOURCE_KEYS.reduce((sum, key) => sum + sources[key], 0) + MOVE_KEYS.reduce((sum, key) => sum + moves[key], 0)
    const notExplained = endTotal - startTotal - added + (expenses ?? 0)
    return {
      month: current.month,
      startTotal,
      endTotal,
      sources,
      moves,
      expenses,
      notExplained,
      combined: expenses === null,
      missing,
      pensions: { start: previous.pensions, end: current.pensions },
    }
  })
}

export type BridgeSummary = {
  /** The base month (the month end the period starts from) and the last month. */
  from: string
  to: string
  start: number
  end: number
  sources: Sources
  moves: Moves
  /** Expenses of the months that have them. */
  expenses: number
  /** Earned income of the months that have expenses, so the earned-income-first reading can net the two. */
  earnedMeasured: number
  /** The remainder of the months that have expenses. */
  notExplained: number
  /** Expenses and remainder together, of the months without spending data. */
  combined: number
  combinedMonths: string[]
  /** For each source, the months its input was unavailable. */
  missing: Record<SourceKey, string[]>
  pensions: { start: number | null; end: number | null }
}

const previousMonth = (month: string) => {
  const [year, m] = month.split('-').map(Number)
  return new Date(Date.UTC(year, m - 2, 1)).toISOString().slice(0, 7)
}

/** The months added up, oldest first. Null for no months. */
export function summarizeBridge(months: readonly BridgeMonth[]): BridgeSummary | null {
  const first = months[0]
  const last = months.at(-1)
  if (!first || !last) return null
  const sources = zeroSources()
  const moves = zeroMoves()
  const missing = Object.fromEntries(SOURCE_KEYS.map((key) => [key, [] as string[]])) as Record<SourceKey, string[]>
  let expenses = 0
  let earnedMeasured = 0
  let notExplained = 0
  let combined = 0
  const combinedMonths: string[] = []
  for (const month of months) {
    for (const key of SOURCE_KEYS) sources[key] += month.sources[key]
    for (const key of MOVE_KEYS) moves[key] += month.moves[key]
    for (const key of month.missing) missing[key].push(month.month)
    if (month.combined) {
      combined += month.notExplained
      combinedMonths.push(month.month)
    } else {
      expenses += month.expenses ?? 0
      earnedMeasured += month.sources.earned
      notExplained += month.notExplained
    }
  }
  return {
    from: previousMonth(first.month),
    to: last.month,
    start: first.startTotal,
    end: last.endTotal,
    sources,
    moves,
    expenses,
    earnedMeasured,
    notExplained,
    combined,
    combinedMonths,
    missing,
    pensions: { start: first.pensions.start, end: last.pensions.end },
  }
}

/**
 * How spending is read. The bridge does not allocate expenses to any source. The earned-income-first
 * reading is a convention, labelled as one: expenses come out of earned income first, so the view can
 * say whether pay alone covered living. Allocating in proportion is not offered: the balances it gives
 * per source are artefacts of the rule.
 */
export const BRIDGE_READINGS = ['bridge', 'earnedFirst'] as const
export type BridgeReading = (typeof BRIDGE_READINGS)[number]

export function resolveReading(value: string | undefined): BridgeReading {
  return (BRIDGE_READINGS as readonly string[]).includes(value ?? '') ? (value as BridgeReading) : 'bridge'
}

/**
 * The earned-income-first reading of a summary: earned income less expenses over the months that have
 * spending data (`kept`, negative when spending was more), and the earned income of the months without
 * it, which has no expenses to net against. The two replace earned income and expenses in the bridge;
 * every other figure is unchanged, so it still balances.
 */
export function earnedFirst(summary: BridgeSummary): { earnedMeasured: number; kept: number; earnedUnmatched: number } {
  return {
    earnedMeasured: summary.earnedMeasured,
    kept: summary.earnedMeasured - summary.expenses,
    earnedUnmatched: summary.sources.earned - summary.earnedMeasured,
  }
}

export const BRIDGE_PERIODS = ['all', 'thisYear', 'lastYear', '3y'] as const
export type BridgePeriod = (typeof BRIDGE_PERIODS)[number]

/** The `period` query parameter; anything absent or unknown is since the start. */
export function resolveBridgePeriod(value: string | undefined): BridgePeriod {
  return BRIDGE_PERIODS.find((period) => period === value) ?? 'all'
}

/** The months of a period, by calendar month; `3y` is the 36 months ending with the current one. */
export function periodMonths<T extends { month: string }>(months: readonly T[], period: BridgePeriod, today: string): T[] {
  const year = Number(today.slice(0, 4))
  const month = Number(today.slice(5, 7))
  if (period === 'all') return [...months]
  if (period === 'thisYear') return months.filter((m) => m.month.startsWith(`${year}-`))
  if (period === 'lastYear') return months.filter((m) => m.month.startsWith(`${year - 1}-`))
  const from = new Date(Date.UTC(year, month - 36, 1)).toISOString().slice(0, 7)
  return months.filter((m) => m.month >= from)
}

/** One summary per calendar year, oldest first. */
export function yearlyBridges(months: readonly BridgeMonth[]): { year: string; summary: BridgeSummary }[] {
  const byYear = new Map<string, BridgeMonth[]>()
  for (const month of months) byYear.set(month.month.slice(0, 4), [...(byYear.get(month.month.slice(0, 4)) ?? []), month])
  return [...byYear.entries()].map(([year, list]) => ({ year, summary: summarizeBridge(list)! }))
}

/**
 * The share of money added that each source contributed: positive sources
 * only, largest first. A source that took money away over the period (an
 * investment loss) is not a negative share; it is listed apart.
 */
export function sourceShares(sources: Sources): {
  positive: { key: SourceKey; value: number; share: number }[]
  negative: { key: SourceKey; value: number }[]
} {
  const positive = SOURCE_KEYS.filter((key) => sources[key] > 0)
  const sum = positive.reduce((total, key) => total + sources[key], 0)
  return {
    positive: positive.map((key) => ({ key, value: sources[key], share: sources[key] / sum })).sort((a, b) => b.value - a.value),
    negative: SOURCE_KEYS.filter((key) => sources[key] < 0).map((key) => ({ key, value: sources[key] })),
  }
}
