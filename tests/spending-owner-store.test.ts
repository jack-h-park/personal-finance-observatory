import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test, { type TestContext } from 'node:test'
import Database from 'better-sqlite3'
import {
  initOwnerStore, readAllocations, readHistory, readRevision, saveAllocation, undoAllocation,
} from '../lib/adapters/spending-owner-store'
import type { AllocationPart } from '../lib/domain/spending-allocation'

const at = new Date('2027-01-02T12:00:00Z')
const groceries: AllocationPart[] = [{ category: 'groceries', amountMinor: -5412 }]
const split: AllocationPart[] = [{ category: 'groceries', amountMinor: -3412 }, { category: 'household', amountMinor: -2000, label: 'soap' }]
const change = (parts: AllocationPart[], expectedRevision: number) =>
  ({ transactionId: 'a', ledgerAmountMinor: -5412, actor: 'owner' as const, parts, expectedRevision })

function temp(t: TestContext) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'spending-owner-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  return path.join(dir, 'spending-owner.sqlite')
}

function store(t: TestContext) {
  const file = temp(t)
  initOwnerStore(file)
  return file
}

test('a write before init is refused and creates nothing', (t) => {
  const file = temp(t)
  assert.deepEqual(saveAllocation(file, change(groceries, 0)), { ok: false, error: 'not_enabled' })
  assert.deepEqual(undoAllocation(file, { transactionId: 'a', actor: 'owner', expectedRevision: 0 }), { ok: false, error: 'not_enabled' })
  assert.deepEqual(readAllocations(file), [])
  assert.equal(readRevision(file, 'a'), 0)
  assert.deepEqual(readHistory(file, 'a'), [])
  assert.equal(fs.existsSync(file), false)
})

test('a save is read back and logged', (t) => {
  const file = store(t)
  assert.deepEqual(saveAllocation(file, change(split, 0), at), { ok: true, revision: 1 })
  assert.deepEqual(readAllocations(file), [{ transactionId: 'a', ledgerAmountMinor: -5412, actor: 'owner', parts: split }])
  assert.equal(readRevision(file, 'a'), 1)
  assert.deepEqual(readHistory(file, 'a'), [{ at: at.toISOString(), actor: 'owner', before: null, after: split }])
})

test('the second of two saves from the same revision is refused', (t) => {
  const file = store(t)
  saveAllocation(file, change(groceries, 0))
  assert.deepEqual(saveAllocation(file, { ...change(split, 0), actor: 'spouse' }), { ok: false, error: 'stale' })
  assert.deepEqual(readAllocations(file)[0].parts, groceries)
  assert.equal(readRevision(file, 'a'), 1)
})

test('parts that do not add up are refused and nothing is logged', (t) => {
  const file = store(t)
  assert.deepEqual(saveAllocation(file, change([{ category: 'groceries', amountMinor: -5000 }], 0)), { ok: false, error: 'sum' })
  assert.equal(readRevision(file, 'a'), 0)
  assert.deepEqual(readAllocations(file), [])
})

test('undo restores the earlier parts, and a second undo puts the later ones back', (t) => {
  const file = store(t)
  saveAllocation(file, change(groceries, 0))
  saveAllocation(file, change(split, 1))
  assert.deepEqual(undoAllocation(file, { transactionId: 'a', actor: 'spouse', expectedRevision: 1 }), { ok: false, error: 'stale' })
  assert.deepEqual(undoAllocation(file, { transactionId: 'a', actor: 'spouse', expectedRevision: 2 }), { ok: true, revision: 3 })
  assert.deepEqual(readAllocations(file), [{ transactionId: 'a', ledgerAmountMinor: -5412, actor: 'spouse', parts: groceries }])
  undoAllocation(file, { transactionId: 'a', actor: 'spouse', expectedRevision: 3 })
  assert.deepEqual(readAllocations(file)[0].parts, split)
})

test('undoing the first save removes the allocation, and with no change there is nothing to undo', (t) => {
  const file = store(t)
  assert.deepEqual(undoAllocation(file, { transactionId: 'a', actor: 'owner', expectedRevision: 0 }), { ok: false, error: 'nothing_to_undo' })
  saveAllocation(file, change(groceries, 0))
  assert.deepEqual(undoAllocation(file, { transactionId: 'a', actor: 'owner', expectedRevision: 1 }), { ok: true, revision: 2 })
  assert.deepEqual(readAllocations(file), [])
  assert.equal(readRevision(file, 'a'), 2)
})

test('a damaged file or another schema version throws', (t) => {
  const file = temp(t)
  fs.writeFileSync(file, 'x')
  assert.throws(() => readAllocations(file))
  assert.throws(() => saveAllocation(file, change(groceries, 0)))
  fs.rmSync(file)
  initOwnerStore(file)
  const db = new Database(file)
  db.pragma('user_version = 2')
  db.close()
  assert.throws(() => readAllocations(file), /version/)
})

test('init is the only thing that creates a store, once, at an absolute path, for its owner alone', (t) => {
  const file = temp(t)
  const run = (target: string) => spawnSync(process.execPath, ['--import', 'tsx', 'scripts/spending-owner-store.ts', 'init', target], { encoding: 'utf8', timeout: 15000 })
  assert.notEqual(run('spending-owner.sqlite').status, 0)
  assert.equal(fs.existsSync('spending-owner.sqlite'), false)
  assert.equal(run(file).status, 0)
  assert.equal(fs.statSync(file).mode & 0o777, 0o600)
  assert.deepEqual(readAllocations(file), [])
  saveAllocation(file, change(groceries, 0))
  assert.notEqual(run(file).status, 0)
  assert.equal(readAllocations(file).length, 1)
})
