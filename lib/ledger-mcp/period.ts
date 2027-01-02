// The period words a question can use, as date ranges. The server works the dates out so the
// model never does date arithmetic. Weeks start on Monday.

export type Range = { first: string; last: string }
export type Period = Range & { kind: 'day' | 'week' | 'month' }

const DAY = 86_400_000
const time = (iso: string) => Date.parse(iso + 'T00:00:00Z')
const iso = (at: number) => new Date(at).toISOString().slice(0, 10)
const addDays = (date: string, days: number) => iso(time(date) + days * DAY)
const monthEnd = (month: string) => {
  const [year, index] = month.split('-').map(Number)
  return iso(Date.UTC(year, index, 0))
}
const previousMonth = (month: string) => {
  const [year, index] = month.split('-').map(Number)
  return iso(Date.UTC(year, index - 2, 1)).slice(0, 7)
}

/** A month up to `today`; null for a month that has not begun. */
function monthPeriod(month: string, today: string): Period | null {
  const first = month + '-01'
  if (first > today) return null
  const end = monthEnd(month)
  return { kind: 'month', first, last: end < today ? end : today }
}

const day = (date: string): Period => ({ kind: 'day', first: date, last: date })

/** The range a period word names, or null when it is not one or lies in the future. */
export function resolvePeriod(word: string, today: string): Period | null {
  if (word === 'today') return day(today)
  if (word === 'yesterday') return day(addDays(today, -1))
  if (word === 'this_week' || word === 'last_week') {
    const monday = addDays(today, -((new Date(time(today)).getUTCDay() + 6) % 7))
    return word === 'this_week'
      ? { kind: 'week', first: monday, last: today }
      : { kind: 'week', first: addDays(monday, -7), last: addDays(monday, -1) }
  }
  if (word === 'this_month') return monthPeriod(today.slice(0, 7), today)
  if (word === 'last_month') return monthPeriod(previousMonth(today.slice(0, 7)), today)
  if (/^\d{4}-(0[1-9]|1[0-2])$/.test(word)) return monthPeriod(word, today)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(word)) return null
  const at = time(word)
  return Number.isFinite(at) && iso(at) === word && word <= today ? day(word) : null
}

/**
 * The month before, for a month: up to the same day number (or that month's last day) while the
 * month is in progress, in full once it is over. Days and weeks are not compared.
 */
export function comparisonRange(period: Period, today: string): Range | null {
  if (period.kind !== 'month') return null
  const month = period.first.slice(0, 7)
  const before = previousMonth(month)
  const end = monthEnd(before)
  if (month !== today.slice(0, 7)) return { first: before + '-01', last: end }
  const same = `${before}-${period.last.slice(8)}`
  return { first: before + '-01', last: same < end ? same : end }
}
