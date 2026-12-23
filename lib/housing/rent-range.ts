import type { Capacity } from '@/lib/housing/affordable'
import { matchesIncentive, type EarnedRow, type IncentiveRule } from '@/lib/housing/income'

/** What the year-end incentive has been: the average of its yearly payments, and the lowest and highest with the year each was paid. */
export type IncentiveSpread = { payments: number; averageKrw: number; low: { year: number; krw: number }; high: { year: number; krw: number } }

/** Null without a rule, or with fewer than two years of payments: one year says nothing about how much it varies. */
export function incentiveSpread(rows: EarnedRow[], rule: IncentiveRule): IncentiveSpread | null {
  const byYear = new Map<number, number>()
  for (const r of rows) {
    if (!matchesIncentive(r, rule)) continue
    const year = Number(r.date.slice(0, 4))
    byYear.set(year, (byYear.get(year) ?? 0) + r.amount)
  }
  if (byYear.size < 2) return null
  const paid = [...byYear].map(([year, krw]) => ({ year, krw })).sort((a, b) => a.krw - b.krw)
  return { payments: paid.length, averageKrw: paid.reduce((sum, p) => sum + p.krw, 0) / paid.length, low: paid[0], high: paid[paid.length - 1] }
}

/** A year's months with the average incentive in place of `ownKrw`, the year's own, in the month it is paid. */
export function withAverageIncentive<M extends { month: string; earned: number }>(months: M[], spread: IncentiveSpread, ownKrw: number, paidMonth: number): M[] {
  return months.map((m) => (Number(m.month.slice(5, 7)) === paidMonth ? { ...m, earned: m.earned - ownKrw + spread.averageKrw } : m))
}

export type RentCase = { key: 'ordinary' | 'low' | 'average' | 'high'; spentKrw: number; reinvestedKrw: number }

/**
 * The rent the cash flow covers as a range rather than one figure. `cases` go from a month with no
 * bonus to the year with the highest incentive, each with all financial income spent and with all of
 * it reinvested. `lowKrw` to `highKrw` is what the compare tab judges by: the lowest incentive with
 * financial income reinvested, up to the average with it spent.
 */
export type RentRange = { cases: RentCase[]; lowKrw: number; highKrw: number }

/** Null when the basis covers no rent, or it is unknown. `spread` is null for a basis that does not average the incentive. */
export function rentRange(capacity: Capacity, spread: IncentiveSpread | null): RentRange | null {
  const available = capacity.availableKrw
  if (available == null || available <= 0) return null
  const financial = capacity.financialKrw ?? 0
  const at = (key: RentCase['key'], spentKrw: number): RentCase => ({ key, spentKrw, reinvestedKrw: spentKrw - financial })
  const moved = (krw: number) => available + (krw - spread!.averageKrw) / capacity.countedMonths
  const low = spread ? at('low', moved(spread.low.krw)) : null
  const average = at('average', available)
  return {
    cases: [
      ...(capacity.ordinaryKrw == null ? [] : [at('ordinary', capacity.ordinaryKrw)]),
      ...(low ? [low] : []),
      average,
      ...(spread ? [at('high', moved(spread.high.krw))] : []),
    ],
    lowKrw: Math.max(0, (low ?? average).reinvestedKrw),
    highKrw: available,
  }
}

export type RangePosition = { kind: 'below' | 'within' | 'above'; gapKrw: number }

/** Where a monthly cost falls against the range, and how far outside it. */
export function rangePosition(costKrw: number, range: Pick<RentRange, 'lowKrw' | 'highKrw'>): RangePosition {
  if (costKrw < range.lowKrw) return { kind: 'below', gapKrw: range.lowKrw - costKrw }
  if (costKrw > range.highKrw) return { kind: 'above', gapKrw: costKrw - range.highKrw }
  return { kind: 'within', gapKrw: 0 }
}
