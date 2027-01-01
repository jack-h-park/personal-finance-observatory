import type { AccountCoverage, AccountCoverageStatus, SupplementaryCoverageRow } from '@/lib/adapters/portfolio-db'

/** Statuses that ask for something: a file, or the query end of a file already here. */
const PENDING: readonly AccountCoverageStatus[] = ['missing', 'action_needed', 'unconfirmed']

/** One line of the "files to get" list: every pending account of one brokerage. */
export type InvestmentFiles = {
  brokerage: string
  status: AccountCoverageStatus
  /** Days since the oldest cutoff in the group; null when none has a cutoff. */
  lagDays: number | null
  /** The earliest date a pending source asks to be downloaded from; null when no source names one. */
  from: string | null
  rows: AccountCoverage[]
}

type Owed = Pick<AccountCoverage, 'downloadFrom' | 'lagDays'>

export type PendingFiles = {
  investments: InvestmentFiles[]
  others: SupplementaryCoverageRow[]
  /** Accounts and sources behind the lines, which is what the count says. */
  accounts: number
}

const worst = (statuses: AccountCoverageStatus[]): AccountCoverageStatus =>
  PENDING.find((status) => statuses.includes(status)) ?? statuses[0]

const oldest = (values: (number | null)[]): number | null => {
  const known = values.filter((value): value is number => value != null)
  return known.length ? Math.max(...known) : null
}

/** No cutoff at all sorts first, then the longest behind. */
const byAge = <T extends { lagDays: number | null }>(a: T, b: T) => (b.lagDays ?? Infinity) - (a.lagDays ?? Infinity) || 0

export function pendingFiles(investmentRows: readonly AccountCoverage[], supplementaryRows: readonly SupplementaryCoverageRow[]): PendingFiles {
  const pending = investmentRows.filter((row) => PENDING.includes(row.status))
  const byBrokerage = new Map<string, AccountCoverage[]>()
  for (const row of pending) byBrokerage.set(row.brokerage, [...(byBrokerage.get(row.brokerage) ?? []), row])

  const investments = [...byBrokerage].map(([brokerage, rows]): InvestmentFiles => {
    // The sources still owed: each stale source of a multi-source account, or the account itself.
    const owed = rows.flatMap((row): Owed[] => row.sources.length > 1
      ? row.sources.filter((source) => PENDING.includes(source.status))
      : [row])
    const from = owed.map((source) => source.downloadFrom).filter((value): value is string => Boolean(value)).sort()[0] ?? null
    return { brokerage, status: worst(rows.map((row) => row.status)), lagDays: oldest(owed.map((source) => source.lagDays)), from, rows }
  }).sort(byAge)

  const others = supplementaryRows.filter((row) => PENDING.includes(row.status)).sort(byAge)
  return { investments, others, accounts: pending.length + others.length }
}
