import assert from 'node:assert/strict'
import test from 'node:test'

import type { Benefit, CardDefinition, CreditBenefit } from '../lib/domain/card-benefits'
import { buildCardUse, type CardStatus, type Mark, type QueuedCredit } from '../lib/domain/card-use'
import type { SpendingHold, SpendingSnapshot, SpendingViewRow } from '../lib/domain/spending-view'

const source = { url: 'https://example.com/terms', checkedOn: '2025-01-01', state: 'confirmed' as const }
const named = (text: string) => ({ en: text, ko: text })

const credit = (over: Partial<CreditBenefit> = {}): CreditBenefit => ({
  id: 'dining', type: 'credit', period: 'month', name: named('Dining'), amountMinor: 2000,
  startsOn: '2025-10-01', detect: ['Example  Credit'], source, ...over,
})

const card = (benefits: Benefit[], over: Partial<CardDefinition> = {}): CardDefinition => ({
  id: 'example', accountId: 'a', name: named('Example Card'), currency: 'USD', openedOn: '2025-02-10',
  fee: { amountMinor: 42000, nextOn: '2026-03-01' }, benefits, downgradeTo: null, ...over,
})

let ids = 0
const row = (date: string, amountMinor: number, description = 'ISSUER EXAMPLE CREDIT', over: Partial<SpendingViewRow> = {}): SpendingViewRow => ({
  id: `r${++ids}`, accountId: 'a', postedDate: date, activityDate: date, currency: 'USD', amountMinor,
  kind: 'other', description, ...over,
})

const hold = (date: string | null, amountMinor: number | null, description?: string): SpendingHold => ({
  accountId: 'a', source: 'simplefin', row: 1, date, currency: 'USD', amountMinor, reason: 'unreviewed_transaction', description,
})

const mark = (over: Partial<Mark> = {}): Mark => ({
  id: 'm1', cardId: 'example', benefitId: 'dining', kind: 'used', date: '2025-11-05', ...over,
})

type Options = {
  benefits?: Benefit[]; card?: Partial<CardDefinition>; rows?: SpendingViewRow[]; holds?: SpendingHold[]
  queued?: QueuedCredit[]; marks?: Mark[]; assignments?: Record<string, string>
  today?: string; through?: string | null; first?: string; snapshot?: null
}

function build(options: Options = {}) {
  const today = options.today ?? '2025-11-20'
  const snapshot: SpendingSnapshot | null = options.snapshot === null ? null : {
    rows: options.rows ?? [], holds: options.holds ?? [], reviewIncomplete: false,
    coverage: [{ accountId: 'a', currency: 'USD', first: options.first ?? '2025-01-01', last: today, count: 1 }],
  }
  const through = options.through === undefined ? today : options.through
  const status: CardStatus = { version: 1, marks: options.marks ?? [], assignments: options.assignments ?? {} }
  return buildCardUse({
    file: { version: 1, cards: [card(options.benefits ?? [credit()], options.card)], programs: [] },
    status, snapshot, queued: options.queued ?? [], today,
    received: new Map(through ? [['a', { through, basis: 'provider' as const, failedAt: null }]] : []),
  })
}

const benefit = (options: Options = {}) => build(options).cards[0].benefits[0]
const periodOf = (options: Options, key: string) => benefit(options).periods.find(period => period.key === key)!
const november = (options: Options) => periodOf(options, '2025-11')
const october = (options: Options) => periodOf(options, '2025-10')

test('rows with the detection text add up to a used credit', () => {
  const options = { benefits: [credit({ amountMinor: 700 })], rows: [row('2025-11-03', 413), row('2025-11-09', 287)] }
  assert.equal(november(options).state, 'used')
  assert.equal(november(options).detectedMinor, 700)
})

test('a row on another account, currency or text is not counted', () => {
  const rows = [
    row('2025-11-03', 2000, 'ISSUER EXAMPLE CREDIT', { accountId: 'other' }),
    row('2025-11-04', 2000, 'ISSUER EXAMPLE CREDIT', { currency: 'KRW' }),
    row('2025-11-05', 2000, 'COFFEE SHOP'),
  ]
  assert.equal(november({ rows }).state, 'unused')
})

test('a late credit may belong to the month before, and can be assigned there', () => {
  const late = row('2025-11-02', 1100)
  const before = november({ rows: [late] })
  assert.equal(before.state, 'partly')
  assert.equal(before.detectedMinor, 1100)
  assert.deepEqual(before.mayBelongTo, { periodKey: '2025-10', rowIds: [late.id] })

  const assigned = { rows: [late], assignments: { [late.id]: '2025-10' } }
  assert.equal(october(assigned).state, 'partly')
  assert.equal(october(assigned).detectedMinor, 1100)
  assert.equal(november(assigned).detectedMinor, 0)
  assert.equal(november(assigned).mayBelongTo, undefined)
})

test('a row dated after the first two weeks is not ambiguous', () => {
  assert.equal(november({ rows: [row('2025-11-15', 1100)] }).mayBelongTo, undefined)
})

test('an amount above the maximum moves back one period when that has room', () => {
  const options = { rows: [row('2025-11-03', 3000)] }
  assert.deepEqual([november(options).detectedMinor, november(options).state], [2000, 'used'])
  assert.deepEqual([october(options).detectedMinor, october(options).state], [1000, 'partly'])

  const full = { rows: [row('2025-10-20', 2000), row('2025-11-03', 3000)] }
  assert.equal(november(full).detectedMinor, 3000)
  assert.equal(october(full).detectedMinor, 2000)
})

test('an assigned row is not moved', () => {
  const big = row('2025-11-03', 3000)
  const options = { rows: [big], assignments: { [big.id]: '2025-11' } }
  assert.equal(november(options).detectedMinor, 3000)
  assert.equal(october(options).detectedMinor, 0)
})

test('a credit taken back lowers the used amount and never below zero', () => {
  const options = { rows: [row('2025-11-03', 2000), row('2025-11-09', -2000)] }
  assert.equal(november(options).detectedMinor, 0)
  assert.equal(november(options).state, 'unused')
  assert.equal(november({ rows: [row('2025-11-09', -2000)] }).detectedMinor, 0)
})

test('nothing found is not called unused until the data has arrived', () => {
  assert.deepEqual([november({ through: null }).state, november({ through: null }).reason], ['not-confirmed', 'no-received-date'])
  assert.equal(november({ through: '2025-11-17' }).state, 'unused')
  assert.deepEqual([november({ through: '2025-11-16' }).state, november({ through: '2025-11-16' }).reason], ['not-confirmed', 'old-feed'])
  assert.deepEqual([october({ through: '2025-11-13' }).state, october({ through: '2025-11-13' }).reason], ['not-confirmed', 'not-yet-received'])
  assert.equal(october({ through: '2025-11-14' }).state, 'missed')
})

test('without a snapshot or a ledger account nothing is called unused', () => {
  assert.equal(november({ snapshot: null }).reason, 'no-snapshot')
  const manual = { card: { accountId: null } }
  assert.deepEqual([november(manual).state, november(manual).reason], ['not-confirmed', 'no-account'])
  assert.equal(november({ ...manual, marks: [mark({ amountMinor: 2000 })] }).state, 'used')
})

test('an unapproved credit counts as used and says so', () => {
  const held = november({ holds: [hold('2025-11-08', 2000, 'ISSUER EXAMPLE CREDIT')] })
  assert.deepEqual([held.state, held.unapprovedMinor], ['used', 2000])
  const queued = november({ queued: [{ accountId: 'a', date: '2025-11-08', amountMinor: 2000, description: 'ISSUER EXAMPLE CREDIT' }] })
  assert.deepEqual([queued.state, queued.unapprovedMinor], ['used', 2000])
})

test('one credit seen as a row, a held copy and a queued copy counts once', () => {
  const posted = row('2025-11-08', 2000, 'ISSUER EXAMPLE CREDIT', { activityDate: '2025-11-07' })
  const options = {
    rows: [posted],
    holds: [hold('2025-11-08', 2000, 'issuer example credit')],
    queued: [{ accountId: 'a', date: '2025-11-08', amountMinor: 2000, description: 'ISSUER  EXAMPLE CREDIT' }],
  }
  assert.deepEqual([november(options).detectedMinor, november(options).unapprovedMinor], [2000, 0])
})

test('two equal credits on one day stay two', () => {
  const options = { benefits: [credit({ amountMinor: 700 })], rows: [row('2025-11-08', 350), row('2025-11-08', 350)] }
  assert.equal(november(options).detectedMinor, 700)
})

test('an undated unapproved credit goes to the current period', () => {
  assert.equal(november({ holds: [hold(null, 2000, 'ISSUER EXAMPLE CREDIT')] }).state, 'used')
})

test('only a held row that could be the credit blocks the verdict', () => {
  assert.equal(november({ holds: [hold('2025-11-08', 1100, 'GROCERY')] }).state, 'unused')
  assert.equal(november({ holds: [hold('2025-11-08', -1100)] }).state, 'unused')
  for (const unknown of [hold('2025-11-08', null), hold(null, 900)]) {
    const result = november({ holds: [unknown] })
    assert.deepEqual([result.state, result.reason], ['not-confirmed', 'held-row'])
  }
})

test('a period before the first ledger row has no record', () => {
  assert.equal(october({ first: '2025-11-01' }).state, 'no-record')
})

test('a mark that names a detected credit is not added to it', () => {
  const options = { rows: [row('2025-11-03', 1100)], marks: [mark({ amountMinor: 1100, sameAsDetected: true })] }
  assert.deepEqual([november(options).markedMinor, november(options).state], [0, 'partly'])
})

test('a mark for a chosen period stays there', () => {
  const options = { marks: [mark({ amountMinor: 2000, periodKey: '2025-10' })] }
  assert.equal(october(options).state, 'used')
  assert.equal(november(options).markedMinor, 0)
})

test('an assignment naming a missing row is ignored', () => {
  assert.equal(november({ assignments: { gone: '2025-10' } }).state, 'unused')
})

test('the year counts the periods of this calendar year, capped at each maximum', () => {
  const result = benefit({ rows: [row('2025-10-03', 900), row('2025-11-03', 2000), row('2025-11-04', 2000)], assignments: {} })
  assert.deepEqual(result.year, { usedMinor: 4000, availableMinor: 4000 })
})

test('a credit ending soon is listed with what is left', () => {
  const december = { today: '2025-12-20' }
  assert.deepEqual(build(december).todos, [
    { kind: 'credit', cardId: 'example', benefitId: 'dining', due: '2025-12-31', leftMinor: 2000, state: 'unused' },
  ])
  assert.deepEqual(build({ today: '2025-12-10' }).todos, [])
  assert.deepEqual(build({ ...december, rows: [row('2025-12-03', 2000)] }).todos, [])
})

test('a yearly opt-in is listed until a mark or a credit of this year shows it', () => {
  const yearly = { benefits: [credit({ enrolment: 'yearly' })] }
  const optIns = (options: Options) => build({ ...yearly, ...options }).todos.filter(todo => todo.kind === 'opt-in')
  assert.deepEqual(optIns({}), [{ kind: 'opt-in', cardId: 'example', benefitId: 'dining', due: '2025-11-30' }])
  assert.equal(optIns({ marks: [mark({ kind: 'enrolled', date: '2025-01-05' })] }).length, 0)
  assert.equal(optIns({ marks: [mark({ kind: 'enrolled', date: '2024-12-05' })] }).length, 1)
  assert.equal(optIns({ rows: [row('2025-11-03', 500)] }).length, 0)
  assert.equal(benefit({ ...yearly }).enrolled, false)
  assert.equal(benefit({}).enrolled, null)
})

test('an award is listed from 90 days before it expires and cleared when used', () => {
  const night: Benefit = { id: 'night', type: 'award', period: 'card-year', name: named('Night'), count: 1,
    arrivesAfterFeeDays: [30, 60], validMonths: 12, source }
  const received = mark({ benefitId: 'night', kind: 'received', date: '2026-07-01' })
  const at = (today: string, marks: Mark[] = [received]) => build({ benefits: [night], marks, today })

  const result = at('2027-04-02').cards[0].benefits[0]
  assert.deepEqual([result.receivedOn, result.expiresOn, result.periods.length], ['2026-07-01', '2027-07-01', 0])
  assert.deepEqual(result.arrives, { from: '2026-03-31', to: '2026-04-30' })
  assert.deepEqual(at('2027-04-02').todos, [{ kind: 'award-expiry', cardId: 'example', benefitId: 'night', due: '2027-07-01' }])
  assert.deepEqual(at('2027-04-01').todos, [])
  assert.deepEqual(at('2027-07-02').todos, [])
  const used = mark({ id: 'm2', benefitId: 'night', kind: 'used', date: '2026-09-01' })
  assert.equal(at('2027-04-02', [received, used]).cards[0].benefits[0].expiresOn, null)
})

test('an assigned credit is named on the period that holds it', () => {
  const late = row('2025-11-02', 1100)
  const options = { rows: [late], assignments: { [late.id]: '2025-10' } }
  assert.deepEqual(october(options).assignedRowIds, [late.id])
  assert.equal(november(options).assignedRowIds, undefined)
})

test('the snapshot is not changed', () => {
  const rows = [row('2025-11-02', 3000)].map(item => Object.freeze(item))
  const holds = [hold('2025-11-08', 500, 'EXAMPLE CREDIT')].map(item => Object.freeze(item))
  assert.doesNotThrow(() => build({ rows: Object.freeze(rows) as SpendingViewRow[], holds: Object.freeze(holds) as SpendingHold[] }))
})

test('a held credit without an amount leaves the period unconfirmed', () => {
  const result = november({ holds: [hold(null, null, 'ISSUER EXAMPLE CREDIT')] })
  assert.deepEqual([result.state, result.reason], ['not-confirmed', 'held-row'])
})

test('a reversal comes off the credit it reverses, whenever it posts', () => {
  const today = '2025-12-20'
  const again = { today, rows: [row('2025-11-20', 2000), row('2025-12-02', -2000), row('2025-12-10', 2000)] }
  assert.deepEqual([november(again).detectedMinor, periodOf(again, '2025-12').state], [0, 'used'])
  assert.equal(november({ today, rows: [row('2025-11-20', 2000), row('2025-12-02', -2000)] }).detectedMinor, 0)
  assert.equal(november({ today, rows: [row('2025-11-20', 2000), row('2025-12-02', -500)] }).detectedMinor, 1500)
})

test('a credit early in January that may be last year\'s does not show this year\'s opt-in', () => {
  const late = row('2026-01-02', 500)
  const base = { benefits: [credit({ enrolment: 'yearly' })], rows: [late], today: '2026-01-10' }
  assert.equal(benefit(base).enrolled, false)
  assert.equal(benefit({ ...base, assignments: { [late.id]: '2025-12' } }).enrolled, false)
  assert.equal(benefit({ ...base, assignments: { [late.id]: '2026-01' } }).enrolled, true)
  assert.equal(benefit({ ...base, rows: [row('2025-12-05', 2000), row('2026-01-02', 500)] }).enrolled, true)
})

test('each award grant keeps its own expiry until its own count is used', () => {
  const award = (count: number): Benefit => ({ id: 'night', type: 'award', period: 'card-year', name: named('Night'),
    count, validMonths: 12, source })
  const entry = (id: string, kind: Mark['kind'], date: string) => mark({ id, benefitId: 'night', kind, date })
  const expires = (count: number, today: string, marks: Mark[]) =>
    build({ benefits: [award(count)], marks, today }).cards[0].benefits[0].expiresOn

  const pair = [entry('g', 'received', '2026-04-10'), entry('u1', 'used', '2026-08-01')]
  assert.equal(expires(2, '2027-01-05', pair), '2027-04-10')
  assert.equal(expires(2, '2027-01-05', [...pair, entry('u2', 'used', '2026-09-01')]), null)

  const two = [entry('g1', 'received', '2026-07-01'), entry('g2', 'received', '2027-06-15')]
  assert.equal(expires(1, '2027-06-24', two), '2027-07-01')
  assert.equal(expires(1, '2027-07-02', two), '2028-06-15')
  assert.equal(expires(1, '2027-06-24', [...two, entry('u', 'used', '2027-06-20')]), '2028-06-15')
})

test('a partly used credit on an old feed is listed as unconfirmed', () => {
  const options = { today: '2025-12-30', through: '2025-12-05', rows: [row('2025-12-03', 500)] }
  const december = periodOf(options, '2025-12')
  assert.deepEqual([december.state, december.reason], ['partly', 'old-feed'])
  assert.equal(build(options).todos[0].unconfirmed, true)
  assert.equal(build({ ...options, through: '2025-12-30' }).todos[0].unconfirmed, undefined)
  assert.equal(periodOf({ card: { accountId: null }, marks: [mark({ amountMinor: 500 })] }, '2025-11').reason, undefined)
})

test('a benefit says how far its card data reaches', () => {
  assert.equal(benefit({}).through, '2025-11-20')
  assert.equal(benefit({ through: null }).through, null)
})
