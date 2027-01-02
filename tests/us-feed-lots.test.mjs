import assert from 'node:assert/strict'
import test from 'node:test'
import { rollForwardLots } from '../scripts/us-feed/lots.mjs'

const row = (date, fields = {}) => ({
  account: 'Test', date, type: 'BUY', ticker: 'AAA', quantity: 1, native_amount: -10, ...fields,
})
const base = [{ ticker: 'AAA', acquired_date: '2026-01-05', quantity: 2, cost: 20, derived: false }]
const baselineDate = '2026-03-31'
const roll = (rows, method = 'fifo') => rollForwardLots({ baseline: base, baselineDate, rows, method })
const lots = (r) => r.lots.map((l) => [l.ticker, l.acquired_date, l.quantity, l.cost, l.derived])
const codes = (r) => r.findings.map((f) => f.code)
const untouched = [['AAA', '2026-01-05', 2, 20, false]]

const buyThenSell = [
  row('2026-04-01', { native_amount: -15 }),
  row('2026-04-02', { type: 'SELL', quantity: -2.5, native_amount: 40 }),
]

test('rows before the baseline date are ignored', () => {
  assert.deepEqual(lots(roll([row('2026-03-30')])), untouched)
})

test('a buy opens a lot, a sale consumes first in first out', () => {
  const r = roll(buyThenSell)
  assert.deepEqual(lots(r), [['AAA', '2026-04-01', 0.5, 7.5, true]])
  assert.deepEqual(codes(r), [])
})

test('an unverified method flags the sale but updates quantity', () => {
  const r = roll(buyThenSell, 'unverified')
  assert.deepEqual([lots(r)[0][2], codes(r)], [0.5, ['sale_needs_export']])
})

test('a split restates quantity and keeps cost', () => {
  const r = roll([row('2026-04-01', { type: 'STOCK_SPLIT', quantity: 2, native_amount: 0 })])
  assert.deepEqual(lots(r), [['AAA', '2026-01-05', 4, 20, true]])
})

test('a split with no position is a finding', () => {
  const r = roll([row('2026-04-01', { type: 'STOCK_SPLIT', ticker: 'BBB', native_amount: 0 })])
  assert.deepEqual(codes(r), ['split_without_position'])
})

test('a transfer in has no cost and no true date, and is flagged', () => {
  const r = roll([row('2026-04-01', { type: 'TRANSFER_IN', quantity: 3, native_amount: 0 })])
  assert.deepEqual(lots(r)[1], ['AAA', '', 3, 0, true])
  assert.deepEqual(codes(r), ['transfer_needs_export'])
})

test('a transfer out takes shares without flagging a sale', () => {
  const r = roll([row('2026-04-01', { type: 'TRANSFER_OUT', quantity: -1, native_amount: 0 })], 'unverified')
  assert.deepEqual([lots(r)[0][2], codes(r)], [1, []])
})

test('a baseline-day buy already in the export is not applied twice', () => {
  const held = [{ ticker: 'AAA', acquired_date: baselineDate, quantity: 1, cost: 10, derived: false }]
  const apply = (rows) => rollForwardLots({ baseline: held, baselineDate, rows, method: 'fifo' }).lots.length
  assert.equal(apply([row(baselineDate)]), 1)
  assert.equal(apply([row(baselineDate), row(baselineDate)]), 2)
  assert.equal(apply([row(baselineDate, { type: 'SELL', quantity: -1 })]), 1)
})

test('overselling stops at zero', () => {
  const r = roll([row('2026-04-01', { type: 'SELL', quantity: -5, native_amount: 50 })])
  assert.deepEqual([r.lots, codes(r)], [[], ['oversold']])
})

test('an empty baseline with no date applies every row', () => {
  const r = rollForwardLots({ baseline: [], baselineDate: null, rows: [row('2020-01-02')], method: 'fifo' })
  assert.deepEqual(lots(r), [['AAA', '2020-01-02', 1, 10, true]])
})

test('an average-cost position applies nothing on its baseline date', () => {
  const position = [{ ticker: 'AAA', acquired_date: '', quantity: 20, cost: 200, derived: false }]
  const r = rollForwardLots({ baseline: position, baselineDate, rows: [row(baselineDate, { quantity: 5 })], method: 'average' })
  assert.deepEqual([r.lots[0].quantity, r.findings], [20, []])
})

test('an average-cost sale takes the same share of every lot', () => {
  const two = [
    { ticker: 'AAA', acquired_date: '2026-01-05', quantity: 10, cost: 100, derived: false },
    { ticker: 'AAA', acquired_date: '2026-02-05', quantity: 10, cost: 200, derived: false },
  ]
  const sale = row('2026-04-01', { type: 'SELL', quantity: -10, native_amount: 300 })
  const r = rollForwardLots({ baseline: two, baselineDate, rows: [sale], method: 'average' })
  assert.deepEqual([r.lots.reduce((s, l) => s + l.quantity, 0), r.lots.reduce((s, l) => s + l.cost, 0)], [10, 150])
  assert.deepEqual(codes(r), ['sale_needs_export'])
})

const onBaseline = (quantity, rows) => {
  const held = [{ ticker: 'AAA', acquired_date: baselineDate, quantity, cost: quantity * 10, derived: false }]
  return rollForwardLots({ baseline: held, baselineDate, rows, method: 'fifo' })
}
const held = (r) => r.lots.reduce((sum, lot) => sum + lot.quantity, 0)

test('two fills the export shows as one lot are not applied again', () => {
  assert.equal(held(onBaseline(3, [row(baselineDate), row(baselineDate, { quantity: 2, native_amount: -20 })])), 3)
})

test('the part of a baseline-day buy the export lacks is added', () => {
  const r = onBaseline(2, [row(baselineDate), row(baselineDate, { quantity: 2, native_amount: -20 })])
  assert.deepEqual([held(r), r.lots.reduce((s, l) => s + l.cost, 0)], [3, 30])
})

test('a buy and a sale on the baseline date are not guessed', () => {
  const r = onBaseline(1, [row(baselineDate, { quantity: 2 }), row(baselineDate, { type: 'SELL', quantity: -1 })])
  assert.deepEqual([held(r), codes(r)], [1, ['baseline_day_ambiguous']])
})

test('a reinvestment written as two file rows opens one costed lot', () => {
  const halves = [
    row('2026-04-01', { type: 'REINVEST', quantity: 0.5, native_amount: 0 }),
    row('2026-04-01', { type: 'REINVEST', quantity: null, native_amount: -10 }),
  ]
  assert.deepEqual(lots(roll(halves))[1], ['AAA', '2026-04-01', 0.5, 10, true])
})

test('a reinvestment with no cost opens no lot', () => {
  const r = roll([row('2026-04-01', { type: 'REINVEST', quantity: 0.5, native_amount: 0 })])
  assert.deepEqual([lots(r), codes(r)], [untouched, ['reinvestment_without_cost']])
})

test('a split that would leave nothing is reported and changes nothing', () => {
  const r = roll([row('2026-04-01', { type: 'STOCK_SPLIT', quantity: -2, native_amount: 0 })])
  assert.deepEqual([lots(r), codes(r)], [untouched, ['split_without_position']])
})
