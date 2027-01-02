import assert from 'node:assert/strict'
import test from 'node:test'
import type { SpendingViewRow } from '../lib/domain/spending-view'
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
  for (const subject of ['nowhere', 'a', 'x'.repeat(61)]) {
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
  for (const args of [{}, { period: 'this_month' }, { period: 'today', language: 'fr' }, { period: 'today', language: 'ko', extra: 1 }]) {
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
  assert.match(ask('ledger_status', { language: 'en' }, fixture({ waiting: { count: 2, partial: false } })).answer, /2 .*waiting/i)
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

// Review findings: what a sentence leaves out is a wrong answer too.
const en = (name: string, args: object, d = fixture()) => ask(name, { ...args, language: 'en' }, d)
const add = (d: ReturnType<typeof fixture>, row: Partial<SpendingViewRow>) => {
  d.snapshot.rows.push({ id: 'x' + d.snapshot.rows.length, accountId: 'korea', postedDate: '2026-03-20', activityDate: '2026-03-20',
    currency: 'KRW', amountMinor: -10000, kind: 'purchase', description: 'EXTRA', ...row })
  return d
}
/** The won account stops at the end of February; the dollar card reaches March. */
const wonLags = () => {
  const d = fixture()
  d.snapshot.coverage = d.snapshot.coverage.map(c => c.accountId === 'korea' ? { ...c, last: '2026-02-28' } : c)
  d.snapshot.rows = d.snapshot.rows.filter(r => !(r.currency === 'KRW' && r.activityDate > '2026-02-28'))
  d.received = new Map([...d.received!, ['korea', { through: '2026-02-28', basis: 'file' as const, failedAt: null }]])
  return d
}

test('a currency that has not reached the period is never zero spent or a full budget left', () => {
  const budget = en('budget_status', { month: 'this_month' }, wonLags()).answer
  assert.match(budget, /KRW: no data has arrived/)
  assert.doesNotMatch(budget, /₩0\b|left ₩100,000/)
  assert.match(en('spending_summary', { period: 'this_month' }, wonLags()).answer, /No KRW data has arrived/)
  assert.match(en('spending_find', { period: 'this_month', subject: 'groceries' }, wonLags()).answer, /No KRW data has arrived/)
})

test('an account that starts later is stated for the range and the compared range', () => {
  const d = fixture()
  d.snapshot.coverage = d.snapshot.coverage.map(c => c.accountId === 'card' ? { ...c, first: '2026-03-01' } : c)
  assert.match(en('spending_summary', { period: '2026-02' }, d).answer, /Some accounts only have data from 2026-03-01/)
  assert.match(en('spending_summary', { period: 'this_month' }, d).answer, /compared period.*2026-03-01/i)
})

test('a category answer states uncategorized purchases', () => {
  const d = add(fixture(), {})
  assert.match(en('spending_find', { period: 'this_month', subject: 'food' }, d).answer, /Uncategorized purchases: 1, ₩10,000/)
  assert.match(en('spending_find', { period: 'this_month', subject: 'travel' }, d).answer, /Uncategorized purchases: 1/)
})

test('a closed account does not date its institution', () => {
  const d = fixture()
  d.accountNames = new Map([...d.accountNames, ['old', 'Chase closed']])
  d.snapshot.coverage.push({ accountId: 'old', currency: 'USD', first: '2023-01-01', last: '2023-05-01', count: 1 })
  assert.match(en('ledger_status', {}, d).answer, /Chase: through 2026-03-28, current/)
})

test('a name only on a refund, tax or excluded row is not called absent', () => {
  const tax = en('spending_find', { period: 'this_month', subject: 'city tax' }).answer
  assert.match(tax, /No purchase or fee/)
  assert.match(tax, /refund, tax or excluded/)
  assert.match(en('spending_find', { period: 'this_month', subject: 'nowhere' }).answer, /No purchase or fee/)
})

test('card digits are never summed or repeated', () => {
  for (const subject of ['42', '1234', 'card 1234', '가']) {
    const a = en('spending_find', { period: 'this_month', subject: subject.normalize('NFD') })
    assert.equal(a.status, 'not_available', subject)
    assert.doesNotMatch(a.answer, /1234|\b42\b|₩/, subject)
  }
})

test('the compared period states its own gaps', () => {
  const noRate = fixture({ rates: new Map([['2026-03-06', { date: '2026-03-06', rate: 1000, source: 't' }], ['2026-03-12', { date: '2026-03-12', rate: 1000, source: 't' }]]) })
  noRate.snapshot.rows = noRate.snapshot.rows.filter(r => r.id !== 'r5')
  const a = en('spending_summary', { period: 'this_month' }, noRate).answer
  assert.doesNotMatch(a, /nothing to compare/i)
  assert.match(a, /compared period: 1 without an exchange rate/i)
  const held = fixture()
  held.snapshot.holds = [{ accountId: 'card', source: 'simplefin', row: 1, date: '2026-02-03', currency: 'USD', amountMinor: -1, reason: 'x' }]
  assert.match(en('spending_summary', { period: 'this_month' }, held).answer, /compared period: 1 held/i)
})

test('tax alone is not spending, and dollar tax without a rate is still tax', () => {
  const a = en('spending_summary', { period: '2026-03-15' }).answer
  assert.match(a, /No spending is recorded/)
  assert.match(a, /Tax, outside spending: ₩5,000/)
  const d = add(fixture({ rates: new Map() }), { accountId: 'card', currency: 'USD', kind: 'tax', amountMinor: -700 })
  assert.match(en('spending_summary', { period: 'this_month' }, d).answer, /Tax, outside spending: \$7\.00, ₩5,000/)
})

test('period words an 8B model writes are understood or refused in words', () => {
  for (const period of ['this month', 'This_Month', ' this-month ', '2026-3']) {
    assert.match(en('spending_summary', { period }).answer, /₩55,000/, period)
  }
  assert.equal(ask('spending_summary', { period: 'this_month', language: 'EN' }).status, 'ok')
  for (const period of ['this_year', 'last_7_days', 'soon', '2026-13']) {
    const a = en('spending_summary', { period })
    assert.equal(a.status, 'not_available', period)
    assert.match(a.answer, /last month/, period)
    assert.doesNotMatch(a.answer, /not happened/, period)
  }
  assert.match(TOOLS[4].description, /year.*several months/i)
})

test('a feed category the summary names can be looked up', () => {
  const d = add(fixture(), { category: 'Business Services', categorySource: 'issuer' })
  const a = en('spending_find', { period: 'this_month', subject: 'business services' }, d)
  assert.equal(a.status, 'ok')
  assert.match(a.answer, /"Business Services".*₩10,000/)
})

test('batches waiting are stated, with unread sources apart', () => {
  assert.match(en('ledger_status', {}, fixture({ waiting: { count: 2, partial: true } })).answer, /2 .*waiting.*could not be read/i)
})

// Found in the rehearsal with the local model.
test('a compared period with data and no spending is not called missing data', () => {
  const d = fixture()
  d.snapshot.rows = d.snapshot.rows.filter(r => r.id !== 'r5' && r.id !== 'r6')
  const a = en('spending_summary', { period: 'this_month' }, d).answer
  assert.match(a, /No spending is recorded in 2026-02-01~2026-02-28, the period compared/)
  assert.doesNotMatch(a, /nothing to compare/i)
})

test('a day given without a year is the latest one that has happened', () => {
  assert.match(en('spending_summary', { period: '03-31' }).answer, /2026-03-31/)
  assert.match(en('spending_summary', { period: '3-31' }).answer, /2026-03-31/)
  assert.match(en('spending_summary', { period: '12-29' }).answer, /2025-12-29/)
  assert.match(JSON.stringify(TOOLS[0].inputSchema), /MM-DD/)
})

test('a look-up with no name is the period summary', () => {
  assert.equal(en('spending_find', { period: 'this_month', subject: ' ' }).answer, en('spending_summary', { period: 'this_month' }).answer)
})
