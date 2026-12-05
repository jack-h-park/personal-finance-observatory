import assert from 'node:assert/strict'
import test from 'node:test'
import {
  buildCoverageCalendar,
  coveredRuns,
  resolveCoverageWindow,
  type CoverageCalendar,
  type CoverageCalendarRowInput,
  type CoveragePeriod,
  type CoverageWindow,
} from '../lib/application/coverage-calendar'

const build = (rows: CoverageCalendarRowInput[], today = '2026-06-15', months: CoverageWindow = 12) => buildCoverageCalendar({ rows }, { today, months })
const row = (over: Partial<CoverageCalendarRowInput>): CoverageCalendarRowInput => ({ id: 'bankCma:Example Bank|Checking', group: 'bankCma', label: 'Example Bank Checking', periods: [], receiptState: 'declared', disputedSources: [], ...over })
const declared = (start: string, end: string, source = 'statement-****-20260131.pdf'): CoveragePeriod => ({ start, end, basis: 'declared', source, sha256Prefix: 'abcdef12' })
const confirmed = (end: string, source = 'confirm.csv'): CoveragePeriod => ({ start: null, end, basis: 'confirmed', source })
const status = (cal: CoverageCalendar, month: string) => cal.rows[0].cells.find(c => c.month === month)!
const statuses = (cal: CoverageCalendar, months: string[]) => months.map(month => status(cal, month).status)

test("the window ends with today's month: 12, 24 and 36 months", () => {
  const cal = build([])
  assert.equal(cal.months.length, 12)
  assert.equal(cal.months[0], '2025-07')
  assert.equal(cal.months.at(-1), '2026-06')
  assert.equal(build([], '2026-06-15', 24).months[0], '2024-07')
  assert.equal(build([], '2026-06-15', 36).months[0], '2023-07')
  assert.deepEqual(cal.rows, [])
})

test('an invalid today throws', () => {
  assert.throws(() => build([], '2026-02-30'), RangeError)
  assert.throws(() => build([], 'today'), RangeError)
})

test('one declared period covers whole months', () => {
  const cal = build([row({ periods: [declared('2026-01-01', '2026-03-31')] })])
  for (const [month, days] of [['2026-01', 31], ['2026-02', 28], ['2026-03', 31]] as const) {
    const cell = status(cal, month)
    assert.equal(cell.status, 'covered')
    assert.equal(cell.coveredDays, days)
    assert.equal(cell.daysInRange, days)
  }
  assert.equal(status(cal, '2026-04').status, 'missing')
  assert.equal(status(cal, '2026-05').status, 'missing')
  assert.equal(status(cal, '2026-06').status, 'outside')
  for (const month of ['2025-07', '2025-08', '2025-09', '2025-10', '2025-11', '2025-12']) {
    assert.equal(status(cal, month).status, 'outside')
    assert.equal(status(cal, month).daysInRange, 0)
  }
  assert.equal(cal.rows[0].expectationRecorded, false)
})

test('a period starting mid-month is partial then covered', () => {
  const cal = build([row({ historyFrom: '2026-01-01', periods: [declared('2026-01-15', '2026-02-28')] })])
  assert.equal(status(cal, '2026-01').status, 'partial')
  assert.equal(status(cal, '2026-01').coveredDays, 17)
  assert.equal(status(cal, '2026-01').daysInRange, 31)
  assert.equal(status(cal, '2026-02').status, 'covered')
})

test('a gap between periods is missing', () => {
  const cal = build([row({ periods: [declared('2026-01-01', '2026-01-31'), declared('2026-03-01', '2026-03-31')] })])
  assert.equal(status(cal, '2026-02').status, 'missing')
  assert.deepEqual(status(cal, '2026-02').sources, [])
})

test('historyFrom before the first period makes those months missing; without it they are outside', () => {
  const withHistory = build([row({ historyFrom: '2025-10-01', periods: [declared('2026-01-01', '2026-01-31')] })])
  assert.deepEqual(statuses(withHistory, ['2025-10', '2025-11', '2025-12']), ['missing', 'missing', 'missing'])
  assert.deepEqual(statuses(withHistory, ['2025-07', '2025-08', '2025-09']), ['outside', 'outside', 'outside'])
  assert.equal(withHistory.rows[0].expectationRecorded, true)
  const without = build([row({ periods: [declared('2026-01-01', '2026-01-31')] })])
  assert.deepEqual(statuses(without, ['2025-10', '2025-11', '2025-12']), ['outside', 'outside', 'outside'])
  assert.equal(without.rows[0].expectationRecorded, false)
})

test('a historyFrom after today puts every month outside', () => {
  const cal = build([row({ historyFrom: '2027-01-01', periods: [declared('2026-01-01', '2026-01-31')] })])
  assert.ok(cal.rows[0].cells.every(cell => cell.status === 'outside'))
  assert.equal(cal.rows[0].expectationRecorded, true)
})

test('historyFrom with no periods is missing from that month on, up to the running month', () => {
  const cal = build([row({ historyFrom: '2026-04-01', periods: [], receiptState: 'declared' })])
  assert.deepEqual(statuses(cal, ['2026-04', '2026-05', '2026-06']), ['missing', 'missing', 'outside'])
  assert.ok(cal.rows[0].cells.filter(cell => cell.month < '2026-04').every(cell => cell.status === 'outside'))
})

test('retiredOn mid-window ends the expected range', () => {
  const cal = build([row({ retiredOn: '2026-03-31', periods: [declared('2026-01-01', '2026-03-31')] })])
  assert.deepEqual(statuses(cal, ['2026-01', '2026-02', '2026-03']), ['covered', 'covered', 'covered'])
  assert.deepEqual(statuses(cal, ['2026-04', '2026-05', '2026-06']), ['outside', 'outside', 'outside'])
})

test('the current month counts days up to today only', () => {
  const full = status(build([row({ periods: [declared('2026-06-01', '2026-06-15')] })]), '2026-06')
  assert.equal(full.status, 'covered')
  assert.equal(full.coveredDays, 15)
  assert.equal(full.daysInRange, 15)
  const part = status(build([row({ periods: [declared('2026-06-01', '2026-06-10')] })]), '2026-06')
  assert.equal(part.status, 'partial')
  assert.equal(part.coveredDays, 10)
  assert.equal(part.daysInRange, 15)
})

test('a period ending after today credits nothing past today', () => {
  const cal = build([row({ periods: [declared('2026-01-01', '2026-12-31')] })])
  assert.equal(status(cal, '2026-06').status, 'covered')
  assert.equal(status(cal, '2026-06').daysInRange, 15)
  assert.equal(cal.months.at(-1), '2026-06')
  assert.ok(cal.rows[0].cells.every(cell => cell.month <= '2026-06'))
})

test('the first day of a month has one day in range', () => {
  const cal = build([row({ periods: [declared('2026-01-01', '2026-06-01')] })], '2026-06-01')
  assert.equal(status(cal, '2026-06').status, 'covered')
  assert.equal(status(cal, '2026-06').daysInRange, 1)
  assert.equal(status(cal, '2026-05').status, 'covered')
})

test('the running month with no evidence reaching into it carries no expectation', () => {
  const cal = build([row({ periods: [declared('2026-01-01', '2026-05-31')] })])
  assert.deepEqual(status(cal, '2026-06'), { month: '2026-06', status: 'outside', sources: [], coveredDays: 0, daysInRange: 0 })
  assert.deepEqual(statuses(cal, ['2026-03', '2026-04', '2026-05']), ['covered', 'covered', 'covered'])
  assert.deepEqual(coveredRuns(cal.rows[0]), [{ start: '2026-01', end: '2026-05' }])
  // On its first day too, and with a recorded history start.
  assert.equal(status(build([row({ periods: [declared('2026-01-01', '2026-05-31')] })], '2026-06-01'), '2026-06').status, 'outside')
  assert.equal(status(build([row({ historyFrom: '2026-01-01', periods: [declared('2026-01-01', '2026-05-31')] })]), '2026-06').status, 'outside')
  // Earlier gaps are still missing: only the month that has not closed is spared.
  const gap = build([row({ periods: [declared('2026-01-01', '2026-03-31')] })])
  assert.deepEqual(statuses(gap, ['2026-04', '2026-05', '2026-06']), ['missing', 'missing', 'outside'])
})

test('the running month keeps its credit when evidence reaches into it', () => {
  const through = build([row({ periods: [declared('2026-05-01', '2026-06-30')] })])
  assert.equal(status(through, '2026-06').status, 'covered')
  assert.deepEqual(coveredRuns(through.rows[0]), [{ start: '2026-05', end: '2026-06' }])
  const part = build([row({ periods: [declared('2026-05-01', '2026-06-10')] })])
  assert.equal(status(part, '2026-06').status, 'partial')
  assert.equal(status(part, '2026-06').coveredDays, 10)
  assert.deepEqual(coveredRuns(part.rows[0]), [{ start: '2026-05', end: '2026-05' }])
  const endOnly = build([row({ periods: [declared('2026-01-01', '2026-05-31'), confirmed('2026-06-15')] })])
  assert.equal(status(endOnly, '2026-06').status, 'covered')
  // A conflicting row stays conflicting in the running month.
  const conflicting = build([row({ receiptState: 'conflicting', disputedSources: ['x.pdf'], periods: [declared('2026-01-01', '2026-05-31')] })])
  assert.equal(status(conflicting, '2026-06').status, 'conflicting')
})

test('a retiredOn before today closes the range, so its month is judged as before', () => {
  const retired = build([row({ retiredOn: '2026-06-10', periods: [declared('2026-01-01', '2026-04-30')] })])
  assert.equal(status(retired, '2026-06').status, 'missing')
  assert.equal(status(retired, '2026-06').daysInRange, 10)
  assert.equal(status(retired, '2026-05').status, 'missing')
  const earlier = build([row({ retiredOn: '2026-03-31', periods: [declared('2026-01-01', '2026-02-28')] })])
  assert.deepEqual(statuses(earlier, ['2026-03', '2026-06']), ['missing', 'outside'])
  // A retiredOn after today leaves the running month open.
  const later = build([row({ retiredOn: '2026-12-31', periods: [declared('2026-01-01', '2026-05-31')] })])
  assert.equal(status(later, '2026-06').status, 'outside')
})

test('overlapping periods union and duplicates both count', () => {
  const overlap = build([row({ periods: [declared('2026-01-01', '2026-02-15'), declared('2026-02-01', '2026-03-31')] })])
  assert.equal(status(overlap, '2026-02').status, 'covered')
  assert.equal(status(overlap, '2026-02').coveredDays, 28)
  assert.equal(status(overlap, '2026-02').sources.length, 2)
  const duplicate = build([row({ periods: [declared('2026-01-01', '2026-01-31', 'a.pdf'), declared('2026-01-01', '2026-01-31', 'b.pdf')] })])
  assert.equal(status(duplicate, '2026-01').status, 'covered')
  assert.equal(status(duplicate, '2026-01').sources.length, 2)
})

test('end-only evidence fills forward from the last declared end', () => {
  const cal = build([row({ periods: [declared('2026-01-01', '2026-01-31'), confirmed('2026-03-31')] })])
  assert.equal(status(cal, '2026-02').status, 'covered')
  assert.equal(status(cal, '2026-03').status, 'covered')
  assert.deepEqual(status(cal, '2026-02').sources, [confirmed('2026-03-31')])
  assert.deepEqual(status(cal, '2026-01').sources, [declared('2026-01-01', '2026-01-31')])
})

test('end-only evidence alone covers one day', () => {
  const withHistory = status(build([row({ historyFrom: '2026-02-01', periods: [confirmed('2026-02-10')] })]), '2026-02')
  assert.equal(withHistory.status, 'partial')
  assert.equal(withHistory.coveredDays, 1)
  assert.equal(withHistory.daysInRange, 28)
  const cal = build([row({ periods: [confirmed('2026-02-10')] })])
  assert.equal(status(cal, '2026-02').status, 'partial')
  assert.equal(status(cal, '2026-02').coveredDays, 1)
  assert.equal(status(cal, '2026-02').daysInRange, 28)
  assert.equal(status(cal, '2026-01').status, 'outside')
})

test('a lone month-end confirmation is partial, never covered', () => {
  const cell = status(build([row({ periods: [confirmed('2026-03-31')] })]), '2026-03')
  assert.equal(cell.status, 'partial')
  assert.equal(cell.coveredDays, 1)
  assert.equal(cell.daysInRange, 31)
})

test('an end-only date before the first declared period is outside, not missing', () => {
  const cal = build([row({ periods: [confirmed('2025-12-31'), declared('2026-03-01', '2026-03-31')] })])
  assert.deepEqual(statuses(cal, ['2025-12', '2026-01', '2026-02', '2026-03']), ['outside', 'outside', 'outside', 'covered'])
})

test('end-only evidence between two declared periods fills the gap after the earlier one', () => {
  const confirmation = confirmed('2026-04-15')
  const cal = build([row({ periods: [declared('2026-01-01', '2026-03-31', 'q1.pdf'), confirmation, declared('2026-05-01', '2026-06-30', 'q2.pdf')] })], '2026-06-30')
  const april = status(cal, '2026-04')
  assert.equal(april.status, 'partial')
  assert.equal(april.coveredDays, 15)
  assert.deepEqual(april.sources, [confirmation])
  assert.equal(status(cal, '2026-05').status, 'covered')
  assert.equal(status(cal, '2026-06').status, 'covered')
})

test('end-only evidence dated inside a later declared period does not reach backwards', () => {
  const cal = build([row({ periods: [declared('2026-01-01', '2026-01-31'), declared('2026-03-01', '2026-03-31'), confirmed('2026-03-15')] })])
  assert.equal(status(cal, '2026-02').status, 'missing')
  assert.equal(status(cal, '2026-03').sources.length, 1)
})

test('end-only evidence older than the last declared end has no effect', () => {
  const cal = build([row({ periods: [declared('2026-01-01', '2026-03-31'), confirmed('2026-02-15')] })])
  const plain = build([row({ periods: [declared('2026-01-01', '2026-03-31')] })])
  assert.equal(status(cal, '2026-02').status, 'covered')
  assert.equal(status(cal, '2026-02').coveredDays, 28)
  for (const month of ['2026-02', '2026-03']) assert.deepEqual(status(cal, month), status(plain, month))
})

test('a conflicting receipt state discredits every in-range month', () => {
  const cal = build([row({ receiptState: 'conflicting', disputedSources: ['x.pdf'], periods: [declared('2026-01-01', '2026-03-31')] })])
  for (const month of ['2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06']) {
    const cell = status(cal, month)
    assert.equal(cell.status, 'conflicting')
    assert.deepEqual(cell.sources, [])
    assert.equal(cell.coveredDays, 0)
  }
  assert.ok(cal.rows[0].cells.filter(cell => cell.month <= '2025-12').every(cell => cell.status === 'outside'))
  assert.deepEqual(cal.rows[0].disputedSources, ['x.pdf'])
  assert.equal(cal.rows[0].receiptState, 'conflicting')
})

test('reversed or invalid dates make the whole row unavailable', () => {
  const cases = [
    row({ periods: [declared('2026-03-31', '2026-01-01')] }),
    row({ periods: [declared('2026-02-30', '2026-03-31')] }),
    row({ periods: [confirmed('2026-13-01')] }),
    row({ receiptState: 'unavailable', periods: [declared('2026-01-01', '2026-03-31')] }),
    row({ historyFrom: 'abc', periods: [declared('2026-01-01', '2026-03-31')] }),
    row({ historyFrom: '2026-02-30', periods: [declared('2026-01-01', '2026-03-31')] }),
    row({ retiredOn: '', periods: [declared('2026-01-01', '2026-03-31')] }),
    row({ retiredOn: 'abc', periods: [declared('2026-01-01', '2026-03-31')] }),
  ]
  for (const input of cases) {
    const cal = build([input])
    assert.equal(cal.rows[0].expectationRecorded, false)
    for (const cell of cal.rows[0].cells) {
      assert.deepEqual({ ...cell, month: undefined }, { month: undefined, status: 'unavailable', sources: [], coveredDays: 0, daysInRange: 0 })
    }
  }
  const valid = build([row({ periods: [confirmed('2026-03-31')] })])
  assert.ok(valid.rows[0].cells.every(cell => cell.status !== 'unavailable'))
  const ranged = build([row({ historyFrom: '2026-01-01', retiredOn: '2026-03-31', periods: [declared('2026-01-01', '2026-03-31')] })])
  assert.ok(ranged.rows[0].cells.every(cell => cell.status !== 'unavailable'))
})

test('no periods and no historyFrom is outside everywhere', () => {
  const cal = build([row({ periods: [] })])
  assert.ok(cal.rows[0].cells.every(cell => cell.status === 'outside'))
  assert.equal(cal.rows[0].expectationRecorded, false)
})

test('February and leap years', () => {
  const leap = status(build([row({ periods: [declared('2024-02-01', '2024-02-29')] })], '2024-03-15'), '2024-02')
  assert.equal(leap.status, 'covered')
  assert.equal(leap.coveredDays, 29)
  const short = status(build([row({ periods: [declared('2024-02-01', '2024-02-28')] })], '2024-03-15'), '2024-02')
  assert.equal(short.status, 'partial')
  assert.equal(short.coveredDays, 28)
  assert.equal(short.daysInRange, 29)
  const common = status(build([row({ periods: [declared('2023-02-01', '2023-02-28')] })], '2023-03-15'), '2023-02')
  assert.equal(common.status, 'covered')
  assert.equal(common.daysInRange, 28)
})

test('input is not mutated', () => {
  const deepFreeze = <T>(value: T): T => {
    if (value && typeof value === 'object') {
      for (const nested of Object.values(value)) deepFreeze(nested)
      Object.freeze(value)
    }
    return value
  }
  const rows = deepFreeze([row({ historyFrom: '2025-10-01', periods: [declared('2026-01-01', '2026-01-31'), confirmed('2026-03-31')] })])
  const before = structuredClone(rows)
  build(rows)
  assert.deepEqual(rows, before)
})

test('coveredRuns lists consecutive covered months', () => {
  const cal = build([row({ historyFrom: '2025-07-01', periods: [declared('2025-09-01', '2025-11-30'), declared('2026-02-01', '2026-02-28'), declared('2026-03-01', '2026-03-10')] })])
  assert.deepEqual(coveredRuns(cal.rows[0]), [{ start: '2025-09', end: '2025-11' }, { start: '2026-02', end: '2026-02' }])
  assert.deepEqual(coveredRuns(build([row({ periods: [] })]).rows[0]), [])
})

test('resolveCoverageWindow', () => {
  assert.equal(resolveCoverageWindow('12'), 12)
  assert.equal(resolveCoverageWindow('36'), 36)
  assert.equal(resolveCoverageWindow('24'), 24)
  assert.equal(resolveCoverageWindow('18'), 24)
  assert.equal(resolveCoverageWindow('abc'), 24)
  assert.equal(resolveCoverageWindow(undefined), 24)
  assert.equal(resolveCoverageWindow(['12', '36']), 12)
  assert.equal(resolveCoverageWindow([]), 24)
})
