import type { SpendingRank, SpendingViewRow } from '@/lib/domain/spending-view'

/**
 * One category list for /spending. USD purchases carry issuer or reference
 * labels in English and KRW purchases carry BankSalad labels in Korean, so the
 * same kind of spending arrived under two names and was ranked twice. Each
 * source label below maps to one key; the names a reader sees live in
 * `lib/ui-copy/pages/spending.ts` (`categoryNames`).
 *
 * The source labels are data and must match the feeds exactly (after trimming).
 * A label not listed here passes through unchanged, so a new feed label shows
 * up under its own name instead of disappearing.
 */
export const SPENDING_CATEGORY_KEYS = [
  'food', 'shopping', 'housing', 'household', 'transport', 'health',
  'travel', 'entertainment', 'beauty', 'education', 'finance', 'giving',
] as const
export type SpendingCategoryKey = (typeof SPENDING_CATEGORY_KEYS)[number]

/** The finer choices under a category. A total always counts them under the parent. */
export const SPENDING_SUBCATEGORY_PARENT = {
  groceries: 'food', dining: 'food', school: 'education', kids: 'education',
} as const
export type SpendingSubcategoryKey = keyof typeof SPENDING_SUBCATEGORY_PARENT
export type SpendingAnyCategoryKey = SpendingCategoryKey | SpendingSubcategoryKey

export const SPENDING_CATEGORY_SOURCES: Record<SpendingAnyCategoryKey, readonly string[]> = {
  // A label that does not say which side of a split it is (BankSalad's meals) stays on the parent.
  food: ['식비'],
  groceries: ['Groceries'],
  dining: ['카페/간식', 'Dining & Drinks'],
  shopping: ['온라인쇼핑', '패션/쇼핑', 'Shopping'],
  housing: ['주거/통신', '주거비', 'Utilities'],
  // The US issuers' Home is furnishings and supplies, not rent.
  household: ['생활', 'Home'],
  transport: ['교통', 'Auto & Transport'],
  health: ['의료/건강', 'Health'],
  travel: ['Travel'],
  entertainment: ['문화/여가', 'Entertainment'],
  beauty: ['뷰티/미용'],
  education: [],
  school: ['Education'],
  kids: ['자녀/육아'],
  finance: ['금융'],
  giving: ['Charity & Donations'],
}

const BY_SOURCE = new Map<string, SpendingAnyCategoryKey>(
  (Object.keys(SPENDING_CATEGORY_SOURCES) as SpendingAnyCategoryKey[])
    .flatMap((key) => SPENDING_CATEGORY_SOURCES[key].map((label) => [label, key] as const)),
)

export function isSpendingCategoryKey(value: string): value is SpendingAnyCategoryKey {
  return Object.hasOwn(SPENDING_CATEGORY_SOURCES, value)
}

/** The category a total counts this one under; itself when it has no parent. */
export function parentCategory(value: string): string {
  return Object.hasOwn(SPENDING_SUBCATEGORY_PARENT, value) ? SPENDING_SUBCATEGORY_PARENT[value as SpendingSubcategoryKey] : value
}

/** Whether a category answers a filter: itself, or the parent that was asked for. */
export function categoryMatches(category: string, filter: string): boolean {
  return category === filter || parentCategory(category) === filter
}

/** The key for a source label, the label itself when it is not mapped, or undefined for none. */
export function canonicalSpendingCategory(label: string | undefined): string | undefined {
  if (label === undefined) return undefined
  const trimmed = label.trim()
  return BY_SOURCE.get(trimmed) ?? trimmed
}

/** The rows with each category replaced by its key, so rankings, filters and the table use one list. */
export function withCanonicalCategories(rows: SpendingViewRow[]): SpendingViewRow[] {
  return rows.map((row) => (row.category === undefined ? row : { ...row, category: canonicalSpendingCategory(row.category) }))
}

/** What a reader sees for a category: its name for a key, the label itself when it is not mapped. */
export function spendingCategoryName(value: string, names: Readonly<Record<SpendingAnyCategoryKey, string>>): string {
  return isSpendingCategoryKey(value) ? names[value] : value
}

export type CategoryShare = { key: string; amountMinor: number; count: number; pct: number }

/**
 * Shares of purchases (before refunds, as the rankings are): the `top`
 * categories, then everything else as `rest`, then `uncategorized`. Empty when
 * there were no purchases.
 */
export function categoryShareItems(
  combined: { categories: SpendingRank[]; uncategorized: { amountMinor: number; count: number } },
  top: number,
): CategoryShare[] {
  const total = combined.categories.reduce((sum, row) => sum + row.amountMinor, 0) + combined.uncategorized.amountMinor
  if (total <= 0) return []
  const share = (key: string, amountMinor: number, count: number) => ({ key, amountMinor, count, pct: (amountMinor / total) * 100 })
  const leading = combined.categories.slice(0, top).map((row) => share(row.name, row.amountMinor, row.count))
  const rest = combined.categories.slice(top)
  const restItem = rest.length
    ? [share('rest', rest.reduce((sum, row) => sum + row.amountMinor, 0), rest.reduce((sum, row) => sum + row.count, 0))]
    : []
  const uncategorized = combined.uncategorized.count
    ? [share('uncategorized', combined.uncategorized.amountMinor, combined.uncategorized.count)]
    : []
  return [...leading, ...restItem, ...uncategorized]
}
