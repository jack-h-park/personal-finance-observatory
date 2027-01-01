import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { loadFeedAccount } from '../scripts/us-feed/runs.mjs'
import { connectorFixture } from './connector-fixture.mjs'

const activity = { id: 'a1', type: 'BUY', trade_date: '2026-11-10T00:00:00Z', symbol: { symbol: 'AAA' }, units: 2, price: 5, amount: -10 }
const setup = (t) =>
  connectorFixture(t, {
    activities: [activity],
    positions: [{ ticker: 'AAA', quantity: '2' }, { ticker: 'SPAXX', quantity: '9', cashEquivalent: true }],
    cash: '12.34',
  })
const load = (f, extra = {}) =>
  loadFeedAccount({ connection: 'test', config: f.config, accountRef: f.accountRef, now: new Date('2026-11-13T18:00:00Z'), mode: 'private', ...extra })

test('raw activity, positions and cash of one account', (t) => {
  const read = load(setup(t))
  assert.equal(read.ok, true)
  assert.deepEqual([read.activities[0].units, read.activities[0].price], [2, 5])
  assert.deepEqual(read.positions, [{ ticker: 'AAA', quantity: '2' }])
  assert.deepEqual([read.cash, read.freshness, read.latestStatus], ['12.34', 'fresh', 'unknown'])
})

test('an account the run does not hold is not an empty account', (t) => {
  assert.deepEqual(load(setup(t), { accountRef: 'snaptrade:test:other' }), { ok: false, errorCode: 'account_not_in_run' })
})

test('a corrupt payload is reported, not read', (t) => {
  const f = setup(t)
  fs.writeFileSync(path.join(f.run, 'normalized/activities.json'), '[]')
  assert.deepEqual(load(f), { ok: false, errorCode: 'payload_hash' })
})
