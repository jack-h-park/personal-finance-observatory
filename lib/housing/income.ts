import type { HousingSettings } from '@/lib/housing/settings'

/** The last full year of Korea-only salary, before the overseas assignment. */
export const KOREA_BASIS_YEAR = 2023

/**
 * A bonus deposit whose description contains `pattern`, paid in `month`, is the year before's: a
 * year-end incentive paid in January for the year it was earned. Null means count by deposit date.
 */
export type IncentiveRule = { pattern: string; month: number } | null

export function incentiveRuleFrom(settings: HousingSettings): IncentiveRule {
  return settings.incentivePattern ? { pattern: settings.incentivePattern, month: settings.incentiveMonth } : null
}

export type EarnedRow = { date: string; category: string; label: string; amount: number }

/** Whether a deposit is the rule's incentive: a bonus, in the rule's month, whose description contains its pattern. */
export function matchesIncentive(r: EarnedRow, rule: IncentiveRule): boolean {
  return rule != null && r.category === 'bonus' && Number(r.date.slice(5, 7)) === rule.month && r.label.toLowerCase().includes(rule.pattern.toLowerCase())
}

/** The categories Cash Flow counts as earned income: salary, bonus and expense payouts. */
export const EARNED_CATEGORIES = ['salary', 'bonus', 'expense'] as const
const earnedCategory = (category: string) => (EARNED_CATEGORIES as readonly string[]).includes(category)

/**
 * Earned take-home attributed to `year`, in total and month by month. `rows` must cover `year` and
 * the rule's month of the next year. A row matching the rule that is dated in `year` belongs to the
 * year before and is left out; one dated in the rule's month of `year + 1` belongs to `year` and is
 * added to the rule's month of `year`, so the year keeps the timing the money really arrives on.
 * Every other row of `year + 1` is ignored. `salaryMonths` counts the months of `year` that have a
 * salary row; each month's `salary` is its salary rows alone, and `payouts` its expense payouts.
 */
export function attributionYearEarned(rows: EarnedRow[], year: number, rule: IncentiveRule) {
  const next = String(year + 1)
  const own = String(year)
  const matches = (r: EarnedRow) => matchesIncentive(r, rule)
  const months = Array.from({ length: 12 }, (_, i) => ({ month: `${own}-${String(i + 1).padStart(2, '0')}`, earned: 0, salary: 0, payouts: 0 }))
  const at = (month: string) => months[Number(month.slice(5, 7)) - 1]
  let shiftedOutKrw = 0
  let shiftedInKrw = 0
  const salaryMonths = new Set<string>()
  for (const r of rows) {
    if (!earnedCategory(r.category)) continue
    const rowYear = r.date.slice(0, 4)
    if (rowYear === own) {
      const month = at(r.date.slice(0, 7))
      if (r.category === 'salary') {
        salaryMonths.add(r.date.slice(0, 7))
        month.salary += r.amount
      }
      if (r.category === 'expense') month.payouts += r.amount
      if (matches(r)) shiftedOutKrw += r.amount
      else month.earned += r.amount
    } else if (rowYear === next && matches(r)) {
      shiftedInKrw += r.amount
      at(`${own}-${r.date.slice(5, 7)}`).earned += r.amount
    }
  }
  const totalKrw = months.reduce((sum, m) => sum + m.earned, 0)
  return { totalKrw, months, salaryMonths: salaryMonths.size, shiftedOutKrw, shiftedInKrw }
}
