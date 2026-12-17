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
