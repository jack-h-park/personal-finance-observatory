import { getCashFlow, type CashFlowDeps, type CashFlowRead } from '@/lib/adapters/cash-flow'
import { getCashInflow, getCashInflowRows, portfolioToday } from '@/lib/adapters/portfolio-db'
import type { CapacityMonth } from '@/lib/housing/affordable'
import { completeByCashFlow, koreaMonths, recentMonths, recentParts, type RecentParts } from '@/lib/housing/bases'
import { attributionYearEarned, EARNED_CATEGORIES, incentiveRuleFrom, KOREA_BASIS_YEAR } from '@/lib/housing/income'
import type { HousingSettings } from '@/lib/housing/settings'

/**
 * The two bases for /housing, month by month in KRW, from the figures /cash-flow shows: `recent` is
 * Cash Flow's last 12 months, and `korea` is 2023 by attribution year (see lib/housing/income.ts)
 * with the recent averages for financial income and expenses.
 */
export type HousingBases = {
  recent: CapacityMonth[]
  korea: CapacityMonth[]
  koreaInfo: { salaryMonths: number; partial: boolean; ruleSet: boolean; ruleMonth: number | null; shiftedOutKrw: number; shiftedInKrw: number }
  parts: RecentParts
  spendingState: CashFlowRead['spendingState']
  completeThrough: string | null
  /** False when no month is complete yet, so the months before the current one are counted. */
  completeCounted: boolean
}

export function getHousingBases(now: Date, settings: HousingSettings, deps: CashFlowDeps = {}): HousingBases {
  const flow = getCashFlow('12m', 'KRW', now, deps)
  const regular = new Map(getCashInflow('month', 'KRW', now, 'All', { range: '12m' }).periods.map((p) => [p.period, { salary: p.salary, payouts: p.expense }]))
  const recent = recentMonths(flow.months, regular, flow.completeThrough, portfolioToday(now).slice(0, 7))

  const rule = incentiveRuleFrom(settings)
  const nextYearMonth = `${KOREA_BASIS_YEAR + 1}-${String(rule?.month ?? 1).padStart(2, '0')}`
  const rows = [
    ...getCashInflowRows(String(KOREA_BASIS_YEAR), 'KRW', [...EARNED_CATEGORIES]),
    ...(rule ? getCashInflowRows(nextYearMonth, 'KRW', [...EARNED_CATEGORIES]) : []),
  ]
  const korea = attributionYearEarned(rows, KOREA_BASIS_YEAR, rule)

  return {
    recent,
    korea: koreaMonths(korea.months, recent),
    koreaInfo: {
      salaryMonths: korea.salaryMonths,
      partial: korea.salaryMonths < 12,
      ruleSet: rule != null,
      ruleMonth: rule?.month ?? null,
      shiftedOutKrw: korea.shiftedOutKrw,
      shiftedInKrw: korea.shiftedInKrw,
    },
    parts: recentParts(flow.months, recent),
    spendingState: flow.spendingState,
    completeThrough: flow.completeThrough,
    completeCounted: completeByCashFlow(flow.months, flow.completeThrough),
  }
}
