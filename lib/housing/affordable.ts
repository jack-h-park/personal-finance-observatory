import { EMPTY_VALUE, fmtKrw } from '@/lib/format'

/**
 * One month of a basis, in KRW, with Cash Flow's definitions: `earned` is salary, bonus and expense
 * payouts, `salary` the salary alone, `payouts` the expense payouts alone, `financial` interest and
 * dividends, and `expenses` Cash Flow's expenses less rent (null when consumption is unknown). Only
 * `counted` months enter the averages.
 */
export type CapacityMonth = { month: string; earned: number; salary: number; payouts: number; financial: number; expenses: number | null; counted: boolean }

export type CapacityRow = CapacityMonth & { income: number; available: number | null }

export type Capacity = {
  months: CapacityRow[]
  countedMonths: number
  earnedKrw: number | null
  financialKrw: number | null
  /** Earned plus financial income a month; null when the counted months hold no earned income. */
  incomeKrw: number | null
  expensesKrw: number | null
  /** Where the expenses come from: what was entered, Cash Flow, or nowhere. */
  expensesSource: 'entered' | 'cashFlow' | 'none'
  /** The rent the cash flow covers: income less expenses without rent, Cash Flow's left over before rent. */
  availableKrw: number | null
  /** The same with all financial income reinvested: earned income less expenses without rent. */
  reinvestedKrw: number | null
  /**
   * The same for a month with no bonus: the median salary month, plus expense payouts and financial
   * income at their monthly averages, less expenses. Payouts are regular reimbursements, not bonuses.
   */
  ordinaryKrw: number | null
  /** The part of `availableKrw` that an ordinary month does not cover, so bonuses must: from 0 up to the whole. */
  bonusShareKrw: number | null
  /** The share-of-income convention, for reference. */
  shareCeilingKrw: number | null
}

export function mean(values: number[]): number | null {
  return values.length ? values.reduce((sum, v) => sum + v, 0) / values.length : null
}

function median(values: number[]): number | null {
  if (!values.length) return null
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

/** What rent the cash flow covers, on average and in an ordinary month, from a basis's months. */
export function rentCapacity(input: CapacityMonth[], opts: { ratioPct: number; expectedSpendKrw: number | null }): Capacity {
  const entered = opts.expectedSpendKrw
  const months: CapacityRow[] = input.map((m) => {
    const expenses = entered ?? m.expenses
    const income = m.earned + m.financial
    return { ...m, expenses, income, available: expenses == null ? null : income - expenses }
  })
  const counted = months.filter((m) => m.counted)
  const earned = mean(counted.map((m) => m.earned))
  const financial = mean(counted.map((m) => m.financial))
  const incomeKrw = earned == null || earned <= 0 ? null : earned + (financial ?? 0)
  const expensesKrw = mean(counted.flatMap((m) => (m.expenses == null ? [] : [m.expenses])))
  const expensesSource = entered != null ? 'entered' : expensesKrw != null ? 'cashFlow' : 'none'
  const availableKrw = incomeKrw == null || expensesKrw == null ? null : incomeKrw - expensesKrw
  const salary = median(counted.flatMap((m) => (m.salary > 0 ? [m.salary] : [])))
  const payouts = mean(counted.map((m) => m.payouts)) ?? 0
  const ordinaryKrw = availableKrw == null || salary == null ? null : salary + payouts + (financial ?? 0) - expensesKrw!
  return {
    months,
    countedMonths: counted.length,
    earnedKrw: earned,
    financialKrw: financial,
    incomeKrw,
    expensesKrw,
    expensesSource,
    availableKrw,
    reinvestedKrw: availableKrw == null ? null : availableKrw - (financial ?? 0),
    ordinaryKrw,
    // An ordinary month can cover more than the average (bonuses are not what pays the rent): nothing relies on them.
    // What an ordinary month covers is at most the whole and at least nothing; bonuses cover the rest.
    bonusShareKrw: availableKrw == null || ordinaryKrw == null ? null : availableKrw - Math.min(Math.max(ordinaryKrw, 0), Math.max(availableKrw, 0)),
    shareCeilingKrw: incomeKrw == null ? null : (incomeKrw * opts.ratioPct) / 100,
  }
}

/** Whether bonuses pay all, part or none of the rent covered; null when there is none, or no ordinary month to tell by. */
export function bonusReliance(c: Pick<Capacity, 'availableKrw' | 'bonusShareKrw'>): 'all' | 'part' | 'none' | null {
  if (c.availableKrw == null || c.availableKrw <= 0 || c.bonusShareKrw == null) return null
  if (c.bonusShareKrw <= 0) return 'none'
  return c.bonusShareKrw >= c.availableKrw ? 'all' : 'part'
}

/** A won amount for the housing tabs: a missing one reads as empty, so it is never mistaken for ₩0. */
export function wonOrEmpty(value: number | null): string {
  return value == null ? EMPTY_VALUE : fmtKrw(value)
}
