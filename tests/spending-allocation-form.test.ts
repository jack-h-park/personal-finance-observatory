import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test, { type TestContext } from 'node:test'
import { initOwnerStore, readAllocations, readRevision } from '../lib/adapters/spending-owner-store'
import type { SpendingViewRow } from '../lib/domain/spending-view'
import { decodeDraft, encodeDraft, parseAllocationForm } from '../lib/spending/allocation-form'
import { submitAllocation, submitAllocationUndo } from '../lib/spending/allocation-write'

const form = (fields: Record<string, string>) => (name: string) => fields[name] ?? null

test('one category with no amount takes the whole purchase', () => {
  const result = parseAllocationForm(form({ id: 'a', revision: '0', 'category-0': 'groceries' }), -5412, 'USD')
  assert.deepEqual(result, { form: { transactionId: 'a', revision: 0, parts: [{ category: 'groceries', amountMinor: -5412 }] } })
})

test('parts that miss the total report the difference', () => {
  const fields = { id: 'a', revision: '0', 'category-0': 'groceries', 'amount-0': '18.40', 'category-1': 'household', 'amount-1': '21.72' }
  assert.deepEqual(parseAllocationForm(form(fields), -5412, 'USD'), { error: 'sum', differenceMinor: -1400 })
})

test('typed amounts take the sign of the transaction, in cents or whole won', () => {
  const refund = parseAllocationForm(form({ id: 'a', revision: '2', 'category-0': 'travel', 'amount-0': '$1,234.5', 'label-0': ' hotel ' }), 123450, 'USD')
  assert.deepEqual(refund, { form: { transactionId: 'a', revision: 2, parts: [{ category: 'travel', amountMinor: 123450, label: 'hotel' }] } })
  const won = parseAllocationForm(form({ id: 'a', revision: '0', 'category-0': 'food', 'amount-0': '₩12,000', 'category-3': 'excluded', 'amount-3': '500' }), -12500, 'KRW')
  assert.deepEqual('form' in won && won.form.parts, [{ category: 'food', amountMinor: -12000 }, { category: 'excluded', amountMinor: -500 }])
})

test('a wrong entry is named, and a row with no category is ignored', () => {
  const parse = (fields: Record<string, string>, currency: 'USD' | 'KRW' = 'USD') =>
    parseAllocationForm(form({ id: 'a', revision: '0', ...fields }), -5412, currency)
  for (const amount of ['twelve', '-5412', '5.412', '12.5.0']) {
    assert.deepEqual(parse({ 'category-0': 'food', 'amount-0': amount }), { error: 'not_a_number' }, amount)
  }
  assert.deepEqual(parse({ 'category-0': 'food', 'amount-0': '54.12' }, 'KRW'), { error: 'not_a_number' })
  assert.deepEqual(parse({}), { error: 'empty' })
  assert.deepEqual(parse({ 'amount-0': '54.12' }), { error: 'empty' })
  assert.deepEqual(parse({ 'category-0': 'food', 'category-1': 'travel', 'amount-1': '54.12' }), { error: 'zero_part' })
  assert.deepEqual(parse({ 'category-0': 'pets' }), { error: 'unknown_category' })
})

const row = (over: Partial<SpendingViewRow> = {}): SpendingViewRow => ({
  id: 'a', accountId: 'x', postedDate: '2027-01-02', activityDate: '2027-01-02', currency: 'USD', amountMinor: -5412,
  kind: 'purchase', description: 'EXAMPLE STORE', ...over,
})

function store(t: TestContext) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'spending-write-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const file = path.join(dir, 'spending-owner.sqlite')
  initOwnerStore(file)
  return file
}
const back = (query: string) => `/spending/transactions?month=2027-01&transaction=a&${query}#spending-allocation`

test('a submission is checked against the loaded row and saved under who made it', (t) => {
  const file = store(t)
  const fields = { id: 'a', revision: '0', 'category-0': 'groceries', amount: '1', ledgerAmountMinor: '-1' }
  assert.equal(submitAllocation({ rows: [row()], store: file, get: form(fields), actor: 'spouse' }), back('saved=1'))
  assert.deepEqual(readAllocations(file), [{ transactionId: 'a', ledgerAmountMinor: -5412, actor: 'spouse', parts: [{ category: 'groceries', amountMinor: -5412 }] }])
})

test('a partly or wholly excluded purchase is edited against the ledger amount', (t) => {
  const file = store(t)
  const partly = row({ amountMinor: -4000, ledgerAmountMinor: -5412 })
  assert.equal(submitAllocation({ rows: [partly], store: file, get: form({ id: 'a', revision: '0', 'category-0': 'food' }), actor: 'owner' }), back('saved=1'))
  assert.equal(readAllocations(file)[0].ledgerAmountMinor, -5412)
  const whole = row({ kind: 'other', excluded: true })
  assert.equal(submitAllocation({ rows: [whole], store: file, get: form({ id: 'a', revision: '1', 'category-0': 'food' }), actor: 'owner' }), back('saved=1'))
})

test('a refused submission says why and writes nothing', (t) => {
  const file = store(t)
  // `null` is a host with no store at all.
  const submit = (fields: Record<string, string>, rows = [row()], target: string | null = file) =>
    submitAllocation({ rows, store: target ?? undefined, get: form({ id: 'a', revision: '0', 'category-0': 'food', ...fields }), actor: 'owner' })
  assert.equal(submit({ 'amount-0': '40' }), back('error=sum&difference=-1412'))
  assert.equal(submit({ revision: '3' }), back('error=stale'))
  assert.equal(submit({}, [row()], null), back('error=not_enabled'))
  assert.equal(submit({}, [row()], `${file}.missing`), back('error=not_enabled'))
  assert.equal(submit({}, [row({ kind: 'card_payment', amountMinor: 5412 })]), back('error=not_spending'))
  assert.equal(submit({ id: 'gone' }), '/spending/transactions?error=not_found')
  assert.deepEqual(readAllocations(file), [])
})

test('a typing mistake does not let the next save replace a change made meanwhile', (t) => {
  const file = store(t)
  const send = (fields: Record<string, string>, actor: 'owner' | 'spouse') =>
    submitAllocation({ rows: [row()], store: file, get: form({ id: 'a', ...fields }), actor })
  send({ revision: '0', 'category-0': 'kids' }, 'spouse')
  // The first person still holds the page from before that save, and also mistypes an amount.
  assert.equal(send({ revision: '0', 'category-0': 'groceries', 'amount-0': '54.11' }, 'owner'), back('error=stale'))
  assert.equal(send({ revision: '0', 'category-0': 'groceries', 'amount-0': 'x' }, 'owner'), back('error=stale'))
  assert.equal(readAllocations(file)[0].parts[0].category, 'kids')
})

test('a store that cannot be written is reported, not thrown', (t) => {
  const file = store(t)
  fs.writeFileSync(file, 'x')
  const logged = t.mock.method(console, 'error', () => {})
  assert.equal(submitAllocation({ rows: [row()], store: file, get: form({ id: 'a', revision: '0', 'category-0': 'food' }), actor: 'owner' }), back('error=write_failed'))
  assert.equal(logged.mock.callCount(), 1)
})

test('undo goes back one change, from the revision the page showed', (t) => {
  const file = store(t)
  submitAllocation({ rows: [row()], store: file, get: form({ id: 'a', revision: '0', 'category-0': 'food' }), actor: 'owner' })
  const undo = (revision: string) => submitAllocationUndo({ rows: [row()], store: file, get: form({ id: 'a', revision }), actor: 'spouse' })
  assert.equal(undo('0'), back('error=stale'))
  assert.equal(undo('1'), back('saved=1'))
  assert.deepEqual(readAllocations(file), [])
  assert.equal(readRevision(file, 'a'), 2)
})

test('what was typed survives a refused save, for the same purchase only', () => {
  const typed = { 'category-0': 'groceries', 'amount-0': '5.00', 'label-1': 'half a thought', 'category-4': 'household' }
  const raw = encodeDraft('a', 3, form(typed))
  assert.equal(decodeDraft(raw, 'a')?.revision, 3)
  assert.deepEqual(decodeDraft(raw, 'a')?.lines, [
    { category: 'groceries', amount: '5.00', label: '' },
    { category: '', amount: '', label: 'half a thought' },
    // Blank lines in between stay, so each value comes back on the line it was typed on.
    { category: '', amount: '', label: '' },
    { category: '', amount: '', label: '' },
    { category: 'household', amount: '', label: '' },
  ])
  assert.equal(decodeDraft(raw, 'b'), undefined)
  for (const bad of [undefined, '', 'x', '{"id":"a"}', '{"id":"a","lines":[]}', '{"id":"a","revision":0,"lines":[{"category":1}]}']) assert.equal(decodeDraft(bad, 'a'), undefined, String(bad))
})
