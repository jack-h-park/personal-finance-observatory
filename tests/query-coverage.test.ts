import assert from 'node:assert/strict'
import test from 'node:test'
import { cryptoStatementCoverageEnd, cryptoStatementPeriods, strictIsoDate } from '../lib/domain/assets/query-coverage'

const selection = { venue: 'Robinhood Crypto', account: 'Example', category: 'robinhood_crypto_statement', today: '2026-11-13' }
const doc = (start: string, end: string, extra = {}) => ({ ...selection, rowCount: 0, metrics: { periodStart: start, periodEnd: end }, ...extra })
const bithumbDoc = (start: string, end: string, filename: string, scope = { scopeAssets: '전체', scopeTypes: '매수/매도/입금/출금' }) =>
  ({ venue: 'Bithumb', account: 'Bithumb main', category: 'bithumb_statement', filename, rowCount: 0, metrics: { periodStart: start, periodEnd: end, ...scope } })
const through = (documents: unknown[]) => cryptoStatementCoverageEnd({ documents }, selection)

test('quiet monthly crypto statements establish coverage independently of transactions', () => {
  assert.equal(through([doc('2026-09-01', '2026-09-30'), doc('2026-10-01', '2026-10-31')]), '2026-10-31')
})

test('overlapping and duplicate periods are accepted in any order', () => {
  assert.equal(through([doc('2026-10-01', '2026-10-31'), doc('2026-09-01', '2026-10-05'), doc('2026-10-01', '2026-10-31')]), '2026-10-31')
})

test('gaps, reversed dates, future periods and invalid dates cannot confirm coverage', () => {
  assert.equal(through([doc('2026-08-01', '2026-08-31'), doc('2026-10-01', '2026-10-31')]), null)
  for (const [start, end] of [['2026-10-31', '2026-10-01'], ['2026-11-01', '2026-11-30'], ['2026-02-01', '2026-02-30'], ['2026-01-01', '2026-1-31']]) {
    assert.equal(through([doc(start, end)]), null)
  }
  assert.equal(through([doc('2026-10-01', '2026-10-31'), doc('', '')]), null)
})

test('only the selected venue, account and document category count', () => {
  const unrelated = [doc('', '', { account: 'Another' }), doc('', '', { venue: 'Another' }), doc('', '', { category: 'ledger' })]
  assert.equal(through(unrelated), null)
  assert.equal(through([...unrelated, doc('2026-10-01', '2026-10-31')]), '2026-10-31')
  for (const value of [null, {}, { documents: {} }]) assert.equal(cryptoStatementCoverageEnd(value, selection), null)
})

test('Bithumb requires full asset and transaction scope in every selected statement', () => {
  const filter = { venue: 'Bithumb', account: 'Example', category: 'bithumb_statement', today: selection.today }
  const base = { ...filter, rowCount: 0, metrics: { periodStart: '2026-10-01', periodEnd: '2026-10-31', scopeAssets: '전체', scopeTypes: '매수/매도/입금/출금' } }
  assert.equal(cryptoStatementCoverageEnd({ documents: [base] }, filter), '2026-10-31')
  for (const change of [{ scopeAssets: 'BTC' }, { scopeTypes: '매수/매도' }, { scopeAssets: undefined }]) {
    assert.equal(cryptoStatementCoverageEnd({ documents: [base, { ...base, metrics: { ...base.metrics, ...change } }] }, filter), null)
  }
  assert.equal(cryptoStatementCoverageEnd({ documents: [doc('2026-10-01', '2026-10-31')] }, { ...selection, category: 'ledger' }), null)
})

test('strict ISO dates reject normalized invalid days, timestamps and invalid today', () => {
  assert.equal(strictIsoDate('2024-02-29'), '2024-02-29')
  for (const value of ['2026-02-29', '2026-04-31', '2026-01-01T00:00:00Z', '', null, 20260101]) assert.equal(strictIsoDate(value), null)
  assert.equal(cryptoStatementCoverageEnd({ documents: [doc('2026-10-01', '2026-10-31')] }, { ...selection, today: 'invalid' }), null)
})

test('cryptoStatementPeriods accepts documents one at a time and keeps gaps', () => {
  const filter = { venue: 'Bithumb', account: 'Bithumb main', category: 'bithumb_statement', today: '2025-07-01' }
  const documents = [
    bithumbDoc('2025-01-01', '2025-03-31', 'bithumb-a.pdf'),
    bithumbDoc('2025-04-01', '2025-04-30', 'bithumb-b.pdf', { scopeAssets: 'BTC', scopeTypes: '매수/매도/입금/출금' }),
    bithumbDoc('2025-06-01', '2025-06-30', 'bithumb-c.pdf'),
    doc('2025-01-01', '2025-01-31', { filename: 'robinhood.pdf' }),
  ]
  assert.deepEqual(cryptoStatementPeriods({ documents }, filter), [
    { start: '2025-01-01', end: '2025-03-31', source: 'bithumb-a.pdf' },
    { start: '2025-06-01', end: '2025-06-30', source: 'bithumb-c.pdf' },
  ])
  assert.equal(cryptoStatementCoverageEnd({ documents }, filter), null)
  assert.deepEqual(cryptoStatementPeriods({ documents: [...documents, bithumbDoc('2025-07-01', '2025-07-31', 'bithumb-d.pdf')] }, filter), [
    { start: '2025-01-01', end: '2025-03-31', source: 'bithumb-a.pdf' },
    { start: '2025-06-01', end: '2025-06-30', source: 'bithumb-c.pdf' },
  ])
  assert.deepEqual(cryptoStatementPeriods({ documents }, { ...filter, category: 'other' }), [])
  assert.deepEqual(cryptoStatementPeriods({ documents }, { ...filter, today: 'nope' }), [])
})
