import { strict as assert } from 'node:assert'
import { test } from 'node:test'

import { APP_NAME, BRAND, ROUTE_HREFS, routeLabel, routeName, routePage, routeSection } from '@/lib/page-names'
import { navRoutes } from '@/lib/nav'
import { getPageCopy } from '@/lib/ui-copy'

const LANGUAGES = ['en', 'ko'] as const

// routeName falls back to the href rather than throwing, so a route whose label
// went missing would ship a tab reading "/accounts/sources" instead of failing a build.
// This is the check that makes that fallback unreachable.
test('every route has a sidebar label in both languages', () => {
  for (const language of LANGUAGES) {
    for (const href of ROUTE_HREFS) {
      const name = routeName(href, language)
      assert.notEqual(name, href, `${href} has no ${language} sidebar label`)
      assert.ok(name.trim().length > 0, `${href} has an empty ${language} label`)
    }
  }
})

// The other direction: a route added to the sidebar (an item or a tab) but
// never given a tab title would be invisible here, since routeName only reads
// what ROUTE_HREFS asks for.
test('every sidebar entry and tab is covered by ROUTE_HREFS', () => {
  for (const language of LANGUAGES) {
    for (const { href } of navRoutes(getPageCopy('sidebar', language).sections)) {
      assert.ok(
        (ROUTE_HREFS as readonly string[]).includes(href),
        `${href} is in the ${language} sidebar but has no entry in ROUTE_HREFS, so its tab is unnamed`
      )
    }
  }
})

// A tab route is named by its tab and its page, so the browser tab reads
// "<tab> · <page> · <app>"; its link text inside the page is the tab label alone.
test('a non-default tab is named by its tab label and its page', () => {
  assert.equal(routeName('/realized', 'en'), 'Realized · Tax Lots')
  assert.equal(routeLabel('/realized', 'en'), 'Realized')
  assert.equal(routeName('/taxes/history', 'en'), 'By payment date · Tax Records')
  assert.equal(routeName('/taxes', 'en'), 'Tax Records')
  assert.equal(routeLabel('/taxes', 'en'), 'By tax year')
  assert.equal(routeLabel('/fbar', 'en'), routeName('/fbar', 'en'))
  assert.equal(routePage('/realized'), '/lots')
  assert.equal(routePage('/tax-planning/annual'), '/tax-planning')
  assert.equal(routePage('/lots'), '/lots')
  assert.equal(routeName('/net-worth/pension', 'en'), 'Pension · Total Assets')
  assert.equal(routeName('/net-worth/pension', 'ko'), '연금 · 총자산')
  assert.equal(routeName('/net-worth', 'en'), 'Total Assets')
  assert.equal(routePage('/net-worth/pension'), '/net-worth')
  assert.equal(routeName('/data-ops/reconciliation', 'en'), 'Reconciliation · Action Center')
  assert.equal(routeName('/accounts', 'en'), 'Accounts & Sources')
  assert.equal(routeName('/accounts/connections', 'en'), 'Connections · Accounts & Sources')
  assert.equal(routeName('/accounts/sources', 'ko'), '원본 · 보존 · 계좌 · 원본')
  assert.equal(routePage('/accounts/sources'), '/accounts')
  assert.equal(routeName('/tax-settings', 'en'), 'Settings')
  assert.equal(routeName('/rebalance/settings', 'en'), 'Rebalancing · Settings')
  assert.equal(routeName('/net-worth/settings', 'en'), 'Total Assets · Settings')
  assert.equal(routeName('/net-worth/settings', 'ko'), '총자산 · 설정')
  assert.equal(routePage('/rebalance/settings'), '/tax-settings')
  assert.equal(routeSection('/realized', 'en'), 'Taxes')
})

test('every tab route has a name, a label and a section in both languages', () => {
  for (const language of LANGUAGES) {
    for (const route of navRoutes(getPageCopy('sidebar', language).sections)) {
      assert.ok(routeName(route.href, language).trim().length > 0, `${route.href} (${language}) has an empty name`)
      assert.ok(routeLabel(route.href, language).trim().length > 0, `${route.href} (${language}) has an empty label`)
      assert.equal(routeSection(route.href, language), route.section, `${route.href} (${language}) section`)
      assert.equal(routePage(route.href), route.item, `${route.href} page`)
    }
  }
})

// Two routes sharing a name puts the reader back where they started: a row of
// tabs they cannot tell apart.
test('route names are distinct within a language', () => {
  for (const language of LANGUAGES) {
    const seen = new Map<string, string>()
    for (const href of ROUTE_HREFS) {
      const name = routeName(href, language)
      const previous = seen.get(name)
      assert.equal(previous, undefined, `${href} and ${previous} share the ${language} name "${name}"`)
      seen.set(name, href)
    }
  }
})

// The eyebrow above each heading is read back from the sidebar, so it cannot
// drift from the section the route actually sits in. It used to be chosen per
// page, and sixteen of eighteen routes named something that was not their
// section — including one, "System & Advanced", that was not a section at all.
test('every route resolves to its sidebar section', () => {
  for (const language of LANGUAGES) {
    const routes = navRoutes(getPageCopy('sidebar', language).sections)
    for (const href of ROUTE_HREFS) {
      const label = routeSection(href, language)
      // A route is an item of a section or one of an item's tabs.
      const owner = routes.find((route) => route.href === href)
      assert.ok(owner, `${href} is in ROUTE_HREFS but in no ${language} sidebar section`)
      assert.equal(label, owner.section, `${href} (${language}) resolved to "${label}", not "${owner.section}"`)
    }
  }
})

// routeSection falls back to an empty string rather than throwing, which would
// render a blank overline instead of failing.
test('no route resolves to an empty section', () => {
  for (const language of LANGUAGES) {
    for (const href of ROUTE_HREFS) {
      assert.ok(routeSection(href, language).trim().length > 0, `${href} (${language}) has an empty section`)
    }
  }
})

// The sidebar wordmark and the manifest read the brand in parts; this keeps the
// parts spelling the one product name.
test('the brand parts spell the product name', () => {
  assert.equal(`${BRAND.eyebrow} ${BRAND.wordmark}`, APP_NAME)
  assert.ok(APP_NAME.startsWith(BRAND.short))
})
