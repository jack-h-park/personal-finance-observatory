import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

import { PageTabs } from '@/components/PageTabs'
import { SidebarNav } from '@/components/SidebarNav'
import { navItems, navSections, navTabs, type NavSection } from '@/lib/nav'
import { ROUTE_HREFS } from '@/lib/page-names'
import { getPageCopy } from '@/lib/ui-copy'

// tsx compiles the component's JSX with the classic runtime, which reads a
// global React; Next supplies it in the app, so the test does here.
;(globalThis as { React?: typeof React }).React = React

const LANGUAGES = ['en', 'ko'] as const

// Invented fixture: one page with two tabs, one page with none.
const FIXTURE = navSections([
  {
    label: 'Area',
    items: [
      {
        href: '/taxes',
        label: 'Taxes',
        tabs: [
          { href: '/taxes', label: 'Overview' },
          { href: '/taxes?tab=records', label: 'Records' },
        ],
      },
      { href: '/holdings', label: 'Holdings' },
    ],
  },
])

const WITHOUT_TABS: NavSection[] = FIXTURE.map((section) => ({
  ...section,
  items: section.items.map((entry) => ('group' in entry ? entry : { href: entry.href, label: entry.label })),
}))

const renderTabs = (page: '/taxes' | '/holdings', current: string) =>
  renderToStaticMarkup(React.createElement(PageTabs, { page, current, language: 'en', sections: FIXTURE }))

test('navTabs returns the page name and its tabs, or null', () => {
  assert.deepEqual(navTabs(FIXTURE, '/taxes'), {
    label: 'Taxes',
    tabs: [
      { href: '/taxes', label: 'Overview' },
      { href: '/taxes?tab=records', label: 'Records' },
    ],
  })
  assert.equal(navTabs(FIXTURE, '/holdings'), null)
  assert.equal(navTabs(FIXTURE, '/fx'), null)
})

test('PageTabs renders one labelled nav with the tabs in order and marks the current one', () => {
  const html = renderTabs('/taxes', '/taxes?tab=records')
  assert.equal(html.match(/<nav [^>]*>/g)?.length, 1, html)
  assert.match(html, /<nav aria-label="Taxes"/)
  const links = html.match(/<a [^>]*>[^<]*<\/a>/g) ?? []
  assert.equal(links.length, 2, html)
  assert.match(links[0], /href="\/taxes"[^>]*>Overview<\/a>$/)
  assert.match(links[1], /href="\/taxes\?tab=records"[^>]*>Records<\/a>$/)
  const current = html.match(/aria-current="page"/g) ?? []
  assert.equal(current.length, 1, html)
  assert.match(links[1], /aria-current="page"/)
})

test('PageTabs marks no tab when current matches none, and renders nothing for a page without tabs', () => {
  assert.doesNotMatch(renderTabs('/taxes', '/taxes?tab=other'), /aria-current/)
  assert.equal(renderTabs('/holdings', '/holdings'), '')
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
        openGroups: {},
        onToggle: () => {},
        label: 'Main navigation',
      })
    )
  assert.equal(renderSidebar(FIXTURE), renderSidebar(WITHOUT_TABS))
})

// S4 populates the real tabs after the menu decisions; delete this test then.
test('no real page has tabs yet', () => {
  for (const language of LANGUAGES) {
    for (const section of getPageCopy('sidebar', language).sections) {
      for (const entry of section.items) {
        if (!('group' in entry)) assert.equal(entry.tabs, undefined, `${language} ${entry.href}`)
      }
    }
    for (const page of ROUTE_HREFS) {
      const html = renderToStaticMarkup(React.createElement(PageTabs, { page, current: page, language }))
      assert.equal(html, '', `${language} ${page}`)
    }
  }
})
