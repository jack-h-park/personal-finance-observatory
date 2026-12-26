import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { DEFAULT_EXPORTS, dueMonth, ledgerInputsMessage, readExpectedExports, readLedgerInputs, type LedgerInputs } from '../scripts/ledger-monthly-inputs'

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
    mail: null,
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

test('a pair without activity of the card settles its overlap, but no month by itself', () => {
  const later = 'd'.repeat(64)
  const message = (...pairs: LedgerInputs['pairs']) => ledgerInputsMessage(inputs({
    markers: [marker(bank, 'banksalad', '2026-10-01', '2026-11-15'), marker(later, 'banksalad', '2026-11-16', '2026-12-02'),
      marker(card, 'samsung', '2026-11-01', '2026-11-30')],
    pairs,
  }))
  const quiet = { bank: later, issuer: card, status: 'no_card_activity' }
  assert.equal(message(pair(), quiet), null)
  assert.match(message(pair(), { ...quiet, status: 'awaiting_review' })!, /반영 대기 1건\n• 뱅크샐러드$/)
  // Another card of the same two files still waits, or failed.
  for (const status of ['awaiting_review', 'failed']) assert.match(message(pair(), quiet, { ...quiet, status })!, /반영 대기 1건\n• 뱅크샐러드$/)
  assert.match(message({ ...quiet, bank }, quiet)!, /반영 대기 2건\n• 뱅크샐러드\n• 삼성카드/)
})

test('a pair without activity counts only for the days both files share', () => {
  // The November issuer file still waits; the overlap with the December one says nothing of November.
  const december = 'd'.repeat(64)
  const message = ledgerInputsMessage(inputs({
    markers: [marker(bank, 'banksalad', '2026-11-01', '2026-12-02'), marker(card, 'samsung', '2026-11-01', '2026-11-30'),
      marker(december, 'samsung', '2026-12-01', '2026-12-04')],
    pairs: [pair('awaiting_review'), { bank, issuer: december, status: 'no_card_activity' }],
  }))!
  assert.match(message, /반영 대기 2건\n• 뱅크샐러드\n• 삼성카드/)
})

test('a BankSalad card row outside every Samsung file leaves its month asked for', () => {
  // The pair closed although BankSalad lists the card in November, on days no Samsung file covers.
  const quiet = { bank, issuer: card, status: 'no_card_activity' }
  for (const [start, end] of [['2026-12-01', '2026-12-04'], ['2026-11-01', '2026-11-20']]) {
    const message = (pairs: LedgerInputs['pairs']) => ledgerInputsMessage(inputs({
      markers: [marker(bank, 'banksalad', '2026-11-01', '2026-12-04'), marker(card, 'samsung', start, end)], pairs,
    }))!
    const asked = new RegExp(`내보내기 필요 1건\\n• 삼성카드 — ${end}까지 받음`)
    // Alone it covers nothing of either file, and beside another card's published pair the Samsung month is still missing.
    assert.match(message([quiet]), asked)
    assert.match(message([quiet]), /반영 대기 1건\n• 뱅크샐러드/)
    assert.match(message([pair(), { ...quiet, accountId: 'sample-family-card' } as typeof quiet]), asked)
  }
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

    // One pair failed: the lists are there, but the inbox is as failed as before.
    write('spending-pipeline/studio-v1/intake-status.json', { files: [], pairs: [pair(), pair('failed')], documents: [], status: 'failed', reason: 'x' })
    const failedPair = run()
    assert.equal(failedPair.status, 1)
    assert.match(failedPair.stdout, /intake-status\.json reports a failed inbox/)
  } finally {
    fs.rmSync(records, { recursive: true })
  }
})

const weekly: LedgerInputs['expected'] = [{ label: '뱅크샐러드', kind: 'banksalad', everyDays: 7 }, { label: '삼성카드', kind: 'samsung' }]
const askedWeekly = (first: string, today: string) => `• 뱅크샐러드 — ${first}~${today} 기간으로 내보내기`

/** Saturday 2026-12-26 with November covered and published, and the last export mail on the given day. */
function saturday(received: string[], overrides: Partial<LedgerInputs> = {}) {
  return ledgerInputsMessage(inputs({ today: '2026-12-26', expected: weekly, mail: { received, refused: 0, unread: false }, ...overrides }))
}

test('a weekly export is asked for once no mail arrived in the last seven days', () => {
  assert.equal(saturday(['2026-12-20']), null)
  assert.equal(saturday(['2026-12-01', '2026-12-26']), null)
  assert.equal(saturday(['2026-12-19']), `🧾 가계부 월간 자료 — 11월분\n\n내보내기 필요 1건\n${askedWeekly('2026-11-01', '2026-12-26')}`)
  assert.match(saturday([])!, new RegExp(askedWeekly('2026-11-01', '2026-12-26')))
})

test('refused mails are counted only under an export that is asked for', () => {
  assert.match(saturday([], { mail: { received: [], refused: 2, unread: false } })!, /기간으로 내보내기\n {2}\(처리하지 않은 메일 2건\)$/)
  assert.doesNotMatch(saturday([])!, /처리하지 않은 메일/)
  assert.equal(saturday(['2026-12-20'], { mail: { received: ['2026-12-20'], refused: 2, unread: false } }), null)
})

test('a weekly request says when the mailbox could not be read', () => {
  const note = '  (메일함을 읽지 못해 이미 보낸 자료가 빠졌을 수 있습니다)'
  const asked = `🧾 가계부 월간 자료 — 11월분\n\n내보내기 필요 1건\n${askedWeekly('2026-11-01', '2026-12-26')}`
  const mail = (unread: boolean, refused = 0, received: string[] = []) => saturday([], { mail: { received, refused, unread } })
  assert.equal(mail(true), `${asked}\n${note}`)
  assert.equal(mail(false), asked)
  assert.equal(mail(true, 2), `${asked}\n${note}\n  (처리하지 않은 메일 2건)`)
  assert.equal(mail(true, 0, ['2026-12-20']), null)
})

test('the weekly request runs before the 3rd, and its window crosses a year end', () => {
  assert.equal(saturday(['2026-12-27'], { today: '2027-01-02' }), null)
  assert.equal(saturday(['2026-12-26', '2026-12-20'], { today: '2027-01-01' }), null)
  assert.equal(saturday(['2026-12-19'], { today: '2027-01-02' }), `🧾 가계부 월간 자료\n\n내보내기 필요 1건\n${askedWeekly('2026-12-01', '2027-01-02')}`)
})

test('a weekly export that the month also needs is listed once, with the weekly line', () => {
  // Even though a mail arrived this week, last month is not covered yet.
  for (const received of [[], ['2026-12-26']]) {
    const message = saturday(received, { markers: [marker(card, 'samsung', '2026-10-01', '2026-12-02')] })!
    assert.match(message, new RegExp(`내보내기 필요 1건\\n${askedWeekly('2026-11-01', '2026-12-26')}$`))
    assert.equal(message.match(/뱅크샐러드/g)!.length, 1)
  }
})

test('a weekly export waiting to be published is listed as processing unless the week asks for it', () => {
  const unpublished = { pairs: [pair('awaiting_review')] }
  assert.match(saturday(['2026-12-20'], unpublished)!, /받음, 반영 대기 2건\n• 뱅크샐러드\n• 삼성카드/)
  const owed = saturday(['2026-12-19'], unpublished)!
  assert.match(owed, /내보내기 필요 1건\n• 뱅크샐러드 — .*기간으로 내보내기\n\n받음, 반영 대기 1건\n• 삼성카드$/)
})

test('everyDays is accepted on the BankSalad export only, as a positive whole number', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ledger-inputs-'))
  const file = path.join(dir, 'ledger-monthly-inputs.json')
  const write = (exports: unknown[]) => fs.writeFileSync(file, JSON.stringify({ schemaVersion: 1, exports }))
  try {
    write(weekly)
    assert.deepEqual(readExpectedExports(file), weekly)
    const bad = [{ label: 'A', kind: 'samsung', everyDays: 7 }, { label: 'A', accounts: ['a'], everyDays: 7 },
      ...[0, -7, 1.5, '7', null].map(everyDays => ({ label: 'A', kind: 'banksalad', everyDays }))]
    for (const item of bad) {
      write([item])
      assert.throws(() => readExpectedExports(file), /not a valid export list/, JSON.stringify(item))
    }
  } finally {
    fs.rmSync(dir, { recursive: true })
  }
})

/** A state directory in which every input but the mail record is readable and current. */
function stateDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ledger-inputs-'))
  const write = (name: string, value: unknown) => {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true })
    fs.writeFileSync(path.join(dir, name), typeof value === 'string' ? value : JSON.stringify(value))
  }
  const checkedAt = new Date().toISOString()
  write('spending-pipeline/studio-v1/intake-status.json', { files: [], pairs: [], documents: [] })
  fs.mkdirSync(path.join(dir, 'spending-pipeline/studio-v1/intake/index'), { recursive: true })
  write('spending-readonly/snapshot.json', { version: 1, snapshot: { rows: [], coverage: [] } })
  write('spending-readonly/owner-review/batch-queue.json', { checkedAt, batches: [], unreadable: [] })
  write('spending-readonly/owner-review/automation-summary.json', { schemaVersion: 1, checkedAt, status: 'checked', ledger: [], inbox: null, sources: [] })
  return { dir, write }
}

const MAIL = 'spending-pipeline/studio-v1/mail-intake.json'

test('the mail record gives the Los Angeles days received and the mails refused this week', () => {
  const { dir, write } = stateDir()
  const mail = (outcome: string, receivedAt: unknown) => ({ mail: 'x', outcome, receivedAt })
  const read = () => readLedgerInputs(dir, '2026-12-26').mail
  try {
    write('ledger-monthly-inputs.json', { schemaVersion: 1, exports: weekly })
    write(MAIL, { schemaVersion: 1, mails: Object.fromEntries([
      // 2026-12-20 07:00 UTC is still 2026-12-19 in Los Angeles.
      mail('received', '2026-12-20T07:00:00+00:00'),
      mail('duplicate', '2026-12-22T20:00:00+00:00'),
      mail('received', null), mail('received', undefined), mail('duplicate', 'soon'), mail('ignored', null),
      // Six days before today is counted; 07:00 UTC on that day still belongs to the day before.
      mail('ignored', '2026-12-20T20:00:00+00:00'),
      mail('unverified', '2026-12-26T20:00:00+00:00'),
      mail('unverified', '2027-01-09T20:00:00+00:00'),
      mail('ignored', '2026-12-20T07:00:00+00:00'),
      mail('password_rejected', '2026-12-26T20:00:00+00:00'),
      mail('invalid_attachment', '2026-12-26T20:00:00+00:00'),
    ].map((item, uid) => [String(uid), item])) })
    assert.deepEqual(read(), { received: ['2026-12-19', '2026-12-22'], refused: 3, unread: false })

    for (const [error, unread] of [[null, false], ['mail_unavailable', true], ['invalid_credentials_file', true]]) {
      write(MAIL, { schemaVersion: 1, error, mails: {} })
      assert.deepEqual(read(), { received: [], refused: 0, unread })
    }

    for (const bad of ['[]', '{}', '{"mails":[]}', '{"mails":null}']) {
      write(MAIL, bad)
      assert.throws(read, { message: 'mail-intake.json has an unexpected shape' }, bad)
    }
    write(MAIL, 'not JSON: private text')
    assert.throws(read, { message: 'mail-intake.json invalid JSON' })

    // Without everyDays the record is not opened.
    write('ledger-monthly-inputs.json', { schemaVersion: 1, exports: DEFAULT_EXPORTS })
    assert.equal(read(), null)
  } finally {
    fs.rmSync(dir, { recursive: true })
  }
})

test('a weekly export without a mail record is a failure that names the file', () => {
  const { dir, write } = stateDir()
  try {
    write('ledger-monthly-inputs.json', { schemaVersion: 1, exports: weekly })
    const repo = path.resolve(__dirname, '..')
    const run = spawnSync(process.execPath, ['--import', 'tsx', path.join(repo, 'scripts/ledger-monthly-inputs.ts'), '--state', dir, '--today', '2026-12-26'], { cwd: repo, encoding: 'utf8' })
    assert.equal(run.status, 1)
    assert.match(run.stdout, /확인하지 못했습니다 — mail-intake\.json ENOENT/)
    assert.doesNotMatch(run.stdout, new RegExp(dir))
  } finally {
    fs.rmSync(dir, { recursive: true })
  }
})
