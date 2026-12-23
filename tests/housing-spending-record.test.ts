import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import type { CashFlowMonth } from '../lib/domain/cash-flow'
import { applySpendingRecord, getSpendingRecord, NO_SPENDING_RECORD, parseSpendingRecord } from '../lib/housing/spending-record'

// Invented: every month spends 4,000,000, of which 3,000,000 is one card's bill.
const YEAR = Array.from({ length: 12 }, (_, i) => `2023-${String(i + 1).padStart(2, '0')}`)
const month = (m: string): CashFlowMonth => ({
  month: m, income: 9_000_000, incomeParts: { earned: 9_000_000, financial: 0, other: 0, householdExcess: 0 },
  expenses: 4_000_000, expenseParts: { tax: 0, consumption: 4_000_000, rent: 0, insurance: 0, loan: 0, household: 0 },
  reimbursement: 0, leftOver: 5_000_000, complete: false,
})
const months = YEAR.map(month)
const bills = YEAR.map((m) => ({ month: m, text: 'EXAMPLE CARD 0001', amountKrw: 3_000_000 }))
const usage = (amount: number, over: Record<string, number> = {}) => ({ ...Object.fromEntries(YEAR.map((m) => [m, amount])), ...over })
const card = { billIncludes: 'example card', months: usage(3_000_000, { '2023-02': 1_000_000, '2023-03': 5_000_000 }) }

test('card use replaces that card’s bills, month by month', () => {
  const r = applySpendingRecord(months, bills, { cards: [card], oneOffs: [] })
  assert.equal(r.cardDetail, true)
  assert.deepEqual(r.months.slice(0, 3).map((m) => m.expenses), [4_000_000, 2_000_000, 6_000_000])
  assert.deepEqual(r.months.slice(0, 3).map((m) => m.expenseParts.consumption), [4_000_000, 2_000_000, 6_000_000])
  assert.equal(r.months[1].leftOver, 7_000_000)
})

test('another card’s bills stay as they are', () => {
  const other = [...bills, { month: '2023-02', text: 'OTHER BANK CARD', amountKrw: 500_000 }]
  assert.equal(applySpendingRecord(months, other, { cards: [card], oneOffs: [] }).months[1].expenses, 2_000_000)
})

test('card use that misses a month, or a card with no bills, is not used: spending would be lost or counted twice', () => {
  const { '2023-12': _gone, ...short } = card.months
  for (const [record, debits] of [[{ billIncludes: 'example card', months: short }, bills], [card, []]] as const) {
    const r = applySpendingRecord(months, [...debits], { cards: [record], oneOffs: [] })
    assert.equal(r.cardDetail, false)
    assert.deepEqual(r.months, months)
  }
})

test('one-off spending of the year is left out and totalled; another year’s is ignored', () => {
  const r = applySpendingRecord(months, bills, { cards: [], oneOffs: [
    { month: '2023-09', amountKrw: 1_500_000, label: 'Example event' },
    { month: '2022-09', amountKrw: 9_000_000, label: 'Earlier' },
  ] })
  assert.equal(r.months[8].expenses, 2_500_000)
  assert.equal(r.oneOffKrw, 1_500_000)
  assert.deepEqual(r.oneOffs.map((o) => o.label), ['Example event'])
})

test('unknown expenses stay unknown', () => {
  const unknown = months.map((m) => ({ ...m, expenses: null, leftOver: null, expenseParts: { ...m.expenseParts, consumption: null } }))
  const r = applySpendingRecord(unknown, bills, { cards: [card], oneOffs: [{ month: '2023-09', amountKrw: 1, label: 'x' }] })
  assert.deepEqual(r.months, unknown)
  assert.equal(r.cardDetail, false)
  assert.equal(r.oneOffKrw, 0)
})

test('a record with a bad entry is refused whole', () => {
  assert.deepEqual(parseSpendingRecord({ cards: [card], oneOffs: [] }), { cards: [card], oneOffs: [] })
  assert.deepEqual(parseSpendingRecord({}), NO_SPENDING_RECORD)
  for (const bad of [
    null, [], { cards: {} },
    { cards: [{ billIncludes: ' ', months: {} }] },
    { cards: [{ billIncludes: 'x', months: { '2023-13': 1 } }] },
    { cards: [{ billIncludes: 'x', months: { '2023-01': '1' } }] },
    { oneOffs: [{ month: '2023-01', amountKrw: -1, label: 'x' }] },
    { oneOffs: [{ month: '2023-01', amountKrw: 1, label: '' }] },
  ]) assert.throws(() => parseSpendingRecord(bad))
})

test('no file means no record; an unreadable one says so', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'housing-spending-'))
  assert.deepEqual(getSpendingRecord(path.join(dir, 'none.json')), { record: NO_SPENDING_RECORD, unreadable: false })
  const file = path.join(dir, 'bad.json')
  writeFileSync(file, '{')
  assert.deepEqual(getSpendingRecord(file), { record: NO_SPENDING_RECORD, unreadable: true })
})
