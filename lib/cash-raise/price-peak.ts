/**
 * How far a holding's price is below its highest daily close of the past year, in its own currency.
 * It compares two prices: it is not a gain or loss, and no tax figure uses it.
 */
export type PricePeak = {
  high: number
  date: string
  currency: string
  /** Percent below the high; 0 when the price is at it. */
  belowPct: number
  /** The first stored close, when the history does not reach back the whole year; else null. */
  since: string | null
}

export type Close = { date: string; close: number }

const DAY = 86_400_000
/** A year can open on a run of holidays, so a first close this close to its start covers it. */
const START_SLACK_DAYS = 10
/** Closes that stop earlier than this may have missed the high, so there is no comparison. */
const MAX_AGE_DAYS = 14

const daysBetween = (from: string, to: string) => (Date.parse(to) - Date.parse(from)) / DAY

/** The same calendar day a year earlier (February 29 becomes March 1). */
export function yearBefore(date: string): string {
  const [year, month, day] = date.split('-').map(Number)
  return new Date(Date.UTC(year - 1, month - 1, day)).toISOString().slice(0, 10)
}

/** Null when there is no price, or the stored closes are missing or too old to compare it with. */
export function pricePeak(opts: { price: number | null; priceDate: string | null; currency: string; closes: Close[]; asOf: string }): PricePeak | null {
  const { price, currency, asOf } = opts
  if (price == null || !(price > 0)) return null
  const from = yearBefore(asOf)
  const closes = opts.closes.filter((c) => c.date >= from && c.date <= asOf && c.close > 0).sort((a, b) => a.date.localeCompare(b.date))
  if (!closes.length || daysBetween(closes[closes.length - 1].date, asOf) > MAX_AGE_DAYS) return null
  // The latest day of an equal high.
  const top = closes.reduce((best, c) => (c.close >= best.close ? c : best))
  // Today's price may be newer than the last stored close.
  const { close: high, date } = price >= top.close ? { close: price, date: opts.priceDate?.slice(0, 10) ?? asOf } : top
  return {
    high,
    date,
    currency,
    belowPct: (1 - price / high) * 100,
    since: daysBetween(from, closes[0].date) > START_SLACK_DAYS ? closes[0].date : null,
  }
}
