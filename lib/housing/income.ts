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

type EarnedRow = { date: string; category: string; label: string; amount: number }

/**
 * Salary and bonus take-home attributed to `year`. `rows` must cover `year` and the rule's month of
 * the next year. A row matching the rule that is dated in `year` belongs to the year before and is
 * left out; one dated in the rule's month of `year + 1` belongs to `year` and is added. Every other
 * row of `year + 1` is ignored. `salaryMonths` counts the months of `year` that have a salary row.
 */
export function attributionYearEarned(rows: EarnedRow[], year: number, rule: IncentiveRule) {
  const next = String(year + 1)
  const own = String(year)
  const needle = rule?.pattern.toLowerCase() ?? ''
  const matches = (r: EarnedRow) =>
    rule != null && r.category === 'bonus' && Number(r.date.slice(5, 7)) === rule.month && r.label.toLowerCase().includes(needle)
  let totalKrw = 0
  let shiftedOutKrw = 0
  let shiftedInKrw = 0
  const salaryMonths = new Set<string>()
  for (const r of rows) {
    if (r.category !== 'salary' && r.category !== 'bonus') continue
    const rowYear = r.date.slice(0, 4)
    if (rowYear === own) {
      if (r.category === 'salary') salaryMonths.add(r.date.slice(0, 7))
      if (matches(r)) shiftedOutKrw += r.amount
      else totalKrw += r.amount
    } else if (rowYear === next && matches(r)) {
      shiftedInKrw += r.amount
      totalKrw += r.amount
    }
  }
  return { totalKrw, salaryMonths: salaryMonths.size, shiftedOutKrw, shiftedInKrw }
}
