import assert from 'node:assert/strict'
import test from 'node:test'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { buildReturnsTable, type ReturnsInput } from '../lib/investment-returns'
import { InvestmentReturns } from '../components/InvestmentReturns'
import { navTabs } from '../lib/nav'
import { getPageCopy } from '../lib/ui-copy'

// Components here compile with the classic JSX runtime under tsx.
;(globalThis as { React?: typeof React }).React = React

// Invented figures; the repository is public.
const input: ReturnsInput = {
  asOf: '2026-10-08',
  now: [{ market: 'KR', ticker: '000000', costKrw: 100, marketValueKrw: 130 }],
  base: null,
  sales: [],
  income: [],
  gold: null,
  pensions: [{ wrapper: 'irp', confirmed: false, valueKrw: 500, costKrw: 400, holdingWithoutCost: false, asOf: '2026-10-08', flows: [], points: [] }],
  missingDisposalMarkets: [],
}

const render = (language: 'en' | 'ko', period: 'all' | 'ytd') =>
  renderToStaticMarkup(
    React.createElement(InvestmentReturns, {
      table: buildReturnsTable(input, period, '2026-10-08'),
      period,
      earliest: { KR: '2025-01-02' },
      language,
      money: (n: number) => `W${n}`,
    })
  )

test('the tab sits after Sources', () => {
  for (const language of ['en', 'ko'] as const) {
    const tabs = navTabs(getPageCopy('sidebar', language).sections, '/net-worth')!.tabs.map((tab) => tab.href)
    assert.deepEqual(tabs, ['/net-worth', '/net-worth/pension', '/net-worth/sources', '/net-worth/returns'])
  }
})

test('every asset class has a row, in order, in both languages', () => {
  for (const language of ['en', 'ko'] as const) {
    const copy = getPageCopy('investmentReturns', language)
    const html = render(language, 'all')
    const at = (['KR', 'US', 'CRYPTO', 'GOLD', 'PENSION_SAVINGS', 'IRP'] as const).map((key) => html.indexOf(`>${copy.rows[key]}<`))
    assert.ok(at.every((i) => i >= 0), `${language} ${at}`)
    assert.deepEqual([...at].sort((a, b) => a - b), at)
  }
})

test('an unavailable figure says why and is named in the headline, not shown as zero', () => {
  const copy = getPageCopy('investmentReturns', 'en')
  const html = render('en', 'all')
  assert.ok(html.includes(copy.reasons.contributions_incomplete))
  assert.ok(html.includes(copy.omitted(copy.rows.IRP)))
  assert.ok(render('en', 'ytd').includes(copy.reasons.no_history))
})

test('a period view drops the principal and return columns', () => {
  const copy = getPageCopy('investmentReturns', 'en')
  assert.ok(render('en', 'all').includes(copy.columns.returnPct))
  assert.ok(!render('en', 'ytd').includes(`>${copy.columns.returnPct}<`))
  assert.ok(!render('en', 'ytd').includes(`>${copy.columns.principal}<`))
})

test('with no pension total, the inside-account part is a dash, not zero', () => {
  const copy = getPageCopy('investmentReturns', 'en')
  const html = render('en', 'all')
  const part = html.slice(html.indexOf(`>${copy.parts.insideAccounts}<`), html.indexOf(copy.tableTitle))
  assert.doesNotMatch(part, /W0/)
})

test('total and return sit beside the asset name, where a narrow table still shows them', () => {
  const copy = getPageCopy('investmentReturns', 'en')
  const head = render('en', 'all').match(/<thead[\s\S]*?<\/thead>/)![0]
  const order = [copy.columns.asset, copy.columns.total, copy.columns.returnPct, copy.columns.realized].map((label) => head.indexOf(label))
  assert.deepEqual([...order].sort((a, b) => a - b), order)
})
