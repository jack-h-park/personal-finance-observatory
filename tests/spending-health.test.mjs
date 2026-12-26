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

function run({ collector = {}, fallback = {}, primary = { status: 'already_published' }, others = {}, review = {}, config = {}, mail, configAge = 0 } = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'spending-health-'))
  const root = path.join(home, 'workspace/data/financial-records/outputs/personal-finance-observatory/state/spending-pipeline/studio-v1')
  const write = (name, value) => {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true })
    fs.writeFileSync(path.join(root, name), Buffer.isBuffer(value) ? value : JSON.stringify(value))
  }
  write('config.json', { sources: { card: { simplefinConfig: 'x' }, backup: { kind: 'snaptrade-fallback' } }, ...config })
  const written = new Date(Date.now() - configAge * 3_600_000)
  fs.utimesSync(path.join(root, 'config.json'), written, written)
  if (mail !== undefined) write('mail-intake.json', mail)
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

const on = { mailIntake: { enabled: true } }
const unread = { status: 1, stderr: 'Observatory health: banksalad mail: not read for 24 hours\n' }
const quiet = { status: 0, stderr: '' }

test('mail read within 24 hours passes, and older or future reads are reported', () => {
  assert.deepEqual(run({ config: on, mail: { lastSuccess: ago(23) }, configAge: 48 }), quiet)
  assert.deepEqual(run({ config: on, mail: { lastSuccess: ago(25) }, configAge: 48 }), unread)
  // A clock may be ahead by 300 seconds; the second time leaves the check half a minute to start.
  assert.deepEqual(run({ config: on, mail: { lastSuccess: ago(-290 / 3600) }, configAge: 48 }), quiet)
  assert.deepEqual(run({ config: on, mail: { lastSuccess: ago(-330 / 3600) }, configAge: 48 }), unread)
  assert.deepEqual(run({ config: on, mail: { lastSuccess: 'soon' } }), unread)
  assert.deepEqual(run({ config: on, mail: { lastSuccess: 7 } }), unread)
})

test('a step turned on again gets 24 hours from the change to the configuration', () => {
  assert.deepEqual(run({ config: on, mail: { lastSuccess: ago(24 * 9) }, configAge: 23 }), quiet)
  assert.deepEqual(run({ config: on, mail: { lastSuccess: ago(24 * 9) }, configAge: 25 }), unread)
})

test('mail never read is reported only once the configuration is older than 24 hours', () => {
  // No state file, one that cannot be read as state, and one with no success yet.
  const malformed = [Buffer.from([0xff, 0xfe, 0x00]), Buffer.from('{"lastSuccess"'), Buffer.from('['.repeat(100_000))]
  for (const mail of [undefined, [], 'text', {}, { lastSuccess: null }, ...malformed]) {
    assert.deepEqual(run({ config: on, mail, configAge: 23 }), quiet)
    assert.deepEqual(run({ config: on, mail, configAge: 25 }), unread)
  }
})

test('mail that is not turned on is never a fault', () => {
  for (const mailIntake of [undefined, { enabled: false }, { enabled: 'true' }, {}]) {
    assert.deepEqual(run({ config: { mailIntake }, mail: { lastSuccess: ago(100) }, configAge: 100 }), quiet)
  }
})

test('a faulty mail setting or state does not hide the other checks', () => {
  for (const mailIntake of ['on', ['enabled'], 7, null]) {
    const result = run({ config: { mailIntake }, collector: { status: 'failed' }, configAge: 48 })
    assert.equal(result.stderr, 'Observatory health: card: collection failed\n')
  }
  const result = run({ config: on, mail: [], configAge: 48, collector: { status: 'failed' } })
  assert.match(result.stderr, /card: collection failed/)
  assert.match(result.stderr, /banksalad mail: not read for 24 hours/)
})
