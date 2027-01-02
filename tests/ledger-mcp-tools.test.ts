import assert from 'node:assert/strict'
import test from 'node:test'
import { callTool } from '../lib/ledger-mcp/tools'
import { fixture } from './ledger-mcp-fixture'

const ask = (name: string, args: object, d = fixture()) => callTool(name, args, d)
const has = (text: string, ...parts: string[]) => parts.forEach(p => assert.ok(text.includes(p), `${p} missing in: ${text}`))

test('a month summary gives won, paid currencies, the comparison, tax and reach', () => {
  const a = ask('spending_summary', { period: 'this_month', language: 'ko' })
  assert.equal(a.status, 'ok')
  has(a.answer, '₩55,000', '$15.00', '₩40,000', '₩50,000', '₩5,000', '2026-03-01', '2026-03-28')
})

test('a period the data has not reached is not available, never zero', () => {
  const d = fixture()
  d.snapshot.coverage = d.snapshot.coverage.map(c => ({ ...c, last: '2026-03-28' }))
  d.received = new Map([...d.received!].map(([id, r]) => [id, { ...r!, through: '2026-03-28' }]))
  const a = ask('spending_summary', { period: 'today', language: 'en' }, d)
  assert.equal(a.status, 'not_available')
  assert.doesNotMatch(a.answer, /₩0|\$0/)
  assert.equal(ask('spending_summary', { period: '2025-12', language: 'en' }).status, 'not_available')
  assert.equal(ask('spending_summary', { period: '2026-05', language: 'en' }).status, 'not_available')
})

test('a comparison with no data before it says so instead of zero', () => {
  const a = ask('spending_summary', { period: '2026-02', language: 'en' })
  assert.match(a.answer, /nothing to compare/i)
  assert.doesNotMatch(a.answer, /₩0\b/)
})

test('a finer category says what stays on its parent', () => {
  const a = ask('spending_find', { period: 'this_month', subject: 'groceries', language: 'en' })
  has(a.answer, '₩20,000')
  assert.match(a.answer, /labelled only .*Food.*not included/i)
})

test('a merchant is echoed in the owner word and never in the bank text', () => {
  const a = ask('spending_find', { period: 'this_month', subject: 'corner', language: 'en' })
  has(a.answer, '"corner"', '₩20,000')
  assert.doesNotMatch(a.answer, /CORNER MARKET/)
  assert.match(a.answer, /before refunds/i)
})

test('no match and a word too short or long are not available', () => {
  for (const subject of ['nowhere', 'a', ' ', 'x'.repeat(61)]) {
    assert.equal(ask('spending_find', { period: 'this_month', subject, language: 'ko' }).status, 'not_available', subject)
  }
})

test('no reply lists a merchant or an account', () => {
  for (const language of ['ko', 'en']) {
    const a = ask('spending_summary', { period: 'this_month', language })
    assert.doesNotMatch(a.answer, /CORNER|SUBWAY|동네식당|0000|가상|Invented/)
  }
})

test('held rows and rows without a rate are stated', () => {
  const d = fixture({ rates: new Map() })
  d.snapshot.holds = [{ accountId: 'card', source: 'simplefin', row: 1, date: null, currency: null, amountMinor: null, reason: 'x' }]
  const a = ask('spending_summary', { period: 'this_month', language: 'en' }, d)
  assert.match(a.answer, /2 .*without an exchange rate/i)
  assert.match(a.answer, /1 .*held/i)
})

test('bad arguments throw', () => {
  for (const args of [{}, { period: 'this_month' }, { period: 'soon', language: 'ko' }, { period: 'today', language: 'fr' }, { period: 'today', language: 'ko', extra: 1 }]) {
    assert.throws(() => ask('spending_summary', args), /invalid_arguments/)
  }
  assert.throws(() => ask('spending_delete', {}), /unknown_tool/)
})
