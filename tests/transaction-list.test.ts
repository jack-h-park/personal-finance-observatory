import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { groupByDate, shortDate, shownRows, tradedQuantity } from '@/lib/application/transaction-list'

const row = (date: string) => ({ date })

test('rows of one date share a group, in the order they arrive', () => {
  const groups = groupByDate([row('2026-12-29'), row('2026-12-29'), row('2026-12-24')], 'ko')
  assert.deepEqual(groups.map((g) => [g.label, g.rows.length]), [['12월 29일 (화)', 2], ['12월 24일 (목)', 1]])
})

test('a year is written only when it differs from the newest row', () => {
  const ascending = groupByDate([row('2025-12-31'), row('2026-01-02')], 'ko')
  assert.deepEqual(ascending.map((g) => g.label), ['2025년 12월 31일 (수)', '1월 2일 (금)'])
  assert.equal(shortDate('2026-12-29', '2026'), '12-29')
  assert.equal(shortDate('2025-12-29', '2026'), '2025-12-29')
})

test('a quantity is written without padding zeros, and left out when nothing moved', () => {
  assert.equal(tradedQuantity(12), '12')
  assert.equal(tradedQuantity(1.0412), '1.0412')
  assert.equal(tradedQuantity(1500), '1,500')
  assert.equal(tradedQuantity(0.0215), '0.0215')
  assert.equal(tradedQuantity(0), null)
  assert.equal(tradedQuantity(null), null)
})

test('the short list starts at 50 and grows in steps of 50', () => {
  assert.equal(shownRows(undefined), 50)
  assert.equal(shownRows('100'), 100)
  assert.equal(shownRows('73'), 50)
  assert.equal(shownRows('-5'), 50)
  assert.equal(shownRows(['100', '150']), 50)
})
