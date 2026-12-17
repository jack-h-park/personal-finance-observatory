import type { AnnualTaxSummaryData } from '@/lib/application/annual-tax-summary'

/** Minor-unit totals keyed by currency, kept as strings so nothing is rounded. */
export type CurrencyTotals = { currency: string; minor: string }[]

export type OverviewTaxYear = {
  year: number
  obligations: number
  needsReview: number
  /** Recorded payments plus withholding (principal), per currency; empty when nothing qualifies. */
  paid: CurrencyTotals
  /** Sum of the balances that are known, per currency (+ still due / − credit). */
  balance: CurrencyTotals
  /** Obligations whose balance is not confirmed, so `balance` leaves them out. */
  unknownBalances: number
  /** A tax unit of that year, for the year link: /taxes filters by unit and year. */
  unitId: string
}

function add(totals: Map<string, bigint>, currency: string, minor: string | null | undefined) {
  if (minor == null) return false
  totals.set(currency, (totals.get(currency) ?? 0n) + BigInt(minor))
  return true
}

const list = (totals: Map<string, bigint>): CurrencyTotals =>
  [...totals].sort(([a], [b]) => a.localeCompare(b)).map(([currency, minor]) => ({ currency, minor: minor.toString() }))

/**
 * One line per tax year for the overview: how much was recorded as paid, what is still
 * open, and how many obligations still need review. Only recorded amounts are summed;
 * an unknown amount never becomes zero, it is counted in `unknownBalances` instead.
 */
export function overviewTaxYears(summary: AnnualTaxSummaryData): OverviewTaxYear[] {
  return summary.years.map(({ year, rows }) => {
    const paid = new Map<string, bigint>(), balance = new Map<string, bigint>()
    let unknownBalances = 0
    for (const row of rows) {
      add(paid, row.currency, row.payments?.principal)
      add(paid, row.currency, row.withholding?.principal)
      if (!add(balance, row.currency, row.outstandingMinor)) unknownBalances++
    }
    return {
      year,
      obligations: rows.length,
      needsReview: rows.filter(row => row.status !== 'confirmed').length,
      paid: list(paid),
      balance: list(balance),
      unknownBalances,
      unitId: rows[0]?.taxUnitId ?? '',
    }
  })
}

/** A minor-unit amount as a grouped figure: USD carries cents, every other currency is whole units. */
export function formatTaxAmount({ currency, minor }: { currency: string; minor: string }, locale: string) {
  const value = BigInt(minor), negative = value < 0n, absolute = negative ? -value : value
  const cents = currency === 'USD'
  const whole = cents ? absolute / 100n : absolute
  const grouped = new Intl.NumberFormat(locale).format(whole)
  const fraction = cents ? `.${String(absolute % 100n).padStart(2, '0')}` : ''
  const symbol = currency === 'KRW' ? '₩' : currency === 'USD' ? '$' : `${currency} `
  return `${negative ? '−' : ''}${symbol}${grouped}${fraction}`
}
