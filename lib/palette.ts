/**
 * Chart and swatch colours, in one place.
 *
 * Every value is a theme token, so a colour follows the light and dark themes.
 * No 'use client': server pages (net worth) and client charts read the same
 * maps, so a class keeps its colour across pages. The total-assets chart and
 * the allocation shares used to keep their own copies, and the net-worth copy
 * had to spell crypto's colour out by hand because charts.tsx is a client
 * module.
 */
import { marketTone, type Tone } from '@/lib/tone'

/** A tone as a chart colour (an SVG stroke or fill cannot take a Tailwind class). */
export const TONE_VAR: Record<Tone, string> = {
  neutral: 'var(--text-tertiary)',
  info: 'var(--accent-info)',
  success: 'var(--accent-success)',
  warning: 'var(--accent-warning)',
  danger: 'var(--accent-danger)',
}

const CURRENCY_MARKET: Record<string, string> = { KRW: 'KR', USD: 'US' }

/**
 * A market's colour on a chart, derived from the same rule that colours its
 * badge — so a new market cannot end up green in a table and orange in a chart.
 * Currency codes map to the market that trades in them.
 */
export function marketColor(key: string) {
  return TONE_VAR[marketTone(CURRENCY_MARKET[key] ?? key)]
}

/**
 * One fixed colour per asset class. The keys are the union of the total-assets
 * chart's classes (`stocks`, `pensions`) and the allocation classes
 * (`us_equity`, `kr_equity`, `bonds`, `pension`, `unclassified`); the two
 * spellings of pension share one colour.
 */
export const ASSET_CLASS_COLOR: Record<
  'stocks' | 'us_equity' | 'kr_equity' | 'bonds' | 'gold' | 'crypto' | 'pensions' | 'pension' | 'cash' | 'memberCapital' | 'unclassified',
  string
> = {
  stocks: 'var(--brand-blue)',
  us_equity: 'var(--brand-blue)',
  kr_equity: 'var(--chart-cyan)',
  bonds: 'var(--accent-info)',
  gold: 'var(--brand-pink)',
  crypto: marketColor('CRYPTO'),
  pensions: 'var(--brand-purple)',
  pension: 'var(--brand-purple)',
  cash: 'var(--accent-success)',
  memberCapital: 'var(--chart-cyan)',
  unclassified: 'var(--text-tertiary)',
}

/** /tax-years' grouped bars: one colour per asset group. */
export const TAX_YEAR_GROUP_COLOR: Record<'stock' | 'crypto' | 'gold', string> = {
  stock: 'var(--brand-blue)',
  crypto: 'var(--accent-warning)',
  gold: 'var(--brand-purple)',
}

/** One fixed colour per account wrapper. */
export const WRAPPER_COLOR: Record<'taxable' | 'isa' | 'pension', string> = {
  taxable: 'var(--brand-blue)',
  isa: 'var(--chart-cyan)',
  pension: 'var(--brand-purple)',
}

/** The children's accounts, drawn as their own band on the total-assets chart. */
export const CHILDREN_COLOR = 'var(--chart-cyan)'

/**
 * One fixed colour per cash-inflow category. Counted categories take brand
 * hues, not status tones, so a chart of income never reads as a warning.
 * Unclassified money waits on a decision, so it is the warning tone (amber
 * counts what waits on a decision; red is for faults).
 */
/**
 * /spending category shares, by rank rather than by category, since the
 * leading categories differ from period to period. The rest of the
 * categories are grey and uncategorized purchases are amber: a to-do.
 */
export const SPENDING_SHARE_COLORS = [
  'var(--brand-blue)',
  'var(--chart-cyan)',
  'var(--brand-purple)',
  'var(--brand-pink)',
  'var(--chart-blue-2)',
  'var(--chart-cyan-2)',
] as const

export function spendingShareColor(key: string, index: number): string {
  if (key === 'uncategorized') return TONE_VAR.warning
  if (key === 'rest') return 'var(--text-tertiary)'
  return SPENDING_SHARE_COLORS[index % SPENDING_SHARE_COLORS.length]
}

export const CASH_INFLOW_CATEGORY_COLOR: Record<
  'salary' | 'bonus' | 'expense' | 'dividend' | 'interest' | 'other' | 'reimbursement' | 'unclassified',
  string
> = {
  // Earned income is one family: salary, then further shades of the same blue,
  // each 3:1 on the card, so its parts stack as one band and the other
  // categories stand apart.
  salary: 'var(--brand-blue)',
  bonus: 'var(--chart-blue-2)',
  expense: 'var(--chart-blue-3)',
  dividend: 'var(--chart-cyan)',
  interest: 'var(--brand-purple)',
  other: 'var(--text-tertiary)',
  reimbursement: 'var(--brand-pink)',
  unclassified: TONE_VAR.warning,
}

/** /cash-flow's monthly bars: money in and money out. */
export const CASH_FLOW_COLOR: Record<'income' | 'expenses', string> = {
  income: 'var(--brand-blue)',
  expenses: 'var(--brand-pink)',
}

// A split by account country keeps the category's hue: the base shade for Korea, then
// further shades of the same hue, each 3:1 on the card, for the United States and for
// money with no known country.
export const CASH_INFLOW_SPLIT_COLOR = {
  dividend: { KR: 'var(--chart-cyan)', US: 'var(--chart-cyan-2)', none: 'var(--chart-cyan-3)' },
  interest: { KR: 'var(--brand-purple)', US: 'var(--chart-purple-2)', none: 'var(--chart-purple-3)' },
}

/**
 * The categorical series colours (styles/jp-theme.css --series-1..8), in the
 * order they are assigned. Eight, never cycled: anything past them folds into
 * "Other", drawn in OTHER_SERIES_COLOR.
 */
export const SERIES_COLORS = Array.from({ length: 8 }, (_, i) => `var(--series-${i + 1})`)
export const OTHER_SERIES_COLOR = 'var(--text-tertiary)'

/** /net-worth/sources: one colour per source; expenses take the cash flow's expense colour, the remainders stay neutral. */
export const ASSET_SOURCE_COLOR: Record<
  'earned' | 'earnedKept' | 'earnedUnmatched' | 'financial' | 'investment' | 'fx' | 'realEstate' | 'received' | 'other' | 'propertyPrincipal' | 'propertyPurchase' | 'expenses' | 'notExplained' | 'combined',
  string
> = {
  earned: 'var(--brand-blue)',
  earnedKept: 'var(--brand-blue)',
  earnedUnmatched: 'var(--chart-blue-3)',
  financial: 'var(--chart-cyan)',
  investment: 'var(--brand-purple)',
  fx: 'var(--chart-purple-3)',
  realEstate: 'var(--series-4)',
  received: 'var(--series-5)',
  propertyPrincipal: 'var(--series-3)',
  propertyPurchase: 'var(--series-3)',
  other: 'var(--chart-cyan-3)',
  expenses: 'var(--brand-pink)',
  notExplained: 'var(--text-tertiary)',
  combined: 'var(--text-tertiary)',
}
