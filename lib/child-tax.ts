/**
 * One child's US filing position for one year, and the figures a preparer needs
 * for it. Kept free of the database so the rules can be tested on their own.
 *
 * Reference figures only. They assume the child is a US person, can be claimed
 * as a dependent and has no earned income, and they see only the accounts this
 * app holds. No PFIC tax is computed.
 */
import { maxBalance, type BalancePoint, type FbarCoverage } from './fbar'

/**
 * The § 63(c)(5)(A) amount: a dependent child whose unearned income is above it
 * has to file. Unearned income above twice the amount brings in Form 8615.
 * Rev. Proc. 2023-34, 2024-40 and 2025-32.
 */
const UNEARNED_FLOOR_USD: Record<number, number> = { 2024: 1300, 2025: 1350, 2026: 1350 }
/** Reg. § 1.1298-1(c)(2): a filer with no more than this in PFICs at year end may skip Form 8621 Part I. */
export const PFIC_EXEMPTION_USD = 25_000
/** 31 CFR 1010.306(c): foreign accounts above this in aggregate at any time in the year need an FBAR. */
export const FBAR_THRESHOLD_USD = 10_000

/** `over`: above the threshold. `under`: a finished year below it. `so_far`: below it, year not finished in the data. `unknown`: a figure is missing. */
export type FilingVerdict = 'over' | 'under' | 'so_far' | 'unknown'
export type ChildTaxCheckKey = 'income' | 'kiddie' | 'pfic' | 'fbar'
export type ChildTaxCheck = {
  key: ChildTaxCheckKey
  valueUsd: number | null
  thresholdUsd: number | null
  verdict: FilingVerdict
  /** Form 8621 only: needed whatever the value, because of an excess distribution or a sale. */
  reason?: 'excess' | 'sale'
}

export type ChildIncome = { account: string; date: string; kind: 'dividend' | 'interest'; ticker: string; name: string; amountKrw: number; krwPerUsd: number | null }
export type ChildTrade = { account: string; date: string; type: string; ticker: string; name: string; quantity: number }
export type ChildAccount = { account: string; points: BalancePoint[]; /** The history starts when the account opened, not part-way through. */ fromOpening: boolean }
export type ChildFund = { account: string; ticker: string; name: string; quantity: number }

export type ChildTaxInput = {
  owner: string
  label: string
  accounts: ChildAccount[]
  income: ChildIncome[]
  /** Every share movement of a fund: purchases, and anything that takes shares out. */
  trades: ChildTrade[]
  /** What the latest snapshot holds, cash rows left out. */
  funds: ChildFund[]
  /** The newest date every account has data for. */
  dataThrough: string | null
}

/** Shares bought on one day: a block with a single holding period. Won figures; Form 8621 line numbers in the names. */
export type PficBlock = {
  account: string
  ticker: string
  name: string
  acquired: string
  quantity: number
  line15aKrw: number
  line15aUsd: number | null
  line15bKrw: number
  priorYears: number
  line15cKrw: number | null
  line15dKrw: number | null
  excessKrw: number
  excessUsd: number | null
}
export type PficFund = {
  account: string
  ticker: string
  name: string
  quantity: number | null
  valueKrw: number | null
  priceDate: string | null
  distributionsKrw: number
  excessKrw: number | null
  soldInYear: boolean
}
export type ChildAccountMax = { account: string; maxKrw: number; maxUsd: number | null; date: string; coverage: FbarCoverage }

export type ChildTaxYear = {
  owner: string
  label: string
  year: number
  /** The data reaches 31 December. */
  complete: boolean
  dataThrough: string | null
  rate: { krwPerUsd: number; date: string; treasury: boolean } | null
  income: (ChildIncome & { amountUsd: number | null })[]
  dividendsUsd: number
  interestUsd: number
  funds: PficFund[]
  blocks: PficBlock[]
  accounts: ChildAccountMax[]
  checks: ChildTaxCheck[]
}

export type ChildTaxContext = {
  year: number
  rate: ChildTaxYear['rate']
  /** The last close on or before a date. */
  priceAt: (ticker: string, date: string) => { close: number; date: string } | null
}

const yearOf = (date: string) => Number(date.slice(0, 4))
const sum = (values: number[]) => values.reduce((total, value) => total + value, 0)
const QUANTITY_EPSILON = 1e-6
/** Won amounts divide unevenly across blocks, so less than a won is rounding. */
const KRW_EPSILON = 1

/** A holding period starts the day after the purchase. */
function holdingStartYear(acquired: string) {
  return acquired.slice(5) === '12-31' ? yearOf(acquired) + 1 : yearOf(acquired)
}

type Purchase = { date: string; quantity: number }

/**
 * Form 8621 lines 15a to 15e for each block. Every distribution is spread over
 * the shares held when it was paid, so a block only carries the distributions it
 * received. All of them are in won, so the test is run in won, as the line 15
 * instructions direct. A block bought in the year has no excess distribution.
 */
export function pficBlocks(fund: Omit<ChildFund, 'quantity'>, purchases: Purchase[], distributions: ChildIncome[], year: number): PficBlock[] {
  const byDate = new Map<string, number>()
  for (const purchase of purchases) byDate.set(purchase.date, (byDate.get(purchase.date) ?? 0) + purchase.quantity)
  const perShare = distributions.map((row) => {
    const held = sum(purchases.filter((purchase) => purchase.date < row.date).map((purchase) => purchase.quantity))
    return { date: row.date, krw: held > 0 ? row.amountKrw / held : 0, krwPerUsd: row.krwPerUsd }
  })
  return [...byDate]
    .filter(([acquired]) => yearOf(acquired) <= year)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([acquired, quantity]) => {
      const received = perShare.filter((row) => row.date > acquired).map((row) => ({ ...row, krw: row.krw * quantity }))
      const current = received.filter((row) => yearOf(row.date) === year)
      const line15aKrw = sum(current.map((row) => row.krw))
      const line15aUsd = current.every((row) => row.krwPerUsd) ? sum(current.map((row) => row.krw / (row.krwPerUsd as number))) : null
      const line15bKrw = sum(received.filter((row) => yearOf(row.date) < year && yearOf(row.date) >= year - 3).map((row) => row.krw))
      const priorYears = Math.max(0, Math.min(3, year - holdingStartYear(acquired)))
      const line15cKrw = priorYears ? line15bKrw / priorYears : null
      const line15dKrw = line15cKrw == null ? null : line15cKrw * 1.25
      const over = line15dKrw == null ? 0 : line15aKrw - line15dKrw
      const excessKrw = over > KRW_EPSILON ? over : 0
      return {
        account: fund.account, ticker: fund.ticker, name: fund.name, acquired, quantity,
        line15aKrw, line15aUsd, line15bKrw, priorYears, line15cKrw, line15dKrw, excessKrw,
        // The excess is spread over the year's distributions, so it converts at their average rate.
        excessUsd: excessKrw === 0 ? 0 : line15aUsd == null ? null : (excessKrw / line15aKrw) * line15aUsd,
      }
    })
}

function verdict(valueUsd: number | null, thresholdUsd: number | null, complete: boolean, missing: boolean): FilingVerdict {
  if (thresholdUsd == null || valueUsd == null) return 'unknown'
  if (valueUsd > thresholdUsd) return 'over'
  if (missing) return 'unknown'
  return complete ? 'under' : 'so_far'
}

export function childTaxYear(input: ChildTaxInput, { year, rate, priceAt }: ChildTaxContext): ChildTaxYear {
  const end = `${year}-12-31`
  const complete = Boolean(input.dataThrough && input.dataThrough >= end)
  const usd = (krw: number) => (rate ? krw / rate.krwPerUsd : null)

  const income = input.income
    .filter((row) => yearOf(row.date) === year)
    .map((row) => ({ ...row, amountUsd: row.krwPerUsd ? row.amountKrw / row.krwPerUsd : null }))
    .sort((a, b) => a.date.localeCompare(b.date) || a.ticker.localeCompare(b.ticker))
  const incomeUsd = (kind: ChildIncome['kind']) => sum(income.filter((row) => row.kind === kind).map((row) => row.amountUsd ?? 0))
  const dividendsUsd = incomeUsd('dividend')
  const interestUsd = incomeUsd('interest')
  const unpricedIncome = income.some((row) => row.amountUsd == null)

  const blocks: PficBlock[] = []
  const funds: PficFund[] = []
  const known = new Map<string, Omit<ChildFund, 'quantity'>>()
  const keyOf = (row: { account: string; ticker: string }) => `${row.account}|${row.ticker}`
  for (const row of [...input.funds, ...input.trades.filter((trade) => trade.ticker)]) {
    if (!known.has(keyOf(row))) known.set(keyOf(row), { account: row.account, ticker: row.ticker, name: row.name })
  }
  for (const [key, fund] of known) {
    const trades = input.trades.filter((trade) => keyOf(trade) === key)
    const held = input.funds.filter((row) => keyOf(row) === key)
    const signed = (trade: ChildTrade) => (trade.type === 'BUY' ? trade.quantity : -trade.quantity)
    // The trades explain today's holding, or every past figure drawn from them is a guess.
    const explained = trades.length > 0 && Math.abs(sum(trades.map(signed)) - sum(held.map((row) => row.quantity))) < QUANTITY_EPSILON
    const upTo = trades.filter((trade) => trade.date <= end)
    if (explained && !upTo.length) continue
    const outgoing = upTo.filter((trade) => trade.type !== 'BUY')
    const soldInYear = outgoing.some((trade) => yearOf(trade.date) === year)
    const quantity = explained ? sum(upTo.map(signed)) : null
    if (quantity != null && quantity < QUANTITY_EPSILON && !soldInYear) continue
    const distributions = input.income.filter((row) => row.kind === 'dividend' && keyOf(row) === key)
    // A distribution paid before any recorded purchase belongs to no block.
    const unplaced = distributions.some((row) => row.date <= end && !upTo.some((trade) => trade.date < row.date))
    const own = explained && !outgoing.length && !unplaced ? pficBlocks(fund, upTo, distributions, year) : null
    if (own) blocks.push(...own)
    const price = quantity == null ? null : priceAt(fund.ticker, end)
    funds.push({
      ...fund,
      quantity,
      valueKrw: quantity == null || !price ? null : quantity * price.close,
      priceDate: price?.date ?? null,
      distributionsKrw: sum(distributions.filter((row) => yearOf(row.date) === year).map((row) => row.amountKrw)),
      excessKrw: own ? sum(own.map((block) => block.excessKrw)) : null,
      soldInYear,
    })
  }

  const accounts = input.accounts.flatMap((account): ChildAccountMax[] => {
    const first = account.points.reduce<string | null>((min, point) => (min == null || point.date < min ? point.date : min), null)
    // An account that opened during the year held nothing before its first day.
    const opened = account.fromOpening && first && yearOf(first) === year && first > `${year}-01-01`
    const found = maxBalance(opened ? [{ date: `${year}-01-01`, valueKrw: 0 }, ...account.points] : account.points, year)
    return found && found.maxKrw > 0 ? [{ account: account.account, maxKrw: found.maxKrw, maxUsd: usd(found.maxKrw), date: found.date, coverage: found.coverage }] : []
  })

  const floor = UNEARNED_FLOOR_USD[year] ?? null
  const pficValueUsd = usd(sum(funds.map((fund) => fund.valueKrw ?? 0)))
  const fbarUsd = usd(sum(accounts.map((account) => account.maxKrw)))
  const reason = funds.some((fund) => fund.soldInYear) ? 'sale' as const : funds.some((fund) => (fund.excessKrw ?? 0) > 0) ? 'excess' as const : undefined
  const pficMissing = funds.some((fund) => fund.valueKrw == null || fund.excessKrw == null)
  // A gap inside a finished year is a gap; in an unfinished one it is the year still running.
  const fbarMissing = complete && accounts.some((account) => account.coverage === 'partial')
  const totalUsd = dividendsUsd + interestUsd
  return {
    owner: input.owner, label: input.label, year, complete, dataThrough: input.dataThrough, rate,
    income, dividendsUsd, interestUsd, funds, blocks, accounts,
    checks: [
      { key: 'income', valueUsd: totalUsd, thresholdUsd: floor, verdict: verdict(totalUsd, floor, complete, unpricedIncome) },
      { key: 'kiddie', valueUsd: totalUsd, thresholdUsd: floor == null ? null : floor * 2, verdict: verdict(totalUsd, floor == null ? null : floor * 2, complete, unpricedIncome) },
      {
        key: 'pfic', valueUsd: pficValueUsd, thresholdUsd: PFIC_EXEMPTION_USD,
        verdict: reason ? 'over' : verdict(pficValueUsd, PFIC_EXEMPTION_USD, complete, pficMissing),
        ...(reason ? { reason } : {}),
      },
      { key: 'fbar', valueUsd: fbarUsd, thresholdUsd: FBAR_THRESHOLD_USD, verdict: verdict(fbarUsd, FBAR_THRESHOLD_USD, complete, fbarMissing) },
    ],
  }
}
