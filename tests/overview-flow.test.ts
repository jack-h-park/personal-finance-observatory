import assert from 'node:assert/strict'
import test from 'node:test'
import { overviewFlow, overviewHref, resolveFlowRange, spendingHref } from '../lib/overview-flow'
import type { SpendingWindow } from '../lib/domain/spending-window'

const window = { start: '2025-12', end: '2026-11', months: 12 }
const spent: SpendingWindow = {
  native: { USD: { netMinor: 1000, observedMonths: 3 }, KRW: { netMinor: 5000, observedMonths: 2 } },
  months: 12,
  converted: 19000,
  missingFx: 0,
}
const inflow = { rangeTotal: 42000, hasRecords: true }

test('resolveFlowRange defaults to the last 12 months', () => {
  assert.equal(resolveFlowRange(undefined), '12m')
  assert.equal(resolveFlowRange('ytd'), 'ytd')
  assert.equal(resolveFlowRange('lastYear'), 'lastYear')
  assert.equal(resolveFlowRange('24m'), '24m')
  assert.equal(resolveFlowRange('all'), '12m')
  assert.equal(resolveFlowRange('garbage'), '12m')
})

test('available spending', () => {
  const flow = overviewFlow({ range: '12m', window, inflow, spending: { status: 'available', window: spent } })
  assert.equal(flow.spendingState, 'available')
  assert.equal(flow.spending, spent)
  assert.equal(flow.income, 42000)
  assert.deepEqual(flow.window, { start: '2025-12', end: '2026-11', months: 12 })
})

test('available but no activity in the window', () => {
  const empty: SpendingWindow = { ...spent, native: { USD: { netMinor: null, observedMonths: 0 }, KRW: { netMinor: null, observedMonths: 0 } }, converted: null }
  const flow = overviewFlow({ range: 'lastYear', window, inflow, spending: { status: 'available', window: empty } })
  assert.equal(flow.spendingState, 'noActivity')
})

test('no snapshot reads as not published, not zero', () => {
  const flow = overviewFlow({ range: '12m', window, inflow, spending: { status: 'disabled' } })
  assert.equal(flow.spending, null)
  assert.equal(flow.spendingState, 'notPublished')
  assert.equal(flow.income, 42000)
})

test('unreadable snapshot', () => {
  const flow = overviewFlow({ range: '12m', window, inflow, spending: { status: 'unavailable' } })
  assert.equal(flow.spending, null)
  assert.equal(flow.spendingState, 'unreadable')
})

test('no inflow records', () => {
  const flow = overviewFlow({ range: '12m', window, inflow: { rangeTotal: 0, hasRecords: false }, spending: { status: 'disabled' } })
  assert.equal(flow.income, null)
})

test('spendingHref opens /spending on the same period', () => {
  assert.equal(spendingHref('12m'), '/cash-flow/spending?period=12')
  assert.equal(spendingHref('ytd'), '/cash-flow/spending?period=ytd')
  assert.equal(spendingHref('lastYear'), '/cash-flow/spending?period=lastYear')
  assert.equal(spendingHref('24m'), '/cash-flow/spending?period=24')
})

test('overviewHref carries every control, so a trend chip keeps the flow period and a flow chip keeps the trend', () => {
  const state = { trend: '1y', scope: 'global', metric: 'market_value', view: 'combined', flow: 'ytd' as const }
  assert.equal(overviewHref(state), '/?trend=1y&scope=global&metric=market_value&view=combined&flow=ytd')
  assert.equal(overviewHref({ ...state, trend: '3m' }), '/?trend=3m&scope=global&metric=market_value&view=combined&flow=ytd')
  assert.equal(overviewHref({ ...state, flow: 'lastYear' }), '/?trend=1y&scope=global&metric=market_value&view=combined&flow=lastYear')
  assert.equal(overviewHref({ ...state, realizedAxis: 'right' }), overviewHref(state))
  assert.equal(overviewHref({ ...state, scope: 'GOLD', view: 'single', trend: '3m', realizedAxis: 'shared' }),
    '/?trend=3m&scope=GOLD&metric=market_value&view=single&flow=ytd&realizedAxis=shared')
})

test('a published snapshot carries its date and review state onto the card', () => {
  const flow = overviewFlow({ range: '12m', window, inflow, spending: { status: 'available', window: spent, asOf: '2026-10-15', reviewIncomplete: true } })
  assert.equal(flow.spendingAsOf, '2026-10-15')
  assert.equal(flow.spendingReviewIncomplete, true)
})

test('a local ledger has no publication date', () => {
  const flow = overviewFlow({ range: '12m', window, inflow, spending: { status: 'available', window: spent } })
  assert.equal(flow.spendingAsOf, null)
  assert.equal(flow.spendingReviewIncomplete, false)
})

test('activity whose rates are all missing is still activity, not an empty period', () => {
  const unconverted: SpendingWindow = { ...spent, converted: null, missingFx: 4 }
  const flow = overviewFlow({ range: '12m', window, inflow, spending: { status: 'available', window: unconverted } })
  assert.equal(flow.spendingState, 'available')
})
