/**
 * Accounts that exist but whose balances and records this app does not collect,
 * listed under `unmanagedAccounts` in the private account map. They enter no
 * total and no coverage count; they are named so that a filing list built from
 * the app does not miss them.
 */
export const UNMANAGED_KINDS = ['cash', 'brokerage', 'crypto', 'pension', 'other'] as const
export type UnmanagedKind = (typeof UNMANAGED_KINDS)[number]

export type Filing = 'kr_foreign_accounts' | 'fbar_8938'

export type UnmanagedAccount = {
  institution: string
  name: string
  /** ISO 3166-1 alpha-2, the country the account is held in. */
  country: string
  kind: UnmanagedKind
  openedOn?: string
  closedOn?: string
  filings: Filing[]
}

export type UnmanagedAccounts = { accounts: UnmanagedAccount[]; invalid: number }

const text = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0

function isoDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const time = Date.parse(`${value}T00:00:00Z`)
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value
}

/** Which filing may need an account held in `country`. Not a decision that one is required. */
function filingsFor(country: string): Filing[] {
  if (country === 'US') return ['kr_foreign_accounts']
  if (country === 'KR') return ['fbar_8938']
  return ['kr_foreign_accounts', 'fbar_8938']
}

/**
 * The list as it is shown. With `year`, the accounts held during that year.
 * Without it, an account closed before 1 January of the year before `today` is
 * left out: no filing still due can need it. An entry that cannot be read is
 * counted in `invalid`.
 */
export function readUnmanagedAccounts(raw: unknown, today: string, year?: number): UnmanagedAccounts {
  if (raw === undefined) return { accounts: [], invalid: 0 }
  if (!Array.isArray(raw)) return { accounts: [], invalid: 1 }
  const cutoff = `${year ?? Number(today.slice(0, 4)) - 1}-01-01`
  const accounts: UnmanagedAccount[] = []
  let invalid = 0
  for (const value of raw as unknown[]) {
    const entry = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>
    const { institution, name, country, kind, openedOn, closedOn } = entry
    if (
      !text(institution) ||
      !text(name) ||
      typeof country !== 'string' ||
      !/^[A-Z]{2}$/.test(country) ||
      !UNMANAGED_KINDS.includes(kind as UnmanagedKind) ||
      (openedOn !== undefined && !isoDate(openedOn)) ||
      (closedOn !== undefined && !isoDate(closedOn))
    ) {
      invalid += 1
      continue
    }
    if (closedOn !== undefined && closedOn < cutoff) continue
    if (year !== undefined && openedOn !== undefined && openedOn > `${year}-12-31`) continue
    accounts.push({
      institution,
      name,
      country,
      kind: kind as UnmanagedKind,
      ...(openedOn ? { openedOn } : {}),
      ...(closedOn ? { closedOn } : {}),
      filings: filingsFor(country),
    })
  }
  return { accounts, invalid }
}
