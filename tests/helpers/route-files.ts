import type { RouteHref } from '@/lib/page-names'

/**
 * The `page.tsx` that serves each sidebar route (an item or one of its tabs).
 * A `Record`, so a route added to ROUTE_HREFS without a file here is a compile
 * error in every test that reads it.
 */
export const PAGE_FILE: Record<RouteHref, string> = {
  '/': 'app/page.tsx',
  '/net-worth': 'app/net-worth/page.tsx',
  '/net-worth/pension': 'app/net-worth/pension/page.tsx',
  '/net-worth/sources': 'app/net-worth/sources/page.tsx',
  '/net-worth/returns': 'app/net-worth/returns/page.tsx',
  '/net-worth/settings': 'app/net-worth/settings/page.tsx',
  '/daily-briefing': 'app/daily-briefing/page.tsx',
  '/holdings': 'app/holdings/page.tsx',
  '/review': 'app/review/page.tsx',
  '/rebalance': 'app/rebalance/page.tsx',
  '/rebalance/settings': 'app/rebalance/settings/page.tsx',
  '/cash-flow': 'app/cash-flow/page.tsx',
  '/cash-flow/inflow': 'app/cash-flow/inflow/page.tsx',
  '/cash-flow/dividends-interest': 'app/cash-flow/dividends-interest/page.tsx',
  '/spending': 'app/spending/page.tsx',
  '/spending/budget': 'app/spending/budget/page.tsx',
  '/spending/cards': 'app/spending/cards/page.tsx',
  '/spending/transactions': 'app/spending/transactions/page.tsx',
  '/spending/review': 'app/spending/review/page.tsx',
  '/housing': 'app/housing/page.tsx',
  '/housing/compare': 'app/housing/compare/page.tsx',
  '/housing/settings': 'app/housing/settings/page.tsx',
  '/tax-planning': 'app/tax-planning/page.tsx',
  '/tax-planning/cash-raise': 'app/tax-planning/cash-raise/page.tsx',
  '/tax-planning/reserve': 'app/tax-planning/reserve/page.tsx',
  '/tax-planning/annual': 'app/tax-planning/annual/page.tsx',
  '/taxes': 'app/taxes/page.tsx',
  '/taxes/history': 'app/taxes/history/page.tsx',
  '/taxes/children': 'app/taxes/children/page.tsx',
  '/taxes/extra': 'app/taxes/extra/page.tsx',
  '/tax-settings': 'app/tax-settings/page.tsx',
  '/tax-years': 'app/tax-years/page.tsx',
  '/lots': 'app/lots/page.tsx',
  '/realized': 'app/realized/page.tsx',
  '/fbar': 'app/fbar/page.tsx',
  '/transactions': 'app/transactions/page.tsx',
  '/fx': 'app/fx/page.tsx',
  '/crypto-premium': 'app/crypto-premium/page.tsx',
  '/accounts': 'app/accounts/page.tsx',
  '/health': 'app/health/page.tsx',
  '/data-ops': 'app/data-ops/page.tsx',
  '/data-ops/reconciliation': 'app/data-ops/reconciliation/page.tsx',
  '/data-ops/coverage': 'app/data-ops/coverage/page.tsx',
  '/data-ops/mappings': 'app/data-ops/mappings/page.tsx',
  '/accounts/connections': 'app/accounts/connections/page.tsx',
  '/accounts/sources': 'app/accounts/sources/page.tsx',
  '/accounts/spending-intake': 'app/accounts/spending-intake/page.tsx',
}

/** The routes whose `page.tsx` delegates its header and tab row to a shared screen. */
const SHARED_SCREEN: Partial<Record<RouteHref, string>> = {
  '/taxes': 'app/taxes/view.tsx',
  '/taxes/history': 'app/taxes/view.tsx',
  '/spending': 'app/spending/view.tsx',
  '/spending/transactions': 'app/spending/view.tsx',
  '/spending/review': 'app/spending/view.tsx',
}

/** The file that renders a route's `PageHeader` and `PageTabs`. */
export function headerFile(href: RouteHref): string {
  return SHARED_SCREEN[href] ?? PAGE_FILE[href]
}
