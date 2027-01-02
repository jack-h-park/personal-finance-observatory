import { parentCategory } from '@/lib/spending-categories'
import { rowCategoryParts, splitProportionally, type AllocationActor, type AllocationPart } from './spending-allocation'
import { countsAsSpending, isSpendingCharge, type Currency, type SpendingRow } from './spending-import'

export type SpendingCategorySource = 'issuer' | 'notion' | 'banksalad' | AllocationActor

export type SpendingViewRow = {
  id: string
  accountId: string
  postedDate: string
  activityDate: string
  currency: Currency
  amountMinor: number
  kind: SpendingRow['kind']
  description: string
  merchantLabel?: string
  category?: string
  categorySource?: SpendingCategorySource
  /** The split of a purchase between categories, when someone made one. */
  parts?: AllocationPart[]
  /** Marked as not household spending; `kind` is `other`, so no total counts it. */
  excluded?: boolean
  /** The kind the ledger gave an excluded row, which reads as `other`. */
  excludedKind?: SpendingViewRow['kind']
  /** The ledger's amount, when part of it was excluded and `amountMinor` is the rest. */
  ledgerAmountMinor?: number
}

/** Rolling 12 or 24 months ending today, this calendar year to date, or the previous calendar year. */
export type SpendingPeriod = 12 | 24 | 'ytd' | 'lastYear'
export const SPENDING_PERIODS: readonly SpendingPeriod[] = [12, 'ytd', 'lastYear', 24]

/** The `period` query parameter; anything absent or unknown is the last 12 months. */
export function resolveSpendingPeriod(value: string | undefined): SpendingPeriod {
  return SPENDING_PERIODS.find((period) => String(period) === value) ?? 12
}

/** The months of a period, newest first, and the day it ends. */
function periodMonths(today: string, period: SpendingPeriod) {
  const [year, month] = today.split('-').map(Number)
  const end = period === 'lastYear' ? { year: year - 1, month: 12 } : { year, month }
  const length = period === 'ytd' ? month : period === 'lastYear' ? 12 : period
  const months = Array.from({ length }, (_, index) =>
    new Date(Date.UTC(end.year, end.month - 1 - index, 1)).toISOString().slice(0, 7))
  return { months, lastDay: period === 'lastYear' ? `${year - 1}-12-31` : today }
}
export type SpendingRank = { name: string; amountMinor: number; count: number }
export type SpendingFxRate = { date: string; rate: number; source: string }

export function spendingRateOn(rates: ReadonlyMap<string, SpendingFxRate>, date: string) {
  const day = new Date(date + 'T00:00:00Z')
  if (!Number.isFinite(day.valueOf())) return undefined
  for (let elapsed = 0; elapsed <= 7; elapsed++) {
    const quote = rates.get(day.toISOString().slice(0, 10))
    if (quote && Number.isFinite(quote.rate) && quote.rate > 0) return quote
    day.setUTCDate(day.getUTCDate() - 1)
  }
}

/**
 * A row's amount in the currency totals are shown in, at its posting-date rate. A row paid in that
 * currency needs no rate; `amount` is null when a conversion has none.
 */
export function spendingIn(row: SpendingViewRow, rates: ReadonlyMap<string, SpendingFxRate>, to: Currency) {
  if (row.currency === to) return { amount: row.amountMinor, quote: undefined }
  const quote = spendingRateOn(rates, row.postedDate)
  const parts = quote && /^(\d+)(?:\.(\d+))?$/.exec(String(quote.rate))
  if (!parts) return { amount: null, quote: undefined }
  const fraction = parts[2] ?? ''
  const scale = BigInt(10) ** BigInt(fraction.length)
  const rate = BigInt(parts[1] + fraction)
  // Cents to won divides by 100 and the rate's scale; won to cents is the inverse.
  const [top, divisor] = to === 'KRW' ? [rate, BigInt(100) * scale] : [BigInt(100) * scale, rate]
  const numerator = BigInt(Math.abs(row.amountMinor)) * top
  const rounded = Number((numerator + divisor / BigInt(2)) / divisor)
  return { amount: Math.sign(row.amountMinor) * rounded, quote }
}

export function spendingInKrw(row: SpendingViewRow, rates: ReadonlyMap<string, SpendingFxRate>) {
  return spendingIn(row, rates, 'KRW')
}

export function spendingMerchantKey(description: string) {
  return description.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase()
}

function rank(groups: Map<string, SpendingRank>) {
  return [...groups.values()].sort((a, b) => b.amountMinor - a.amountMinor || a.name.localeCompare(b.name))
}

export function summarizePurchases(purchases: SpendingViewRow[], value = (row: SpendingViewRow) => row.amountMinor) {
  const categories = new Map<string, SpendingRank>()
  const merchants = new Map<string, SpendingRank>()
  const uncategorized = { amountMinor: 0, count: 0 }
  const categorySources = { issuer: 0, notion: 0, banksalad: 0, edited: 0 }
  const add = (groups: Map<string, SpendingRank>, key: string, name: string, amountMinor: number) => {
    const summary = groups.get(key) ?? { name, amountMinor: 0, count: 0 }
    summary.amountMinor += amountMinor
    summary.count++
    groups.set(key, summary)
  }
  for (const row of purchases) {
    const amount = -value(row)
    const merchant = row.merchantLabel ?? row.description
    add(merchants, spendingMerchantKey(merchant), merchant, amount)
    if ((row.category || row.parts) && row.categorySource) {
      // A split purchase counts under each of its categories' parents, once each; a converted
      // amount is shared in the same proportion, so the categories add up to the purchase.
      const parts = rowCategoryParts(row)
      const shares = row.parts ? splitProportionally(amount, parts.map(part => part.amountMinor)) : [amount]
      const byCategory = new Map<string, number>()
      parts.forEach((part, index) => {
        const key = parentCategory(part.category!)
        byCategory.set(key, (byCategory.get(key) ?? 0) + shares[index])
      })
      for (const [key, share] of byCategory) add(categories, key, key, share)
      const source = row.categorySource
      categorySources[source === 'issuer' || source === 'notion' || source === 'banksalad' ? source : 'edited']++
    } else {
      uncategorized.amountMinor += amount
      uncategorized.count++
    }
  }
  const largest = purchases.sort((a, b) => value(a) - value(b) ||
    b.activityDate.localeCompare(a.activityDate) || a.id.localeCompare(b.id))
  return { categories: rank(categories), merchants: rank(merchants), largest, uncategorized, categorySources }
}

export function analyzeSpending(rows: SpendingViewRow[], options: {
  today: string; period: SpendingPeriod; account?: string; rates?: ReadonlyMap<string, SpendingFxRate>
  /** The currency of `combined`; each purchase keeps its own elsewhere. */
  to?: Currency
}) {
  const to = options.to ?? 'KRW'
  const span = periodMonths(options.today, options.period)
  const months = span.months.map((key) => ({
    month: key,
    USD: null as number | null,
    KRW: null as number | null,
  }))
  const byMonth = new Map(months.map(item => [item.month, item]))
  const purchases: Record<Currency, SpendingViewRow[]> = { USD: [], KRW: [] }
  const taxes: Record<Currency, number> = { USD: 0, KRW: 0 }
  // `amount` is the month's net in `to`; `fromKrw` and `fromUsd` split it by settlement currency.
  const combined = new Map(months.map(item => [item.month, { month: item.month, amount: null as number | null, fromKrw: null as number | null, fromUsd: null as number | null, missingFx: 0 }]))
  const purchaseTotal = new Map<string, number>()
  const convertedPurchases: SpendingViewRow[] = []
  const rates = options.rates ?? new Map()
  for (const row of rows) {
    if ((options.account && options.account !== row.accountId) || row.activityDate > options.today) continue
    if (row.kind === 'tax') {
      if (byMonth.has(row.activityDate.slice(0, 7))) taxes[row.currency] -= row.amountMinor
      continue
    }
    if (!countsAsSpending(row.kind)) continue
    const bucket = byMonth.get(row.activityDate.slice(0, 7))
    if (!bucket) continue
    bucket[row.currency] = (bucket[row.currency] ?? 0) - row.amountMinor
    if (isSpendingCharge(row.kind)) purchases[row.currency].push(row)
    const combinedMonth = combined.get(bucket.month)!
    const { amount } = spendingIn(row, rates, to)
    if (amount === null) {
      combinedMonth.missingFx++
      continue
    }
    combinedMonth.amount = (combinedMonth.amount ?? 0) - amount
    if (row.currency === 'KRW') combinedMonth.fromKrw = (combinedMonth.fromKrw ?? 0) - amount
    else combinedMonth.fromUsd = (combinedMonth.fromUsd ?? 0) - amount
    if (isSpendingCharge(row.kind)) {
      purchaseTotal.set(row.id, amount)
      convertedPurchases.push(row)
    }
  }
  const totals = (currency: Currency) => {
    const values = months.flatMap(row => row[currency] ?? [])
    return { net: values.length ? values.reduce((total, value) => total + value, 0) : null, observedMonths: values.length }
  }
  const combinedMonths = [...combined.values()]
  const coveredMonths = combinedMonths.flatMap(item => item.amount ?? [])
  return {
    months, firstDay: months[months.length - 1].month + '-01', lastDay: span.lastDay,
    totals: { USD: totals('USD'), KRW: totals('KRW') },
    /** Tax paid less tax refunded in the period, per currency; outside spending. */
    taxes,
    USD: summarizePurchases(purchases.USD), KRW: summarizePurchases(purchases.KRW),
    combined: {
      months: combinedMonths,
      net: coveredMonths.length ? coveredMonths.reduce((total, amount) => total + amount, 0) : null,
      observedMonths: combinedMonths.filter(item => item.amount !== null || item.missingFx).length,
      missingFx: combinedMonths.reduce((count, item) => count + item.missingFx, 0),
      purchaseTotal,
      ...summarizePurchases(convertedPurchases, row => purchaseTotal.get(row.id)!),
    },
  }
}

export type SpendingCoverage = {
  accountId: string
  currency: Currency
  first: string
  last: string
  count: number
}

export type SpendingHold = {
  accountId: string
  source: 'banksalad' | 'simplefin' | 'snaptrade' | 'chase' | 'samsung'
  row: number
  date: string | null
  currency: Currency | null
  amountMinor: number | null
  reason: string
  /** The provider's text, on rows published since the runner started sending it. */
  description?: string
}

export type SpendingSnapshot = {
  rows: SpendingViewRow[]
  coverage: SpendingCoverage[]
  holds: SpendingHold[]
  reviewIncomplete: boolean
  /** Transaction ids whose category edit no longer fits its row, so it was not applied. */
  orphanedEdits?: string[]
}

export function summarizeSpendingAccounts(snapshot: Pick<SpendingSnapshot, 'coverage' | 'holds'>) {
  const counts = new Map<string, number>()
  for (const hold of snapshot.holds) {
    counts.set(hold.accountId, (counts.get(hold.accountId) ?? 0) + 1)
  }
  return snapshot.coverage.map(account => ({ ...account, heldCount: counts.get(account.accountId) ?? 0 }))
}

export function projectSpending(snapshot: SpendingSnapshot, filters: { month?: string; account?: string }) {
  const months = [...new Set(snapshot.rows.map(row => row.activityDate.slice(0, 7)))].sort().reverse()
  const month = /^\d{4}-(?:0[1-9]|1[0-2])$/.test(filters.month ?? '') ? filters.month : undefined
  const account = snapshot.coverage.some(row => row.accountId === filters.account) ? filters.account : undefined
  const matches = (id: string, date: string | null) =>
    (!account || id === account) && (!month || date === null || date.startsWith(month + '-'))
  const rows = snapshot.rows.filter(row => matches(row.accountId, row.activityDate))
    .sort((a, b) => b.activityDate.localeCompare(a.activityDate) || a.id.localeCompare(b.id))
  const totals = { USD: { purchase: 0, refund: 0, net: 0 }, KRW: { purchase: 0, refund: 0, net: 0 } }
  for (const row of rows) {
    const total = totals[row.currency]
    if (isSpendingCharge(row.kind)) total.purchase -= row.amountMinor
    if (row.kind === 'refund') total.refund += row.amountMinor
    total.net = total.purchase - total.refund
  }
  return {
    month, account, months, rows, totals,
    coverage: snapshot.coverage.filter(row => !account || row.accountId === account),
    holds: snapshot.holds.filter(row => matches(row.accountId, row.date)),
  }
}

/** Combined net over a set of months, by the rules of `analyzeSpending`; null when no row converted. */
function combinedNetOver(rows: SpendingViewRow[], months: ReadonlySet<string>, options: {
  today: string; account?: string; rates: ReadonlyMap<string, SpendingFxRate>; to: Currency
}) {
  let net: number | null = null
  for (const row of rows) {
    if ((options.account && options.account !== row.accountId) || row.activityDate > options.today) continue
    if (!countsAsSpending(row.kind)) continue
    if (!months.has(row.activityDate.slice(0, 7))) continue
    const { amount } = spendingIn(row, options.rates, options.to)
    if (amount !== null) net = (net ?? 0) - amount
  }
  return net
}

const shiftMonth = (key: string, back: number) => {
  const [year, month] = key.split('-').map(Number)
  return new Date(Date.UTC(year, month - 1 - back, 1)).toISOString().slice(0, 7)
}

/**
 * The lead card's supporting figures for a period: the monthly average over its
 * calendar months, and the change against the window before it. Like
 * /cash-flow/inflow, the comparison counts completed months only: when the period
 * ends in the month in progress, that month and its counterpart drop out, so a
 * half month never reads as a fall. The window before is 24 months back for
 * the 24-month period and a year back otherwise. Nothing (or a net refund)
 * before is no change, never a division by zero.
 */
export function compareSpendingPeriods(rows: SpendingViewRow[], options: {
  today: string; period: SpendingPeriod; account?: string; rates?: ReadonlyMap<string, SpendingFxRate>; to?: Currency
}) {
  const rates = options.rates ?? new Map()
  const { months } = periodMonths(options.today, options.period)
  const scope = { today: options.today, account: options.account, rates, to: options.to ?? 'KRW' }
  const net = combinedNetOver(rows, new Set(months), scope)
  const inProgress = options.today.slice(0, 7)
  const compared = months.filter(month => month !== inProgress)
  const back = options.period === 24 ? 24 : 12
  const current = compared.length ? combinedNetOver(rows, new Set(compared), scope) : null
  const previousRaw = compared.length ? combinedNetOver(rows, new Set(compared.map(month => shiftMonth(month, back))), scope) : null
  const previous = compared.length ? previousRaw : null
  const change = current !== null && previousRaw !== null && previousRaw > 0 ? (current - previousRaw) / previousRaw : null
  return {
    monthlyAverage: net === null ? null : net / months.length,
    current,
    previous,
    change,
    comparedThrough: compared[0] ?? null,
  }
}
