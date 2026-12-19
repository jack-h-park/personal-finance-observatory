import type { CashFlowMonth, ExpenseKey } from '@/lib/domain/cash-flow'
import { mean, type CapacityMonth } from '@/lib/housing/affordable'

/**
 * The recent basis, month by month, from Cash Flow's last 12 months: earned and financial income
 * from its income parts, and its expenses less rent, since rent is what the tab works out. A month
 * counts when Cash Flow calls it complete; when no month is complete yet, or no source reports how
 * far it reaches, the months before the current one count instead (`completeCounted` in
 * HousingBases says which), so the basis is never empty for want of a statement.
 */
export function recentMonths(months: CashFlowMonth[], regularByMonth: ReadonlyMap<string, { salary: number; payouts: number }>, completeThrough: string | null, currentMonth: string): CapacityMonth[] {
  const byComplete = completeByCashFlow(months, completeThrough)
  return months.map((m) => ({
    month: m.month,
    earned: m.incomeParts.earned,
    salary: regularByMonth.get(m.month)?.salary ?? 0,
    payouts: regularByMonth.get(m.month)?.payouts ?? 0,
    financial: m.incomeParts.financial,
    // A month counted without being complete keeps its income but not its expenses: its consumption
    // can read 0 only because the ledger does not reach it yet.
    expenses: byComplete ? withoutRent(m) : null,
    counted: byComplete ? m.complete : m.month < currentMonth,
  }))
}

/** Whether Cash Flow's own complete months are used, rather than the months before the current one. */
export function completeByCashFlow(months: CashFlowMonth[], completeThrough: string | null): boolean {
  return completeThrough != null && months.some((m) => m.complete)
}

/** A Cash Flow month's expenses less rent; null when its consumption is unknown. */
function withoutRent(m: CashFlowMonth): number | null {
  return m.expenses == null ? null : m.expenses - (m.expenseParts.rent ?? 0)
}

/** Whether Cash Flow has any expenses other than rent for these months, so they can stand on their own. */
export function yearHasExpenses(months: CashFlowMonth[]): boolean {
  return months.some((m) => (withoutRent(m) ?? 0) > 0)
}

/**
 * The 2023 basis, month by month: earned income by attribution year, and financial income at the
 * recent basis's monthly average, since it comes from what is held now. Expenses are each month's
 * own from Cash Flow's 2023 (`year`), rent left out, when that year has any; otherwise the recent
 * basis's monthly average stands in for every month. Every 2023 month counts: Cash Flow never calls
 * them complete, because the spending ledger does not reach back that far, but their bank debits are
 * all there is to count.
 */
export function koreaMonths(earned: { month: string; earned: number; salary: number; payouts: number }[], recent: CapacityMonth[], year: CashFlowMonth[] = []): CapacityMonth[] {
  const counted = recent.filter((m) => m.counted)
  const financial = mean(counted.map((m) => m.financial)) ?? 0
  if (yearHasExpenses(year)) {
    const own = new Map(year.map((m) => [m.month, withoutRent(m)]))
    return earned.map((m) => ({ ...m, financial, expenses: own.get(m.month) ?? null, counted: true }))
  }
  const expenses = mean(counted.flatMap((m) => (m.expenses == null ? [] : [m.expenses])))
  return earned.map((m) => ({ ...m, financial, expenses, counted: true }))
}

export type RecentParts = { other: number } & Record<ExpenseKey, number | null>

/** Cash Flow's other income and expense parts, as monthly averages over a basis's counted months. */
export function recentParts(months: CashFlowMonth[], recent: CapacityMonth[]): RecentParts {
  const counted = new Set(recent.filter((m) => m.counted).map((m) => m.month))
  const use = months.filter((m) => counted.has(m.month))
  const part = (key: ExpenseKey) => mean(use.flatMap((m) => (m.expenseParts[key] == null ? [] : [m.expenseParts[key] as number])))
  return {
    other: mean(use.map((m) => m.incomeParts.other + m.incomeParts.householdExcess)) ?? 0,
    tax: part('tax'), consumption: part('consumption'), rent: part('rent'),
    insurance: part('insurance'), loan: part('loan'), household: part('household'),
  }
}
