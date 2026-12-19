import { getCashInflow, getCashInflowRows } from '@/lib/adapters/portfolio-db'
import { attributionYearEarned, incentiveRuleFrom, KOREA_BASIS_YEAR } from '@/lib/housing/income'
import type { HousingSettings } from '@/lib/housing/settings'

/**
 * Monthly take-home income for /housing, in KRW. Earned income is salary and bonus only (expense
 * payouts are reimbursements, not capacity). `recent` and `financial` are the last 12 completed
 * months by deposit date; `korea` is 2023 by attribution year (see lib/housing/income.ts), divided
 * by 12 whatever is present, so `partial` says when a 2023 month has no salary row.
 */
export type HousingIncome = {
  recent: { earnedMonthlyKrw: number | null; months: number }
  korea: { earnedMonthlyKrw: number | null; salaryMonths: number; partial: boolean; ruleSet: boolean; shiftedOutKrw: number; shiftedInKrw: number }
  financial: { monthlyKrw: number | null; months: number }
}

const EARNED: ('salary' | 'bonus')[] = ['salary', 'bonus']

export function getHousingIncome(now: Date, settings: HousingSettings): HousingIncome {
  const totals = getCashInflow('month', 'KRW', now, 'All', { range: '12m' }).totals
  const salary = totals.byCategory.salary.monthlyAverage
  const bonus = totals.byCategory.bonus.monthlyAverage
  // A window with months but no pay averages to 0: that is no earned income, not a figure.
  const recentSum = (salary ?? 0) + (bonus ?? 0)
  const recentEarned = recentSum > 0 ? recentSum : null

  const rule = incentiveRuleFrom(settings)
  const nextYearMonth = `${KOREA_BASIS_YEAR + 1}-${String(rule?.month ?? 1).padStart(2, '0')}`
  const rows = [
    ...getCashInflowRows(String(KOREA_BASIS_YEAR), 'KRW', EARNED),
    ...(rule ? getCashInflowRows(nextYearMonth, 'KRW', EARNED) : []),
  ]
  const korea = attributionYearEarned(rows, KOREA_BASIS_YEAR, rule)

  return {
    recent: { earnedMonthlyKrw: recentEarned, months: totals.averageMonths },
    korea: {
      earnedMonthlyKrw: korea.totalKrw > 0 ? korea.totalKrw / 12 : null,
      salaryMonths: korea.salaryMonths,
      partial: korea.salaryMonths < 12,
      ruleSet: rule != null,
      shiftedOutKrw: korea.shiftedOutKrw,
      shiftedInKrw: korea.shiftedInKrw,
    },
    financial: { monthlyKrw: totals.groups.financial.monthlyAverage, months: totals.averageMonths },
  }
}
