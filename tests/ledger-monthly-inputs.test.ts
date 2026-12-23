import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { DEFAULT_EXPORTS, dueMonth, ledgerInputsMessage, readExpectedExports, type LedgerInputs } from '../scripts/ledger-monthly-inputs'

const bank = 'b'.repeat(64), card = 'c'.repeat(64)
const marker = (sha256: string, kind: string, start: string, end: string) => ({ sha256, kind, start, end, status: 'archived' })
const pair = (status = 'already_published') => ({ bank, issuer: card, status })
const empty = { batches: [], unreadable: [] }

/** Nothing owed for November: both workbooks cover it and are published. */
function inputs(overrides: Partial<LedgerInputs> = {}): LedgerInputs {
  return {
    today: '2026-12-05',
    expected: DEFAULT_EXPORTS,
    markers: [marker(bank, 'banksalad', '2026-10-01', '2026-12-02'), marker(card, 'samsung', '2026-10-01', '2026-12-02')],
    pairs: [pair()],
    snapshot: { rows: [], coverage: [] },
    queue: empty,
    evidence: [],
    ...overrides,
  }
}

test('the previous month is due from the 3rd, across a year end', () => {
  assert.equal(dueMonth('2027-01-02'), null)
  assert.deepEqual(dueMonth('2027-01-03'), { month: '2026-12', first: '2026-12-01', last: '2026-12-31' })
  assert.deepEqual(dueMonth('2028-03-04'), { month: '2028-02', first: '2028-02-01', last: '2028-02-29' })
})

test('nothing owed is silence', () => {
  assert.equal(ledgerInputsMessage(inputs()), null)
})

test('an export is asked for until a file covers the month, with the date received so far', () => {
  const message = ledgerInputsMessage(inputs({ markers: [marker(bank, 'banksalad', '2026-10-01', '2026-12-02'), marker(card, 'samsung', '2026-10-01', '2026-11-22')] }))!
  assert.match(message, /11월분/)
  assert.match(message, /내보내기 필요 1건\n• 삼성카드 — 2026-11-22까지 받음/)
  assert.doesNotMatch(message, /뱅크샐러드/)
  assert.match(ledgerInputsMessage(inputs({ markers: [], pairs: [] }))!, /• 뱅크샐러드 — 받은 자료 없음/)
})

test('exports are not asked for before the 3rd, but waiting batches are still reported', () => {
  const early = { today: '2026-12-02', markers: [], pairs: [] }
  assert.equal(ledgerInputsMessage(inputs(early)), null)
  const queue = { batches: [{ awaitingSince: '2026-11-30T18:00:00Z', canApprove: true }], unreadable: [] }
  assert.match(ledgerInputsMessage(inputs({ ...early, queue }))!, /승인 대기 1건 \(가장 오래된 것 2일째\): 바로 승인 가능 1건/)
})

test('a received file that is not published yet is reported as waiting, not asked for again', () => {
  const message = ledgerInputsMessage(inputs({ pairs: [pair('awaiting_review')] }))!
  assert.match(message, /받음, 반영 대기 2건\n• 뱅크샐러드\n• 삼성카드/)
  assert.doesNotMatch(message, /내보내기 필요/)
})

test('two files that join cover the month; a gap or a late start does not', () => {
  const split = (first: string, second: string) => ledgerInputsMessage(inputs({
    markers: [marker(bank, 'banksalad', '2026-10-01', '2026-12-02'), marker(card, 'samsung', '2026-10-01', first), marker('d'.repeat(64), 'samsung', second, '2026-12-06')],
    pairs: [pair(), { ...pair(), issuer: 'd'.repeat(64) }],
  }))
  assert.equal(split('2026-11-22', '2026-11-23'), null)
  assert.match(split('2026-11-22', '2026-11-25')!, /삼성카드/)
  assert.match(ledgerInputsMessage(inputs({ markers: [marker(bank, 'banksalad', '2026-10-01', '2026-12-02'), marker(card, 'samsung', '2026-11-20', '2026-12-06')] }))!, /삼성카드/)
})

test('a BankSalad range ends at its last transaction, so a quiet month-end still counts', () => {
  const ends = (end: string) => ledgerInputsMessage(inputs({ markers: [marker(bank, 'banksalad', '2026-10-01', end), marker(card, 'samsung', '2026-10-01', '2026-12-02')] }))
  assert.equal(ends('2026-11-27'), null)
  assert.match(ends('2026-11-26')!, /뱅크샐러드 — 2026-11-26까지 받음/)
})

test('an account-based export follows the published ledger rule: behind is asked, dormant is not', () => {
  const run = (last: string, rows: string[]) => ledgerInputsMessage(inputs({
    expected: [{ label: 'Example Card', accounts: ['example-card'] }],
    snapshot: {
      coverage: [{ accountId: 'example-card', currency: 'USD', first: '2026-01-05', last, count: rows.length }],
      rows: rows.map(postedDate => ({ accountId: 'example-card', postedDate })) as LedgerInputs['snapshot']['rows'],
    },
  }))
  const weekly = Array.from({ length: 10 }, (_, i) => new Date(Date.UTC(2026, 6, 1 + i * 7)).toISOString().slice(0, 10))
  assert.match(run(weekly.at(-1)!, weekly)!, /Example Card — 2026-09-02까지 받음/)
  assert.equal(run('2026-03-01', ['2026-03-01']), null)
  assert.equal(run('2026-12-01', ['2026-12-01']), null)
})

test('BankSalad evidence sources are owed until a file is enqueued after the month ends', () => {
  // Enqueued at 2026-12-01 02:00 UTC is still 2026-11-30 in Los Angeles: too early to cover November.
  const early = { status: 'already_published', receivedAt: '2026-12-01T02:00:00Z' }
  const late = { status: 'already_published', receivedAt: '2026-12-04T18:00:00Z' }
  const message = ledgerInputsMessage(inputs({ evidence: [early, late, { status: 'awaiting_source', receivedAt: null }] }))!
  assert.match(message, /내보내기 필요 1건\n• 뱅크샐러드 증빙 경로 — 3개 중 2개 등록 필요 \(enqueue-workbook\), 마지막 등록 2026-12-04/)
  assert.equal(ledgerInputsMessage(inputs({ evidence: [late, late] })), null)
  const waiting = ledgerInputsMessage(inputs({ evidence: [late, { ...late, status: 'awaiting_review' }] }))!
  assert.match(waiting, /받음, 반영 대기 1건\n• 뱅크샐러드 증빙 경로 1개/)
  assert.doesNotMatch(waiting, /내보내기 필요/)
  // Before the 3rd nothing is due yet.
  assert.equal(ledgerInputsMessage(inputs({ today: '2026-12-02', evidence: [early] })), null)
})

test('the queue is split by what can be approved, and unread sources are not hidden', () => {
  const queue = {
    batches: [{ awaitingSince: '2026-12-01T20:00:00Z', canApprove: true }, { awaitingSince: '2026-12-04T20:00:00Z', canApprove: false }],
    unreadable: [{ source: 'private-source-name', reason: 'x' }],
  }
  const message = ledgerInputsMessage(inputs({ queue }))!
  assert.match(message, /승인 대기 2건 \(가장 오래된 것 4일째\): 바로 승인 가능 1건, 행별 확인 필요 1건/)
  assert.match(message, /만들지 못한 자료 1건/)
  assert.doesNotMatch(message, /private-source-name/)
})

test('the host list replaces the defaults, and a malformed one is refused', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ledger-inputs-'))
  const file = path.join(dir, 'ledger-monthly-inputs.json')
  try {
    assert.deepEqual(readExpectedExports(file), DEFAULT_EXPORTS)
    const exports = [{ label: 'A', kind: 'banksalad' }, { label: 'B', accounts: ['b'] }]
    fs.writeFileSync(file, JSON.stringify({ schemaVersion: 1, exports }))
    assert.deepEqual(readExpectedExports(file), exports)
    for (const bad of [[], [{ label: 'A' }], [{ label: 'A', kind: 'bc' }], [{ label: '', accounts: ['a'] }]]) {
      fs.writeFileSync(file, JSON.stringify({ schemaVersion: 1, exports: bad }))
      assert.throws(() => readExpectedExports(file), /not a valid export list/)
    }
  } finally {
    fs.rmSync(dir, { recursive: true })
  }
})

test('the cron wrapper reads a state directory without changing it, and fails loudly when it cannot', () => {
  const records = fs.mkdtempSync(path.join(os.tmpdir(), 'ledger-inputs-'))
  const state = path.join(records, 'outputs/personal-finance-observatory/state')
  const write = (name: string, value: unknown) => {
    fs.mkdirSync(path.dirname(path.join(state, name)), { recursive: true })
    fs.writeFileSync(path.join(state, name), JSON.stringify(value))
  }
  const repo = path.resolve(__dirname, '..')
  const run = () => spawnSync('bash', [path.join(repo, 'deploy/hermes/ledger-monthly-inputs-cron.sh')], {
    encoding: 'utf8',
    env: { PATH: process.env.PATH, HOME: records, OBSERVATORY_REPO: repo, FINANCE_MODE: 'private', FINANCE_RECORDS_DIR: records, FINANCE_STATE_DIR: state } as unknown as NodeJS.ProcessEnv,
  })
  const checkedAt = (minutesAgo: number) => new Date(Date.now() - minutesAgo * 60_000).toISOString()
  const queue = (minutesAgo: number) => ({ checkedAt: checkedAt(minutesAgo), batches: [], unreadable: [] })
  // A synthetic evidence source enqueued just now, so nothing is owed.
  const summary = (minutesAgo: number) => ({ schemaVersion: 1, checkedAt: checkedAt(minutesAgo), status: 'checked', ledger: [], inbox: null,
    sources: [{ key: 'example-evidence', kind: 'banksalad-evidence', accounts: ['example'], collection: 'manual', policies: {}, status: 'already_published', receivedAt: checkedAt(0) },
      // A BankSalad spending source never enqueued by hand: the inbox export feeds it, so it is not owed here.
      { key: 'example-spending', kind: 'banksalad-evidence', accounts: ['other'], collection: 'inbox', policies: {}, spending: { since: '2026-10-01' }, status: 'awaiting_export', receivedAt: null }] })
  try {
    const missing = run()
    assert.equal(missing.status, 1)
    assert.match(missing.stdout, /확인하지 못했습니다 — intake-status\.json ENOENT/)
    assert.doesNotMatch(missing.stdout, new RegExp(records))

    write('spending-pipeline/studio-v1/intake-status.json', { files: [], pairs: [pair()], documents: [] })
    write(`spending-pipeline/studio-v1/intake/index/${bank}.json`, { status: 'archived', kind: 'banksalad', start: '2020-01-01', end: '2099-12-31' })
    write(`spending-pipeline/studio-v1/intake/index/${card}.json`, { status: 'archived', kind: 'samsung', start: '2020-01-01', end: '2099-12-31' })
    write('spending-readonly/snapshot.json', { version: 1, snapshot: { rows: [], coverage: [] } })
    write('spending-readonly/owner-review/batch-queue.json', queue(5))
    const unsummarized = run()
    assert.equal(unsummarized.status, 1)
    assert.match(unsummarized.stdout, /automation-summary\.json is missing/)

    write('spending-readonly/owner-review/automation-summary.json', summary(5))
    const before = fs.readdirSync(records, { recursive: true }).sort()
    const quiet = run()
    assert.deepEqual([quiet.status, quiet.stdout], [0, ''])
    assert.deepEqual(fs.readdirSync(records, { recursive: true }).sort(), before)

    write('spending-readonly/owner-review/batch-queue.json', queue(120))
    const stale = run()
    assert.equal(stale.status, 1)
    assert.match(stale.stdout, /batch-queue\.json is stale/)

    write('spending-readonly/owner-review/batch-queue.json', queue(5))
    write('spending-readonly/owner-review/automation-summary.json', summary(120))
    const staleSummary = run()
    assert.equal(staleSummary.status, 1)
    assert.match(staleSummary.stdout, /automation-summary\.json is stale/)
    write('spending-readonly/owner-review/automation-summary.json', summary(5))

    write('spending-readonly/owner-review/batch-queue.json', queue(5))
    write('spending-pipeline/studio-v1/intake-status.json', { status: 'failed', reason: 'x' })
    assert.equal(run().status, 1)
  } finally {
    fs.rmSync(records, { recursive: true })
  }
})
