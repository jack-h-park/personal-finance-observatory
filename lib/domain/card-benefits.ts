/**
 * Credit card terms as the household's benefit file states them, and the periods a benefit
 * runs in. Dates are `YYYY-MM-DD` strings and all arithmetic on them is done in UTC.
 */

export type Localized = { en: string; ko: string }
export type Source = { url: string; checkedOn: string; state: 'confirmed' | 'unconfirmed' }
export type PeriodKind = 'month' | 'calendar-year' | 'card-year' | 'once' | 'four-years'

type Base = {
  id: string
  name: Localized
  period: PeriodKind
  startsOn?: string
  endsOn?: string | null
  enrolment?: null | 'once' | 'yearly'
  source: Source
}
export type CreditBenefit = Base & { type: 'credit'; amountMinor: number; detect: string[] }
export type AwardBenefit = Base & { type: 'award'; count: number; arrivesAfterFeeDays?: [number, number]; validMonths?: number }
export type StatusBenefit = Base & { type: 'status' }
export type Benefit = CreditBenefit | AwardBenefit | StatusBenefit

export type CardDefinition = {
  id: string
  accountId: string | null
  name: Localized
  currency: 'USD' | 'KRW'
  openedOn: string | null
  fee: { amountMinor: number; nextOn?: string; basis?: 'confirmed' | 'estimate' }
  useFor?: Localized
  program?: string | null
  benefits: Benefit[]
  downgradeTo: null | { name: Localized; fee: { amountMinor: number }; benefits: Benefit[]; source: Source }
}
export type CardFile = { version: 1; cards: CardDefinition[]; programs: { id: string; name: Localized }[] }

export type Period = { key: string; from: string; to: string }

/** The end of a period that has no end. */
export const OPEN_END = '9999-12-31'

const day = (date: string) => new Date(date + 'T00:00:00Z')
const iso = (date: Date) => date.toISOString().slice(0, 10)

export function addDays(date: string, days: number) {
  const value = day(date)
  value.setUTCDate(value.getUTCDate() + days)
  return iso(value)
}

/** The same day of the month that many months later, or the month's last day when it is shorter. */
export function addMonthsClamped(date: string, months: number) {
  const [year, month, dayOfMonth] = date.split('-').map(Number)
  const lastDay = new Date(Date.UTC(year, month - 1 + months + 1, 0)).getUTCDate()
  return iso(new Date(Date.UTC(year, month - 1 + months, Math.min(dayOfMonth, lastDay))))
}

/**
 * The periods of a benefit from its start through the one containing `today`, oldest first.
 * A card year is counted from the card's open date; a benefit's own start only limits which
 * periods are listed. The last period ends early when the benefit does.
 */
export function periodsFor(benefit: Benefit, card: Pick<CardDefinition, 'openedOn'>, today: string): Period[] {
  const start = benefit.startsOn ?? card.openedOn
  if (start && start > today) return []
  const end = benefit.endsOn ?? OPEN_END
  const last = end < today ? end : today
  const ending = (to: string) => (to < end ? to : end)

  if (benefit.period === 'once') {
    return [{ key: 'once', from: start ?? '1900-01-01', to: end }]
  }

  const calendar = benefit.period === 'month' || benefit.period === 'calendar-year'
  const anchor = calendar
    ? (start ?? today).slice(0, benefit.period === 'month' ? 7 : 4) + (benefit.period === 'month' ? '-01' : '-01-01')
    : benefit.period === 'card-year' ? card.openedOn : start
  if (!anchor) return []

  const months = benefit.period === 'month' ? 1 : benefit.period === 'four-years' ? 48 : 12
  const periods: Period[] = []
  for (let index = 0; ; index++) {
    // Counted from the anchor each time, so a clamped day does not carry into later periods.
    const from = addMonthsClamped(anchor, months * index)
    if (from > last) return periods
    const to = ending(addDays(addMonthsClamped(anchor, months * (index + 1)), -1))
    if (start && to < start) continue
    const key = benefit.period === 'month' ? from.slice(0, 7) : benefit.period === 'calendar-year' ? from.slice(0, 4) : from
    periods.push({ key, from, to })
  }
}
