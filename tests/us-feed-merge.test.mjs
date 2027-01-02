import assert from 'node:assert/strict'
import test from 'node:test'
import { collapseReinvestPairs, compareFeedToFiles, mergeFeedWithFiles } from '../scripts/us-feed/merge.mjs'

const row = (date, fields = {}) => ({
  account: 'Test', date, type: 'BUY', ticker: 'AAA', quantity: 1, native_amount: -10, ...fields,
})
const cutover = '2026-03-31'
const merge = (feed, file, coverages = [{ start: '2026-01-01', end: cutover }]) =>
  mergeFeedWithFiles({ feedRows: feed, fileRows: file, cutover, coverages })
const dates = (r) => r.added.map((x) => x.date)

test('rows after the cutover are added, rows before the window never', () => {
  assert.deepEqual(dates(merge([row('2026-04-10'), row('2026-03-01')], [])), ['2026-04-10'])
})

test('a window row the file holds is dropped, one it lacks is added', () => {
  const feed = [row('2026-03-30'), row('2026-03-31', { ticker: 'BBB' })]
  assert.deepEqual(dates(merge(feed, [row('2026-03-30')])), ['2026-03-31'])
})

test('two identical fills survive when the file holds one', () => {
  assert.deepEqual(dates(merge([row('2026-03-31'), row('2026-03-31')], [row('2026-03-31')])), ['2026-03-31'])
})

test('a settlement-dated file row up to four days later matches', () => {
  const coverages = [{ start: '2026-01-01', end: '2026-04-02' }]
  assert.deepEqual(dates(merge([row('2026-03-31')], [row('2026-04-02')], coverages)), [])
})

test('a file row is consumed by one feed row only', () => {
  const coverages = [{ start: '2026-01-01', end: '2026-04-02' }]
  const feed = [row('2026-03-30'), row('2026-03-31')]
  assert.deepEqual(dates(merge(feed, [row('2026-04-01')], coverages)), ['2026-03-31'])
})

test('a later fallback file owns its days and leaves gaps to the feed', () => {
  const coverages = [{ start: '2026-01-01', end: cutover }, { start: '2026-05-01', end: '2026-05-31' }]
  const feed = [row('2026-04-15'), row('2026-05-10'), row('2026-05-30', { ticker: 'BBB' })]
  assert.deepEqual(dates(merge(feed, [], coverages)), ['2026-04-15', '2026-05-30'])
})

test('same day and size but another amount is named, not added', () => {
  const r = merge([row('2026-03-31', { native_amount: -10.02 })], [row('2026-03-31')])
  assert.deepEqual([r.added.length, r.findings.map((f) => f.code)], [0, ['amount_mismatch']])
})

test('an exact match is taken before an amount mismatch is judged', () => {
  const feed = [row('2026-03-31', { native_amount: -10.02 }), row('2026-03-31')]
  const r = merge(feed, [row('2026-03-31')])
  assert.deepEqual([r.added.map((x) => x.native_amount), r.findings.length], [[-10.02], 0])
})

test('a file reinvestment pair collapses to one row', () => {
  const pair = [
    row('2026-03-31', { type: 'REINVEST', quantity: 1, native_amount: 0 }),
    row('2026-03-31', { type: 'REINVEST', quantity: null, native_amount: -10 }),
  ]
  assert.deepEqual(collapseReinvestPairs(pair).map((r) => [r.quantity, r.native_amount]), [[1, -10]])
  assert.deepEqual(dates(merge([row('2026-03-31', { type: 'REINVEST' })], pair)), [])
})

test('two reinvestments that each carry quantity and amount are not merged', () => {
  const two = [row('2026-03-31', { type: 'REINVEST' }), row('2026-03-31', { type: 'REINVEST' })]
  assert.equal(collapseReinvestPairs(two).length, 2)
})

test('the full comparison reports both sides', () => {
  const r = compareFeedToFiles({
    feedRows: [row('2026-01-05'), row('2026-02-01', { ticker: 'BBB' })],
    fileRows: [row('2026-01-05'), row('2026-02-02', { ticker: 'CCC' })],
  })
  assert.deepEqual([r.feedOnly.map((x) => x.ticker), r.fileOnly.map((x) => x.ticker)], [['BBB'], ['CCC']])
})

const april = [{ start: '2026-01-01', end: cutover }, { start: '2026-04-01', end: '2026-04-30' }]

test('a fill the file missed is not absorbed by a file-owned fill the next day', () => {
  const later = row('2026-04-01', { native_amount: -12 })
  const r = merge([row('2026-03-31', { native_amount: -11 }), later], [later], april)
  assert.deepEqual([dates(r), r.findings], [['2026-03-31'], []])
})

test('of two equal deposits the one the file lacks is added', () => {
  const deposit = (date) => row(date, { type: 'TRANSFER_IN', ticker: '', quantity: null, native_amount: 100 })
  assert.deepEqual(dates(merge([deposit('2026-03-31'), deposit('2026-04-01')], [deposit('2026-04-01')], april)), ['2026-03-31'])
})

test('a trade just before a fallback file, dated inside it by settlement, is not added twice', () => {
  const coverages = [{ start: '2026-01-01', end: cutover }, { start: '2026-05-01', end: '2026-05-31' }]
  assert.deepEqual(dates(merge([row('2026-04-30')], [row('2026-05-01')], coverages)), [])
  assert.deepEqual(dates(merge([row('2026-04-30')], [], coverages)), ['2026-04-30'])
})

test('two reinvestments of one ticker on one day stay two rows', () => {
  const half = (quantity, native_amount) => row('2026-03-31', { type: 'REINVEST', quantity, native_amount })
  const halves = [half(0.5, 0), half(0.2, 0), half(null, -4), half(null, -10)]
  assert.deepEqual(
    collapseReinvestPairs(halves).map((r) => [r.quantity, r.native_amount]).sort(),
    [[0.2, -4], [0.5, -10]],
  )
})
