import type { SpendingViewRow } from '@/lib/domain/spending-view'
import { rowCategoryParts } from '@/lib/domain/spending-allocation'
import { categoryMatches } from '@/lib/spending-categories'

/**
 * The /spending/transactions tab: which ledger rows it lists and in what order.
 * The totals above it count purchases, refunds and fees only, so by default the
 * list does too; card payments, own-account transfers and other rows are a
 * toggle away and their count is shown.
 */
export const SPENDING_ROW_KINDS: readonly SpendingViewRow['kind'][] = ['purchase', 'refund', 'fee']

export type TransactionOptions = { kinds: 'spending' | 'all'; sort: 'recent' | 'largest' }

export function resolveTransactionOptions(params: { kinds?: string; sort?: string }): TransactionOptions {
  return {
    kinds: params.kinds === 'all' ? 'all' : 'spending',
    sort: params.sort === 'largest' ? 'largest' : 'recent',
  }
}

/** Money out as positive: a purchase reads positive and a refund negative, as the spending totals do. */
export function spendingAmountMinor(row: SpendingViewRow): number {
  return -row.amountMinor
}

/** Whether the row counts under the filtered category; an excluded purchase counts under none. */
export function matchesSpendingCategory(row: SpendingViewRow, filter: string): boolean {
  return !row.excluded && rowCategoryParts(row).some((part) => !!part.category && categoryMatches(part.category, filter))
}

/** The amount column: what counts as spending, beside what was paid where part of it was excluded. */
export function spendingAmountText(
  row: SpendingViewRow,
  format: (amountMinor: number) => string,
  partOf: (counted: string, paid: string) => string,
): string {
  const counted = format(spendingAmountMinor(row))
  return row.ledgerAmountMinor === undefined ? counted : partOf(counted, format(-row.ledgerAmountMinor))
}

/** The category column: each part's name once, the excluded label where any is, or undefined for none. */
export function spendingCategoryText(row: SpendingViewRow, name: (category: string) => string, excludedLabel: string): string | undefined {
  if (row.excluded) return excludedLabel
  const names = rowCategoryParts(row).flatMap((part) => (part.category ? [name(part.category)] : []))
  if (row.ledgerAmountMinor !== undefined) names.push(excludedLabel)
  return names.length ? [...new Set(names)].join(', ') : undefined
}

/**
 * The rows to list and how many the kind filter hid. Newest first by activity
 * date, or largest first by the KRW amount spent (`krw` gives a row's KRW
 * amount, null without a rate; those rows go last, newest first).
 */
export function visibleTransactions(
  rows: SpendingViewRow[],
  options: TransactionOptions,
  krw: (row: SpendingViewRow) => number | null,
): { rows: SpendingViewRow[]; hidden: number } {
  // A purchase marked not household spending left the totals, but stays listed so it can be put back.
  const shown = options.kinds === 'all' ? rows : rows.filter((row) => row.excluded || SPENDING_ROW_KINDS.includes(row.kind))
  const recent = (a: SpendingViewRow, b: SpendingViewRow) => b.activityDate.localeCompare(a.activityDate) || a.id.localeCompare(b.id)
  const sorted = [...shown].sort((a, b) => {
    if (options.sort === 'recent') return recent(a, b)
    const left = krw(a)
    const right = krw(b)
    if (left === null || right === null) return left === right ? recent(a, b) : left === null ? 1 : -1
    // KRW amounts are signed as stored (money out negative), so the amount spent is the negation.
    return (-right) - (-left) || recent(a, b)
  })
  return { rows: sorted, hidden: rows.length - shown.length }
}
