import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { parseTaxExtra, summarizeTaxExtra } from '../lib/tax-extra'

const item = (over: Record<string, unknown> = {}) => ({
  id: 'a', year: 2025, group: 'pfic', label: { en: 'Fund', ko: '펀드' },
  federalUsd: 100, stateUsd: 10, status: 'filed', source: 'synthetic', ...over,
})
const file = (items: unknown[], extra: Record<string, unknown> = {}) => ({ version: 1, asOf: '2026-01-31', items, ...extra })

test('totals each group and keeps corrections out of the total', () => {
  const data = parseTaxExtra(file([
    item({ laterReductionUsd: 30 }),
    item({ id: 'b', group: 'isa', federalUsd: 50, stateUsd: 5 }),
    item({ id: 'c', group: 'children', federalUsd: 20, stateUsd: 0 }),
    item({ id: 'd', federalUsd: -15, stateUsd: 0 }),
    item({ id: 'e', group: 'correction', federalUsd: 1000, stateUsd: 100 }),
    item({ id: 'f', year: 2024, federalUsd: 7 }),
  ], { ownerShare: { '2025': 0.5 } }))
  const summary = summarizeTaxExtra(data, 2025)
  assert.deepEqual(summary.byGroup, { pfic: 95, isa: 55, children: 20 })
  assert.equal(summary.totalUsd, 170)
  assert.equal(summary.ownerUsd, 85)
  assert.equal(summary.laterReductionUsd, 30)
  assert.equal(summary.correctionUsd, 1100)
  assert.equal(summary.incomplete, false)
  assert.equal(summary.items.length, 4)
  assert.equal(summary.corrections.length, 1)
})

test('an unknown state amount marks the year incomplete, and no owner share stays unknown', () => {
  const summary = summarizeTaxExtra(parseTaxExtra(file([item({ stateUsd: null })])), 2025)
  assert.equal(summary.totalUsd, 100)
  assert.equal(summary.incomplete, true)
  assert.equal(summary.ownerUsd, null)
  assert.equal(summary.laterReductionUsd, null)
})

test('a row can carry its own owner share', () => {
  const data = parseTaxExtra(file([item(), item({ id: 'b', group: 'children', federalUsd: 20, stateUsd: 0, ownerShare: 1 })], { ownerShare: { '2025': 0.5 } }))
  assert.equal(summarizeTaxExtra(data, 2025).ownerUsd, 75)
  assert.throws(() => parseTaxExtra(file([item({ ownerShare: -1 })])), /items\[0\]\.ownerShare/)
})

test('a year with only corrections totals zero', () => {
  const summary = summarizeTaxExtra(parseTaxExtra(file([item({ group: 'correction' })])), 2025)
  assert.equal(summary.totalUsd, 0)
  assert.equal(summary.corrections.length, 1)
})

test('a malformed file is refused, naming the field', () => {
  assert.throws(() => parseTaxExtra(file([item({ federalUsd: '100' })])), /items\[0\]\.federalUsd/)
  assert.throws(() => parseTaxExtra(file([item({ group: 'other' })])), /items\[0\]\.group/)
  assert.throws(() => parseTaxExtra(file([item(), item()])), /duplicate id/)
  assert.throws(() => parseTaxExtra(file([], { ownerShare: { '2025': 2 } })), /ownerShare/)
  assert.throws(() => parseTaxExtra({ version: 2, asOf: '2026-01-31', items: [] }), /version/)
})

test('the public synthetic example parses', () => {
  const data = parseTaxExtra(JSON.parse(readFileSync('examples/tax-extra.synthetic.json', 'utf8')))
  assert.ok(data.items.length > 0)
})
