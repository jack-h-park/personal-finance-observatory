import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test, { type TestContext } from 'node:test'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { SpendingAllocationForm, SpendingOrphanedEdits } from '../components/SpendingAllocationForm'
import { ViewerAccess } from '../components/ViewerAccess'
import { EntryLine } from '../components/layout'
import { initOwnerStore, saveAllocation } from '../lib/adapters/spending-owner-store'
import type { AllocationPart } from '../lib/domain/spending-allocation'
import type { SpendingViewRow } from '../lib/domain/spending-view'
import type { Viewer } from '../lib/viewer-role'

// tsx compiles JSX with the classic runtime, which reads a global React.
Object.assign(globalThis, { React })

const row = (over: Partial<SpendingViewRow> = {}): SpendingViewRow => ({
  id: 'a', accountId: 'x', postedDate: '2027-01-02', activityDate: '2027-01-02', currency: 'USD', amountMinor: -5412,
  kind: 'purchase', description: 'EXAMPLE STORE', ...over,
})
const split: AllocationPart[] = [
  { category: 'groceries', amountMinor: -3412, label: 'fruit' }, { category: 'excluded', amountMinor: -2000 },
]

function store(t: TestContext, parts?: AllocationPart[]) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'spending-panel-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const file = path.join(dir, 'spending-owner.sqlite')
  initOwnerStore(file)
  if (parts) saveAllocation(file, { transactionId: 'a', ledgerAmountMinor: -5412, actor: 'spouse', parts, expectedRevision: 0 })
  return file
}

type Props = Parameters<typeof SpendingAllocationForm>[0]
const render = (props: Partial<Props> & { store: string | undefined }, viewer: Viewer = 'owner') => renderToStaticMarkup(
  React.createElement(ViewerAccess, {
    viewer,
    children: React.createElement(SpendingAllocationForm, { row: row(), language: 'en', actor: 'owner', feedback: {}, ...props }),
  }),
)
const value = (html: string, name: string) => new RegExp(`name="${name}"[^>]*value="([^"]*)"|value="([^"]*)"[^>]*name="${name}"`).exec(html)?.slice(1).find((found) => found !== undefined)

test('a split purchase shows every stored part, excluded ones too, with undo and its history', (t) => {
  // The row as the reader hands it over: the excluded part already taken out.
  const edited = row({ amountMinor: -3412, ledgerAmountMinor: -5412, category: 'groceries', categorySource: 'spouse' })
  const html = render({ store: store(t, split), row: edited })
  assert.equal(value(html, 'amount-0'), '34.12')
  assert.equal(value(html, 'amount-1'), '20.00')
  assert.equal(value(html, 'label-0'), 'fruit')
  assert.equal(value(html, 'revision'), '1')
  // Two stored lines and three empty ones.
  assert.equal(html.match(/name="category-\d+"/g)?.length, 5)
  assert.match(html, /Undo last change/)
  assert.match(html, /Current category set by: Spouse/)
  assert.match(html, /Not household spending/)
  assert.doesNotMatch(html, /no longer matches/)
})

test('a purchase nobody edited offers three empty lines and no undo', (t) => {
  const html = render({ store: store(t), row: row({ category: 'shopping', categorySource: 'issuer' }) })
  assert.equal(html.match(/name="category-\d+"/g)?.length, 3)
  assert.match(html, /Current category set by: Card issuer/)
  assert.doesNotMatch(html, /Undo last change/)
})

test('there is no panel without a store, or for a row that is not spending', (t) => {
  assert.equal(render({ store: undefined }), '')
  assert.equal(render({ store: path.join(os.tmpdir(), 'no-such-spending-owner.sqlite') }), '')
  assert.equal(render({ store: store(t), row: row({ kind: 'card_payment', amountMinor: 5412 }) }), '')
  assert.match(render({ store: store(t), row: row({ kind: 'other', excluded: true }) }), /name="category-0"/)
})

test('a trusted viewer can save and undo, a reader cannot', (t) => {
  const file = store(t, [{ category: 'food', amountMinor: -5412 }])
  const buttons = (viewer: Viewer) => render({ store: file }, viewer).match(/<button[^>]*type="submit"[^>]*>/g) ?? []
  assert.equal(buttons('trusted').length, 2)
  assert.ok(buttons('trusted').every((button) => !/ disabled=""/.test(button)))
  assert.ok(buttons('reader').every((button) => / disabled=""/.test(button)))
})

test('a refused save says why, and names the difference', (t) => {
  const file = store(t)
  assert.match(render({ store: file, feedback: { error: 'sum', difference: '-1400' } }), /\$14\.00 less than the transaction/)
  assert.match(render({ store: file, feedback: { error: 'sum', difference: '1400' } }), /\$14\.00 more than the transaction/)
  assert.match(render({ store: file, feedback: { error: 'stale' } }), /role="alert"[\s\S]*changed somewhere else/)
  assert.match(render({ store: file, feedback: { saved: '1' } }), /Saved\./)
  const unknown = render({ store: file, feedback: { error: '<script>', difference: 'x' } })
  // Nothing from the address is echoed: no notice at all for a code the page does not know.
  assert.doesNotMatch(unknown, /role="alert"/)
  assert.doesNotMatch(unknown, /&lt;script/)
})

test('an edit that no longer fits says so on the purchase and in the review list', (t) => {
  const file = store(t, split)
  assert.match(render({ store: file, row: row({ amountMinor: -6000 }) }), /no longer matches/)
  const list = renderToStaticMarkup(React.createElement(SpendingOrphanedEdits, {
    ids: ['a', 'gone'], rows: [row({ amountMinor: -6000 })], store: file, language: 'en',
  }))
  assert.match(list, /EXAMPLE STORE/)
  assert.match(list, /Groceries \$34\.12/)
  assert.match(list, /Not household spending \$20\.00/)
  assert.match(list, /no longer in the ledger/)
  assert.equal(renderToStaticMarkup(React.createElement(SpendingOrphanedEdits, { ids: [], rows: [], store: file, language: 'en' })), '')
})

test('after a refused save the lines hold what was typed, except when someone else changed them', (t) => {
  const file = store(t, split)
  const draft = { revision: 1, lines: [{ category: 'travel', amount: '5.00', label: 'typed' }] }
  const refused = render({ store: file, draft, feedback: { error: 'sum', difference: '-100' } })
  assert.equal(value(refused, 'amount-0'), '5.00')
  assert.equal(value(refused, 'label-0'), 'typed')
  assert.equal(value(refused, 'amount-1'), '')
  assert.equal(value(render({ store: file, draft, feedback: { error: 'stale' } }), 'amount-0'), '34.12')
  assert.equal(value(render({ store: file, draft, feedback: {} }), 'amount-0'), '34.12')
})

test('a draft typed before someone else saved is not put back, and says so', (t) => {
  const draft = { revision: 0, lines: [{ category: 'travel', amount: '5.00', label: 'typed' }] }
  const html = render({ store: store(t, split), draft, feedback: { error: 'sum', difference: '-100' } })
  assert.equal(value(html, 'amount-0'), '34.12')
  assert.match(html, /changed somewhere else/)
  assert.doesNotMatch(html, /less than the transaction/)
})

/** The keys of the entry lines: React keeps a line's inputs for as long as its key stays. */
function lineKeys(node: unknown): string[] {
  if (Array.isArray(node)) return node.flatMap(lineKeys)
  if (!React.isValidElement<{ children?: unknown }>(node)) return []
  return node.type === EntryLine ? [String(node.key)] : lineKeys(node.props.children)
}

test('a second refused save replaces the lines that changed since the first', (t) => {
  const file = store(t)
  const keys = (category: string) => lineKeys(SpendingAllocationForm({
    row: row(), store: file, language: 'en', actor: 'owner', feedback: { error: 'sum', difference: '-100' },
    draft: { revision: 0, lines: [{ category, amount: '20.00', label: '' }] },
  }))
  assert.equal(keys('household').length, 3)
  assert.notEqual(keys('household')[0], keys('kids')[0])
  assert.deepEqual(keys('household'), keys('household'))
})

test('a partly excluded purchase says what the lines must add up to', (t) => {
  const edited = row({ amountMinor: -3412, ledgerAmountMinor: -5412, category: 'groceries', categorySource: 'spouse' })
  assert.match(render({ store: store(t, split), row: edited }), /add up to \$54\.12/)
})
