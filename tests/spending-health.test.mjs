// deploy/hermes/observatory-spending-health.py, run as the cron runs it: a real process
// whose home directory holds a synthetic pipeline state.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

const script = fileURLToPath(new URL('../deploy/hermes/observatory-spending-health.py', import.meta.url))
const ago = (hours) => new Date(Date.now() - hours * 3_600_000).toISOString().replace('Z', '+00:00')
const pacificToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles' }).format(new Date())

function run({ collector = {}, fallback = {}, primary = { status: 'already_published' }, others = {}, review = {} } = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'spending-health-'))
  const root = path.join(home, 'workspace/data/financial-records/outputs/personal-finance-observatory/state/spending-pipeline/studio-v1')
  const write = (name, value) => {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true })
    fs.writeFileSync(path.join(root, name), JSON.stringify(value))
  }
  write('config.json', { sources: { card: { simplefinConfig: 'x' }, backup: { kind: 'snaptrade-fallback' } } })
  write('bank/runtime/simplefin/live/status/card.json', { status: 'success', attemptedAt: ago(1), ...collector })
  write('status.json', {
    status: 'checked',
    sources: { card: primary, backup: { status: 'covered_by_primary', capture: { through: pacificToday(), providerSyncDay: pacificToday() }, ...fallback }, ...others },
    ...review,
  })
  try {
    const result = spawnSync('python3', [script], { encoding: 'utf8', env: { ...process.env, HOME: home } })
    return { status: result.status, stderr: result.stderr }
  } finally {
    fs.rmSync(home, { recursive: true })
  }
}

test('a working pipeline passes, including a fallback its primary already covers', () => {
  assert.deepEqual(run(), { status: 0, stderr: '' })
})

test('an approval that has waited for weeks is not a fault', () => {
  assert.equal(run({ primary: { status: 'awaiting_review', awaitingSince: ago(24 * 20) } }).status, 0)
})

test('real faults still fail, naming the source', () => {
  for (const [state, expected] of [
    [{ collector: { status: 'failed' } }, /card: collection failed/],
    [{ collector: { attemptedAt: ago(30) } }, /card: collection timestamp stale/],
    [{ primary: { status: 'failed' } }, /card: spending review could not process source/],
    [{ primary: { status: 'awaiting_review' } }, /card: approval wait timestamp unavailable/],
    [{ review: { status: 'attention_required' } }, /spending review: preview or publication failed/],
    [{ fallback: { capture: { through: '2020-01-01', providerSyncDay: '2020-01-01' } } }, /backup: fallback capture stale/],
  ]) {
    const result = run(state)
    assert.equal(result.status, 1)
    assert.match(result.stderr, expected)
  }
})

test('an account missing from the BankSalad export is reported in every state of the review', () => {
  const others = { 'bank-a': { status: 'account_missing', run: 'x' }, 'bank-b': { status: 'nothing_new', run: 'y' } }
  assert.deepEqual(run({ others }), {
    status: 1, stderr: 'Observatory health: bank-a: account missing from the BankSalad export\n',
  })
  for (const status of ['published', 'attention_required', 'failed']) {
    const { stderr } = run({ others, review: { status } })
    assert.match(stderr, /bank-a: account missing from the BankSalad export/)
    assert.doesNotMatch(stderr, /bank-b/)
  }
})
