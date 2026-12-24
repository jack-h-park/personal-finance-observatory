import assert from 'node:assert/strict'
import test from 'node:test'
import { ownerReviewKey, ownerReviewOrigin, reviewOutcomesFor } from '../lib/adapters/spending-owner-review'

test('owner review keys identify the exact held observation', () => {
  const first = { accountId: 'test-card', source: 'banksalad' as const, row: 3, date: '2026-11-26',
    currency: 'KRW' as const, amountMinor: -3300, reason: 'unconfirmed_match' }
  assert.match(ownerReviewKey(first), /^[a-f0-9]{64}$/)
  assert.notEqual(ownerReviewKey(first), ownerReviewKey({ ...first, amountMinor: -300 }))
})

test('owner review requires the owner gateway origin', () => {
  assert.equal(ownerReviewOrigin('https://finance.jackpark.me', 'same-origin'), true)
  assert.equal(ownerReviewOrigin('https://stock.jackpark.me', 'same-origin'), true)
  assert.equal(ownerReviewOrigin(null, 'same-origin'), false)
  assert.equal(ownerReviewOrigin('https://other.example', 'same-origin'), false)
  assert.equal(ownerReviewOrigin('https://finance.jackpark.me', 'cross-site'), false)
})

test('a held US row offers only the decisions that fit its direction', () => {
  const held = { accountId: 'test-card', source: 'simplefin' as const, row: 3, date: '2026-12-04',
    currency: 'USD' as const, amountMinor: 3190, reason: 'unreviewed_transaction' }
  assert.deepEqual(reviewOutcomesFor(held), ['refund', 'tax', 'card_payment', 'own_transfer', 'other', 'exclude', 'needs_evidence'])
  assert.deepEqual(reviewOutcomesFor({ ...held, amountMinor: -3190 }),
    ['personal_expense', 'fee', 'tax', 'card_payment', 'own_transfer', 'other', 'exclude', 'needs_evidence'])
})

test('a held row the runner cannot classify keeps the original decisions', () => {
  const held = { accountId: 'test-card', source: 'banksalad' as const, row: 3, date: '2026-12-04',
    currency: 'KRW' as const, amountMinor: -3300, reason: 'unconfirmed_match' }
  assert.deepEqual(reviewOutcomesFor(held), ['personal_expense', 'exclude', 'needs_evidence'])
  assert.deepEqual(reviewOutcomesFor({ ...held, source: 'simplefin', currency: 'USD', reason: 'decision_evidence_mismatch' }),
    ['personal_expense', 'exclude', 'needs_evidence'])
})
