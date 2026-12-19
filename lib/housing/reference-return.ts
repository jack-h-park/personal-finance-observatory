const DAY_MS = 86_400_000
const DAYS_IN_YEAR = 365.25

/**
 * The past market return over a range, as a yearly percent, for reference beside the expected
 * return on /housing/compare. `marketEffect` leaves money moved in or out aside (see
 * lib/market-attribution.ts), so deposits never count as return. Before tax. Null when there is no
 * start value, no time between the dates, or the holdings lost everything.
 */
export function referenceReturnPct(t: { marketEffect: number; startValue: number; from: string; to: string }): number | null {
  if (!(t.startValue > 0)) return null
  const years = (Date.parse(`${t.to}T00:00:00Z`) - Date.parse(`${t.from}T00:00:00Z`)) / DAY_MS / DAYS_IN_YEAR
  const growth = 1 + t.marketEffect / t.startValue
  if (!(years > 0) || !(growth > 0)) return null
  return (growth ** (1 / years) - 1) * 100
}
