import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { parseAutomationSummary, readAutomationSummary } from '../lib/adapters/spending-automation'
import { buildSpendingIntake, INTAKE_MODES, INTAKE_RUN_STATES, receivedByAccount, type AutomationSource, type AutomationSummary } from '../lib/domain/spending-automation'
import { assessSpendingCoverage, type SpendingAccountCoverage } from '../lib/domain/spending-coverage'
import { SPENDING_INTAKE_COVERAGE_TONE, SPENDING_INTAKE_MODE_TONE, SPENDING_INTAKE_RUN_TONE } from '../lib/tone'
import { spendingIntake } from '../lib/ui-copy/pages/spendingIntake'

// Synthetic accounts and sources only.
const source = (key: string, accounts: string[], extra: Partial<AutomationSource> = {}): AutomationSource => ({
  key, kind: 'simplefin', accounts, collection: 'automatic', policies: {}, status: 'already_published', receivedAt: '2026-12-01T10:00:00+00:00', ...extra,
})

const coverage = (accountId: string, status: SpendingAccountCoverage['status'], through = '2026-11-28'): SpendingAccountCoverage => ({
  accountId, currencies: ['USD'], first: '2026-01-02', through, count: 40, status, expectedDays: 9, received: null, idleDays: 3, cells: [],
})

function summary(extra: Partial<AutomationSummary> = {}): AutomationSummary {
  return {
    schemaVersion: 1,
    checkedAt: '2026-12-01T10:00:00+00:00',
    status: 'checked',
    sources: [
      source('card-a', ['card-a'], { policies: { card: { mode: 'allDebits', merchants: 0, since: '2026-11-01' } } }),
      source('bank-b', ['bank-b']),
      source('stored-card-a', ['card-a'], { kind: 'us-evidence', collection: 'manual', status: 'already_published' }),
      source('workbook-c', ['wallet-c'], { kind: 'banksalad-evidence', collection: 'manual' }),
      source('new-card', ['new-card'], { status: 'no_posted_activity' }),
    ],
    ledger: [
      { account: 'card-a', source: 'offline-simplefin-card', count: 30, last: '2026-11-28', oneTime: false },
      { account: 'card-a', source: 'reviewed-sample-statement', count: 5, last: '2026-06-01', oneTime: true },
      { account: 'old-card', source: 'reviewed-old-statement', count: 12, last: '2026-09-29', oneTime: true },
      { account: 'old-card', source: 'owner-reviewed-old-extras', count: 2, last: '2026-08-01', oneTime: true },
      { account: 'orphan', source: 'offline-simplefin-card', count: 4, last: '2026-10-01', oneTime: false },
    ],
    inbox: { accounts: ['issuer-d'], documentAccounts: ['card-a'], status: 'checked', reason: null, waiting: 1, through: { banksalad: '2026-11-30', samsung: '2026-11-22' } },
    ...extra,
  }
}

const ledgerCoverage = [
  coverage('card-a', 'current'), coverage('bank-b', 'behind', '2026-10-01'), coverage('wallet-c', 'current'),
  coverage('issuer-d', 'current'), coverage('old-card', 'dormant', '2026-05-01'), coverage('orphan', 'unknown'),
]

const byId = (report: ReturnType<typeof buildSpendingIntake>) => new Map(report.rows.map(row => [row.accountId, row]))

test('each account takes its most automated path and the duty that goes with it', () => {
  const rows = byId(buildSpendingIntake({ summary: summary(), fresh: true, coverage: ledgerCoverage, batches: [] }))
  // A manual backfill source does not hide the automatic path the same account has.
  assert.equal(rows.get('card-a')!.mode, 'autoApproval')
  assert.equal(rows.get('card-a')!.duty.kind, 'reviewLeftovers')
  assert.equal(rows.get('bank-b')!.mode, 'autoCollection')
  assert.equal(rows.get('bank-b')!.duty.kind, 'approveBatches')
  assert.equal(rows.get('wallet-c')!.mode, 'manualEnqueue')
  assert.equal(rows.get('wallet-c')!.duty.kind, 'enqueueWorkbook')
  assert.equal(rows.get('issuer-d')!.mode, 'inbox')
  // A fallback capture's rule only drops duplicates; it does not make the account approve itself.
  const fallback = summary({ sources: [source('card-e', ['card-e']), source('card-e-fallback', ['card-e'], { kind: 'snaptrade-fallback', policies: { fallback: { primary: 'card-e' } } })] })
  const fed = byId(buildSpendingIntake({ summary: fallback, fresh: true, coverage: [], batches: [] })).get('card-e')!
  assert.deepEqual([fed.mode, fed.duty.kind], ['autoCollection', 'approveBatches'])
  assert.deepEqual(rows.get('issuer-d')!.duty, { kind: 'dropInbox', files: ['banksalad', 'samsung'], through: { banksalad: '2026-11-30', samsung: '2026-11-22' } })
  assert.deepEqual(rows.get('card-a')!.imports.map(row => row.source), ['reviewed-sample-statement'])
})

test('an account fed only by one-time imports reads as manual only, never as automated', () => {
  const rows = byId(buildSpendingIntake({ summary: summary(), fresh: true, coverage: ledgerCoverage, batches: [] }))
  const old = rows.get('old-card')!
  assert.equal(old.mode, 'importOnly')
  assert.equal(old.duty.kind, 'importByHand')
  assert.equal(old.run, 'idle')
  assert.notEqual(SPENDING_INTAKE_MODE_TONE[old.mode], 'success')
  assert.deepEqual(old.imports.map(row => row.source), ['reviewed-old-statement', 'owner-reviewed-old-extras'])
  // Rows from a path that is no longer configured are not an import: there is no path.
  assert.equal(rows.get('orphan')!.mode, 'none')
  assert.equal(rows.get('orphan')!.duty.kind, 'setUpSource')
})

test('without the ledger source names an unfed account is unknown, not manual only', () => {
  const rows = byId(buildSpendingIntake({ summary: summary({ ledger: null }), fresh: true, coverage: ledgerCoverage, batches: [] }))
  assert.equal(rows.get('old-card')!.mode, 'unknown')
  assert.equal(rows.get('card-a')!.mode, 'autoApproval')
})

test('without a summary every account is unknown and only coverage is known', () => {
  const report = buildSpendingIntake({ summary: null, fresh: false, coverage: ledgerCoverage, batches: [] })
  assert.ok(report.rows.every(row => row.mode === 'unknown' && row.run === 'unknown'))
  assert.equal(report.rows.length, ledgerCoverage.length)
  assert.equal(report.behind, 1)
  assert.equal(report.needsPerson, 0)
})

test('waiting batches, inbox pairs and failed sources put the account first', () => {
  const failing = summary()
  failing.sources[1] = source('bank-b', ['bank-b'], { status: 'failed', reason: 'invalid_auto_bank_policy' })
  const report = buildSpendingIntake({
    summary: failing, fresh: true, coverage: ledgerCoverage,
    batches: [{ account: 'card-a', awaitingSince: '2026-11-30T09:00:00+00:00' }, { account: 'card-a', awaitingSince: '2026-11-29T09:00:00+00:00' }],
  })
  const rows = byId(report)
  assert.deepEqual(rows.get('card-a')!.waiting, [{ kind: 'batches', count: 2, since: '2026-11-29T09:00:00+00:00' }])
  assert.deepEqual(rows.get('bank-b')!.waiting, [{ kind: 'failed', source: 'bank-b', reason: 'invalid_auto_bank_policy' }])
  assert.equal(rows.get('bank-b')!.run, 'failed')
  assert.deepEqual(rows.get('issuer-d')!.waiting, [{ kind: 'inboxPairs', count: 1 }])
  assert.equal(rows.get('issuer-d')!.run, 'waiting')
  assert.equal(report.needsPerson, 3)
  assert.deepEqual(report.rows.slice(0, 3).map(row => row.waiting.length > 0), [true, true, true])
})

test('a stale summary never reports a run as finished, and keeps a failure it saw', () => {
  const failing = summary()
  failing.sources[1] = source('bank-b', ['bank-b'], { status: 'failed' })
  const rows = byId(buildSpendingIntake({ summary: failing, fresh: false, coverage: ledgerCoverage, batches: [] }))
  assert.equal(rows.get('card-a')!.run, 'stale')
  assert.equal(rows.get('bank-b')!.run, 'failed')
  assert.equal(rows.get('old-card')!.run, 'stale')
  assert.equal(SPENDING_INTAKE_RUN_TONE.stale, 'warning')
})

test('a status the page does not know is unknown, not ran', () => {
  const odd = summary({ sources: [source('card-a', ['card-a'], { status: 'something_new' })] })
  assert.equal(byId(buildSpendingIntake({ summary: odd, fresh: true, coverage: [], batches: [] })).get('card-a')!.run, 'unknown')
})

test('a configured source with no ledger rows yet shows no data', () => {
  const row = byId(buildSpendingIntake({ summary: summary(), fresh: true, coverage: ledgerCoverage, batches: [] })).get('new-card')!
  assert.equal(row.mode, 'autoCollection')
  assert.equal(row.coverage, 'noData')
  assert.equal(row.run, 'ran')
  assert.equal(row.through, null)
})

test('tones: unknown is never success and stale is a warning', () => {
  for (const mode of INTAKE_MODES) assert.ok(mode === 'autoApproval' || SPENDING_INTAKE_MODE_TONE[mode] !== 'success', mode)
  for (const run of INTAKE_RUN_STATES) assert.ok(run === 'ran' || SPENDING_INTAKE_RUN_TONE[run] !== 'success', run)
  assert.equal(SPENDING_INTAKE_MODE_TONE.unknown, 'neutral')
  assert.equal(SPENDING_INTAKE_RUN_TONE.unknown, 'neutral')
  assert.equal(SPENDING_INTAKE_COVERAGE_TONE.noData, 'neutral')
  assert.equal(SPENDING_INTAKE_RUN_TONE.failed, 'danger')
})

test('a BankSalad spending source reads as the inbox, needing only the BankSalad export', () => {
  const spending = source('spending-e', ['bank-e'], { kind: 'banksalad-evidence', collection: 'inbox', spending: { since: '2026-10-06' }, status: 'awaiting_review' })
  const rows = byId(buildSpendingIntake({
    summary: summary({ sources: [...summary().sources, spending], ledger: [...summary().ledger!,
      { account: 'bank-e', source: 'reviewed-sample-statement', count: 9, last: '2026-10-05', oneTime: true }] }),
    fresh: true, coverage: [...ledgerCoverage, coverage('bank-e', 'behind', '2026-10-05')], batches: [],
  }))
  const row = rows.get('bank-e')!
  // Its earlier rows are one-time imports, but it has a path now: never "manual only".
  assert.equal(row.mode, 'inbox')
  assert.deepEqual(row.duty, { kind: 'dropInbox', files: ['banksalad'], through: { banksalad: '2026-11-30', samsung: '2026-11-22' } })
  assert.equal(row.run, 'waiting')
  // A paired card still needs both files.
  assert.deepEqual((rows.get('issuer-d')!.duty as { files: string[] }).files, ['banksalad', 'samsung'])
  const parsed = parseAutomationSummary({ schemaVersion: 1, checkedAt: '2026-12-01T10:00:00Z', status: 'checked',
    sources: [{ key: 'spending-e', kind: 'banksalad-evidence', accounts: ['bank-e'], collection: 'inbox', status: 'queued',
      policies: {}, spending: { since: '2026-10-06' }, receivedAt: null }] })!
  assert.deepEqual([parsed.sources[0].collection, parsed.sources[0].spending], ['inbox', { since: '2026-10-06' }])
  assert.equal(spendingIntake.en.spendingKind('2026-10-06'), 'BankSalad spending, from 2026-10-06')
  assert.equal(spendingIntake.ko.spendingKind(null), '뱅크샐러드 지출')
})

test('both catalogs name every mode, run state and coverage state', () => {
  for (const language of ['en', 'ko'] as const) {
    const copy = spendingIntake[language]
    for (const mode of INTAKE_MODES) assert.ok(copy.modes[mode] && copy.modeDetail[mode], `${language} ${mode}`)
    for (const run of INTAKE_RUN_STATES) assert.ok(copy.runs[run], `${language} ${run}`)
  }
})

test('the adapter drops what it cannot read and marks an old summary stale', () => {
  assert.equal(parseAutomationSummary({ schemaVersion: 2, checkedAt: '2026-12-01T10:00:00Z', sources: [] }), null)
  assert.equal(parseAutomationSummary({ schemaVersion: 1, checkedAt: 'not a time', sources: [] }), null)
  const parsed = parseAutomationSummary({
    schemaVersion: 1, checkedAt: '2026-12-01T10:00:00Z', status: 'checked',
    sources: [{ key: 'card-a', kind: 'mystery', accounts: ['card-a', 7], collection: 'sometimes', status: 'checked',
      policies: { card: { mode: 'allDebits', merchants: 0, since: '2026-11-01' } }, receivedAt: 'yesterday' }, { key: 3 }],
    ledger: [{ account: 'card-a', source: 'reviewed-x', count: 2, last: '2026-11-01', oneTime: true }, { account: 'bad' }],
    inbox: { accounts: ['issuer-d'], waiting: 2, through: { banksalad: '2026-11-30', samsung: 'soon' },
      samsungPeriods: [{ start: '2026-10-01', end: '2026-10-31' }, { start: '2026-11-01', end: 'soon' }, 3] },
  })!
  assert.deepEqual(parsed.sources.map(item => [item.kind, item.collection, item.accounts, item.receivedAt]), [['unknown', 'unknown', ['card-a'], null]])
  assert.equal(parsed.ledger!.length, 1)
  assert.deepEqual(parsed.inbox!.through, { banksalad: '2026-11-30' })
  assert.deepEqual(parsed.inbox!.samsungPeriods, [{ start: '2026-10-01', end: '2026-10-31' }])
  assert.equal(parseAutomationSummary(summary())!.inbox!.samsungPeriods, undefined)

  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'automation-summary-'))
  try {
    const file = path.join(folder, 'automation-summary.json')
    assert.deepEqual(readAutomationSummary(file), { status: 'missing' })
    fs.writeFileSync(file, '{')
    assert.deepEqual(readAutomationSummary(file), { status: 'unreadable' })
    fs.writeFileSync(file, JSON.stringify(summary()))
    const now = Date.parse('2026-12-01T10:30:00Z')
    const fresh = readAutomationSummary(file, now)
    assert.equal(fresh.status === 'available' && fresh.fresh, true)
    const old = readAutomationSummary(file, now + 2 * 3_600_000)
    assert.equal(old.status === 'available' && old.fresh, false)
  } finally {
    fs.rmSync(folder, { recursive: true, force: true })
  }
})

test('a failed collection marks the account failed and waiting, though its pointer still reads as published', () => {
  const failed = summary({ sources: [source('card-a', ['card-a'], {
    dataThrough: '2026-11-29', lastAttempt: { status: 'failed', at: '2026-12-01T18:05:06Z', code: 'simplefin_request_failed' } })] })
  const row = byId(buildSpendingIntake({ summary: failed, fresh: true, coverage: ledgerCoverage, batches: [] })).get('card-a')!
  assert.equal(row.run, 'failed')
  assert.deepEqual(row.waiting, [{ kind: 'failed', source: 'card-a', reason: 'simplefin_request_failed' }])
})

test('an inbox that did not run is unknown, not ran', () => {
  const quiet = summary({ inbox: { ...summary().inbox!, status: 'unknown', waiting: 0 } })
  assert.equal(byId(buildSpendingIntake({ summary: quiet, fresh: true, coverage: ledgerCoverage, batches: [] })).get('issuer-d')!.run, 'unknown')
})

test('received dates: a published bank feed by its as-of day, a file only when it reaches its start, none when stale', () => {
  const packet = summary({
    sources: [
      source('card-a', ['card-a'], { dataThrough: '2026-11-29', lastAttempt: { status: 'failed', at: '2026-12-01T18:05:06Z' } }),
      source('waiting', ['card-w'], { dataThrough: '2026-11-30', status: 'awaiting_review' }),
      source('file-ok', ['wallet-c'], { kind: 'banksalad-evidence', collection: 'inbox', spending: { since: '2026-11-04' }, dataFrom: '2026-10-01', dataThrough: '2026-11-30' }),
      source('file-gap', ['wallet-g'], { kind: 'banksalad-evidence', collection: 'inbox', spending: { since: '2026-09-05' }, dataFrom: '2026-10-01', dataThrough: '2026-11-30' }),
    ],
    inbox: { accounts: ['issuer-d'], documentAccounts: [], status: 'checked', reason: null, waiting: 0, through: { banksalad: '2026-11-30', samsung: '2026-11-22' },
      samsungPeriods: [{ start: '2026-10-01', end: '2026-11-22' }] },
  })
  const received = receivedByAccount(packet, true)
  assert.deepEqual(received.get('card-a'), { through: '2026-11-29', basis: 'provider', failedAt: '2026-12-01T18:05:06Z' })
  assert.equal(received.has('card-w'), false, 'a capture waiting for approval is not in the ledger yet')
  assert.deepEqual(received.get('wallet-c'), { through: '2026-11-30', basis: 'file', failedAt: null })
  assert.equal(received.has('wallet-g'), false, 'an export that starts after the source does leaves a gap')
  assert.deepEqual(received.get('issuer-d'), { through: '2026-11-22', basis: 'file', failedAt: null }, 'both files must reach the day')
  assert.equal(receivedByAccount(packet, false).size, 0)
  assert.equal(receivedByAccount({ ...packet, inbox: { ...packet.inbox!, waiting: 1 } }, true).has('issuer-d'), false)
})

test('a paired card is received only up to a gap in the Samsung periods after its last ledger row', () => {
  const day = (first: string, last: string) => ({ start: first, end: last })
  const [september, october, november, december] = [day('2026-09-01', '2026-09-30'), day('2026-10-01', '2026-10-31'), day('2026-11-01', '2026-11-30'), day('2026-12-01', '2026-12-04')]
  const last: Record<string, string> = { 'card-one': '2026-10-20', 'card-two': '2026-12-02', 'card-new': '' }
  const packet = (samsungPeriods: ReturnType<typeof day>[] | undefined, ledger: AutomationSummary['ledger'] = Object.entries(last).filter(([, posted]) => posted)
    .flatMap(([account, posted]) => ['2026-05-05', posted].map((at, index) => ({ account, source: `source-${index}`, count: 1, last: at, oneTime: index === 0 })))) =>
    summary({ sources: [], ledger, inbox: { accounts: Object.keys(last), documentAccounts: [], status: 'checked', reason: null, waiting: 0,
      through: { banksalad: '2026-12-04', samsung: '2026-12-04' }, ...(samsungPeriods ? { samsungPeriods } : {}) } })
  const through = (...args: Parameters<typeof packet>) => {
    const received = receivedByAccount(packet(...args), true)
    return Object.keys(last).map(account => received.get(account)?.through)
  }
  // Per card: the first card's last row is in October, the second one's after the gap. A card without a row starts at the first file.
  assert.deepEqual(through([december, october]), ['2026-10-31', '2026-12-04', '2026-10-31'])
  assert.deepEqual(through([december, october, november]), ['2026-12-04', '2026-12-04', '2026-12-04'])
  // Overlapping files join too, and an old one-time file with a gap behind it takes nothing back.
  assert.deepEqual(through([day('2026-01-01', '2026-03-31'), october, day('2026-10-15', '2026-11-30'), december]).slice(0, 2), ['2026-12-04', '2026-12-04'])
  assert.deepEqual(through([september, december]).slice(0, 2), ['2026-10-20', '2026-12-04'])
  // Without the periods or the ledger dates nothing is claimed.
  assert.deepEqual(through(undefined), [undefined, undefined, undefined])
  assert.deepEqual(through([october, november, december], null), [undefined, undefined, undefined])

  const snapshot = { rows: [], coverage: [{ accountId: 'card-one', currency: 'KRW' as const, first: '2026-05-05', last: '2026-10-20', count: 2 }] }
  const months = (periods: ReturnType<typeof day>[]) => assessSpendingCoverage(snapshot, { today: '2026-12-05', months: 3, received: receivedByAccount(packet(periods), true) })
    .accounts[0].cells.map(cell => cell.status)
  assert.deepEqual(months([october, december]), ['covered', 'behind', 'behind'])
  assert.deepEqual(months([october, november, december]), ['covered', 'covered', 'covered'])
})

test('a source whose newest export changed nothing is judged like a published one', () => {
  const judge = (status: string) => {
    const packet = summary({ sources: [source('spending-c', ['wallet-c'], { kind: 'banksalad-evidence', collection: 'inbox', status,
      spending: { since: '2026-11-04' }, dataFrom: '2026-10-01', dataThrough: '2026-11-30' })] })
    const { run, waiting } = byId(buildSpendingIntake({ summary: packet, fresh: true, coverage: ledgerCoverage, batches: [] })).get('wallet-c')!
    return { run, waiting, received: receivedByAccount(packet, true).get('wallet-c') }
  }
  assert.equal(judge('already_published').run, 'ran')
  assert.deepEqual(judge('nothing_new'), judge('already_published'))
})

test('an export that lost the account reads as failed, and its coverage never as current', () => {
  const missing = source('spending-c', ['wallet-c'], { kind: 'banksalad-evidence', collection: 'inbox', status: 'account_missing',
    spending: { since: '2026-11-04' }, dataFrom: '2026-10-01', dataThrough: '2026-11-30' })
  const packet = summary({ sources: [missing], inbox: null })
  const received = receivedByAccount(packet, true)
  assert.equal(received.get('wallet-c'), null, 'the export says nothing about how far the account reaches')

  // Weekly rows up to two days ago: the rhythm alone would call the account current.
  const days = Array.from({ length: 10 }, (_, index) => new Date(Date.UTC(2026, 10, 29 - 7 * index)).toISOString().slice(0, 10)).reverse()
  const snapshot = {
    rows: days.map((day, index) => ({ id: String(index), accountId: 'wallet-c', postedDate: day, activityDate: day, currency: 'KRW' as const,
      amountMinor: -100, kind: 'purchase' as const, description: 'Sample' })),
    coverage: [{ accountId: 'wallet-c', currency: 'KRW' as const, first: days[0], last: days.at(-1)!, count: days.length }],
  }
  const assess = (map?: typeof received) => assessSpendingCoverage(snapshot, { today: '2026-12-01', received: map }).accounts
  assert.equal(assess()[0].status, 'current')
  assert.equal(assess(received)[0].status, 'unknown')

  const report = buildSpendingIntake({ summary: packet, fresh: true, coverage: assess(received), batches: [] })
  const row = byId(report).get('wallet-c')!
  assert.deepEqual([row.run, row.coverage], ['failed', 'unknown'])
  assert.deepEqual(row.waiting, [{ kind: 'failed', source: 'spending-c', reason: 'account_missing' }])
  assert.equal(report.needsPerson, 1)

  // Another source that did deliver the account still decides, in either order.
  const feed = source('feed', ['wallet-c'], { dataThrough: '2026-11-30' })
  for (const sources of [[missing, feed], [feed, missing]]) {
    assert.equal(receivedByAccount(summary({ sources }), true).get('wallet-c')?.through, '2026-11-30')
  }
})

test('the adapter keeps data dates and the last attempt, and drops malformed ones', () => {
  const parsed = parseAutomationSummary({ ...summary(), sources: [
    { ...source('a', ['a']), dataThrough: '2026-11-29', dataFrom: 'soon', lastAttempt: { status: 'failed', at: '2026-12-01T18:05:06Z', code: 'x' } },
    { ...source('b', ['b']), lastAttempt: { status: 'odd', at: 'now' } },
  ], inbox: { ...summary().inbox, status: 'later' } })!
  assert.equal(parsed.sources[0].dataThrough, '2026-11-29')
  assert.equal(parsed.sources[0].dataFrom, undefined)
  assert.deepEqual(parsed.sources[0].lastAttempt, { status: 'failed', at: '2026-12-01T18:05:06Z', code: 'x' })
  assert.equal(parsed.sources[1].lastAttempt, undefined)
  assert.equal(parsed.inbox!.status, 'unknown')
})

test('the adapter ignores the mail step the runner adds beside the sources', () => {
  const mail = { status: 'failed', reason: 'mail_unavailable', outcomes: { received: 1 } }
  const parsed = parseAutomationSummary({ ...summary(), mail })
  assert.ok(parsed)
  assert.deepEqual(parsed, parseAutomationSummary(summary()))
})
