import type { Metadata } from 'next'
import type { Language } from '@/lib/i18n'
import { getLanguage } from '@/lib/i18n-server'
import { getPageCopy } from '@/lib/ui-copy'
import { APP_NAME } from '@/lib/brand'
import { navRoutes, type NavRoute } from '@/lib/nav'

/**
 * One name per route, taken from the sidebar.
 *
 * Every tab was called "Stock Portfolio Observatory", because the root layout
 * set a title and no page ever overrode it. With a dozen tabs open none of
 * them could be told apart, and browser history was a wall of identical rows.
 *
 * The names are not redeclared here. The sidebar already holds one label per
 * route in both languages, and that is the name the reader clicked to get
 * here — so this reads them back rather than keeping a second list that could
 * drift. What is declared here is only the set of hrefs, so that a typo in a
 * page's `routeMetadata('/helth')` is a compile error.
 *
 * A route is a sidebar item or one of its tabs (the item's `tabs` in the
 * sidebar copy). A tab route is named by its tab label and its page's label.
 */
export const ROUTE_HREFS = [
  '/',
  '/net-worth',
  '/net-worth/pension',
  '/net-worth/sources',
  '/net-worth/returns',
  '/net-worth/settings',
  '/daily-briefing',
  '/holdings',
  '/review',
  '/rebalance',
  '/rebalance/settings',
  '/cash-flow',
  '/cash-flow/inflow',
  '/cash-flow/dividends-interest',
  '/spending',
  '/spending/budget',
  '/spending/cards',
  '/spending/transactions',
  '/spending/review',
  '/housing',
  '/housing/compare',
  '/housing/settings',
  '/tax-planning',
  '/tax-planning/cash-raise',
  '/tax-planning/reserve',
  '/tax-planning/annual',
  '/taxes',
  '/taxes/history',
  '/taxes/children',
  '/taxes/extra',
  '/tax-settings',
  '/tax-years',
  '/lots',
  '/realized',
  '/fbar',
  '/transactions',
  '/fx',
  '/crypto-premium',
  '/accounts',
  '/health',
  '/data-ops',
  '/data-ops/reconciliation',
  '/data-ops/coverage',
  '/data-ops/mappings',
  '/accounts/connections',
  '/accounts/sources',
  '/accounts/spending-intake',
] as const

export type RouteHref = (typeof ROUTE_HREFS)[number]

export { APP_NAME, BRAND } from '@/lib/brand'

/** The nav's entry for a route: an item or one of its tabs. */
function navRoute(href: RouteHref, language: Language): NavRoute | undefined {
  return navRoutes(getPageCopy('sidebar', language).sections).find((route) => route.href === href)
}

/**
 * The name of a route, in one language: the sidebar label for an item (and for
 * its default tab, which shares its href), and `<tab> · <page>` for any other
 * tab ("Realized · Tax Lots"). The prefix keeps every route's browser tab
 * distinct; without it, every tab of one page would read the same.
 */
export function routeName(href: RouteHref, language: Language): string {
  const route = navRoute(href, language)
  if (route) return route.isDefault || route.tabLabel === null ? route.itemLabel : `${route.tabLabel} · ${route.itemLabel}`
  // Unreachable while tests/page-names.test.ts passes. Falling back to the href
  // keeps a future gap visible in the tab rather than blank.
  return href
}

/**
 * The short label of a route, for link text inside its own page: the tab label
 * for a tab route (a page's own href is its first tab), the sidebar label for
 * an item without tabs.
 */
export function routeLabel(href: RouteHref, language: Language): string {
  const route = navRoute(href, language)
  if (route) return route.tabLabel ?? route.itemLabel
  // Unreachable while tests/page-names.test.ts passes.
  return href
}

/** The sidebar item a route belongs to: itself for an item, its page for a tab. */
export function routePage(href: RouteHref): RouteHref {
  // The two languages carry the same hrefs in the same order (tests/page-tabs.test.ts).
  return navRoute(href, 'en')?.item ?? href
}

/**
 * The sidebar section a route sits in — "Overview", "Taxes", "Cash Flow". A tab
 * route reports the section of the page that owns it.
 *
 * This is what the eyebrow above each heading says. It used to say whatever the
 * page happened to choose: sixteen of eighteen routes carried an overline that
 * was not their section, and it followed no other rule either — not the
 * heading's first word (/dividends said "Portfolio"), not any real grouping
 * (/data-ops said "System & Advanced", a section that does not exist). So the
 * one line above the title, whose whole job is to say where you are, was the
 * line least likely to be true.
 *
 * Read back from the sidebar rather than restated per page, for the same reason
 * routeName is: a copy of a name is a name that drifts.
 */
export function routeSection(href: RouteHref, language: Language): string {
  const route = navRoute(href, language)
  if (route) return route.section
  // Unreachable while tests/page-names.test.ts passes.
  return ''
}

/**
 * A page's `generateMetadata`. The root layout's template appends the
 * application name, so this supplies only the part that varies.
 *
 *   export const generateMetadata = routeMetadata('/health')
 */
export function routeMetadata(href: RouteHref) {
  return async function generateMetadata(): Promise<Metadata> {
    const name = routeName(href, await getLanguage())
    return { title: href === '/' ? { absolute: `${name} · ${APP_NAME}` } : name }
  }
}
