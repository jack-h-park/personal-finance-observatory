// Sums over a date range, by the counting rules of /spending and its budget: spending is
// purchases and fees less refunds, by the day it happened; category and merchant figures
// count purchases and fees before refunds, as the page's rankings do.
import { rowCategoryParts, splitProportionally } from '../domain/spending-allocation'
import type { SpendingBudget } from '../domain/spending-budget'
import type { SpendingReceived } from '../domain/spending-coverage'
import { countsAsSpending, isSpendingCharge, type Currency } from '../domain/spending-import'
import {
  spendingIn, spendingMerchantKey, summarizePurchases,
  type SpendingFxRate, type SpendingRank, type SpendingSnapshot, type SpendingViewRow,
} from '../domain/spending-view'
import { categoryMatches, isSpendingCategoryKey, type SpendingAnyCategoryKey } from '../spending-categories'
import { budgetText } from '../domain/spending-budget'
import { getPageCopy } from '../ui-copy'
import type { Range } from './period'

export type LedgerData = {
  today: string
  /** Rows already through `withCanonicalCategories`. */
  snapshot: SpendingSnapshot
  rates: ReadonlyMap<string, SpendingFxRate>
  budget: { budget: SpendingBudget; error: string | null }
  received: ReadonlyMap<string, SpendingReceived | null> | undefined
  /** accountId to the label the page shows. Never put into an answer as it is. */
  accountNames: ReadonlyMap<string, string>
  /** Batches waiting for approval; null when the list cannot be read, `partial` when a source was not turned into a batch. */
  waiting: { count: number; partial: boolean } | null
}

type Paid = Record<Currency, number | null>
type Rates = ReadonlyMap<string, SpendingFxRate>

export type Sum = {
  /** Net minor units per paid currency; null when no row. */
  paid: Paid
  /** Net converted to won; null when nothing converted. */
  krw: number | null
  missingFx: number
  /** Tax paid less tax refunded, per paid currency; outside spending. */
  tax: Paid
  /** Charges before refunds, in won, under parent categories. */
  categories: SpendingRank[]
  uncategorized: { amountMinor: number; count: number }
  /** Every row counted, for the rows mode. */
  rows: SpendingViewRow[]
}

const within = (range: Range) => (row: SpendingViewRow) => row.activityDate >= range.first && row.activityDate <= range.last

export function sumRange(rows: SpendingViewRow[], range: Range, rates: Rates): Sum {
  const paid: Paid = { USD: null, KRW: null }
  let krw: number | null = null
  let missingFx = 0
  const tax: Paid = { USD: null, KRW: null }
  const counted: SpendingViewRow[] = []
  const charges: SpendingViewRow[] = []
  const converted = new Map<string, number>()
  for (const row of rows.filter(within(range))) {
    if (row.kind === 'tax') {
      tax[row.currency] = (tax[row.currency] ?? 0) - row.amountMinor
      counted.push(row)
      continue
    }
    if (!countsAsSpending(row.kind)) continue
    counted.push(row)
    paid[row.currency] = (paid[row.currency] ?? 0) - row.amountMinor
    const { amount } = spendingIn(row, rates, 'KRW')
    if (amount === null) {
      missingFx++
      continue
    }
    krw = (krw ?? 0) - amount
    if (isSpendingCharge(row.kind)) {
      converted.set(row.id, amount)
      charges.push(row)
    }
  }
  const { categories, uncategorized } = summarizePurchases(charges, row => converted.get(row.id)!)
  return { paid, krw, missingFx, tax, categories, uncategorized, rows: counted }
}

export type Part = { krw: number; paid: Paid; count: number; missingFx: number; rows: SpendingViewRow[] }

/** Adds up a share of each charge in the range; `share` returns null for a charge that is not wanted. */
function sumCharges(rows: SpendingViewRow[], range: Range, rates: Rates,
  share: (row: SpendingViewRow, total: number) => number | null): Part {
  const part: Part = { krw: 0, paid: { USD: null, KRW: null }, count: 0, missingFx: 0, rows: [] }
  for (const row of rows.filter(within(range))) {
    if (!isSpendingCharge(row.kind)) continue
    const native = share(row, -row.amountMinor)
    if (native === null) continue
    part.count++
    part.rows.push(row)
    part.paid[row.currency] = (part.paid[row.currency] ?? 0) + native
    const { amount } = spendingIn(row, rates, 'KRW')
    if (amount === null) part.missingFx++
    else part.krw += share(row, -amount)!
  }
  return part
}

/** `key` is a category key, or a feed's own label that no key covers. */
export function sumCategory(rows: SpendingViewRow[], range: Range, rates: Rates, key: string): Part {
  return sumCharges(rows, range, rates, (row, total) => {
    if (!row.categorySource) return null
    if (!row.parts) return row.category && categoryMatches(row.category, key) ? total : null
    const parts = rowCategoryParts(row)
    const shares = splitProportionally(total, parts.map(part => part.amountMinor))
    const wanted = shares.filter((_, index) => categoryMatches(parts[index].category!, key))
    return wanted.length ? wanted.reduce((sum, amount) => sum + amount, 0) : null
  })
}

/** Whether a charge in the range sits on `category` itself, not on one of its finer choices. */
export function hasDirectCharge(rows: SpendingViewRow[], range: Range, category: SpendingAnyCategoryKey) {
  return rows.filter(within(range)).some(row => isSpendingCharge(row.kind) && !!row.categorySource &&
    (row.parts ? rowCategoryParts(row).some(part => part.category === category) : row.category === category))
}

export function sumMerchant(rows: SpendingViewRow[], range: Range, rates: Rates, word: string): Part & { names: number } {
  const needle = spendingMerchantKey(word)
  const names = new Set<string>()
  const part = sumCharges(rows, range, rates, (row, total) => {
    const name = spendingMerchantKey(row.merchantLabel ?? row.description)
    if (!needle || !name.includes(needle)) return null
    names.add(name)
    return total
  })
  return { ...part, names: names.size }
}

/** The category an owner's word names: its key, or its English or Korean name. No synonyms. */
export function matchCategory(word: string): SpendingAnyCategoryKey | null {
  const wanted = budgetText(word)
  if (isSpendingCategoryKey(wanted)) return wanted
  for (const language of ['en', 'ko'] as const) {
    const found = Object.entries(getPageCopy('spending', language).categoryNames)
      .find(([, name]) => budgetText(name as string) === wanted)
    if (found && isSpendingCategoryKey(found[0])) return found[0]
  }
  return null
}

/** The label the rows carry that an owner's word names, for a category outside the fixed list. */
export function labelledCategory(rows: SpendingViewRow[], word: string): string | null {
  const wanted = budgetText(word)
  for (const row of rows) {
    if (!row.categorySource) continue
    const found = rowCategoryParts(row).map(part => part.category).find(category => !!category && budgetText(category) === wanted)
    if (found) return found
  }
  return null
}

/** Whether a record that the merchant figure does not count carries the name: a refund, tax or an excluded row. */
export function hasUncountedName(rows: SpendingViewRow[], range: Range, word: string) {
  const needle = spendingMerchantKey(word)
  return rows.filter(within(range)).some(row => (row.kind === 'refund' || row.kind === 'tax' || row.excluded) &&
    spendingMerchantKey(row.merchantLabel ?? row.description).includes(needle))
}
