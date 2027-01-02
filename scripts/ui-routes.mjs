/**
 * The one list of routes the browser checks visit, and the theme plumbing they share.
 *
 * snap-ui, a11y-audit, mobile-audit and page-shape all read this file, so a new
 * page is added once. `tests/ui-routes.test.ts` walks app/ and fails when a
 * page.tsx is neither visited here nor excused in NOT_VISITED.
 *
 * Side-effect free on purpose: no Playwright import and no top-level work, so
 * the unit tests can import it.
 */

export const UI_ROUTES = [
  '/',
  '/net-worth',
  '/net-worth/pension',
  '/net-worth/sources',
  '/net-worth/returns',
  '/daily-briefing',
  '/holdings',
  '/review',
  '/rebalance',
  '/cash-flow/dividends-interest',
  '/tax-planning',
  '/tax-settings',
  '/lots',
  '/realized',
  '/realized/cross-border',
  '/fbar',
  '/tax-years',
  '/transactions',
  // Absent until R0, which is how /fx went on returning 500 under sample data
  // while the capture reported full coverage. A route the net does not visit is
  // a route nothing checks.
  '/fx',
  '/crypto-premium',
  '/accounts',
  '/health',
  '/data-ops',
  '/data-ops/reconciliation',
  '/data-ops/coverage',
  '/data-ops/mappings',
  '/accounts/sources',
  // The two detail routes. They were missing until the copy work reached them,
  // so a page could be rewritten end to end and the capture would report
  // nothing, which is exactly what happened to position detail.
  '/positions/KR/005930',
  // Its not-found page is the empty state, so it is in on purpose.
  '/tax-planning/plans/none',
  // The surfaces R2's primitives touch that the net never checked.
  '/cash-flow/inflow',
  // A 404 where no spending ledger or snapshot is configured; captured as that page then.
  '/spending',
  '/spending/budget',
  '/spending/cards',
  '/spending/transactions',
  '/spending/review',
  '/accounts/spending-intake',
  '/rebalance/settings',
  '/taxes',
  '/taxes/history',
  '/taxes/children',
  '/taxes/extra',
  '/taxes/records/us-2025',
  '/cash-flow',
  // Pages no net visited before S0.
  '/tax-planning/annual',
  '/tax-planning/cash-raise',
  '/tax-planning/reserve',
  '/tax-planning/reserve/korea',
  '/tax-planning/reserve/cross-border',
  '/net-worth/settings',
  '/accounts/connections',
  // Housing: rent ceiling and jeonse vs monthly rent.
  '/housing',
  '/housing/compare',
  '/housing/settings',
]

/** Route patterns, as written in the app/ folder tree, that no check visits, and why. */
export const NOT_VISITED = {
  '/positions': 'redirects to /holdings',
  '/positions/[market]': 'redirects to /holdings with the market filter',
  '/dividends': 'redirects to /cash-flow/dividends-interest',
  '/cash-inflow': 'redirects to /cash-flow/inflow',
  '/cash-flow/spending': 'redirects to /spending and its tabs',
  '/income': 'redirects to /cash-flow/dividends-interest',
  '/pension': 'redirects to /net-worth/pension',
  '/reconciliation': 'redirects to /data-ops/reconciliation',
  '/data-connections': 'redirects to /accounts/connections',
  '/data-map': 'redirects to /accounts/sources',
  '/cost-basis': 'redirects to /holdings',
  '/tax-planning/plans': 'redirects to /tax-planning',
  '/rebalance/proposals/[id]': 'no proposal in the sample state; markup pinned in tests/ui-primitives.test.ts',
}

/** The folder pattern each visited dynamic sample path stands for. */
export const ROUTE_SAMPLES = {
  '/positions/[market]/[ticker]': '/positions/KR/005930',
  '/tax-planning/plans/[id]': '/tax-planning/plans/none',
  '/taxes/records/[id]': '/taxes/records/us-2025',
}

export const THEMES = ['light', 'dark']

/** The kit's theme cookie (`THEME_COOKIE` in lib/studio-ui/preferences.ts); a test pins equality. */
export const THEME_COOKIE = 'jhp_theme'

/** The themes selected by `--theme light|dark|both`; both when the flag is absent. */
export function parseThemes(argv) {
  const i = argv.indexOf('--theme')
  const value = i === -1 ? 'both' : argv[i + 1]
  if (value === 'both') return THEMES
  if (value === 'light' || value === 'dark') return [value]
  throw new Error('--theme must be light, dark or both')
}

/** Spread into `browser.newContext` so the media query and native controls follow the theme. */
export function themeContextOptions(theme) {
  return { colorScheme: theme }
}

/**
 * The theme cookie for one capture. Set together with `colorScheme`: the cookie
 * makes `<html data-theme>` explicit in the server render, so rules keyed on
 * `[data-theme="dark"]` apply, and `colorScheme` covers what only the media
 * query reaches (native controls, scrollbars, `color-scheme`).
 */
export function themeCookie(theme, domain) {
  return { name: THEME_COOKIE, value: theme, domain, path: '/' }
}

/**
 * The screenshot file name for one route, language, viewport, theme and optional asset view.
 * @param {string} route
 * @param {string} language
 * @param {string} viewport
 * @param {string} theme
 * @param {string | null} [view]
 */
export function snapFileName(route, language, viewport, theme, view = null) {
  const name = route === '/' ? 'overview' : route.slice(1).replace(/\//g, '_')
  return `${name}--${language}--${viewport}--${theme}${view ? `--${view}` : ''}.png`
}
