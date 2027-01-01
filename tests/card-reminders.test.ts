import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

import { dueReminders, reminderText } from '../scripts/card-reminders'
import type { Benefit, CardFile } from '../lib/domain/card-benefits'
import { buildCardUse, type Mark, type QueuedCredit } from '../lib/domain/card-use'
import type { SpendingViewRow } from '../lib/domain/spending-view'
import { readCardInputs } from '../lib/spending/card-inputs'

const source = { url: 'https://example.com/terms', checkedOn: '2026-01-01', state: 'confirmed' as const }
const dining: Benefit = { id: 'dining', type: 'credit', period: 'month', name: { en: 'Dining credit', ko: '식당 크레딧' },
  amountMinor: 2000, startsOn: '2026-12-01', detect: ['example credit'], source }
const night: Benefit = { id: 'night', type: 'award', period: 'card-year', name: { en: 'Free night', ko: '무료 숙박권' },
  count: 1, validMonths: 12, source }
const file = (benefits: Benefit[]): CardFile => ({ version: 1, programs: [], cards: [{
  id: 'example', accountId: 'ledger-account-77', name: { en: 'Example Card', ko: '예시 카드' }, currency: 'USD',
  openedOn: '2026-02-10', fee: { amountMinor: 42000 }, benefits, downgradeTo: null,
}] })

type Options = { benefits?: Benefit[]; today: string; rows?: SpendingViewRow[]; queued?: QueuedCredit[]; marks?: Mark[]; through?: string }

function reminders(options: Options) {
  const cards = file(options.benefits ?? [dining])
  const use = buildCardUse({
    file: cards, status: { version: 1, marks: options.marks ?? [], assignments: {} }, today: options.today,
    snapshot: { rows: options.rows ?? [], holds: [], reviewIncomplete: false, coverage: [] },
    queued: options.queued ?? [],
    received: new Map([['ledger-account-77', { through: options.through ?? options.today, basis: 'provider', failedAt: null }]]),
  })
  const due = dueReminders(use, options.today)
  return { due, text: reminderText(due, cards) }
}

const days = (dates: string[], options: Omit<Options, 'today'> = {}) =>
  dates.filter(today => reminders({ ...options, today }).due.length > 0)

test('an unused credit is reminded ten, three and one days before its period ends', () => {
  assert.deepEqual(days(['2026-12-20', '2026-12-21', '2026-12-22', '2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31']),
    ['2026-12-21', '2026-12-28', '2026-12-30'])
})

test('a used or waiting credit is not reminded', () => {
  const used: SpendingViewRow = { id: 'r1', accountId: 'ledger-account-77', postedDate: '2026-12-03', activityDate: '2026-12-03',
    currency: 'USD', amountMinor: 2000, kind: 'other', description: 'EXAMPLE CREDIT' }
  assert.deepEqual(days(['2026-12-21'], { rows: [used] }), [])
  assert.deepEqual(days(['2026-12-21'], {
    queued: [{ accountId: 'ledger-account-77', date: '2026-12-03', amountMinor: 2000, description: 'EXAMPLE CREDIT' }],
  }), [])
})

test('a credit whose data has not arrived is still reminded, and says so', () => {
  const { due, text } = reminders({ today: '2026-12-28', through: '2026-12-01' })
  assert.equal(due.length, 1)
  assert.match(text, /사용 여부 확인 안 됨/)
  assert.doesNotMatch(reminders({ today: '2026-12-28' }).text, /확인 안 됨/)
})

test('the message names the card, benefit, amount and last day, and nothing private', () => {
  const { text } = reminders({ today: '2026-12-28' })
  for (const part of ['예시 카드', '식당 크레딧', '$20.00', '12월 31일', '3일']) assert.ok(text.includes(part), part)
  assert.doesNotMatch(text, /ledger-account-77|example credit/i)
})

test('a yearly opt-in is reminded on January 1 and before January ends', () => {
  const optIn: Benefit = { ...dining, startsOn: '2026-01-01', enrolment: 'yearly' }
  const optedIn = (today: string) => reminders({ today, benefits: [optIn] }).due.some(item => item.kind === 'opt-in')
  assert.deepEqual(['2027-01-01', '2027-01-02', '2027-01-21', '2027-01-28', '2027-01-30', '2027-02-18'].filter(optedIn),
    ['2027-01-01', '2027-01-21', '2027-01-28', '2027-01-30'])
  assert.match(reminders({ today: '2027-01-01', benefits: [optIn] }).text, /등록/)
})

test('an award is reminded 90, 30 and 7 days before it expires', () => {
  const marks: Mark[] = [{ id: 'm', cardId: 'example', benefitId: 'night', kind: 'received', date: '2026-07-01' }]
  assert.deepEqual(days(['2027-04-02', '2027-04-03', '2027-06-01', '2027-06-24'], { benefits: [night], marks }),
    ['2027-04-02', '2027-06-01', '2027-06-24'])
})

test('nothing due gives no message', () => {
  assert.equal(reminders({ today: '2026-12-10' }).text, '')
})

// The inputs the job and the page read, from a state directory.
const checkedAt = new Date().toISOString()
const rows = [{ row: 3, day: '2026-12-05', amount: 2000, description: 'EXAMPLE CREDIT', reason: 'unreviewed_transaction', kinds: [] },
  { row: 4, reason: 'unreviewed_transaction', kinds: [] }]
const queue = { checkedAt, unreadable: [], batches: [{ key: 'k', source: 's', account: 'card-a', currency: 'USD', rows,
  ready: [{ date: '2026-12-06', amount: 500, description: 'EXAMPLE OTHER', kind: 'other' }] }] }
const summary = { schemaVersion: 1, checkedAt, status: 'checked', ledger: [], inbox: null, sources: [
  { key: 's', kind: 'simplefin', accounts: ['card-a'], status: 'awaiting_review', receivedAt: checkedAt, dataThrough: '2026-12-07' },
] }
const snapshot = { version: 1, asOf: '2026-12-07', snapshot: { rows: [], coverage: [], holds: [], reviewIncomplete: false } }

function stateDir(files: Record<string, unknown>) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'card-inputs-'))
  for (const [name, value] of Object.entries(files)) {
    const target = path.join(folder, 'spending-readonly', name)
    fs.mkdirSync(path.dirname(target), { recursive: true })
    fs.writeFileSync(target, JSON.stringify(value))
  }
  return folder
}

test('waiting rows are queued credits and a capture awaiting review counts as received', () => {
  const inputs = readCardInputs(stateDir({
    'snapshot.json': snapshot, 'owner-review/batch-queue.json': queue, 'owner-review/automation-summary.json': summary,
  }))
  assert.deepEqual(inputs.problems, [])
  assert.deepEqual(inputs.queued, [
    { accountId: 'card-a', date: '2026-12-05', amountMinor: 2000, description: 'EXAMPLE CREDIT' },
    { accountId: 'card-a', date: '2026-12-06', amountMinor: 500, description: 'EXAMPLE OTHER' },
  ])
  assert.equal(inputs.received.get('card-a')?.through, '2026-12-07')
})

test('an input that cannot be read is named', () => {
  const inputs = readCardInputs(stateDir({}))
  assert.equal(inputs.snapshot, null)
  assert.deepEqual(inputs.problems, ['snapshot.json', 'batch-queue.json', 'automation-summary.json'])
})

test('the job is silent without a benefit file and fails loudly without its inputs', () => {
  const folder = stateDir({})
  const run = (benefits: string) => spawnSync('node_modules/.bin/tsx',
    ['scripts/card-reminders.ts', '--state', folder, '--today', '2026-12-28'],
    { encoding: 'utf8', env: { ...process.env, CARD_BENEFITS_PATH: benefits, CARD_STATUS_PATH: path.join(folder, 'card-status.json') } })

  const quiet = run(path.join(folder, 'absent.json'))
  assert.deepEqual([quiet.status, quiet.stdout], [0, ''])
  const blind = run(path.resolve('data/card-benefits.example.json'))
  assert.equal(blind.status, 1)
  assert.match(blind.stdout, /확인하지 못했습니다.*snapshot\.json/)
})

test('a partly used credit on an old feed is reminded with the caveat', () => {
  const part: SpendingViewRow = { id: 'r2', accountId: 'ledger-account-77', postedDate: '2026-12-03', activityDate: '2026-12-03',
    currency: 'USD', amountMinor: 500, kind: 'other', description: 'EXAMPLE CREDIT' }
  assert.match(reminders({ today: '2026-12-28', rows: [part], through: '2026-12-05' }).text, /사용 여부 확인 안 됨/)
})

test('a capture awaiting review does not count as received when its rows cannot be read', () => {
  const inputs = readCardInputs(stateDir({
    'snapshot.json': snapshot, 'owner-review/automation-summary.json': summary,
    'owner-review/batch-queue.json': { checkedAt, unreadable: [{ source: 's', reason: 'invalid_preview' }], batches: [] },
  }))
  assert.equal(inputs.received.get('card-a'), undefined)
})
