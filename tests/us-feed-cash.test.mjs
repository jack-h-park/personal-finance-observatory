import assert from 'node:assert/strict'
import test from 'node:test'
import { checkCash } from '../scripts/us-feed/cash.mjs'

const anchor = { date: '2026-03-31', balance: 100 }
const row = (date, native_amount, fields = {}) => ({ date, type: 'SELL', ticker: 'AAA', native_amount, ...fields })
const codes = (input) => checkCash({ anchor, rows: [], through: '2026-04-30', providerCash: '100', ...input }).findings.map((f) => f.code)

test('anchor plus later flows equals the provider to the cent', () => {
  assert.deepEqual(codes({ rows: [row('2026-04-01', 0.1), row('2026-04-02', 0.2)], providerCash: '100.30' }), [])
  assert.deepEqual(codes({ providerCash: '100.01' }), ['cash_differs'])
})

test('a core sweep trade moves no cash, a core dividend does', () => {
  const rows = [
    row('2026-04-01', -50, { type: 'BUY', ticker: 'QACDS' }),
    row('2026-04-01', 2, { type: 'DIVIDEND', ticker: 'SPAXX' }),
  ]
  assert.deepEqual(codes({ rows, providerCash: '102' }), [])
})

test('rows on or before the anchor and after the run are ignored', () => {
  assert.deepEqual(codes({ rows: [row('2026-03-31', 5), row('2026-05-01', 5)] }), [])
})

test('a missing anchor or provider balance is named, not compared', () => {
  assert.deepEqual(codes({ anchor: null }), ['cash_no_anchor'])
  assert.deepEqual(codes({ providerCash: null }), ['cash_no_provider'])
})
