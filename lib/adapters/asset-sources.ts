import { getCashFlowForWindow } from '@/lib/adapters/cash-flow'
import {
  getCashInflow,
  getNetWorth,
  getOpenStockLots,
  getPortfolioSnapshots,
  getPropertyLedger,
  getReceivedMoney,
  getSaleTraceSource,
  getSnapshotDates,
  getTotalAssetsSeries,
  getUsdExposureSeries,
  portfolioToday,
} from '@/lib/adapters/portfolio-db'
import { bridgeStartIndex, monthlyBridge, propertyMonths, receivedMonths, saleFunding, type BridgeMonth, type MonthEnd, type MonthFlows, type SaleFunding } from '@/lib/domain/asset-sources'
import { investFirstFunding, tracedFunding, traceSaleMoney, type TracedFunding } from '@/lib/domain/sale-trace'
import type { InvestmentPoint } from '@/lib/total-assets-change'

export type AssetSourcesRead =
  | { state: 'noStart'; reason: 'noIncome' | 'noOverlap' }
  | {
      state: 'available'
      /** The base month end of the whole bridge: assets held then are of unknown source. */
      startDate: string
      months: BridgeMonth[]
      /** The last month is the one in progress. */
      partialMonth: string | null
      /** Unclassified bank inflows and outflows over the bridge's months: neither income nor expenses, so both sit in "not explained". */
      unclassified: { inflows: number; outflows: number }
      completeThrough: string | null
      /** Null when the database has no ledger tables yet; `entries` 0 when the ledger is empty or absent. */
      propertyLedger: { entries: number; ignored: string[] } | null
      /**
       * Money received before the start, from the gift ledger: inside the assets at the start, so it
       * is not a step of the bridge. Null when the database has no gift ledger table yet.
       */
      receivedBeforeStart: { amount: number; entries: number } | null
      /** One per property sold inside the bridge whose proceeds are on file: the stocks bought since, as of today. */
      saleFunding: (SaleFunding & { traced: TracedFunding; investFirst: TracedFunding })[]
    }

const monthsBetween = (start: string, end: string) => {
  const out: string[] = []
  let [year, month] = start.split('-').map(Number)
  for (;;) {
    const key = `${year}-${String(month).padStart(2, '0')}`
    if (key > end) return out
    out.push(key)
    month += 1
    if (month > 12) [year, month] = [year + 1, 1]
  }
}

/**
 * Every month of the asset sources bridge, in won, from the first month end
 * every input reaches to today. The total is the total-assets series (the
 * month's last point, today for the month in progress), as `/net-worth` shows
 * it; income and expenses are `/cash-flow`'s over the same months.
 */
export function getAssetSources(now: Date = new Date()): AssetSourcesRead {
  const today = portfolioToday(now)
  const netWorth = getNetWorth()
  const totalAssets = getTotalAssetsSeries(getSnapshotDates(100 * 365), netWorth)
  const byMonth = new Map<string, MonthEnd>()
  for (const point of totalAssets.points)
    byMonth.set(point.date.slice(0, 7), { month: point.date.slice(0, 7), date: point.date, total: point.total, pensions: point.pensions })
  const monthEnds = [...byMonth.values()]

  const investment: InvestmentPoint[] = getPortfolioSnapshots(100 * 365).map((row) => ({
    date: row.snapshot_date,
    unrealized: row.global_base_unrealized_gl,
    realized: row.global_realized_gl,
  }))

  // Earned income comes only from bank statements, so its first month is where
  // the income data really starts; brokerage dividends can reach further back.
  const income = getCashInflow('month', 'KRW', now, 'All', { range: 'all' }).periods
  const firstIncomeMonth = income.find((p) => p.salary + p.bonus + p.expense > 0)?.period ?? null
  if (!firstIncomeMonth) return { state: 'noStart', reason: 'noIncome' }
  const startIndex = bridgeStartIndex(monthEnds, investment, firstIncomeMonth)
  if (startIndex === null) return { state: 'noStart', reason: 'noOverlap' }
  const months = monthEnds.slice(startIndex)

  const window = { start: months[1].month, end: months.at(-1)!.month, months: monthsBetween(months[1].month, months.at(-1)!.month) }
  const cashFlow = getCashFlowForWindow(window, 'KRW', now)
  const flows = new Map<string, MonthFlows>(
    cashFlow.months.map((m) => [
      m.month,
      {
        earned: m.incomeParts.earned,
        financial: m.incomeParts.financial,
        other: m.incomeParts.other + m.incomeParts.householdExcess,
        expenses: m.expenses,
        complete: m.complete,
      },
    ])
  )

  const ledger = getPropertyLedger()
  const property = ledger ? propertyMonths(ledger.entries, ledger.arrivals, months[0].date) : null
  const labelOf = new Map(ledger?.entries.map((entry) => [entry.id, entry.label]) ?? [])
  const receivedMoney = getReceivedMoney()
  const received = receivedMonths(receivedMoney.bankByMonth, receivedMoney.ledger ?? [], months[0].date)

  const funding = ledger?.arrivals.length
    ? saleFunding({ ...ledger, lots: getOpenStockLots(), cashKrw: netWorth.byClass.cash, startDate: months[0].date })
    : []
  const source = funding.length ? getSaleTraceSource() : null
  const traced = source
    ? funding.map((sale) => {
        const arrivals = ledger!.arrivals.filter((arrival) => arrival.propertyId === sale.id)
        const trace = traceSaleMoney({
          ...source,
          arrivals,
          // Another property's proceeds are other money to this sale.
          inflows: [...source.inflows, ...ledger!.arrivals.filter((arrival) => arrival.propertyId !== sale.id).map((arrival) => ({ region: 'KR' as const, date: arrival.date, amountKrw: arrival.amountKrw }))],
          end: today,
        })
        const lots = { proceedsKrw: sale.proceedsKrw, stocks: source.stocks, crypto: source.crypto, realized: source.realized }
        return { ...sale, traced: tracedFunding({ ...lots, trace }), investFirst: investFirstFunding({ ...lots, arrivals, remittances: source.remittances }) }
      })
    : []

  return {
    state: 'available',
    startDate: months[0].date,
    months: monthlyBridge({ months, investment, flows, usd: getUsdExposureSeries(months.map((m) => m.date)), property: property?.byMonth, received: received.byMonth }),
    partialMonth: months.at(-1)!.month === today.slice(0, 7) ? today.slice(0, 7) : null,
    unclassified: {
      inflows: income.filter((p) => p.period >= window.start && p.period <= window.end).reduce((sum, p) => sum + p.unclassified, 0),
      outflows: cashFlow.unclassified.amount,
    },
    completeThrough: cashFlow.completeThrough,
    propertyLedger: ledger ? { entries: ledger.entries.length, ignored: (property?.ignored ?? []).map((id) => labelOf.get(id) ?? id) } : null,
    receivedBeforeStart: receivedMoney.ledger
      ? { amount: received.beforeStart.reduce((sum, entry) => sum + entry.amountKrw, 0), entries: received.beforeStart.length }
      : null,
    saleFunding: traced,
  }
}
