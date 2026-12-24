import { countsAsSpending } from './spending-import'
import type { SpendingViewRow } from './spending-view'

/**
 * A monthly budget per currency: fixed costs are counted apart, and the limit applies to the rest
 * (variable spending). Each currency is budgeted on its own, so exchange rates never move a verdict.
 */
export const BUDGET_CURRENCIES = ['USD', 'KRW'] as const
export type BudgetCurrency = (typeof BUDGET_CURRENCIES)[number]

export const FIXED_GROUPS = ['housing', 'utilities', 'education', 'subscriptions'] as const
export type FixedGroup = (typeof FIXED_GROUPS)[number]

export type SpendingBudget = {
  /** The monthly limit on variable spending, in minor units (cents, won). 0 means no limit set. */
  limits: Record<BudgetCurrency, number>
  /** Text a fixed cost's description contains, per group; matched case- and width-insensitively. */
  fixed: Record<FixedGroup, string[]>
}

export const EMPTY_SPENDING_BUDGET: SpendingBudget = {
  limits: { USD: 0, KRW: 0 },
  fixed: { housing: [], utilities: [], education: [], subscriptions: [] },
}

export const budgetText = (value: string) => value.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim()

/** The fixed group a row belongs to: the first group with a pattern its description or merchant label contains. */
export function fixedGroupOf(row: Pick<SpendingViewRow, 'description' | 'merchantLabel'>, budget: SpendingBudget): FixedGroup | undefined {
  const texts = [row.description, row.merchantLabel].filter((text): text is string => !!text).map(budgetText)
  return FIXED_GROUPS.find(group => budget.fixed[group].some(pattern => {
    const needle = budgetText(pattern)
    return needle !== '' && texts.some(text => text.includes(needle))
  }))
}

/**
 * within  variable spending is at or under the share of the limit the days so far allow
 * ahead   still under the limit, but ahead of that pace (the month in progress only)
 * over    past the limit
 * unset   no limit for this currency
 */
export type BudgetStatus = 'within' | 'ahead' | 'over' | 'unset'

export type BudgetFixedItem = { name: string; group: FixedGroup; amountMinor: number; count: number }

export type BudgetCurrencyMonth = {
  currency: BudgetCurrency
  limitMinor: number
  variableMinor: number
  fixedMinor: number
  fixedByGroup: Record<FixedGroup, number>
  fixedItems: BudgetFixedItem[]
  /** limit less variable spending; negative when over. */
  remainingMinor: number
  /** The share of the limit the elapsed days allow, for the month in progress; the whole limit for a past month. */
  paceMinor: number
  /** Variable spending at this month's daily rate through its last day; the actual figure for a past month. */
  projectedMinor: number
  status: BudgetStatus
}

export type BudgetMonth = {
  month: string
  daysInMonth: number
  /** Days of the month counted so far: all of them for a past month, through today for the current one. */
  elapsedDays: number
  current: boolean
  currencies: Record<BudgetCurrency, BudgetCurrencyMonth>
}

const daysIn = (month: string) => {
  const [year, number] = month.split('-').map(Number)
  return new Date(Date.UTC(year, number, 0)).getUTCDate()
}

/** One month of the budget: spending (purchases and fees, less refunds) by the day it happened. */
export function budgetMonth(rows: readonly SpendingViewRow[], budget: SpendingBudget, options: { month: string; today: string }): BudgetMonth {
  const { month, today } = options
  const daysInMonth = daysIn(month)
  const thisMonth = today.slice(0, 7)
  const current = month === thisMonth
  const elapsedDays = current ? Number(today.slice(8, 10)) : month < thisMonth ? daysInMonth : 0
  const currencies = {} as Record<BudgetCurrency, BudgetCurrencyMonth>
  for (const currency of BUDGET_CURRENCIES) {
    const fixedByGroup = Object.fromEntries(FIXED_GROUPS.map(group => [group, 0])) as Record<FixedGroup, number>
    const items = new Map<string, BudgetFixedItem>()
    let variableMinor = 0
    for (const row of rows) {
      if (row.currency !== currency || !countsAsSpending(row.kind) || !row.activityDate.startsWith(month)) continue
      const spent = -row.amountMinor
      const group = fixedGroupOf(row, budget)
      if (!group) {
        variableMinor += spent
        continue
      }
      fixedByGroup[group] += spent
      const name = row.merchantLabel ?? row.description
      const key = `${group}\u0000${budgetText(name)}`
      const item = items.get(key) ?? { name, group, amountMinor: 0, count: 0 }
      item.amountMinor += spent
      item.count++
      items.set(key, item)
    }
    const limitMinor = budget.limits[currency]
    const paceMinor = Math.round(limitMinor * elapsedDays / daysInMonth)
    const projectedMinor = current && elapsedDays > 0 ? Math.round(variableMinor / elapsedDays * daysInMonth) : variableMinor
    const status: BudgetStatus = limitMinor <= 0 ? 'unset'
      : variableMinor > limitMinor ? 'over'
        : current && variableMinor > paceMinor ? 'ahead' : 'within'
    currencies[currency] = {
      currency, limitMinor, variableMinor, fixedByGroup, status, paceMinor, projectedMinor,
      fixedMinor: FIXED_GROUPS.reduce((sum, group) => sum + fixedByGroup[group], 0),
      fixedItems: [...items.values()].sort((a, b) => FIXED_GROUPS.indexOf(a.group) - FIXED_GROUPS.indexOf(b.group) || b.amountMinor - a.amountMinor),
      remainingMinor: limitMinor - variableMinor,
    }
  }
  return { month, daysInMonth, elapsedDays, current, currencies }
}

/** The month a budget page opens on, and the months it offers: this month and the eleven before it. */
export function budgetMonths(today: string, count = 12) {
  const [year, month] = today.slice(0, 7).split('-').map(Number)
  return Array.from({ length: count }, (_, index) => {
    const date = new Date(Date.UTC(year, month - 1 - index, 1))
    return date.toISOString().slice(0, 7)
  })
}
