import test from 'node:test'
import assert from 'node:assert/strict'
import { cashInflowChartSegments, cashInflowSplitsByCountry } from '../lib/cash-inflow-format'

const period = { dividend: 30, dividendKR: 10, dividendUS: 20, interest: 5, interestKR: 5, interestUS: 0, other: 7 }

test('the split applies to the financial views with every account country showing', () => {
  for (const filter of ['investment', 'dividend', 'interest', 'nonEarned'] as const) assert.equal(cashInflowSplitsByCountry(filter, 'All'), true, filter)
  for (const filter of ['All', 'earned', 'salary', 'other'] as const) assert.equal(cashInflowSplitsByCountry(filter, 'All'), false, filter)
  assert.equal(cashInflowSplitsByCountry('investment', 'KR'), false)
})

test('dividends and interest each split into Korea and the United States, empty parts left out', () => {
  const segments = cashInflowChartSegments(['dividend', 'interest', 'other'], [period as never], true)
  assert.deepEqual(segments.map((s) => [s.key, s.category, s.country, s.value(period as never)]), [
    ['dividendKR', 'dividend', 'KR', 10],
    ['interestKR', 'interest', 'KR', 5],
    ['dividendUS', 'dividend', 'US', 20],
    ['other', 'other', null, 7],
  ])
})

test('money with no account country keeps its own segment, so the bar still adds up', () => {
  const unknown = { ...period, dividend: 33 }
  const segments = cashInflowChartSegments(['dividend'], [unknown as never], true)
  assert.deepEqual(segments.map((s) => [s.key, s.value(unknown as never)]), [['dividendKR', 10], ['dividendUS', 20], ['dividend', 3]])
})

test('without the split there is one segment per category', () => {
  assert.deepEqual(cashInflowChartSegments(['dividend', 'interest'], [period as never], false).map((s) => s.key), ['dividend', 'interest'])
})
