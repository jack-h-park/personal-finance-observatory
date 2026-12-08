import type { CashInflowRow } from '@/lib/adapters/portfolio-db'

/** What a drill-down group stands for. */
export type CashInflowGroupKind = 'security' | 'account' | 'description' | 'unnamed'

export type CashInflowGroup = {
  key: string
  kind: CashInflowGroupKind
  /** The security, account or description; blank for a dividend the source names nowhere. */
  name: string
  /** The security code, when the name is something else. */
  ticker: string | null
  amount: number
  count: number
  /** Of the rows' total; null when that total is zero or below. */
  share: number | null
}

/**
 * One name per security. Holdings and lots name it by code; without them a KRW row's
 * label is the security's name, while a US row's is the broker's whole sentence.
 */
export function cashInflowSecurityName(row: CashInflowRow, names: ReadonlyMap<string, string>): string {
  const code = row.ticker ?? ''
  return names.get(code) ?? (row.currency === 'KRW' && row.label ? row.label : code)
}

function identity(row: CashInflowRow, names: ReadonlyMap<string, string>): { key: string; kind: CashInflowGroupKind; name: string; ticker: string | null } {
  if (row.ticker) {
    const name = cashInflowSecurityName(row, names)
    return { key: `security:${row.ticker}`, kind: 'security', name, ticker: name === row.ticker ? null : row.ticker }
  }
  if (row.source === 'dividend' && row.category === 'dividend' && !row.label) return { key: 'unnamed', kind: 'unnamed', name: '', ticker: null }
  // Interest descriptions all say "interest"; the account is what tells them apart.
  if (row.category === 'interest' || !row.label) return { key: `account:${row.account}`, kind: 'account', name: row.account, ticker: null }
  return { key: `description:${row.label}`, kind: 'description', name: row.label, ticker: null }
}

/** The rows grouped by what paid them, largest first. */
export function groupCashInflowRows(rows: readonly CashInflowRow[], names: ReadonlyMap<string, string>): CashInflowGroup[] {
  const total = rows.reduce((sum, row) => sum + row.amount, 0)
  const groups = new Map<string, CashInflowGroup>()
  for (const row of rows) {
    const id = identity(row, names)
    const group = groups.get(id.key) ?? { ...id, amount: 0, count: 0, share: null }
    group.amount += row.amount
    group.count += 1
    groups.set(id.key, group)
  }
  return [...groups.values()]
    .map((group) => ({ ...group, share: total > 0 ? group.amount / total : null }))
    .sort((a, b) => b.amount - a.amount)
}

/** How much landed in each country's accounts; a row with no country counts in neither. */
export function cashInflowCountrySplit(rows: readonly CashInflowRow[]): { KR: number; US: number } {
  const split = { KR: 0, US: 0 }
  for (const row of rows) if (row.country) split[row.country] += row.amount
  return split
}
