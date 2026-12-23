/**
 * Follows a property sale's money through time (docs/data-sources.md § The property ledger).
 *
 * Cash is pooled, so which won bought which share is not knowable. This applies one stated
 * convention at every step: money leaves a pool in the proportion it is mixed at that moment. Each day
 * a pool has a share, the part of its cash that is sale money. Sale money arriving raises it, other
 * money arriving (pay, dividends, other income) lowers it, and spending or buying leaves it as it is. A
 * lot bought on a day takes that day's share, and selling the lot brings the same share back.
 *
 * There are two pools, the Korean accounts and the US accounts, linked by the remittances between
 * them: US pay funds US purchases, and mixing it into the Korean cash would dilute the sale money
 * there. Inside a pool a move between accounts changes nothing, so it needs no matching.
 *
 * Pure: the adapter loads the balances, inflows, sales and remittances. Amounts are won unless named.
 */

export type Region = 'KR' | 'US'
const REGIONS: Region[] = ['KR', 'US']

/** One account's balance from `date` until its next row. `account` is any key unique to the account and currency. */
export type PoolBalance = { region: Region; account: string; currency: string; date: string; balance: number }
/** Money entering a pool that is not sale money and not a move between the owner's own accounts. */
export type PoolInflow = { region: Region; date: string; amountKrw: number }
/** A lot sold: its proceeds return to the pool with the share the lot was bought with. `purchased` is null when no cash paid for it. */
export type PoolSale = { region: Region; date: string; purchased: string | null; proceedsKrw: number }
/** Korean cash sent to a US account: it arrives with the share the Korean pool had when it left. */
export type Remittance = { sent: string; arrived: string; amountKrw: number }

export type SaleTraceInput = {
  /** The sale's proceeds by arrival. They reach Korean accounts. */
  arrivals: readonly { date: string; amountKrw: number }[]
  balances: readonly PoolBalance[]
  inflows: readonly PoolInflow[]
  sales: readonly PoolSale[]
  remittances: readonly Remittance[]
  /** Won per unit of a currency other than won on a date; null leaves the balance out. */
  rateOn: (date: string) => number | null
  /** The last day traced, normally today. */
  end: string
}

export type SaleTrace = {
  /** Sale money's share of a purchase made from this pool on this day, 0 to 1. Zero before the first arrival and for a null date. */
  shareOn: (region: Region, date: string | null) => number
  /** Sale money still in cash on the last day. */
  cashKrw: number
}

const nextDay = (date: string) => {
  const at = new Date(`${date}T00:00:00Z`)
  at.setUTCDate(at.getUTCDate() + 1)
  return at.toISOString().slice(0, 10)
}

const groupBy = <T>(rows: readonly T[], keyOf: (row: T) => string) => {
  const out = new Map<string, T[]>()
  for (const row of rows) {
    const key = keyOf(row)
    const list = out.get(key)
    if (list) list.push(row)
    else out.set(key, [row])
  }
  return out
}

export function traceSaleMoney(input: SaleTraceInput): SaleTrace {
  const start = input.arrivals.map((arrival) => arrival.date).sort()[0]
  const history: Record<Region, Map<string, number>> = { KR: new Map(), US: new Map() }
  const shareOn = (region: Region, date: string | null) => {
    if (!date || !start || date < start) return 0
    return history[region].get(date) ?? history[region].get(input.end) ?? 0
  }
  if (!start || start > input.end) return { shareOn, cashKrw: 0 }

  // Balances in date order (the sort is stable, so a day's later row wins), taken in as the days pass.
  const balances = [...input.balances].sort((a, b) => a.date.localeCompare(b.date))
  const held = new Map<string, PoolBalance>()
  let next = 0
  const takeBalances = (through: string) => {
    while (next < balances.length && balances[next].date <= through) {
      const row = balances[next++]
      held.set(`${row.region}|${row.account}`, row)
    }
  }
  const cashOf = (region: Region, rate: number | null) => {
    let total = 0
    for (const row of held.values()) {
      if (row.region !== region) continue
      if (row.currency === 'KRW') total += row.balance
      else if (rate != null) total += row.balance * rate
    }
    return Math.max(0, total)
  }

  const arrivals = groupBy(input.arrivals, (row) => row.date)
  const inflows = groupBy(input.inflows, (row) => row.date)
  const sales = groupBy(input.sales, (row) => row.date)
  const sent = groupBy(input.remittances, (row) => row.sent)
  const arriving = new Map<string, { amountKrw: number; share: number }[]>()
  const share: Record<Region, number> = { KR: 0, US: 0 }

  // The day before the first arrival: the cash the sale money mixes into.
  takeBalances(new Date(Date.parse(`${start}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10))
  let cash: Record<Region, number> = { KR: cashOf('KR', input.rateOn(start)), US: cashOf('US', input.rateOn(start)) }
  for (let day = start; day <= input.end; day = nextDay(day)) {
    // The Korean pool first: a remittance can arrive in the US pool on the day it was sent.
    for (const region of REGIONS) {
      const entering: { amountKrw: number; share: number }[] = []
      if (region === 'KR') for (const row of arrivals.get(day) ?? []) entering.push({ amountKrw: row.amountKrw, share: 1 })
      else entering.push(...(arriving.get(day) ?? []))
      for (const row of inflows.get(day) ?? []) if (row.region === region) entering.push({ amountKrw: row.amountKrw, share: 0 })
      for (const row of sales.get(day) ?? [])
        if (row.region === region) entering.push({ amountKrw: row.proceedsKrw, share: row.purchased === day ? share[region] : shareOn(region, row.purchased) })
      let pool = cash[region]
      let saleMoney = pool * share[region]
      for (const row of entering) {
        if (!(row.amountKrw > 0)) continue
        pool += row.amountKrw
        saleMoney += row.amountKrw * row.share
      }
      if (pool > 0) share[region] = saleMoney / pool
      history[region].set(day, share[region])
      if (region === 'KR')
        for (const row of sent.get(day) ?? [])
          arriving.set(row.arrived, [...(arriving.get(row.arrived) ?? []), { amountKrw: row.amountKrw, share: share.KR }])
    }
    takeBalances(day)
    const rate = input.rateOn(day)
    cash = { KR: cashOf('KR', rate), US: cashOf('US', rate) }
  }
  return { shareOn, cashKrw: cash.KR * share.KR + cash.US * share.US }
}

/** A purchase or an arrival of shares, in its own account. `unitPrice` is in the lot's currency. */
export type ShareMove = { account: string; ticker: string; date: string; quantity: number; unitPrice: number | null }

const samePrice = (a: number | null, b: number | null) => a != null && b != null && a > 0 && Math.abs(a - b) <= a * 1e-6

/**
 * The day cash was spent on a lot, for lots a broker dates by their arrival.
 *
 * Shares moved in from another broker arrive lot by lot with the price originally paid, but a Korean
 * statement dates them by the move. Such a lot is matched to the purchase it came from: same ticker and
 * unit price, in another account, on or before the move; the same quantity first, then the latest. A
 * moved lot with no purchase on file was not paid for with cash from these accounts (shares received as
 * pay), and gives null. A lot that did not arrive by a move keeps its own date.
 */
export function purchaseDates(buys: readonly ShareMove[], moves: readonly ShareMove[]) {
  const buysOf = groupBy(buys, (buy) => buy.ticker)
  const movesOf = groupBy(moves, (move) => `${move.account}|${move.ticker}|${move.date}`)
  return (lot: { account: string; ticker: string; acquired: string; unitCost: number | null }): string | null => {
    const arrived = (movesOf.get(`${lot.account}|${lot.ticker}|${lot.acquired}`) ?? []).filter((move) => samePrice(move.unitPrice, lot.unitCost))
    if (!arrived.length) return lot.acquired
    const candidates = (buysOf.get(lot.ticker) ?? [])
      .filter((buy) => buy.account !== lot.account && buy.date <= lot.acquired && samePrice(buy.unitPrice, lot.unitCost))
      .sort((a, b) => b.date.localeCompare(a.date))
    const sameSize = candidates.find((buy) => arrived.some((move) => Math.abs(move.quantity - buy.quantity) < 1e-6))
    return (sameSize ?? candidates[0])?.date ?? null
  }
}

/** Days a wire may take to reach the other account. */
export const REMITTANCE_DAYS = 7

/** Dollars leaving the Korean dollar account paired with the same amount arriving in a US account within a week; each arrival is used once. */
export function pairRemittances(
  out: readonly { date: string; amount: number }[],
  arrived: readonly { date: string; amount: number }[]
): { sent: string; arrived: string; amount: number }[] {
  const free = [...arrived].sort((a, b) => a.date.localeCompare(b.date))
  return [...out]
    .sort((a, b) => a.date.localeCompare(b.date))
    .flatMap((wire) => {
      const limit = Date.parse(`${wire.date}T00:00:00Z`) + REMITTANCE_DAYS * 86_400_000
      const at = free.findIndex((row) => row.date >= wire.date && Date.parse(`${row.date}T00:00:00Z`) <= limit && Math.abs(row.amount - wire.amount) < 0.005)
      return at < 0 ? [] : [{ sent: wire.date, arrived: free.splice(at, 1)[0].date, amount: wire.amount }]
    })
}

/** An open lot with the day cash paid for it. `valueKrw` is null without a price. */
export type TraceLot = {
  region: Region
  account: string
  ticker: string
  name: string
  purchased: string | null
  costKrw: number
  valueKrw: number | null
}

/** A stock lot already sold, with the day cash paid for it. `gainKrw` is its realized gain in won. */
export type TraceRealized = { region: Region; purchased: string | null; sold: string; costKrw: number; proceedsKrw: number; gainKrw: number }

/** `salePricedCostKrw` is the sale money in the lots that have a price: what the gain is measured against. */
export type TracedGroup = { key: string; label: string; costKrw: number; saleCostKrw: number; salePricedCostKrw: number; saleGainKrw: number }

/** A gain over the cost it was made on, as a fraction; null with no priced cost. */
export const returnOn = (gainKrw: number, pricedCostKrw: number) => (pricedCostKrw > 0 ? gainKrw / pricedCostKrw : null)

export type TracedFunding = {
  /** Sale money in the cost of the stock lots held now, priced or not. */
  stockKrw: number
  cryptoKrw: number
  cashKrw: number
  /** The proceeds that are in none of these: spent, moved elsewhere, or lost on lots already sold. Negative when lots sold at a gain brought back more. */
  restKrw: number
  /** Sale money's part of the unrealized gain. */
  gainKrw: number
  /** Sale money in the cost of the held lots that have a price. */
  pricedStockKrw: number
  /** Sale money's part of the gain realized on lots already sold, each at the share of the day it was bought. */
  realizedKrw: number
  /** That part over the whole unrealized stock gain, as a fraction; null when the whole is not a gain. */
  ofTotal: number | null
  /** Largest sale money first. Only groups holding some. */
  accounts: TracedGroup[]
  stocks: TracedGroup[]
}

type FundingInput = { proceedsKrw: number; stocks: readonly TraceLot[]; crypto: readonly TraceLot[]; realized?: readonly TraceRealized[] }

/** The figures of a reading, given each lot's share of sale money and the sale money left in cash. */
function summarize(input: FundingInput, share: (lot: TraceLot | TraceRealized) => number, cashKrw: number): TracedFunding {
  const group = (keyOf: (lot: TraceLot) => string, labelOf: (lot: TraceLot) => string): TracedGroup[] => {
    const out = new Map<string, TracedGroup>()
    for (const lot of input.stocks) {
      const key = keyOf(lot)
      const row = out.get(key) ?? { key, label: labelOf(lot), costKrw: 0, saleCostKrw: 0, salePricedCostKrw: 0, saleGainKrw: 0 }
      row.costKrw += lot.costKrw
      row.saleCostKrw += lot.costKrw * share(lot)
      if (lot.valueKrw != null) row.salePricedCostKrw += lot.costKrw * share(lot)
      row.saleGainKrw += lot.valueKrw == null ? 0 : (lot.valueKrw - lot.costKrw) * share(lot)
      out.set(key, row)
    }
    return [...out.values()].filter((row) => row.saleCostKrw > 0).sort((a, b) => b.saleCostKrw - a.saleCostKrw || a.key.localeCompare(b.key))
  }
  const accounts = group((lot) => lot.account, (lot) => lot.account)
  const gainKrw = accounts.reduce((sum, row) => sum + row.saleGainKrw, 0)
  const total = input.stocks.reduce((sum, lot) => sum + (lot.valueKrw == null ? 0 : lot.valueKrw - lot.costKrw), 0)
  const stockKrw = accounts.reduce((sum, row) => sum + row.saleCostKrw, 0)
  const cryptoKrw = input.crypto.reduce((sum, lot) => sum + lot.costKrw * share(lot), 0)
  return {
    stockKrw,
    cryptoKrw,
    cashKrw,
    restKrw: input.proceedsKrw - stockKrw - cryptoKrw - cashKrw,
    gainKrw,
    pricedStockKrw: accounts.reduce((sum, row) => sum + row.salePricedCostKrw, 0),
    realizedKrw: (input.realized ?? []).reduce((sum, lot) => sum + lot.gainKrw * share(lot), 0),
    ofTotal: total > 0 ? gainKrw / total : null,
    accounts,
    stocks: group((lot) => `${lot.region}|${lot.ticker}`, (lot) => lot.name),
  }
}

/** The pooled reading: each lot takes the share of sale money in its pool's cash on the day it was bought. */
export function tracedFunding(input: FundingInput & { trace: SaleTrace }): TracedFunding {
  return summarize(input, (lot) => input.trace.shareOn(lot.region, lot.purchased), input.trace.cashKrw)
}

/** How the sale money is shared out: in proportion to the pooled cash, or into stocks before anything else. */
/** The panel's two readings, the default first: stocks first answers "what did the sale money buy". */
export const FUNDING_READINGS = ['investFirst', 'pooled'] as const
export type FundingReading = (typeof FUNDING_READINGS)[number]

export function resolveFundingReading(value: string | undefined): FundingReading {
  return (FUNDING_READINGS as readonly string[]).includes(value ?? '') ? (value as FundingReading) : 'investFirst'
}

/**
 * An account label without its institution when the account's own name repeats it:
 * "Robinhood · Robinhood 1234" reads "Robinhood 1234", "Broker · Broker(ISA)" reads
 * "Broker(ISA)". Any other label is kept as it is.
 */
export function shortAccountLabel(label: string): string {
  const at = label.indexOf(' · ')
  if (at < 0) return label
  const institution = label.slice(0, at).trim()
  const account = label.slice(at + 3).trim()
  return institution && account.toLowerCase().startsWith(institution.toLowerCase()) ? account : label
}

/**
 * The investment-first reading: the sale money pays for stocks before any other money does, and
 * spending is paid from other money. It is the opposite convention to the pooled one, not a better
 * measurement.
 *
 * Unspent sale money waits in its pool from the day it arrives. A stock lot bought from a pool takes
 * as much of its cost as the waiting money covers, in date order; a remittance to the US accounts
 * carries waiting Korean money first. Selling a lot returns its proceeds to the waiting money in the
 * part the sale money paid for, so they can buy again. A lot with no purchase date was not paid for
 * with cash and takes none. Crypto takes none: this reading is about stocks.
 */
export function investFirstFunding(input: FundingInput & { arrivals: readonly { date: string; amountKrw: number }[]; remittances: readonly Remittance[] }): TracedFunding {
  type Lot = TraceLot | TraceRealized
  type Step = { date: string; order: number; run: () => void }
  const waiting: Record<Region, number> = { KR: 0, US: 0 }
  const shares = new Map<Lot, number>()
  const steps: Step[] = []
  // A day's money comes in before it is spent: arrivals, then proceeds, then wires, then purchases.
  for (const arrival of input.arrivals) steps.push({ date: arrival.date, order: 0, run: () => void (waiting.KR += Math.max(0, arrival.amountKrw)) })
  for (const wire of input.remittances) {
    let carried = 0
    steps.push({ date: wire.sent, order: 2, run: () => {
      carried = Math.min(waiting.KR, Math.max(0, wire.amountKrw))
      waiting.KR -= carried
    } })
    steps.push({ date: wire.arrived, order: 3, run: () => void (waiting.US += carried) })
  }
  const lots: Lot[] = [...input.stocks, ...(input.realized ?? [])]
  for (const lot of lots) {
    if (!lot.purchased) continue
    const purchased = lot.purchased
    steps.push({ date: purchased, order: 4, run: () => {
      const paid = Math.min(waiting[lot.region], Math.max(0, lot.costKrw))
      waiting[lot.region] -= paid
      shares.set(lot, lot.costKrw > 0 ? paid / lot.costKrw : 0)
    } })
  }
  for (const lot of input.realized ?? [])
    // A lot sold the day it was bought is paid for before its proceeds come back.
    steps.push({ date: lot.sold, order: lot.sold === lot.purchased ? 5 : 1, run: () => void (waiting[lot.region] += Math.max(0, lot.proceedsKrw) * (shares.get(lot) ?? 0)) })
  steps
    .map((step, index) => ({ step, index }))
    .sort((a, b) => a.step.date.localeCompare(b.step.date) || a.step.order - b.step.order || a.index - b.index)
    .forEach(({ step }) => step.run())
  return summarize(input, (lot) => shares.get(lot) ?? 0, waiting.KR + waiting.US)
}
