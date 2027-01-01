import { fmtQuantity, localeFor } from '@/lib/format'
import type { Language } from '@/lib/i18n'

/** Rows the narrow views of the ledger show at first, and add per step. */
export const TRANSACTION_STEP = 50

/** How many rows `?show=` asks for; anything but a whole number of steps is the first step. */
export function shownRows(value: string | string[] | undefined) {
  const n = typeof value === 'string' ? Number(value) : Number.NaN
  return Number.isInteger(n) && n >= TRANSACTION_STEP && n % TRANSACTION_STEP === 0 ? n : TRANSACTION_STEP
}

const newestYear = (rows: readonly { date: string }[]) => rows.reduce((max, r) => (r.date.slice(0, 4) > max ? r.date.slice(0, 4) : max), '')

/** `MM-DD`, with the year only when it is not `currentYear`. */
export function shortDate(date: string, currentYear: string) {
  return date.startsWith(currentYear) ? date.slice(5) : date
}

/** Consecutive rows of one date under a heading. The year shows only where it differs from the newest row's. */
export function groupByDate<Row extends { date: string }>(rows: readonly Row[], language: Language) {
  const year = newestYear(rows)
  const groups: { date: string; label: string; rows: Row[] }[] = []
  for (const row of rows) {
    const last = groups.at(-1)
    if (last?.date === row.date) last.rows.push(row)
    else groups.push({ date: row.date, label: dayLabel(row.date, year, language), rows: [row] })
  }
  return groups
}

function dayLabel(date: string, currentYear: string, language: Language) {
  const day = new Date(`${date}T00:00:00Z`)
  if (Number.isNaN(day.getTime())) return date
  return new Intl.DateTimeFormat(localeFor(language), {
    year: date.startsWith(currentYear) ? undefined : 'numeric',
    month: 'short',
    day: 'numeric',
    weekday: 'short',
    timeZone: 'UTC',
  }).format(day)
}

/** The size of a trade, or null for a row that moved no units (a cash dividend, interest). */
export function tradedQuantity(value: number | null | undefined) {
  const n = Number(value ?? 0)
  if (!n) return null
  return Math.abs(n) >= 1 ? n.toLocaleString('ko-KR', { maximumFractionDigits: 4 }) : fmtQuantity(n)
}
