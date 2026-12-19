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
    expenses: !byComplete || m.expenses == null ? null : m.expenses - (m.expenseParts.rent ?? 0),
    counted: byComplete ? m.complete : m.month < currentMonth,
  }))
}

/** Whether Cash Flow's own complete months are used, rather than the months before the current one. */
export function completeByCashFlow(months: CashFlowMonth[], completeThrough: string | null): boolean {
  return completeThrough != null && months.some((m) => m.complete)
}

/**
 * The 2023 basis, month by month: earned income by attribution year, with financial income and
 * expenses at the recent basis's monthly averages, since Cash Flow has no Korea spending for 2023.
 */
export function koreaMonths(earned: { month: string; earned: number; salary: number; payouts: number }[], recent: CapacityMonth[]): CapacityMonth[] {
  const counted = recent.filter((m) => m.counted)
  const financial = mean(counted.map((m) => m.financial)) ?? 0
  const expenses = mean(counted.flatMap((m) => (m.expenses == null ? [] : [m.expenses])))
  return earned.map((m) => ({ ...m, financial, expenses, counted: true }))
}

export type RecentParts = { other: number } & Record<ExpenseKey, number | null>

/** Cash Flow's other income and expense parts, as monthly averages over the counted recent months. */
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
