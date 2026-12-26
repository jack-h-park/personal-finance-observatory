import type { Currency } from './spending-import'
import type { SpendingSnapshot } from './spending-view'

/**
 * How far each spending account is received, read from the published ledger alone.
 *
 * When the runner says how far an account's data reaches (`received`), that date decides:
 * a bank feed is current while its data is at most a few days old, however long since the
 * last transaction, and a file-fed account is current once its files reach the end of the
 * last complete month. A card that is simply not used then reads as current, and a feed that
 * stops is behind within days.
 *
 * Without that date the ledger says only which transactions arrived, so the account's own
 * rhythm stands in for an expectation: the gap that 90% of its recent transactions came
 * within. Such an account is behind when the time since its last transaction is longer than
 * that gap plus a few days. A quiet account can look behind, so the page shows the rule's
 * numbers next to the verdict and lets the reader judge.
 */

export const SPENDING_COVERAGE_STATUSES = ['behind', 'current', 'unknown', 'dormant'] as const
export type SpendingCoverageStatus = (typeof SPENDING_COVERAGE_STATUSES)[number]

export const SPENDING_COVERAGE_CELLS = ['covered', 'behind', 'unknown', 'outside'] as const
/**
 * covered: the account's data reaches past this month, or the account is current.
 * behind: a behind account has nothing after a date inside or before this month.
 * unknown: nothing received yet and nothing known to be owed (too little history, or not yet due).
 * outside: before the account's first transaction, or after a dormant account's last one.
 */
export type SpendingCoverageCellStatus = (typeof SPENDING_COVERAGE_CELLS)[number]
export type SpendingCoverageCell = { month: string; status: SpendingCoverageCellStatus; count: number }

/**
 * How far an account's data is known to reach, from the runner's automation summary.
 * provider: the bank's own as-of day on the last good capture. file: the last day of the
 * newest export that reaches back to where the ledger's automatic rows begin.
 */
export type SpendingReceived = {
  through: string
  basis: 'provider' | 'file'
  /** When the latest collection attempt failed, if it did. */
  failedAt: string | null
}

export type SpendingAccountCoverage = {
  accountId: string
  currencies: Currency[]
  first: string
  /** The last posted date: the account is received through this day. */
  through: string
  count: number
  status: SpendingCoverageStatus
  /** Days within which this account's transactions usually arrive; null with too little history or a received date. */
  expectedDays: number | null
  /** Set when the status comes from how far the data reaches rather than from the transaction rhythm. */
  received: SpendingReceived | null
  /** Whole days from `through` to today. */
  idleDays: number
  cells: SpendingCoverageCell[]
}

export type SpendingCoverageReport = {
  months: string[]
  accounts: SpendingAccountCoverage[]
  /** Behind accounts, the longest behind first. */
  behind: SpendingAccountCoverage[]
}

/** Gaps between distinct posting days counted toward an account's rhythm, within this many days of its last one. */
export const RHYTHM_WINDOW_DAYS = 365
/** Fewer gaps than this and the rhythm is unknown. */
export const MIN_RHYTHM_GAPS = 6
/** The expected gap is never shorter than a week, so a daily account is not behind after a quiet weekend. */
export const MIN_EXPECTED_DAYS = 7
/** Days of slack after the expected gap before an account counts as behind. */
export const GRACE_DAYS = 3
/** After this many idle days an account is dormant (likely closed or unused), not behind. */
export const DORMANT_DAYS = 180
/** A daily bank feed is current while its data is at most this many days old (a missed day and a weekend). */
export const PROVIDER_LAG_DAYS = 3

const DAY = 86_400_000
const dayNumber = (iso: string) => Date.parse(iso + 'T00:00:00Z') / DAY

function monthsEnding(today: string, count: number) {
  const [year, month] = today.split('-').map(Number)
  return Array.from({ length: count }, (_, index) => {
    const date = new Date(Date.UTC(year, month - 1 - (count - 1 - index), 1))
    return date.toISOString().slice(0, 7)
  })
}

const lastDayOf = (month: string) => {
  const [year, index] = month.split('-').map(Number)
  return new Date(Date.UTC(year, index, 0)).toISOString().slice(0, 10)
}

/** The gap (in days) that 90% of the account's recent gaps fit within, or null with too few gaps. */
export function expectedGapDays(postingDays: readonly string[], through: string): number | null {
  const end = dayNumber(through)
  const days = [...new Set(postingDays)].map(dayNumber).filter(day => day <= end && end - day <= RHYTHM_WINDOW_DAYS).sort((a, b) => a - b)
  const gaps = days.slice(1).map((day, index) => day - days[index]).sort((a, b) => a - b)
  if (gaps.length < MIN_RHYTHM_GAPS) return null
  return Math.max(MIN_EXPECTED_DAYS, gaps[Math.ceil(0.9 * gaps.length) - 1])
}

/** The last day of the month before `today`'s month. */
function lastCompleteMonthEnd(today: string) {
  const [year, month] = today.split('-').map(Number)
  return new Date(Date.UTC(year, month - 1, 0)).toISOString().slice(0, 10)
}

function receivedStatus(received: SpendingReceived, today: string): SpendingCoverageStatus {
  if (received.basis === 'provider') return dayNumber(today) - dayNumber(received.through) <= PROVIDER_LAG_DAYS ? 'current' : 'behind'
  return received.through >= lastCompleteMonthEnd(today) ? 'current' : 'behind'
}

export function assessSpendingCoverage(
  snapshot: Pick<SpendingSnapshot, 'rows' | 'coverage'>,
  /** `received` is null for an account its newest export no longer lists. */
  options: { today: string; months?: number; received?: ReadonlyMap<string, SpendingReceived | null> },
): SpendingCoverageReport {
  const months = monthsEnding(options.today, options.months ?? 12)
  const today = dayNumber(options.today)
  const byAccount = new Map<string, { currencies: Currency[]; first: string; through: string; count: number }>()
  for (const row of snapshot.coverage) {
    const entry = byAccount.get(row.accountId)
    if (!entry) {
      byAccount.set(row.accountId, { currencies: [row.currency], first: row.first, through: row.last, count: row.count })
      continue
    }
    if (!entry.currencies.includes(row.currency)) entry.currencies.push(row.currency)
    if (row.first < entry.first) entry.first = row.first
    if (row.last > entry.through) entry.through = row.last
    entry.count += row.count
  }
  const postingDays = new Map<string, string[]>()
  const perMonth = new Map<string, number>()
  for (const row of snapshot.rows) {
    const list = postingDays.get(row.accountId) ?? []
    list.push(row.postedDate)
    postingDays.set(row.accountId, list)
    const key = `${row.accountId}|${row.postedDate.slice(0, 7)}`
    perMonth.set(key, (perMonth.get(key) ?? 0) + 1)
  }

  const accounts: SpendingAccountCoverage[] = [...byAccount].map(([accountId, entry]) => {
    const idleDays = Math.max(0, Math.round(today - dayNumber(entry.through)))
    const received = options.received?.get(accountId) ?? null
    const expectedDays = received ? null : expectedGapDays(postingDays.get(accountId) ?? [], entry.through)
    const missing = options.received?.get(accountId) === null
    const status: SpendingCoverageStatus = received ? receivedStatus(received, options.today)
      : idleDays > DORMANT_DAYS ? 'dormant'
        : expectedDays === null ? 'unknown'
          : idleDays > expectedDays + GRACE_DAYS ? 'behind'
            // Recent rows say nothing about new ones when the account has left the export.
            : missing ? 'unknown' : 'current'
    // With a received date the months it reaches are received, transactions or not.
    const reach = received && received.through > entry.through ? received.through : entry.through
    const firstMonth = entry.first.slice(0, 7)
    const cells = months.map((month): SpendingCoverageCell => {
      const count = perMonth.get(`${accountId}|${month}`) ?? 0
      if (month < firstMonth) return { month, status: 'outside', count }
      if (received) {
        if (lastDayOf(month) <= reach) return { month, status: 'covered', count }
        if (status === 'behind') return { month, status: 'behind', count }
        return { month, status: month <= reach.slice(0, 7) ? 'covered' : 'unknown', count }
      }
      // Every day of the month is on or before the last posting: received.
      if (lastDayOf(month) <= entry.through) return { month, status: 'covered', count }
      if (status === 'behind') return { month, status: 'behind', count }
      // Otherwise the month the data runs into counts as received; later months are not yet due
      // (current, unknown) or no longer owed (dormant).
      if (month <= entry.through.slice(0, 7)) return { month, status: 'covered', count }
      return { month, status: status === 'dormant' ? 'outside' : 'unknown', count }
    })
    return { accountId, ...entry, status, expectedDays, received, idleDays, cells }
  })
  const rank = (status: SpendingCoverageStatus) => SPENDING_COVERAGE_STATUSES.indexOf(status)
  accounts.sort((a, b) => rank(a.status) - rank(b.status) || a.through.localeCompare(b.through) || a.accountId.localeCompare(b.accountId))
  return { months, accounts, behind: accounts.filter(account => account.status === 'behind') }
}
