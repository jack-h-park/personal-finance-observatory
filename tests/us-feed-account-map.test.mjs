import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { loadFeedMap } from '../scripts/us-feed/account-map.mjs'

const account = {
  connection: 'chase-self-directed',
  accountRef: 'snaptrade:chase-self-directed:EXAMPLE',
  brokerage: 'Chase',
  fileAccounts: { transactions: 'Chase Example 0000', positions: 'Chase Example 0000' },
  mode: 'shadow',
  cutover: null,
}
const valid = {
  schemaVersion: 1,
  connections: { 'chase-self-directed': { exportDir: '/abs/runtime', recordsDir: '/abs/records' } },
  accounts: [account],
}

function load(t, content) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'us-feed-map-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const file = path.join(dir, 'map.json')
  if (content !== undefined) fs.writeFileSync(file, typeof content === 'string' ? content : JSON.stringify(content))
  return loadFeedMap(file)
}

test('no map file means no feed', (t) => assert.equal(load(t), null))

test('a valid map is read', (t) => {
  const map = load(t, valid)
  assert.deepEqual([map.ok, map.accounts[0].mode, map.findings], [true, 'shadow', []])
  assert.equal(map.connections['chase-self-directed'].exportDir, '/abs/runtime')
})

test('anything unreadable or inconsistent is one invalid map, never a partial one', (t) => {
  const broken = [
    '{',
    { ...valid, schemaVersion: 2 },
    { ...valid, accounts: [{ ...account, connection: 'unknown' }] },
    { ...valid, accounts: [{ ...account, brokerage: 'Robinhood' }] },
    { ...valid, accounts: [{ ...account, mode: 'on' }] },
    { ...valid, accounts: [{ ...account, cutover: '03/31/2026' }] },
    { ...valid, accounts: [{ ...account, fileAccounts: { transactions: 'x' } }] },
    { ...valid, connections: { 'chase-self-directed': { exportDir: 'runtime', recordsDir: '/abs/records' } } },
    { ...valid, accounts: [account, account] },
  ]
  for (const content of broken) {
    assert.deepEqual(load(t, content), { ok: false, errorCode: 'invalid_map' })
  }
})

test('live is not supported yet and is treated as off', (t) => {
  const map = load(t, { ...valid, accounts: [{ ...account, mode: 'live' }] })
  assert.deepEqual([map.ok, map.accounts[0].mode, map.findings], [true, 'off', [{ code: 'live_not_supported' }]])
})

test('one brokerage has one compared account, since its checks carry the broker name', (t) => {
  const second = { ...account, accountRef: 'snaptrade:chase-self-directed:OTHER' }
  assert.deepEqual(load(t, { ...valid, accounts: [account, second] }), { ok: false, errorCode: 'invalid_map' })
  assert.equal(load(t, { ...valid, accounts: [account, { ...second, mode: 'off' }] }).ok, true)
})
