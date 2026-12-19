import { analyzeSpending, type SpendingFxRate, type SpendingViewRow } from '@/lib/domain/spending-view'
import { withCanonicalCategories } from '@/lib/spending-categories'
import { EMPTY_VALUE, fmtKrw } from '@/lib/format'

/** Completed months the actual-spending reference needs before it is shown. */
export const MIN_SPENDING_MONTHS = 6

/**
 * The rent ceiling as a share of monthly take-home income, and, when expected spending is entered,
 * what is left after it. The safer ceiling is the smaller of the ceiling and that surplus.
 */
export function affordableRent(args: { incomeMonthlyKrw: number; ratioPct: number; expectedSpendKrw: number | null }) {
  const ceilingKrw = Math.round((args.incomeMonthlyKrw * args.ratioPct) / 100)
  if (args.expectedSpendKrw == null) {
    return { ceilingKrw, surplusKrw: null, fits: null, leftAfterCeilingKrw: null, saferCeilingKrw: ceilingKrw }
  }
  const surplusKrw = Math.round(args.incomeMonthlyKrw - args.expectedSpendKrw)
  return {
    ceilingKrw,
    surplusKrw,
    fits: surplusKrw >= ceilingKrw,
    leftAfterCeilingKrw: surplusKrw - ceilingKrw,
    saferCeilingKrw: Math.min(ceilingKrw, Math.max(surplusKrw, 0)),
  }
}

/**
 * Average monthly spending in KRW over the last 12 completed months, leaving out housing so rent is
 * not counted twice. Null when fewer than MIN_SPENDING_MONTHS completed months have converted rows.
 */
export function actualMonthlySpending(rows: SpendingViewRow[], rates: ReadonlyMap<string, SpendingFxRate>, today: string): { averageKrw: number; months: number } | null {
  const nonHousing = withCanonicalCategories(rows).filter((row) => row.category !== 'housing')
  const current = today.slice(0, 7)
  const covered = analyzeSpending(nonHousing, { today, period: 12, rates })
    .combined.months.filter((m) => m.month < current && m.amount !== null)
    .map((m) => m.amount as number)
  if (covered.length < MIN_SPENDING_MONTHS) return null
  return { averageKrw: Math.round(covered.reduce((sum, amount) => sum + amount, 0) / covered.length), months: covered.length }
}

/** A won amount for the housing tabs: a missing one reads as empty, so it is never mistaken for ₩0. */
export function wonOrEmpty(value: number | null): string {
  return value == null ? EMPTY_VALUE : fmtKrw(value)
}
