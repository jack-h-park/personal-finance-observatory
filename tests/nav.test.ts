import { strict as assert } from 'node:assert'
import { test } from 'node:test'

import { activeHref, activeItem, navItems } from '@/lib/nav'
import { routeSection } from '@/lib/page-names'
import { getPageCopy } from '@/lib/ui-copy'

const LANGUAGES = ['en', 'ko'] as const

// activeHref is the plain prefix match over whatever list it is given, after
// ACTIVE_ALIASES. The hrefs are invented.
const HREFS = ['/', '/taxes', '/taxes/history', '/holdings', '/rebalance', '/rebalance/settings', '/tax-planning'] as const
const ACTIVE: [string, string | null][] = [
  ['/', '/'],
  ['/taxes', '/taxes'],
  ['/taxes/history', '/taxes/history'],
  ['/taxes/records/us-2025', '/taxes/history'],
  ['/positions/KR/005930', '/holdings'],
  ['/rebalance/settings', '/rebalance/settings'],
  ['/rebalance/proposals/abc', '/rebalance'],
  ['/tax-planning/plans/x', '/tax-planning'],
  ['/nope', null],
]

test('activeHref picks the longest href that prefixes the path, or an alias', () => {
  for (const [pathname, expected] of ACTIVE) {
    assert.equal(activeHref(pathname, HREFS), expected, pathname)
  }
})

test('the root href is active only on the root', () => {
  assert.equal(activeHref('/holdings', ['/']), null)
  assert.equal(activeHref('/', ['/', '/holdings']), '/')
})

test('a prefix only matches at a path segment boundary', () => {
  assert.equal(activeHref('/taxes-old', ['/taxes']), null)
})

// One active sidebar item for any path on the real sidebar: a tab route, or a
// route nested under one, lights the item that owns the tab.
const ACTIVE_ITEM: [string, string | null][] = [
  ['/', '/'],
  ['/taxes', '/taxes'],
  ['/taxes/history', '/taxes'],
  ['/taxes/records/us-2025', '/taxes'],
  ['/tax-planning/cash-raise', '/tax-planning'],
  ['/tax-planning/reserve/korea', '/tax-planning'],
  ['/tax-planning/annual', '/tax-planning'],
  ['/tax-planning/plans/x', '/tax-planning'],
  ['/realized', '/lots'],
  ['/realized/cross-border', '/lots'],
  ['/positions/KR/005930', '/holdings'],
  // Settings' tabs: a longer item or tab href beats /rebalance and /net-worth.
  ['/tax-settings', '/tax-settings'],
  ['/rebalance/settings', '/tax-settings'],
  ['/net-worth/settings', '/tax-settings'],
  ['/rebalance/proposals/abc', '/rebalance'],
  ['/rebalance', '/rebalance'],
  ['/cash-flow', '/cash-flow'],
  ['/cash-flow/inflow', '/cash-flow'],
  ['/spending', '/spending'],
  ['/spending/review', '/spending'],
  ['/cash-flow/dividends-interest', '/cash-flow'],
  ['/fx', '/fx'],
  ['/transactions', '/transactions'],
  ['/net-worth', '/net-worth'],
  ['/net-worth/pension', '/net-worth'],
  ['/review', '/review'],
  ['/data-ops', '/data-ops'],
  ['/data-ops/reconciliation', '/data-ops'],
  ['/accounts', '/accounts'],
  ['/accounts/connections', '/accounts'],
  ['/accounts/sources', '/accounts'],
  ['/health', '/health'],
  // Redirect pages now, not nav routes.
  ['/income', null],
  ['/pension', null],
  ['/reconciliation', null],
  ['/data-connections', null],
  ['/data-map', null],
  ['/nope', null],
]

test('activeItem maps a tab route to the sidebar item that owns it', () => {
  for (const language of LANGUAGES) {
    const sections = getPageCopy('sidebar', language).sections
    for (const [pathname, expected] of ACTIVE_ITEM) {
      assert.equal(activeItem(pathname, sections, { supplementary: true, localPilot: true }), expected, `${language} ${pathname}`)
    }
  }
})

test('activeItem only lights an item the reader can see', () => {
  const sections = getPageCopy('sidebar', 'en').sections
  assert.equal(activeItem('/net-worth', sections, { supplementary: true }), '/net-worth')
  assert.equal(activeItem('/net-worth', sections, { supplementary: false }), null)
  assert.equal(activeItem('/net-worth/pension', sections, { supplementary: false }), null)
})

test('without supplementary data, Total Assets drops and Holdings, Review and Rebalancing stay', () => {
  for (const language of LANGUAGES) {
    const hrefs = navItems(getPageCopy('sidebar', language).sections, { supplementary: false }).map((item) => item.href)
    assert.ok(!hrefs.includes('/net-worth'), `${language}: /net-worth shown without supplementary data`)
    for (const href of ['/holdings', '/review', '/rebalance'] as const) {
      assert.ok(hrefs.includes(href), `${language}: ${href} missing`)
    }
    const assets = getPageCopy('sidebar', language).sections[1]
    assert.ok(
      navItems([assets], { supplementary: false }).length > 0,
      `${language}: Assets is empty without supplementary data`
    )
    const all = navItems(getPageCopy('sidebar', language).sections, { supplementary: true }).map((item) => item.href)
    assert.ok(all.includes('/net-worth'), `${language}: supplementary items missing`)
    assert.deepEqual(
      navItems([assets], { supplementary: true }).map((item) => item.href),
      ['/holdings', '/net-worth', '/review', '/rebalance'],
      `${language}: Assets items`
    )
  }
})

test('no section is empty, with or without supplementary data', () => {
  for (const language of LANGUAGES) {
    const sections = getPageCopy('sidebar', language).sections
    for (const supplementary of [true, false]) {
      const items = navItems(sections, { supplementary })
      for (const section of sections) {
        assert.ok(
          items.some((item) => item.section === section.label),
          `${language}: "${section.label}" is empty with supplementary=${supplementary}`
        )
      }
    }
  }
})

test('the former Detailed Records routes are plain items of Cash Flow', () => {
  assert.equal(routeSection('/fx', 'en'), 'Cash Flow')
  assert.equal(routeSection('/fx', 'ko'), '현금 흐름')
  assert.equal(routeSection('/spending', 'en'), 'Cash Flow')
  assert.equal(routeSection('/spending/review', 'ko'), '현금 흐름')
  assert.equal(routeSection('/holdings', 'en'), 'Assets')
  assert.equal(routeSection('/review', 'en'), 'Assets')
  assert.equal(routeSection('/rebalance', 'ko'), '자산')
  assert.equal(routeSection('/net-worth/pension', 'en'), 'Assets')
  assert.equal(routeSection('/health', 'en'), 'Data')
  assert.equal(routeSection('/rebalance/settings', 'en'), 'Settings')
})

test('the sidebar holds 20 links with every gate on, 19 without supplementary data, and 19 without the spending pilot', () => {
  for (const language of LANGUAGES) {
    const sections = getPageCopy('sidebar', language).sections
    assert.equal(navItems(sections, { supplementary: true, localPilot: true }).length, 20, language)
    assert.equal(navItems(sections, { supplementary: false, localPilot: true }).length, 19, language)
    assert.equal(navItems(sections, { supplementary: true, localPilot: false }).length, 19, language)
  }
})

test('Settings is one pinned item, the last section', () => {
  for (const language of LANGUAGES) {
    const sections = getPageCopy('sidebar', language).sections
    const pinned = sections.filter((section) => section.pinned)
    assert.equal(pinned.length, 1, language)
    assert.equal(sections[sections.length - 1], pinned[0], language)
    assert.deepEqual(pinned[0].items.map((item) => item.href), ['/tax-settings'], language)
    assert.deepEqual(pinned[0].items[0].tabs?.map((tab) => tab.href), ['/tax-settings', '/rebalance/settings', '/net-worth/settings', '/housing/settings'], language)
  }
  assert.equal(routeSection('/net-worth/settings', 'en'), 'Settings')
  assert.equal(routeSection('/tax-settings', 'ko'), '설정')
})

test('the sections follow the product areas plus Settings', () => {
  assert.deepEqual(
    getPageCopy('sidebar', 'en').sections.map((section) => section.label),
    ['Overview', 'Assets', 'Cash Flow', 'Taxes', 'Data', 'Settings']
  )
  assert.deepEqual(
    getPageCopy('sidebar', 'ko').sections.map((section) => section.label),
    ['개요', '자산', '현금 흐름', '세금', '데이터', '설정']
  )
})
