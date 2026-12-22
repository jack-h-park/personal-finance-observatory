import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { batchApprovalExists, readBatchQueue, saveBatchApproval } from '../lib/adapters/spending-batch-review'

// Invented queue: one batch with one held row the owner may classify.
const key = 'a'.repeat(64)
const batch = {
  key, source: 'checking', account: 'synthetic-checking', awaitingSince: '2026-12-01T00:00:00Z',
  inserted: 1, matched: 0, held: 1, issueCount: 0, conflict: false,
  rows: [{ row: 3, day: '2026-12-01', amount: -1250, description: 'Example Cafe', reason: 'unreviewed_transaction', kinds: ['purchase', 'fee'] }],
  ready: [{ date: '2026-12-01', amount: -800, description: 'Example Market', kind: 'purchase' }],
  canApprove: true,
}

function folder(queue: Record<string, unknown> | null, checkedAt = new Date().toISOString()) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'batch-review-'))
  if (queue) fs.writeFileSync(path.join(directory, 'batch-queue.json'), JSON.stringify({ checkedAt, ...queue }))
  return directory
}
const form = (fields: Record<string, string>) => new URLSearchParams(fields)

test('the queue reads its batches and the sources the runner could not read', () => {
  const queue = readBatchQueue(folder({ batches: [batch], unreadable: [{ source: 'savings', reason: 'provider_description_changed' }] }))
  assert.equal(queue?.fresh, true)
  assert.equal(queue?.batches.length, 1)
  assert.deepEqual(queue?.unreadable, [{ source: 'savings', reason: 'provider_description_changed' }])
  // A queue from a runner that wrote no list reads as none unreadable.
  assert.deepEqual(readBatchQueue(folder({ batches: [] }))?.unreadable, [])
  assert.equal(readBatchQueue(folder(null)), undefined)
})

test('a queue older than an hour and a half is stale and takes no approval', () => {
  const directory = folder({ batches: [batch] }, new Date(Date.now() - 6_000_000).toISOString())
  assert.equal(readBatchQueue(directory)?.fresh, false)
  assert.equal(saveBatchApproval(directory, form({ key })), false)
  assert.equal(batchApprovalExists(directory, key), false)
})

test('an approval names the batch and only choices the row offers', () => {
  const directory = folder({ batches: [batch] })
  assert.equal(saveBatchApproval(directory, form({ key, 'row-3': 'refund' })), false)
  assert.equal(saveBatchApproval(directory, form({ key, 'row-4': 'purchase' })), false)
  assert.equal(saveBatchApproval(directory, form({ key, note: 'x' })), false)
  assert.equal(saveBatchApproval(directory, form({ key: 'b'.repeat(64) })), false)
  assert.equal(batchApprovalExists(directory, key), false)
  assert.equal(saveBatchApproval(directory, form({ key, 'row-3': 'purchase' })), true)
  const saved = JSON.parse(fs.readFileSync(path.join(directory, `batch-${key}.json`), 'utf8'))
  assert.deepEqual([saved.key, saved.choices], [key, { 3: 'purchase' }])
  assert.equal(fs.statSync(path.join(directory, `batch-${key}.json`)).mode & 0o777, 0o600)
})

test('a batch with source issues, or nothing to approve and no choice, is refused', () => {
  assert.equal(saveBatchApproval(folder({ batches: [{ ...batch, issueCount: 1 }] }), form({ key, 'row-3': 'purchase' })), false)
  assert.equal(saveBatchApproval(folder({ batches: [{ ...batch, canApprove: false }] }), form({ key })), false)
  assert.equal(saveBatchApproval(folder({ batches: [batch] }), form({ key })), true)
})

test('a Korean batch takes approval of its confirmed rows but no row choice', () => {
  const korean = { ...batch, currency: 'KRW', rows: [{ row: 11, workbook: 'banksalad', reason: 'unconfirmed_match', kinds: [] }], ready: [] }
  const directory = folder({ batches: [korean] })
  assert.equal(saveBatchApproval(directory, form({ key, 'row-11': 'purchase' })), false)
  assert.equal(saveBatchApproval(directory, form({ key })), true)
  assert.equal(batchApprovalExists(directory, key), true)
})
