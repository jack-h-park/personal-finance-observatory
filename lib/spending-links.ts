import type { SpendingPeriod } from '@/lib/domain/spending-view'

/** The views of the Spending page, each a tab with its own route under /spending. */
export const SPENDING_VIEWS = ['summary', 'transactions', 'review'] as const
export type SpendingView = (typeof SPENDING_VIEWS)[number]

export const SPENDING_PATHS = {
  summary: '/spending',
  transactions: '/spending/transactions',
  review: '/spending/review',
} as const satisfies Record<SpendingView, string>

/** The path of a view, with no query. */
export function spendingPath(view: SpendingView): (typeof SPENDING_PATHS)[SpendingView] {
  return SPENDING_PATHS[view]
}

/**
 * The view an old link meant. Before the views had routes, one path served
 * all three and `?view=` picked one; a month or a page without a view opened
 * Transactions.
 */
export function legacySpendingView(requested: string | null | undefined, options: { month?: string | null; page?: string | null }): SpendingView {
  if (requested === 'review') return 'review'
  if (requested === 'transactions' || options.month || options.page) return 'transactions'
  return 'summary'
}

/**
 * Where an old spending URL now lives, or null when it is already current.
 * `/cash-flow/spending` (the Cash Flow tab it used to be) always moves, and so
 * does `/spending` while it still carries a `view`, a month or a page. The
 * rest of the query is kept and `view` is dropped, since the path says it now.
 */
export function legacySpendingRedirect(pathname: string, query: URLSearchParams): string | null {
  const legacyTab = pathname === '/cash-flow/spending'
  const legacyQuery = pathname === '/spending' && (query.has('view') || query.has('month') || query.has('page'))
  if (!legacyTab && !legacyQuery) return null
  const view = legacySpendingView(query.get('view'), { month: query.get('month'), page: query.get('page') })
  const next = new URLSearchParams(query)
  next.delete('view')
  // Review never read a month, so a month on an old review link is dropped rather than carried.
  if (view === 'review') next.delete('month')
  const rest = next.toString()
  return rest ? `${spendingPath(view)}?${rest}` : spendingPath(view)
}

/**
 * A Spending tab link that keeps the period and account. Each option sets a
 * parameter; an empty or undefined option removes it.
 */
export function spendingHref(
  target: SpendingView,
  state: { period: SpendingPeriod; account?: string },
  options: Record<string, string | undefined> = {},
): string {
  const query = new URLSearchParams({ period: String(state.period) })
  if (state.account) query.set('account', state.account)
  for (const [key, value] of Object.entries(options)) {
    if (value) query.set(key, value)
    else query.delete(key)
  }
  return `${spendingPath(target)}?${query.toString()}`
}

/**
 * The parameters FilterBar carries from link to link: every filter, with the
 * default period left out (FilterBar drops a default) and without the page or
 * the selected transaction, which a new filter resets. The tab is the path
 * FilterBar is given, not a parameter.
 */
export function spendingFilterParams(state: {
  period: SpendingPeriod
  account?: string
  month?: string
  currency?: string
  category?: string
  merchant?: string
  kinds?: 'spending' | 'all'
  sort?: 'recent' | 'largest'
}): Record<string, string> {
  const params: Record<string, string> = {}
  if (state.period !== 12) params.period = String(state.period)
  for (const key of ['account', 'month', 'currency', 'category', 'merchant'] as const) {
    const value = state[key]
    if (value) params[key] = value
  }
  if (state.kinds === 'all') params.kinds = 'all'
  if (state.sort === 'largest') params.sort = 'largest'
  return params
}
