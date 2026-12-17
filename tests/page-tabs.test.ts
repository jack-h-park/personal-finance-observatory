import { strict as assert } from 'node:assert'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

import { PageTabs } from '@/components/PageTabs'
import { SidebarNav } from '@/components/SidebarNav'
import { navItems, navRoutes, navSections, navTabs, visibleTabs, type NavOptions, type NavSection } from '@/lib/nav'
import type { RouteHref } from '@/lib/page-names'
import { getPageCopy } from '@/lib/ui-copy'

// tsx compiles the component's JSX with the classic runtime, which reads a
// global React; Next supplies it in the app, so the test does here.
;(globalThis as { React?: typeof React }).React = React

const LANGUAGES = ['en', 'ko'] as const
const ALL: NavOptions = { supplementary: true, localPilot: true }

// Invented fixture: one page with two tabs, one page with none. The hrefs are
// real routes so they type as RouteHref; the labels are invented.
const FIXTURE = navSections([
  {
    label: 'Area',
    items: [
      {
        href: '/taxes',
        label: 'Taxes',
        tabs: [
          { href: '/taxes', label: 'Overview' },
          { href: '/taxes/history', label: 'Records' },
        ],
      },
      { href: '/holdings', label: 'Holdings' },
    ],
  },
])

const WITHOUT_TABS: NavSection[] = FIXTURE.map((section) => ({
  ...section,
  items: section.items.map((entry) => ({ href: entry.href, label: entry.label })),
}))

const renderTabs = (page: RouteHref, current: RouteHref, sections: readonly NavSection[] = FIXTURE, options: NavOptions = ALL) =>
  renderToStaticMarkup(React.createElement(PageTabs, { page, current, language: 'en', sections, options }))

test('navTabs returns the page name and its tabs, or null', () => {
  assert.deepEqual(navTabs(FIXTURE, '/taxes'), {
    label: 'Taxes',
    tabs: [
      { href: '/taxes', label: 'Overview' },
      { href: '/taxes/history', label: 'Records' },
    ],
  })
  assert.equal(navTabs(FIXTURE, '/holdings'), null)
  assert.equal(navTabs(FIXTURE, '/fx'), null)
})

test('PageTabs renders one labelled nav with the tabs in order and marks the current one', () => {
  const html = renderTabs('/taxes', '/taxes/history')
  assert.equal(html.match(/<nav [^>]*>/g)?.length, 1, html)
  assert.match(html, /<nav aria-label="Taxes"/)
  const links = html.match(/<a [^>]*>[^<]*<\/a>/g) ?? []
  assert.equal(links.length, 2, html)
  assert.match(links[0], /href="\/taxes"[^>]*>Overview<\/a>$/)
  assert.match(links[1], /href="\/taxes\/history"[^>]*>Records<\/a>$/)
  const current = html.match(/aria-current="page"/g) ?? []
  assert.equal(current.length, 1, html)
  assert.match(links[1], /aria-current="page"/)
})

test('PageTabs marks no tab when current matches none, and renders nothing for a page without tabs', () => {
  assert.doesNotMatch(renderTabs('/taxes', '/lots'), /aria-current/)
  assert.equal(renderTabs('/holdings', '/holdings'), '')
})

// Invented fixture: a page whose second tab is gated.
const GATED = navSections([
  {
    label: 'Area',
    items: [
      {
        href: '/net-worth',
        label: 'Assets',
        tabs: [
          { href: '/net-worth', label: 'Trend' },
          { href: '/net-worth/pension', label: 'Pension', supplementary: true },
        ],
      },
      {
        href: '/cash-flow',
        label: 'Flow',
        tabs: [
          { href: '/cash-flow', label: 'Summary' },
          { href: '/cash-flow/spending', label: 'Spending', localPilot: true },
          { href: '/cash-flow/dividends-interest', label: 'Income' },
        ],
      },
    ],
  },
])

test('visibleTabs gates tabs like sidebar links', () => {
  const [assets, flow] = GATED[0].items.map((entry) => entry.tabs ?? [])
  assert.deepEqual(visibleTabs(assets, { supplementary: false }).map((tab) => tab.href), ['/net-worth'])
  assert.deepEqual(visibleTabs(assets, { supplementary: true }).map((tab) => tab.href), ['/net-worth', '/net-worth/pension'])
  assert.deepEqual(visibleTabs(flow, { supplementary: true }).map((tab) => tab.href), ['/cash-flow', '/cash-flow/dividends-interest'])
  assert.deepEqual(visibleTabs(flow, { supplementary: true, localPilot: false }).map((tab) => tab.href), ['/cash-flow', '/cash-flow/dividends-interest'])
  assert.deepEqual(visibleTabs(flow, ALL).map((tab) => tab.href), ['/cash-flow', '/cash-flow/spending', '/cash-flow/dividends-interest'])
})

test('PageTabs renders nothing when fewer than two tabs are visible', () => {
  assert.equal(renderTabs('/net-worth', '/net-worth', GATED, { supplementary: false }), '')
  assert.match(renderTabs('/net-worth', '/net-worth', GATED, { supplementary: true }), /href="\/net-worth\/pension"/)
  const flow = renderTabs('/cash-flow', '/cash-flow', GATED, { supplementary: true })
  assert.doesNotMatch(flow, /href="\/cash-flow\/spending"/)
  assert.equal(flow.match(/<a /g)?.length, 2, flow)
})

// On the real sidebar: Total Assets keeps Trend alone without supplementary
// data, so its page draws no tab row (the item itself hides too).
test('Total Assets has one tab and no tab row without supplementary data', () => {
  for (const language of LANGUAGES) {
    const sections = getPageCopy('sidebar', language).sections
    const tabs = navTabs(sections, '/net-worth')?.tabs ?? []
    assert.deepEqual(visibleTabs(tabs, { supplementary: false }).map((tab) => tab.href), ['/net-worth'], language)
    assert.deepEqual(visibleTabs(tabs, { supplementary: true }).map((tab) => tab.href), ['/net-worth', '/net-worth/pension'], language)
    for (const current of ['/net-worth', '/net-worth/pension'] as const) {
      const html = renderToStaticMarkup(
        React.createElement(PageTabs, { page: '/net-worth', current, language, sections, options: { supplementary: false } })
      )
      assert.equal(html, '', `${language} ${current}`)
    }
  }
})

test('tabs never reach the sidebar', () => {
  for (const opts of [{ supplementary: true }, { supplementary: false }]) {
    assert.deepEqual(navItems(FIXTURE, opts), navItems(WITHOUT_TABS, opts))
  }
  const renderSidebar = (sections: readonly NavSection[]) =>
    renderToStaticMarkup(
      React.createElement(SidebarNav, {
        sections,
        pathname: '/taxes',
        showAllAssets: true,
        label: 'Main navigation',
      })
    )
  assert.equal(renderSidebar(FIXTURE), renderSidebar(WITHOUT_TABS))
})

// D1: the page path renders the default tab, so the sidebar link and the first
// tab can never disagree.
test('every real tab list starts with its item href', () => {
  for (const language of LANGUAGES) {
    for (const section of getPageCopy('sidebar', language).sections) {
      for (const entry of section.items) {
        if (!entry.tabs) continue
        assert.ok(entry.tabs.length >= 2, `${language} ${entry.href}: a tab list needs at least two tabs`)
        assert.equal(entry.tabs[0].href, entry.href, `${language} ${entry.href}: the first tab is ${entry.tabs[0].href}`)
      }
    }
  }
})

test('no href appears twice across all items and tabs', () => {
  for (const language of LANGUAGES) {
    const hrefs = navRoutes(getPageCopy('sidebar', language).sections).map((route) => route.href)
    assert.deepEqual(hrefs.filter((href, index) => hrefs.indexOf(href) !== index), [], language)
  }
})

test('the en and ko sidebars hold the same hrefs in the same order, tabs included', () => {
  const shape = (language: (typeof LANGUAGES)[number]) =>
    getPageCopy('sidebar', language).sections.map((section) =>
      section.items.map((entry) => ({
        href: entry.href,
        supplementary: entry.supplementary,
        localPilot: entry.localPilot,
        tabs: entry.tabs?.map((tab) => [tab.href, tab.supplementary, tab.localPilot]),
      }))
    )
  assert.deepEqual(shape('ko'), shape('en'))
})

/**
 * The file that serves each non-default tab route. Each must render the page's
 * tab row with itself current, so the tab row is never written by hand.
 */
const PAGE_FILE: Record<string, string> = {
  '/taxes/history': 'app/taxes/view.tsx',
  '/tax-planning/cash-raise': 'app/tax-planning/cash-raise/page.tsx',
  '/tax-planning/reserve': 'app/tax-planning/reserve/page.tsx',
  '/tax-planning/annual': 'app/tax-planning/annual/page.tsx',
  '/realized': 'app/realized/page.tsx',
  '/cash-flow/inflow': 'app/cash-flow/inflow/page.tsx',
  '/cash-flow/spending': 'app/cash-flow/spending/page.tsx',
  '/cash-flow/dividends-interest': 'app/cash-flow/dividends-interest/page.tsx',
  '/net-worth/pension': 'app/net-worth/pension/page.tsx',
  '/data-ops/reconciliation': 'app/data-ops/reconciliation/page.tsx',
  '/accounts/connections': 'app/accounts/connections/page.tsx',
  '/accounts/sources': 'app/accounts/sources/page.tsx',
  '/rebalance/settings': 'app/rebalance/settings/page.tsx',
  '/net-worth/settings': 'app/net-worth/settings/page.tsx',
}

/** `current="<href>"`, or a `current={...}` expression that names it (Tax Records picks its tab from a prop). */
function namesCurrent(source: string, href: string) {
  return source.includes(`current="${href}"`) || new RegExp(`current=\\{[^}]*'${href.replace(/[/]/g, '\\/')}'[^}]*\\}`).test(source)
}

test('every non-default tab renders its page tab row with itself current', () => {
  for (const route of navRoutes(getPageCopy('sidebar', 'en').sections)) {
    if (route.isDefault) continue
    const file = PAGE_FILE[route.href]
    assert.ok(file, `${route.href} has no entry in PAGE_FILE`)
    const source = readFileSync(file, 'utf8')
    assert.ok(source.includes(`<PageTabs page="${route.item}"`), `${file} does not render <PageTabs page="${route.item}"`)
    assert.ok(namesCurrent(source, route.href), `${file} does not mark ${route.href} current`)
  }
})

test('every default tab with siblings renders its page tab row', () => {
  const files: Record<string, string> = { '/taxes': 'app/taxes/view.tsx', '/tax-planning': 'app/tax-planning/page.tsx', '/lots': 'app/lots/page.tsx', '/cash-flow': 'app/cash-flow/page.tsx', '/net-worth': 'app/net-worth/page.tsx', '/data-ops': 'app/data-ops/page.tsx', '/accounts': 'app/accounts/page.tsx', '/tax-settings': 'app/tax-settings/page.tsx' }
  for (const route of navRoutes(getPageCopy('sidebar', 'en').sections)) {
    if (!route.isDefault || route.tabLabel === null) continue
    const file = files[route.href]
    assert.ok(file, `${route.href} has tabs but no entry in the default-tab file map`)
    const source = readFileSync(file, 'utf8')
    assert.ok(source.includes(`<PageTabs page="${route.href}"`), `${file} does not render its tab row`)
    assert.ok(namesCurrent(source, route.href), `${file} does not mark ${route.href} current`)
  }
})

// The 2027 estimate's three screens are segments of one tab, not nav tabs.
test('the three 2027 estimate segments mark the 2027 estimate tab current', () => {
  for (const file of ['app/tax-planning/reserve/page.tsx', 'app/tax-planning/reserve/korea/page.tsx', 'app/tax-planning/reserve/cross-border/page.tsx']) {
    const source = readFileSync(file, 'utf8')
    assert.ok(source.includes('<PageTabs page="/tax-planning" current="/tax-planning/reserve"'), file)
    assert.ok(source.includes('<EstimateSegments current='), file)
  }
})
