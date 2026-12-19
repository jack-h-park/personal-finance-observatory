import assert from 'node:assert/strict'
import test from 'node:test'
import { ownerReviewKey, ownerReviewOrigin } from '../lib/adapters/spending-owner-review'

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
