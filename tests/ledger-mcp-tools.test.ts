import assert from 'node:assert/strict'
import test from 'node:test'
import { EMPTY_SPENDING_BUDGET } from '../lib/domain/spending-budget'
import { institutionName } from '../lib/ledger-mcp/institutions'
import { callTool, TOOLS } from '../lib/ledger-mcp/tools'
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

test('the budget is answered per currency, as the budget page counts it', () => {
  const a = ask('budget_status', { month: 'this_month', language: 'en' })
  has(a.answer, '$100.00', '$15.00', '$85.00', '₩100,000', '₩40,000', '₩60,000')
})

test('no limit reads as unset, an unreadable file as unreadable', () => {
  const none = fixture({ budget: { budget: EMPTY_SPENDING_BUDGET, error: null } })
  assert.match(ask('budget_status', { month: 'this_month', language: 'en' }, none).answer, /no limit/i)
  const broken = ask('budget_status', { month: 'this_month', language: 'en' }, fixture({ budget: { budget: EMPTY_SPENDING_BUDGET, error: 'invalid' } }))
  assert.equal(broken.status, 'not_available')
  assert.doesNotMatch(broken.answer, /no limit/i)
})

test('a budget month without data or outside the offered months is not available', () => {
  assert.equal(ask('budget_status', { month: '2025-01', language: 'en' }).status, 'not_available')
  const early = ask('budget_status', { month: '2026-01', language: 'en' })
  assert.equal(early.status, 'not_available')
  assert.doesNotMatch(early.answer, /\$100\.00/)
})

test('ledger status names institutions, never account labels', () => {
  const a = ask('ledger_status', { language: 'en' })
  has(a.answer, 'Chase', 'Samsung Card', '2026-03-28', '2026-03-31', 'https://finance.jackpark.me/data-ops#spending-batches')
  assert.doesNotMatch(a.answer, /Invented|0000|가상/)
  assert.equal(institutionName('My hidden nickname', 'ko'), '기타 계정')
  assert.match(ask('ledger_status', { language: 'en' }, fixture({ waiting: 2 })).answer, /2 .*waiting/i)
  assert.match(ask('ledger_status', { language: 'en' }, fixture({ waiting: null })).answer, /approval list cannot be read/i)
})

test('cannot_answer is fixed and gives the page', () => {
  const a = ask('cannot_answer', { asked: 'SECRET balance', language: 'ko' })
  assert.equal(a.status, 'not_available')
  has(a.answer, 'https://finance.jackpark.me/spending')
  assert.doesNotMatch(a.answer, /SECRET/)
})

test('five tools, and the unanswerable one says what goes to it', () => {
  assert.deepEqual(TOOLS.map(tool => tool.name), ['spending_summary', 'spending_find', 'budget_status', 'ledger_status', 'cannot_answer'])
  assert.match(TOOLS[4].description, /card.*balance.*income.*tax.*forecast/i)
})
