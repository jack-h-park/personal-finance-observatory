import assert from 'node:assert/strict'
import test from 'node:test'
import {
  applyAllocations, MAX_LABEL_LENGTH, MAX_PARTS, rowCategoryParts, splitProportionally, validateParts,
  type Allocation, type AllocationPart,
} from '../lib/domain/spending-allocation'
import { analyzeSpending, type SpendingViewRow } from '../lib/domain/spending-view'

const row = (over: Partial<SpendingViewRow> = {}): SpendingViewRow => ({
  id: 'a', accountId: 'x', postedDate: '2027-01-02', activityDate: '2027-01-02', currency: 'USD', amountMinor: -5412,
  kind: 'purchase', description: 'EXAMPLE STORE', ...over,
})
const part = (amountMinor: number, category = 'groceries') => ({ category, amountMinor }) as AllocationPart
const allocation = (parts: AllocationPart[], over: Partial<Allocation> = {}): Allocation =>
  ({ transactionId: 'a', ledgerAmountMinor: -5412, actor: 'spouse', parts, ...over })

test('parts must add up exactly and share the sign', () => {
  assert.equal(validateParts([part(-1840), part(-2172, 'household'), part(-1400, 'kids')], -5412), null)
  assert.equal(validateParts([part(-1840), part(-3571)], -5412), 'sum')
  assert.equal(validateParts([part(-6000), part(588)], -5412), 'sign')
  assert.equal(validateParts([], -5412), 'empty')
})

test('a part needs a known category, a whole non-zero amount, a short label and room', () => {
  assert.equal(validateParts([part(-5412, 'pets')], -5412), 'unknown_category')
  assert.equal(validateParts([part(-5412, 'excluded')], -5412), null)
  assert.equal(validateParts([part(-5412), part(0)], -5412), 'zero_part')
  assert.equal(validateParts([part(-5411.5), part(-0.5)], -5412), 'zero_part')
  assert.equal(validateParts([{ ...part(-5412), label: 'x'.repeat(MAX_LABEL_LENGTH + 1) }], -5412), 'label')
  assert.equal(validateParts(Array.from({ length: MAX_PARTS + 1 }, () => part(-1)), -MAX_PARTS - 1), 'too_many')
})

test('a proportional split keeps the total', () => {
  assert.deepEqual(splitProportionally(100, [1, 1, 1]), [34, 33, 33])
  assert.equal(splitProportionally(-79001, [-1840, -2172, -1400]).reduce((a, b) => a + b, 0), -79001)
  assert.deepEqual(splitProportionally(9_000_000_000_001, [-3_000_000, -6_000_000]), [3_000_000_000_000, 6_000_000_000_001])
})

test('an edit whose purchase is gone, changed or no longer spending is listed and changes nothing', () => {
  for (const rows of [[], [row({ amountMinor: -5000 })], [row({ kind: 'own_transfer' })]]) {
    const before = structuredClone(rows)
    assert.deepEqual(applyAllocations(rows, [allocation([part(-5412)])]), { orphaned: ['a'] })
    assert.deepEqual(rows, before)
  }
})

test('a fully excluded purchase stops being spending and keeps its amount', () => {
  const rows = [row()]
  assert.deepEqual(applyAllocations(rows, [allocation([part(-4000, 'excluded'), part(-1412, 'excluded')])]), { orphaned: [] })
  assert.deepEqual(rows[0], row({ kind: 'other', excluded: true, excludedKind: 'purchase' }))
})

test('an excluded part leaves the rest as the spending amount', () => {
  const rows = [row()]
  applyAllocations(rows, [allocation([part(-1412, 'excluded'), part(-4000)])])
  assert.deepEqual(rows[0], row({ amountMinor: -4000, ledgerAmountMinor: -5412, category: 'groceries', categorySource: 'spouse' }))
})

test('one part names the category and who set it', () => {
  const rows = [row({ category: 'shopping', categorySource: 'issuer' })]
  applyAllocations(rows, [allocation([part(-5412, 'kids')], { actor: 'owner' })])
  assert.deepEqual(rows[0], row({ category: 'kids', categorySource: 'owner' }))
})

test('several parts replace the single category', () => {
  const rows = [row({ category: 'shopping', categorySource: 'issuer' })]
  const parts = [part(-3412), part(-2000, 'household')]
  applyAllocations(rows, [allocation(parts)])
  assert.deepEqual(rows[0], row({ parts, categorySource: 'spouse' }))
  assert.deepEqual(rowCategoryParts(rows[0]), [{ category: 'groceries', amountMinor: -3412 }, { category: 'household', amountMinor: -2000 }])
  assert.deepEqual(rowCategoryParts(row({ category: 'food' })), [{ category: 'food', amountMinor: -5412 }])
})

test('the category evidence counts a purchase a person or a rule decided', () => {
  const { categorySources } = analyzeSpending([row({ category: 'food', categorySource: 'owner' })], { today: '2027-01-31', period: 'ytd' }).USD
  assert.deepEqual(categorySources, { issuer: 0, notion: 0, banksalad: 0, edited: 1 })
})
