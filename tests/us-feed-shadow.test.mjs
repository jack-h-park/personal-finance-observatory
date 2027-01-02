import assert from 'node:assert/strict'
import test from 'node:test'
import { runUsFeedShadow } from '../scripts/us-feed/shadow.mjs'
import { connectorFixture } from './connector-fixture.mjs'

const trade = (id, date, units, amount) => ({
  id, type: 'BUY', trade_date: `${date}T00:00:00Z`, symbol: { symbol: 'AAA' }, units, price: 5, amount, description: '',
})
const filed = trade('a1', '2026-11-02', 2, -10)

function setup(t, { activities = [filed], quantity = '2', cash = '4321.5', accounts = [] } = {}) {
  const fixture = connectorFixture(t, { activities, positions: [{ ticker: 'AAA', quantity }], cash })
  const account = {
    connection: 'test', accountRef: fixture.accountRef, brokerage: 'Chase',
    fileAccounts: { transactions: 'Chase X', positions: 'Chase X' }, mode: 'shadow', cutover: null,
  }
  return {
    map: { ok: true, connections: { test: fixture.config }, accounts: [account, ...accounts], findings: [] },
    waiting: {},
    now: new Date('2026-11-13T18:00:00Z'),
    rename: (ticker) => ticker,
    fileRows: [{ brokerage: 'Chase', account: 'Chase X', date: '2026-11-02', type: 'BUY', ticker: 'AAA', quantity: 2, native_amount: -10 }],
    coverages: { Chase: [{ start: '2026-11-01', end: '2026-11-09' }] },
    exportLots: [{ brokerage: 'Chase', account: 'Chase X', ticker: 'AAA', acquired_date: '2026-11-02', quantity: 2, cost: 10 }],
    exportDates: { Chase: '2026-11-05' },
    cashAnchors: { Chase: { date: '2026-11-05', balance: 4321.5 } },
  }
}
const byName = (result) => Object.fromEntries(result.checks.map((c) => [c.name, c]))
const failing = (result) => result.checks.filter((c) => !c.ok).map((c) => c.name)

test('a matching account passes all four checks, each a warning', (t) => {
  const result = runUsFeedShadow(setup(t))
  assert.deepEqual(result.checks.map((c) => [c.name, c.ok, c.severity]), [
    ['us_feed_chase_collection', true, 'warning'],
    ['us_feed_chase_rows', true, 'warning'],
    ['us_feed_chase_positions', true, 'warning'],
    ['us_feed_chase_cash', true, 'warning'],
  ])
})

test('a trade only the feed has is named and moves the rolled quantity and cash', (t) => {
  const result = runUsFeedShadow(
    setup(t, { activities: [filed, trade('a2', '2026-11-06', 1, -321.25)], quantity: '3', cash: '4000.25' }),
  )
  assert.deepEqual(failing(result), ['us_feed_chase_rows'])
  assert.match(byName(result).us_feed_chase_rows.detail, /feed only: 2026-11-06 BUY AAA/)
})

test('no detail carries an amount or a quantity', (t) => {
  const result = runUsFeedShadow(setup(t, { activities: [filed, trade('a2', '2026-11-06', 7.125, -321.25)] }))
  const details = result.checks.map((c) => c.detail).join(' ')
  assert.doesNotMatch(details, /321|7\.125|4321/)
})

test('a run that cannot be read fails its collection only and leaves the others checked', (t) => {
  const missing = {
    connection: 'test', accountRef: 'snaptrade:test:absent', brokerage: 'Merrill',
    fileAccounts: { transactions: 'Merrill X', positions: 'Merrill X' }, mode: 'shadow', cutover: null,
  }
  const result = runUsFeedShadow(setup(t, { accounts: [missing] }))
  assert.deepEqual(failing(result), ['us_feed_merrill_collection'])
  assert.equal(result.checks.length, 5)
})

test('a stale run and a failed last collection are said under collection', (t) => {
  const input = setup(t)
  input.now = new Date('2026-11-16T18:00:00Z')
  assert.deepEqual(failing(runUsFeedShadow(input)), ['us_feed_chase_collection'])
})

test('no holdings export, or no transaction file, is said instead of a list of differences', (t) => {
  const noExport = { ...setup(t), exportDates: {}, exportLots: [] }
  assert.equal(byName(runUsFeedShadow(noExport)).us_feed_chase_positions.detail, 'no_export')
  const noFiles = { ...setup(t), fileRows: [], coverages: {} }
  const result = byName(runUsFeedShadow(noFiles))
  assert.deepEqual([result.us_feed_chase_positions.detail, result.us_feed_chase_rows.detail], ['no_files', 'no_files'])
})

test('a cutover no file reaches is named', (t) => {
  const input = setup(t)
  input.map.accounts[0].cutover = '2026-12-01'
  assert.match(byName(runUsFeedShadow(input)).us_feed_chase_rows.detail, /cutover_not_covered/)
})

test('an invalid map is one check, and an off account none', (t) => {
  const input = setup(t)
  const invalid = runUsFeedShadow({ ...input, map: { ok: false, errorCode: 'invalid_map' } })
  assert.deepEqual(invalid.checks.map((c) => [c.name, c.ok, c.detail]), [['us_feed_map', false, 'invalid_map']])
  input.map.accounts[0].mode = 'off'
  assert.deepEqual(runUsFeedShadow(input).checks, [])
})

test('a run older than the export or the anchor is said, not compared', (t) => {
  const input = setup(t)
  input.exportDates = { Chase: '2026-11-20' }
  input.cashAnchors = { Chase: { date: '2026-11-20', balance: 1 } }
  const result = byName(runUsFeedShadow(input))
  assert.deepEqual(
    [result.us_feed_chase_positions.detail, result.us_feed_chase_cash.detail],
    ['run_older_than_export', 'run_older_than_anchor'],
  )
})

test('file rows dated after the run are left out of the comparison', (t) => {
  const input = setup(t)
  input.fileRows.push({ brokerage: 'Chase', account: 'Chase X', date: '2026-11-18', type: 'BUY', ticker: 'AAA', quantity: 1, native_amount: -5 })
  input.coverages = { Chase: [{ start: '2026-11-01', end: '2026-11-19' }] }
  assert.deepEqual(failing(runUsFeedShadow(input)), [])
})

test('an as-of transaction file covers the days its rows reach', (t) => {
  const input = setup(t, { activities: [filed, trade('a2', '2026-11-06', 1, -5)], quantity: '3', cash: '4316.5' })
  input.coverages = { Chase: [{ start: '2026-11-09', end: '2026-11-09', file: 'asof.csv' }] }
  input.fileRows[0].source = 'asof.csv'
  assert.match(byName(runUsFeedShadow(input)).us_feed_chase_rows.detail, /feed only: 2026-11-06 BUY AAA/)
})

test('a type that is the broker\'s free text is not printed', (t) => {
  const input = setup(t)
  input.fileRows.push({ brokerage: 'Chase', account: 'Chase X', date: '2026-11-04', type: 'JOURNALED 12.34 SHARES VS Z00-000000-1', ticker: 'AAA', quantity: 1, native_amount: 0 })
  const detail = byName(runUsFeedShadow(input)).us_feed_chase_rows.detail
  assert.match(detail, /2026-11-04 UNMAPPED AAA/)
  assert.doesNotMatch(detail, /12\.34|Z00/)
})

test('a positions label the export does not have is named instead of every holding', (t) => {
  const input = setup(t)
  input.map.accounts[0].fileAccounts.positions = 'Chase typo'
  assert.equal(byName(runUsFeedShadow(input)).us_feed_chase_positions.detail, 'export_account_not_found')
})

test('an export with no securities beside a provider that has some is its own answer', (t) => {
  const input = { ...setup(t), exportLots: [], fileRows: [{ brokerage: 'Chase', account: 'Chase X', date: '2026-11-02', type: 'BUY', ticker: 'AAA', quantity: 2, native_amount: -10 }] }
  assert.equal(byName(runUsFeedShadow(input)).us_feed_chase_positions.detail, 'export_has_no_securities')
})
