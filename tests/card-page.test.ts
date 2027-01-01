import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

import { CardsView, type CardsModel } from '../components/cards/CardsView'
import { LanguageProvider } from '../components/LanguageProvider'
import { ViewerAccess } from '../components/ViewerAccess'
import { buildCardUse, type CardStatus } from '../lib/domain/card-use'
import type { SpendingViewRow } from '../lib/domain/spending-view'
import { parseCardFile } from '../lib/spending/card-files'
import { applyCardForm } from '../lib/spending/card-form'

// tsx compiles JSX with the classic runtime, which reads a global React.
;(globalThis as { React?: typeof React }).React = React

const file = parseCardFile(JSON.parse(fs.readFileSync('data/card-benefits.example.json', 'utf8'))).file!
const empty: CardStatus = { version: 1, marks: [], assignments: {} }
const TODAY = '2026-12-28'

const creditRow: SpendingViewRow = { id: 'row-1', accountId: 'us-card-example', postedDate: '2026-12-02', activityDate: '2026-12-02',
  currency: 'USD', amountMinor: 500, kind: 'other', description: 'EXAMPLE STORE CREDIT' }

function model(over: { today?: string; status?: CardStatus; fingerprint?: string | null; rows?: SpendingViewRow[] } = {}): CardsModel {
  const today = over.today ?? TODAY
  const status = over.status ?? empty
  const use = buildCardUse({
    file, status, today, queued: [],
    snapshot: { rows: over.rows ?? [], holds: [], reviewIncomplete: false, coverage: [] },
    received: new Map([['us-card-example', { through: today, basis: 'provider', failedAt: null }]]),
  })
  return { use, status, today, fingerprint: over.fingerprint === undefined ? '' : over.fingerprint }
}

const render = (value: CardsModel, language: 'en' | 'ko' = 'en', viewer: 'owner' | 'trusted' = 'owner') =>
  renderToStaticMarkup(React.createElement(ViewerAccess, { viewer, children:
    React.createElement(LanguageProvider, { language, children: React.createElement(CardsView, { language, model: value }) }) }))

test('a card shows its benefit state and what is left to do, in both languages', () => {
  const english = render(model())
  for (const text of ['Example Rewards Card', 'Store credit', 'Unused so far', '$20.00 left', '$420.00', 'Guest pass']) {
    assert.ok(english.includes(text), text)
  }
  const korean = render(model(), 'ko')
  for (const text of ['예시 리워드 카드', '매장 크레딧', '아직 미사용', '$20.00 남음']) assert.ok(korean.includes(text), text)
})

test('with nothing due the page says all is done', () => {
  const html = render(model({ today: '2026-12-10' }))
  assert.match(html, /Nothing expires soon/)
})

test('without a fingerprint nothing can be entered', () => {
  assert.doesNotMatch(render(model({ fingerprint: null })), /<form/)
  assert.match(render(model()), /<form/)
})

test('a trusted viewer reads but cannot save', () => {
  const buttons = render(model(), 'en', 'trusted').match(/<button[^>]*type="submit"[^>]*>/g) ?? []
  assert.ok(buttons.length > 0)
  for (const button of buttons) assert.match(button, /disabled/)
})

test('a credit posted early in a month can be moved, and the choice undone', () => {
  const html = render(model({ rows: [creditRow] }))
  assert.match(html, /may belong to Nov 2026/)
  const moved = render(model({ rows: [creditRow], status: { version: 1, marks: [], assignments: { 'row-1': '2026-11' } } }))
  assert.match(moved, /Undo this choice/)
})

test('the choice can still be undone after the next period has begun', () => {
  const status: CardStatus = { version: 1, marks: [], assignments: { 'row-1': '2026-11' } }
  assert.match(render(model({ today: '2027-01-01', rows: [creditRow], status })), /Nov 2026 · A credit is counted here by your choice\..*Undo this choice/)
})

test('an unused credit shows how far the data reaches', () => {
  assert.match(render(model()), /Data through 2026-12-28/)
})

test('removing an entry asks first', () => {
  const status: CardStatus = { version: 1, assignments: {}, marks: [
    { id: 'm1', cardId: 'example-card', benefitId: 'store-credit', kind: 'used', date: '2026-12-05', amountMinor: 100 }] }
  const form = render(model({ status })).match(/<form\b(?:(?!<\/form>).)*name="markId"(?:(?!<\/form>).)*<\/form>/)![0]
  assert.match(form, />Remove</)
  assert.doesNotMatch(form, /type="submit"/)
})

test('a receipt from before the next fee does not hide the arrival estimate', () => {
  const status: CardStatus = { version: 1, assignments: {}, marks: [
    { id: 'm1', cardId: 'example-card', benefitId: 'guest-pass', kind: 'received', date: '2026-04-05' }] }
  assert.match(render(model({ status })), /Arrives after renewal/)
})

test('an unreadable review queue is named', () => {
  assert.match(render({ ...model(), queueUnread: true }), /review queue cannot be read/)
  assert.doesNotMatch(render(model()), /review queue cannot be read/)
})

test('the save action asks who is saving first', () => {
  assert.match(fs.readFileSync('app/spending/cards/actions.ts', 'utf8'), /\{\n {2}await assertMayChange\(\)\n/)
})

const form = (fields: Record<string, string | undefined>, status: CardStatus = empty) =>
  applyCardForm(status, name => fields[name] ?? null, { file, today: TODAY, newId: () => 'new-id' })
const used = { intent: 'mark', cardId: 'example-card', benefitId: 'store-credit', kind: 'used', date: '2026-12-05', periodKey: '2026-12', amount: '12.5' }

test('a mark is added with its amount in cents', () => {
  assert.deepEqual(form(used)?.marks, [
    { id: 'new-id', cardId: 'example-card', benefitId: 'store-credit', kind: 'used', date: '2026-12-05', periodKey: '2026-12', amountMinor: 1250 },
  ])
})

test('an entry that does not fit the card file is refused', () => {
  for (const bad of [
    { cardId: 'other' }, { benefitId: 'other' }, { kind: 'spent' }, { date: '2026-02-30' }, { date: '2027-01-02' },
    { periodKey: '2025-01' }, { amount: 'ten' }, { amount: '-1' }, { amount: '' }, { note: 'x'.repeat(201) }, { intent: 'other' },
  ]) assert.equal(form({ ...used, ...bad }), null, JSON.stringify(bad))
  assert.ok(form({ ...used, amount: '', note: 'Paid at the desk' }))
})

test('a mark is removed, and a credit is assigned and released', () => {
  const one = form(used)!
  assert.deepEqual(form({ intent: 'unmark', markId: 'new-id' }, one)?.marks, [])
  assert.equal(form({ intent: 'unmark', markId: 'missing' }, one), null)
  const assign = { intent: 'assign', cardId: 'example-card', benefitId: 'store-credit', rowId: 'row-1', periodKey: '2026-11' }
  assert.deepEqual(form(assign)?.assignments, { 'row-1': '2026-11' })
  assert.deepEqual(form({ ...assign, periodKey: '' }, form(assign)!)?.assignments, {})
  assert.equal(form({ ...assign, periodKey: '2020-01' }), null)
})
