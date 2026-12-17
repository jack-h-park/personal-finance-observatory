import assert from 'node:assert/strict'
import test from 'node:test'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import example from '../examples/tax-history.synthetic.json'
import { validateTaxHistory } from '../lib/domain/taxes/history'
import { getAnnualTaxSummary } from '../lib/application/annual-tax-summary'
import { formatTaxAmount, overviewTaxYears } from '../lib/overview-tax-status'
import { OverviewTaxStatus } from '../components/FinanceTaxSummary'

// Components here compile with the classic JSX runtime under tsx.
;(globalThis as { React?: typeof React }).React = React

const fixture = () => validateTaxHistory(structuredClone(example))

test('one line per tax year sums recorded payments and known balances by currency', () => {
  const summary = getAnnualTaxSummary(fixture())
  const years = overviewTaxYears(summary)
  assert.deepEqual(years.map((year) => year.year), summary.years.map((year) => year.year))
  for (const [index, year] of years.entries()) {
    const rows = summary.years[index].rows
    assert.equal(year.obligations, rows.length)
    assert.equal(year.needsReview, rows.filter((row) => row.status !== 'confirmed').length)
    assert.equal(year.unknownBalances, rows.filter((row) => row.outstandingMinor == null).length)
    for (const { currency, minor } of year.paid) {
      const expected = rows.filter((row) => row.currency === currency)
        .reduce((sum, row) => sum + BigInt(row.payments?.principal ?? 0) + BigInt(row.withholding?.principal ?? 0), 0n)
      assert.equal(minor, expected.toString())
    }
  }
})

test('an unconfirmed balance is counted, never added as zero', () => {
  const store = fixture()
  for (const obligation of store.obligations) obligation.coverageConfirmed = false
  const years = overviewTaxYears(getAnnualTaxSummary(store))
  for (const year of years) {
    assert.deepEqual(year.balance, [])
    assert.equal(year.unknownBalances, year.obligations)
  }
})

test('amounts are grouped, with cents only for USD', () => {
  assert.equal(formatTaxAmount({ currency: 'KRW', minor: '1431070' }, 'ko-KR'), '₩1,431,070')
  assert.equal(formatTaxAmount({ currency: 'USD', minor: '-150025' }, 'en-US'), '−$1,500.25')
})

test('the overview card shows a line per year and no per-component reconciliation', () => {
  for (const language of ['en', 'ko'] as const) {
    const html = renderToStaticMarkup(React.createElement(OverviewTaxStatus, { summary: getAnnualTaxSummary(fixture()), language }))
    assert.equal((html.match(/<li /g) ?? []).length, getAnnualTaxSummary(fixture()).years.length)
    assert.doesNotMatch(html, /Recorded reversals|기록된 취소/)
  }
  const unavailable = renderToStaticMarkup(React.createElement(OverviewTaxStatus, { summary: null, language: 'en' }))
  assert.match(unavailable, /role="status"/)
})
