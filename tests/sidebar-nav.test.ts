import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { SidebarNav } from '../components/SidebarNav'
import { getPageCopy } from '../lib/ui-copy'
// Match the existing standalone JSX render harness for shared UI components.
;(globalThis as { React?: typeof React }).React = React

const copy = getPageCopy('sidebar', 'en')
const sections = copy.sections
const render = (pathname: string, opts: { showAllAssets?: boolean } = {}) =>
  renderToStaticMarkup(
    React.createElement(SidebarNav, {
      sections,
      pathname,
      showAllAssets: opts.showAllAssets ?? true,
      label: copy.navLabel,
    })
  )

test('a nested route lights exactly one item, its sidebar parent', () => {
  const html = render('/positions/KR/005930')
  const current = html.match(/<a[^>]*aria-current="page"[^>]*>/g) ?? []
  assert.equal(current.length, 1)
  assert.match(current[0], /href="\/holdings"/)
})

// D4 through the rendered sidebar, not only activeHref: a non-nested tab
// (/realized), a route below it (/realized/cross-border) and a detail route
// under a tab (/taxes/records/[id]) each light the item that owns the tab.
test('a tab route and the routes below it light the item that owns the tab', () => {
  const owner: Record<string, string> = {
    '/realized': '/lots',
    '/realized/cross-border': '/lots',
    '/taxes/history': '/taxes',
    '/taxes/records/us-2025': '/taxes',
    '/tax-planning/reserve/korea': '/tax-planning',
  }
  for (const [pathname, item] of Object.entries(owner)) {
    const html = render(pathname)
    const current = html.match(/<a[^>]*aria-current="page"[^>]*>/g) ?? []
    assert.equal(current.length, 1, pathname)
    assert.ok(current[0].includes(`href="${item}"`), `${pathname} lights ${current[0]}`)
    // The tab itself never appears in the sidebar.
    if (pathname !== item) assert.ok(!html.includes(`href="${pathname}"`), pathname)
  }
})

test('the Connections tab lights exactly Accounts & Sources without supplementary account data', () => {
  const html = render('/accounts/connections', { showAllAssets: false })
  const current = html.match(/<a[^>]*aria-current="page"[^>]*>/g) ?? []
  assert.equal(current.length, 1)
  assert.match(current[0], /href="\/accounts"/)
  assert.doesNotMatch(html, /href="\/accounts\/connections"/)
})

test('the Reconciliation tab lights exactly Action Center', () => {
  const html = render('/data-ops/reconciliation')
  const current = html.match(/<a[^>]*aria-current="page"[^>]*>/g) ?? []
  assert.equal(current.length, 1)
  assert.match(current[0], /href="\/data-ops"/)
})

test('a Cash Flow tab route lights exactly one item, Cash Flow', () => {
  const html = render('/cash-flow/inflow')
  const current = html.match(/<a[^>]*aria-current="page"[^>]*>/g) ?? []
  assert.equal(current.length, 1)
  assert.match(current[0], /href="\/cash-flow"/)
})

test('the Pension tab of Total Assets lights exactly one item, Total Assets', () => {
  const html = render('/net-worth/pension')
  const current = html.match(/<a[^>]*aria-current="page"[^>]*>/g) ?? []
  assert.equal(current.length, 1)
  assert.match(current[0], /href="\/net-worth"/)
  assert.doesNotMatch(html, /href="\/net-worth\/pension"/)
})

test('Settings and its tabs light exactly one item, Settings', () => {
  for (const pathname of ['/tax-settings', '/rebalance/settings', '/net-worth/settings']) {
    const html = render(pathname)
    const current = html.match(/<a[^>]*aria-current="page"[^>]*>/g) ?? []
    assert.equal(current.length, 1, pathname)
    assert.match(current[0], /href="\/tax-settings"/, pathname)
  }
  assert.doesNotMatch(render('/'), /href="\/(rebalance|net-worth)\/settings"/)
})

// D10: Settings is pinned to the bottom of the one nav, under a divider, with
// no section label of its own.
test('the Settings link is the last link in the nav, with no section label before it', () => {
  const html = render('/')
  assert.equal(html.match(/<nav[ >]/g)?.length, 1)
  const nav = html.slice(html.indexOf('<nav'), html.indexOf('</nav>'))
  const links = nav.match(/<a [^>]*href="([^"]*)"/g) ?? []
  assert.match(links[links.length - 1], /href="\/tax-settings"/)
  const settings = nav.lastIndexOf('<a ')
  const block = nav.lastIndexOf('<div', nav.lastIndexOf('<ul', settings))
  const between = nav.slice(block, settings).replace(/<[^>]*>/g, '')
  assert.equal(between, '', 'text between the pinned block and the Settings link')
  assert.match(nav.slice(block, settings), /border-t/)
  assert.ok(!nav.includes('>Settings</div>'), 'the Settings section label is drawn')
})

test('the sidebar has no collapsible group: every item is a plain link', () => {
  const html = render('/fx')
  assert.doesNotMatch(html, /<details|<summary/)
  assert.match(html, /href="\/fx"/)
})

test('supplementary items hide without supplementary data, and the rest of the section stays', () => {
  const html = render('/', { showAllAssets: false })
  assert.doesNotMatch(html, /href="\/net-worth"/)
  assert.match(html, /href="\/holdings"/)
  assert.match(html, /href="\/cash-flow"/)
  assert.match(render('/'), /href="\/net-worth"/)
})

// The Studio app bar is the one place for the JHP mark and the app name, and its
// display settings row owns the language (workspace-governance guidelines D14, D16).
test('the sidebar leaves identity and language to the app bar and puts the switchers after the nav', () => {
  const source = fs.readFileSync(path.join(__dirname, '../components/Sidebar.tsx'), 'utf8')
  assert.doesNotMatch(source, /jhp-mark|BRAND\.|<LanguageSwitcher/)
  const nav = source.indexOf('<SidebarNav')
  assert.ok(nav > 0)
  for (const switcher of ['<CurrencySwitcher', '<AssetViewSwitcher']) {
    assert.ok(source.indexOf(switcher) > nav, `${switcher} renders after the nav`)
  }
  assert.ok(source.indexOf('{copy.readOnly}') > source.indexOf('<AssetViewSwitcher'))
})

// The drawer's open and close buttons are the kit's icon button through the
// app wrapper (S5): named by the existing copy, the open one tied to the drawer.
test('the sidebar drawer buttons are IconButtons named by the menu copy', () => {
  const source = fs.readFileSync(path.join(__dirname, '../components/Sidebar.tsx'), 'utf8')
  assert.doesNotMatch(source, /<button\b/)
  assert.match(source, /<IconButton label=\{copy\.openMenu\}[^>]*aria-expanded=\{open\}[^>]*aria-controls="app-sidebar"/)
  assert.match(source, /<IconButton label=\{copy\.closeMenu\}/)
  assert.match(source, /<aside\s+id="app-sidebar"/)
})
