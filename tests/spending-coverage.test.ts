import assert from 'node:assert/strict'
import test from 'node:test'
import { assessSpendingCoverage, expectedGapDays } from '../lib/domain/spending-coverage'
import type { SpendingSnapshot, SpendingViewRow } from '../lib/domain/spending-view'
import { spendingLinkedIssues } from '../lib/header-status'
import { SPENDING_COVERAGE_TONE } from '../lib/tone'
import { getPageCopy } from '../lib/ui-copy'

const addDays = (iso: string, days: number) => new Date(Date.parse(iso + 'T00:00:00Z') + days * 86_400_000).toISOString().slice(0, 10)

/** One synthetic row per posting day, `every` days apart, ending on `last`. */
function account(id: string, last: string, every: number, count: number, currency: 'USD' | 'KRW' = 'USD'): SpendingViewRow[] {
  return Array.from({ length: count }, (_, index) => {
    const date = addDays(last, -every * (count - 1 - index))
    return { id: `${id}-${index}`, accountId: id, postedDate: date, activityDate: date, currency, amountMinor: -100, kind: 'purchase', description: 'Store' }
  })
}

function snapshot(rows: SpendingViewRow[]): Pick<SpendingSnapshot, 'rows' | 'coverage'> {
  const coverage = new Map<string, SpendingSnapshot['coverage'][number]>()
  for (const row of rows) {
    const key = `${row.accountId}|${row.currency}`
    const entry = coverage.get(key)
    if (!entry) coverage.set(key, { accountId: row.accountId, currency: row.currency, first: row.postedDate, last: row.postedDate, count: 1 })
    else {
      entry.first = row.postedDate < entry.first ? row.postedDate : entry.first
      entry.last = row.postedDate > entry.last ? row.postedDate : entry.last
      entry.count += 1
    }
  }
  return { rows, coverage: [...coverage.values()] }
}

const today = '2026-12-20'

test('the expected gap is the 90th percentile of recent gaps, at least a week, and unknown with too few', () => {
  assert.equal(expectedGapDays(['2026-12-01', '2026-12-02', '2026-12-03'], '2026-12-03'), null)
  // Six 2-day gaps: a week is the floor.
  assert.equal(expectedGapDays(account('a', '2026-12-13', 2, 7).map(row => row.postedDate), '2026-12-13'), 7)
  // Nine 10-day gaps and one 30-day gap: the 90th percentile is 10, not the outlier.
  const days = [...account('b', '2026-11-01', 10, 10).map(row => row.postedDate), '2026-12-01']
  assert.equal(expectedGapDays(days, '2026-12-01'), 10)
  // Repeated days count once, and days more than a year before the last one are left out.
  assert.equal(expectedGapDays([...days, ...days, '2024-01-01'], '2026-12-01'), 10)
})

test('an account is behind once its idle days pass the expected gap plus three days', () => {
  const report = assessSpendingCoverage(snapshot([
    ...account('daily-late', '2026-12-02', 1, 40),
    ...account('daily-ok', '2026-12-17', 1, 40),
    ...account('edge', '2026-12-10', 1, 40),
    ...account('edge-over', '2026-12-09', 1, 40),
  ]), { today })
  const status = Object.fromEntries(report.accounts.map(row => [row.accountId, row.status]))
  // Expected 7 days (floor) + 3 grace: 10 idle days is still current, 11 is behind.
  assert.deepEqual(status, { 'daily-late': 'behind', 'daily-ok': 'current', edge: 'current', 'edge-over': 'behind' })
  assert.deepEqual(report.behind.map(row => row.accountId), ['daily-late', 'edge-over'], 'longest behind first')
  const late = report.accounts.find(row => row.accountId === 'daily-late')!
  assert.equal(late.idleDays, 18)
  assert.equal(late.expectedDays, 7)
})

test('a monthly account stays current within its own rhythm, and a long silence is dormant, not behind', () => {
  const report = assessSpendingCoverage(snapshot([
    ...account('monthly', '2026-11-30', 30, 10),
    ...account('closed', '2026-05-01', 2, 30),
    ...account('new', '2026-12-15', 3, 3),
  ]), { today })
  const byId = new Map(report.accounts.map(row => [row.accountId, row]))
  assert.equal(byId.get('monthly')!.status, 'current')
  assert.equal(byId.get('monthly')!.expectedDays, 30)
  assert.equal(byId.get('closed')!.status, 'dormant')
  assert.equal(byId.get('new')!.status, 'unknown')
  assert.equal(byId.get('new')!.expectedDays, null)
  assert.deepEqual(report.behind, [])
})

test('month cells: received before the last posting, behind after it only for a behind account', () => {
  const report = assessSpendingCoverage(snapshot([
    ...account('late', '2026-10-15', 1, 60),
    ...account('monthly', '2026-11-30', 30, 10),
    ...account('closed', '2026-05-01', 2, 30),
    ...account('new', '2026-12-15', 3, 3),
  ]), { today, months: 4 })
  assert.deepEqual(report.months, ['2026-09', '2026-10', '2026-11', '2026-12'])
  const cells = (id: string) => report.accounts.find(row => row.accountId === id)!.cells.map(cell => cell.status)
  // Late runs into October: October and later are behind, September is received.
  assert.deepEqual(cells('late'), ['covered', 'behind', 'behind', 'behind'])
  // November ends on the last posting; December is not yet due.
  assert.deepEqual(cells('monthly'), ['covered', 'covered', 'covered', 'unknown'])
  // A dormant account is outside its data after the last posting.
  assert.deepEqual(cells('closed'), ['outside', 'outside', 'outside', 'outside'])
  // Before the first transaction is outside; the month the data runs into is received.
  assert.deepEqual(cells('new'), ['outside', 'outside', 'outside', 'covered'])
  const late = report.accounts.find(row => row.accountId === 'late')!
  assert.deepEqual(late.cells.map(cell => cell.count), [30, 15, 0, 0])
})

test('an account in two currencies is one row, across both currencies', () => {
  const rows = [...account('both', '2026-12-18', 2, 20, 'USD'), ...account('both', '2026-12-01', 5, 3, 'KRW')]
  const [row] = assessSpendingCoverage(snapshot(rows), { today }).accounts
  assert.deepEqual(row.currencies, ['USD', 'KRW'])
  assert.equal(row.through, '2026-12-18')
  assert.equal(row.count, 23)
  assert.equal(row.status, 'current')
})

test('behind is warning, and unknown and dormant are never success', () => {
  assert.deepEqual(SPENDING_COVERAGE_TONE, { behind: 'warning', current: 'success', unknown: 'neutral', dormant: 'neutral' })
})

test('the header names behind accounts only when nothing else needs review, and never reads as clear', () => {
  for (const language of ['en', 'ko'] as const) {
    const copy = getPageCopy('spending', language)
    const base = { holds: 0, reviewIncomplete: false, missingFx: 0, reviewHref: '/spending/review#spending-holds', coverageHref: '/accounts#spending-coverage' }
    const behind = spendingLinkedIssues(copy, { ...base, behind: 2 }).status!
    assert.equal(behind.label, copy.statusBehind(2, '2'))
    assert.equal(behind.href, '/accounts#spending-coverage')
    assert.notEqual(behind.severity, 'ok')
    assert.equal(spendingLinkedIssues(copy, { ...base, holds: 1, behind: 2 }).status!.label, copy.statusHolds('1'))
    assert.equal(spendingLinkedIssues(copy, base).status!.severity, 'ok')
  }
  const en = getPageCopy('spending', 'en')
  assert.equal(en.statusBehind(1, '1'), '1 account behind')
  assert.match(en.behindLead(1, '1'), /^One account/)
  assert.match(en.behindLead(3, '3'), /^3 accounts/)
})

test('a received bank date decides: an unused card is current, a stalled feed is behind within days', () => {
  const rows = snapshot([...account('quiet-card', '2026-12-08', 1, 40), ...account('stalled', '2026-12-15', 1, 40)])
  const received = new Map([
    ['quiet-card', { through: '2026-12-19', basis: 'provider' as const, failedAt: null }],
    ['stalled', { through: '2026-12-16', basis: 'provider' as const, failedAt: '2026-12-20T18:05:06Z' }],
  ])
  const report = assessSpendingCoverage(rows, { today, received })
  const byId = new Map(report.accounts.map(row => [row.accountId, row]))
  // By rhythm alone the quiet card (12 idle days, 7 expected) would be behind and the stalled one current.
  assert.equal(assessSpendingCoverage(rows, { today }).accounts.find(row => row.accountId === 'quiet-card')!.status, 'behind')
  assert.equal(byId.get('quiet-card')!.status, 'current')
  assert.equal(byId.get('quiet-card')!.expectedDays, null)
  assert.equal(byId.get('stalled')!.status, 'behind', 'four days old is past the three-day allowance')
  assert.equal(byId.get('quiet-card')!.cells.at(-1)!.status, 'covered')
  assert.equal(byId.get('stalled')!.cells.at(-1)!.status, 'behind')
})

test('a received file date is current once it reaches the end of last month, and its months count as received', () => {
  const rows = snapshot(account('wallet', '2026-10-20', 5, 20, 'KRW'))
  const at = (through: string) => assessSpendingCoverage(rows, { today, received: new Map([['wallet', { through, basis: 'file' as const, failedAt: null }]]) }).accounts[0]
  assert.equal(at('2026-11-30').status, 'current')
  // November has no transactions but the file covers it.
  assert.deepEqual(at('2026-11-30').cells.slice(-2).map(cell => cell.status), ['covered', 'unknown'])
  assert.equal(at('2026-11-29').status, 'behind')
  assert.deepEqual(at('2026-11-29').cells.slice(-2).map(cell => cell.status), ['behind', 'behind'])
  assert.notEqual(at('2026-11-30').status, 'dormant')
})

test('the copy names the received detail in both languages', () => {
  for (const language of ['en', 'ko'] as const) {
    const detail = getPageCopy('spending', language).coverageDetail
    assert.ok(detail.received.provider('2026-12-19').includes('2026-12-19'))
    assert.ok(detail.received.file('2026-11-30').includes('2026-11-30'))
    assert.ok(detail.quiet('2026-12-08').includes('2026-12-08'))
    assert.ok(detail.collectionFailed && detail.fileDue)
  }
})
