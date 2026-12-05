import { strictIsoDate } from '@/lib/domain/assets/query-coverage'

export const COVERAGE_WINDOWS = [12, 24, 36] as const
export type CoverageWindow = (typeof COVERAGE_WINDOWS)[number]
export const DEFAULT_COVERAGE_WINDOW: CoverageWindow = 24

/** `?months=` as a window: 12, 24 or 36; anything else (absent, repeated, text) is 24. A repeated param reads its first value. */
export function resolveCoverageWindow(value: string | string[] | undefined): CoverageWindow {
  const first = Array.isArray(value) ? value[0] : value
  return COVERAGE_WINDOWS.find(window => String(window) === first) ?? DEFAULT_COVERAGE_WINDOW
}

export const COVERAGE_GROUPS = ['investments', 'bankCma', 'crypto'] as const
export type CoverageGroup = (typeof COVERAGE_GROUPS)[number]
export type CoverageBasis = 'declared' | 'confirmed'
export type CoverageReceiptState = 'declared' | 'conflicting' | 'unavailable'
export type CoveragePeriod = { start: string | null; end: string; basis: CoverageBasis; source: string; sha256Prefix?: string }
export type CoverageCalendarRowInput = {
  id: string; group: CoverageGroup; label: string
  periods: CoveragePeriod[]; receiptState: CoverageReceiptState; disputedSources: string[]
  historyFrom?: string; retiredOn?: string
}
export type CoverageCalendarInput = { rows: readonly CoverageCalendarRowInput[] }
export type CoverageCalendarOptions = { today: string; months: CoverageWindow }

export const COVERAGE_MONTH_STATUSES = ['covered', 'partial', 'missing', 'conflicting', 'outside', 'unavailable'] as const
export type CoverageMonthStatus = (typeof COVERAGE_MONTH_STATUSES)[number]
export type CoverageCell = { month: string; status: CoverageMonthStatus; sources: CoveragePeriod[]; coveredDays: number; daysInRange: number }
export type CoverageCalendarRow = {
  id: string; group: CoverageGroup; label: string; expectationRecorded: boolean
  receiptState: CoverageReceiptState; disputedSources: string[]; cells: CoverageCell[]
}
export type CoverageCalendar = { months: string[]; rows: CoverageCalendarRow[] }

/**
 * Korean statement accounts the account coverage table leaves to the supplementary
 * table (IRP, pension savings, gold), matched on the statement account name.
 * `getAccountCoverage` filters with this, so the two stay in step.
 */
export const SUPPLEMENTARY_KR_ACCOUNT = /IRP|연금|금현물/

/** The Data Ops section that lists a calendar row's freshness and next action. */
export function coverageDetailAnchor(row: Pick<CoverageCalendarRow, 'group' | 'label'>): '#account-coverage' | '#supplementary-coverage' {
  if (row.group === 'bankCma') return '#supplementary-coverage'
  if (row.group === 'investments' && SUPPLEMENTARY_KR_ACCOUNT.test(row.label)) return '#supplementary-coverage'
  return '#account-coverage'
}

/** Runs of consecutive `covered` months as `{ start, end }` in `YYYY-MM` (a single month has `start === end`); `partial` months break a run. Formatting per language is the component's job. */
export type CoveredRun = { start: string; end: string }

const MS_PER_DAY = 86_400_000

/** Days since the epoch for a strict `YYYY-MM-DD` string, in UTC. */
function dayNumber(iso: string): number {
  const [y, m, d] = iso.split('-').map(Number)
  return Date.UTC(y, m - 1, d) / MS_PER_DAY
}

function monthKey(year: number, monthIndex: number): string {
  const date = new Date(Date.UTC(year, monthIndex, 1))
  return date.toISOString().slice(0, 7)
}

function windowMonths(today: string, count: number): string[] {
  const [y, m] = today.split('-').map(Number)
  return Array.from({ length: count }, (_, i) => monthKey(y, m - count + i))
}

/** First and last day numbers of a `YYYY-MM` month. */
function monthBounds(month: string): [number, number] {
  const [y, m] = month.split('-').map(Number)
  return [Date.UTC(y, m - 1, 1) / MS_PER_DAY, Date.UTC(y, m, 0) / MS_PER_DAY]
}

type Span = { first: number; last: number } | null

function rowIsValid(row: CoverageCalendarRowInput): boolean {
  if (row.receiptState === 'unavailable') return false
  if (row.historyFrom !== undefined && strictIsoDate(row.historyFrom) === null) return false
  if (row.retiredOn !== undefined && strictIsoDate(row.retiredOn) === null) return false
  return row.periods.every(period =>
    strictIsoDate(period.end) !== null
    && (period.start === null || (strictIsoDate(period.start) !== null && period.start <= period.end)))
}

/**
 * The days each period credits. A declared period credits its own range. End-only evidence (no start)
 * credits the days from the day after the latest declared end before it up to its end date, and when
 * no declared period ends before it, only the end date itself. End-only evidence dated inside a declared
 * period credits nothing, so it never reaches backwards past that period's start.
 */
function coveredSpans(periods: readonly CoveragePeriod[]): Span[] {
  const declared = periods.flatMap(period => (period.start === null ? [] : [{ first: dayNumber(period.start), last: dayNumber(period.end) }]))
  const declaredEnds = declared.map(span => span.last)
  return periods.map(period => {
    const end = dayNumber(period.end)
    if (period.start !== null) return { first: dayNumber(period.start), last: end }
    if (declared.some(span => span.first <= end && end <= span.last)) return null
    const earlier = declaredEnds.filter(declaredEnd => declaredEnd < end)
    return earlier.length ? { first: Math.max(...earlier) + 1, last: end } : { first: end, last: end }
  })
}

function blankCells(months: readonly string[], status: CoverageMonthStatus): CoverageCell[] {
  return months.map(month => ({ month, status, sources: [], coveredDays: 0, daysInRange: 0 }))
}

function projectRow(row: CoverageCalendarRowInput, months: readonly string[], today: string): CoverageCalendarRow {
  const base = { id: row.id, group: row.group, label: row.label, receiptState: row.receiptState, disputedSources: [...row.disputedSources] }
  if (!rowIsValid(row)) return { ...base, expectationRecorded: false, cells: blankCells(months, 'unavailable') }

  const expectationRecorded = row.historyFrom !== undefined
  // End-only evidence has no start, so it opens the range only when no declared period exists, and then at its month's first day.
  const earliest = (dates: string[]) => (dates.length ? dates.reduce((a, b) => (b < a ? b : a)) : undefined)
  const earliestDeclaredStart = earliest(row.periods.flatMap(period => (period.start === null ? [] : [period.start])))
  const earliestEndOnlyEnd = earliest(row.periods.filter(period => period.start === null).map(period => period.end))
  const rangeStart = row.historyFrom ?? earliestDeclaredStart ?? (earliestEndOnlyEnd === undefined ? undefined : `${earliestEndOnlyEnd.slice(0, 7)}-01`)
  if (rangeStart === undefined) return { ...base, expectationRecorded, cells: blankCells(months, 'outside') }

  const rangeEnd = row.retiredOn !== undefined && row.retiredOn < today ? row.retiredOn : today
  const rangeFirst = dayNumber(rangeStart)
  const rangeLast = dayNumber(rangeEnd)
  const spans = coveredSpans(row.periods)

  const cells = months.map((month): CoverageCell => {
    const [monthFirst, monthLast] = monthBounds(month)
    const first = Math.max(monthFirst, rangeFirst)
    const last = Math.min(monthLast, rangeLast)
    const daysInRange = Math.max(0, last - first + 1)
    if (daysInRange === 0) return { month, status: 'outside', sources: [], coveredDays: 0, daysInRange: 0 }
    if (row.receiptState === 'conflicting') return { month, status: 'conflicting', sources: [], coveredDays: 0, daysInRange }

    const covered = new Array<boolean>(daysInRange).fill(false)
    const sources: CoveragePeriod[] = []
    row.periods.forEach((period, index) => {
      const span = spans[index]
      if (!span) return
      const from = Math.max(span.first, first)
      const to = Math.min(span.last, last)
      if (from > to) return
      sources.push({ ...period })
      for (let day = from; day <= to; day++) covered[day - first] = true
    })
    const coveredDays = covered.filter(Boolean).length
    // The running month has not closed, so no statement for it can exist yet: with no evidence reaching
    // into it, it carries no expectation instead of demanding an action. Evidence that does reach into it
    // keeps its credit (covered or partial over the days up to today). A range that ended at an earlier
    // retiredOn is closed, so a retirement month is judged like any other.
    if (coveredDays === 0 && rangeEnd === today && monthFirst <= rangeLast && rangeLast <= monthLast) {
      return { month, status: 'outside', sources: [], coveredDays: 0, daysInRange: 0 }
    }
    const status: CoverageMonthStatus = coveredDays === daysInRange ? 'covered' : coveredDays === 0 ? 'missing' : 'partial'
    return { month, status, sources, coveredDays, daysInRange }
  })
  return { ...base, expectationRecorded, cells }
}

export function buildCoverageCalendar(input: CoverageCalendarInput, options: CoverageCalendarOptions): CoverageCalendar {
  const today = strictIsoDate(options.today)
  if (!today) throw new RangeError('today must be YYYY-MM-DD')
  const months = windowMonths(today, options.months)
  return { months, rows: input.rows.map(row => projectRow(row, months, today)) }
}

export function coveredRuns(row: CoverageCalendarRow): CoveredRun[] {
  const runs: CoveredRun[] = []
  let current: CoveredRun | null = null
  for (const cell of row.cells) {
    if (cell.status !== 'covered') {
      current = null
    } else if (current) {
      current.end = cell.month
    } else {
      current = { start: cell.month, end: cell.month }
      runs.push(current)
    }
  }
  return runs
}
