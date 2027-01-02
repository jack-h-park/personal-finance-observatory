import type { HouseholdMonth } from './household-pool'
import { countsAsSpending } from './spending-import'
import type { SpendingFxRate, SpendingViewRow } from './spending-view'
import { spendingRowInDisplay } from './spending-window'

/**
 * Income against expenses per calendar month, and what was left over
 * (docs/superpowers/specs/2026-12-07-cash-flow-net-design.md). Pure: the
 * caller loads income, bank outflows, the spending ledger, the household pool
 * and statement reach, and this combines them.
 */

export const CASH_FLOW_PERIODS = ['thisMonth', 'lastMonth', '3m', '12m', 'ytd', 'lastYear'] as const
export type CashFlowPeriod = (typeof CASH_FLOW_PERIODS)[number]

/** The `period` query parameter; anything absent or unknown is the last 12 months. */
export function resolveCashFlowPeriod(value: string | undefined): CashFlowPeriod {
  return CASH_FLOW_PERIODS.find((period) => period === value) ?? '12m'
}

const monthKey = (year: number, month: number) => new Date(Date.UTC(year, month - 1, 1)).toISOString().slice(0, 7)

/** Calendar months, `start` and `end` as 'YYYY-MM'; `3m`, `12m` and `ytd` end with the current, partial month. */
export function cashFlowWindow(period: CashFlowPeriod, today: string): { start: string; end: string; months: string[] } {
  const [year, month] = today.split('-').map(Number)
  const [first, last] =
    period === 'thisMonth' ? [0, 0]
    : period === 'lastMonth' ? [-1, -1]
    : period === '3m' ? [-2, 0]
    : period === '12m' ? [-11, 0]
    : period === 'ytd' ? [1 - month, 0]
    : [-month - 11, -month]
  const months = Array.from({ length: last - first + 1 }, (_, index) => monthKey(year, month + first + index))
  return { start: months[0], end: months[months.length - 1], months }
}

/** A ledger purchase this many days or fewer from a counted bank outflow of the same amount is the same money. */
export const OVERLAP_DAYS = 3
/** A statement account more than this many days behind the newest one is quiet and does not hold the date back. */
export const QUIET_ACCOUNT_DAYS = 60

/** Mirrors BANK_OUTFLOW_COUNTED in scripts/bank-inflow-rules.mjs; a test keeps the two equal. */
export const BANK_OUTFLOW_COUNTED = ['tax', 'rent', 'insurance', 'loan', 'living', 'card_bill'] as const

/** `amount` is native and positive; `converted` is the same money in the display currency, null without a rate. */
export type BankOutflow = { date: string; currency: 'KRW' | 'USD'; amount: number; category: string; converted: number | null }
/** Display currency. `reimbursement` is not income; it reduces consumption. */
export type IncomeMonth = { month: string; earned: number; financial: number; other: number; reimbursement: number }
/** `reach` is 'YYYY-MM-DD': the declared period end, or the latest row date. */
export type StatementReach = { account: string; reach: string }
export type ExpenseKey = 'tax' | 'consumption' | 'rent' | 'insurance' | 'loan' | 'household'

export type CashFlowMonth = {
  month: string
  income: number
  incomeParts: { earned: number; financial: number; other: number; householdExcess: number }
  /** Null when consumption is unavailable. */
  expenses: number | null
  /** Consumption is net of reimbursement and includes bank-paid `living` and `card_bill`. */
  expenseParts: Record<ExpenseKey, number | null>
  /** Purchase reimbursements received, positive; already taken out of consumption, shown as its own line. */
  reimbursement: number
  leftOver: number | null
  /** The month ends on or before `completeThrough`, and not before the spending ledger's first date. */
  complete: boolean
}

export type CashFlowResult = {
  /** The window's months, ascending. */
  months: CashFlowMonth[]
  totals: {
    income: number
    expenses: number | null
    leftOver: number | null
    incomeParts: CashFlowMonth['incomeParts']
    expenseParts: CashFlowMonth['expenseParts']
    reimbursement: number
  }
  completeThrough: string | null
  quietAccounts: StatementReach[]
  /** Display currency, in the window; rows without a rate add to `count` but not `amount`. */
  unclassified: { count: number; amount: number }
  /** Household sends in the window still inside the hold window, display currency. */
  pendingHousehold: number
  droppedOverlaps: number
  /** Ledger rows, outflows and household months left out for want of a rate. */
  missingFx: number
}

const EXPENSE_KEYS: readonly ExpenseKey[] = ['tax', 'consumption', 'rent', 'insurance', 'loan', 'household']
const OWN_LINE: Record<string, ExpenseKey | undefined> = { tax: 'tax', rent: 'rent', insurance: 'insurance', loan: 'loan', living: 'consumption', card_bill: 'consumption' }
const COUNTED = new Set<string>(BANK_OUTFLOW_COUNTED)

function dayNumber(date: string) {
  const [year, month, day] = date.split('-').map(Number)
  return Math.round(Date.UTC(year, month - 1, day) / 86_400_000)
}

function monthEnd(month: string) {
  const [year, m] = month.split('-').map(Number)
  return new Date(Date.UTC(year, m, 0)).toISOString().slice(0, 10)
}

/** Native minor units: cents for USD, won for KRW (as the spending ledger stores them). */
const nativeMinor = (currency: 'KRW' | 'USD', amount: number) => Math.round(currency === 'USD' ? amount * 100 : amount)

/**
 * Pair ledger purchases with counted bank outflows of the same currency and amount whose dates are
 * at most OVERLAP_DAYS apart, nearest first, each side at most once. Outflows without a rate are not
 * counted, so they drop nothing. A purchase excluded from spending pairs too. Returns each dropped
 * ledger row with the index of its outflow.
 */
function overlappingPurchases(rows: SpendingViewRow[], outflows: BankOutflow[]): Map<SpendingViewRow, number> {
  const byKey = new Map<string, { index: number; day: number }[]>()
  outflows.forEach((outflow, index) => {
    // An outflow without a rate is left out of the sums, so its ledger twin must stay in.
    if (!COUNTED.has(outflow.category) || outflow.converted === null) return
    const key = `${outflow.currency}|${nativeMinor(outflow.currency, outflow.amount)}`
    const list = byKey.get(key) ?? []
    list.push({ index, day: dayNumber(outflow.date) })
    byKey.set(key, list)
  })
  const pairs: { row: SpendingViewRow; rowIndex: number; outflow: number; distance: number }[] = []
  rows.forEach((row, rowIndex) => {
    if ((row.excludedKind ?? row.kind) !== 'purchase') return
    // The bank paid the ledger's amount, even when part of the purchase is excluded from spending.
    const candidates = byKey.get(`${row.currency}|${-(row.ledgerAmountMinor ?? row.amountMinor)}`)
    if (!candidates) return
    const day = dayNumber(row.postedDate)
    for (const candidate of candidates) {
      const distance = Math.abs(day - candidate.day)
      if (distance <= OVERLAP_DAYS) pairs.push({ row, rowIndex, outflow: candidate.index, distance })
    }
  })
  pairs.sort((a, b) => a.distance - b.distance || a.rowIndex - b.rowIndex || a.outflow - b.outflow)
  const dropped = new Map<SpendingViewRow, number>()
  const used = new Set<number>()
  for (const pair of pairs) {
    if (dropped.has(pair.row) || used.has(pair.outflow)) continue
    dropped.set(pair.row, pair.outflow)
    used.add(pair.outflow)
  }
  return dropped
}

/** The earliest reach among the spending snapshot and the statement accounts that are not quiet. */
function coverage(statements: StatementReach[], asOf: string | null) {
  const newest = statements.reduce<string | null>((max, s) => (max === null || s.reach > max ? s.reach : max), null)
  const quietAccounts: StatementReach[] = []
  const reaches: string[] = asOf ? [asOf] : []
  for (const statement of statements) {
    if (newest !== null && dayNumber(newest) - dayNumber(statement.reach) > QUIET_ACCOUNT_DAYS) quietAccounts.push(statement)
    else reaches.push(statement.reach)
  }
  const completeThrough = reaches.reduce<string | null>((min, reach) => (min === null || reach < min ? reach : min), null)
  return { completeThrough, quietAccounts }
}

type Parts = { earned: number; financial: number; other: number; householdExcess: number; reimbursement: number } & Record<ExpenseKey, number>
const emptyParts = (): Parts => ({ earned: 0, financial: 0, other: 0, householdExcess: 0, reimbursement: 0, tax: 0, consumption: 0, rent: 0, insurance: 0, loan: 0, household: 0 })

export function cashFlow(input: {
  window: { start: string; end: string; months: string[] }
  today: string
  display: 'KRW' | 'USD'
  income: IncomeMonth[]
  /** Every category; the function picks. */
  outflows: BankOutflow[]
  /**
   * Null when the spending snapshot is unavailable. `firstDate` is the earliest date the ledger reaches
   * ('YYYY-MM-DD'); a month that ends before it has no consumption to show and is incomplete.
   */
  spending: { rows: SpendingViewRow[]; rates: ReadonlyMap<string, SpendingFxRate>; asOf: string | null; firstDate?: string | null } | null
  /** Native amounts, converted with `householdRate`. */
  household: HouseholdMonth[]
  /** Display units per one native unit for that month; not called when the currency is the display's. */
  householdRate: (currency: 'KRW' | 'USD', month: string) => number | null
  statements: StatementReach[]
}): CashFlowResult {
  const scale = input.display === 'USD' ? 100 : 1
  // Each part accumulates in floating display units, then rounds to display minor units once per month,
  // so sums and differences below are exact integers.
  const toMinor = (amount: number) => Math.round(amount * scale) || 0
  const fromMinor = (minor: number) => minor / scale || 0

  const months = [...input.window.months].sort()
  const raw = new Map(months.map((month) => [month, emptyParts()]))
  let missingFx = 0
  let droppedOverlaps = 0
  let pendingHousehold = 0
  let unclassifiedCount = 0
  let unclassifiedAmount = 0

  for (const entry of input.income) {
    const parts = raw.get(entry.month)
    if (!parts) continue
    parts.earned += entry.earned
    parts.financial += entry.financial
    parts.other += entry.other
    parts.consumption -= entry.reimbursement
    parts.reimbursement += entry.reimbursement
  }

  for (const outflow of input.outflows) {
    const parts = raw.get(outflow.date.slice(0, 7))
    if (!parts) continue
    const line = OWN_LINE[outflow.category]
    if (outflow.category === 'unclassified') unclassifiedCount += 1
    else if (!line) continue
    if (outflow.converted === null) { missingFx += 1; continue }
    if (line) parts[line] += outflow.converted
    else unclassifiedAmount += outflow.converted
  }

  if (input.spending) {
    const rows = input.spending.rows.filter((row) =>
      (countsAsSpending(row.kind) || row.excluded) && row.activityDate <= input.today)
    const dropped = overlappingPurchases(rows, input.outflows)
    // What was excluded from a purchase also leaves the line of the debit that paid it, in the
    // debit's own month.
    for (const [row, index] of dropped) {
      const outflow = input.outflows[index]
      const parts = raw.get(outflow.date.slice(0, 7))
      const line = OWN_LINE[outflow.category]
      const paid = -(row.ledgerAmountMinor ?? row.amountMinor)
      const counted = row.excluded ? 0 : -row.amountMinor
      if (parts && line && outflow.converted !== null) parts[line] -= outflow.converted * (paid - counted) / paid
    }
    for (const row of rows) {
      const parts = raw.get(row.activityDate.slice(0, 7))
      if (!parts) continue
      if (row.excluded) continue
      if (dropped.has(row)) { droppedOverlaps += 1; continue }
      const amount = spendingRowInDisplay(row, input.display, input.spending.rates)
      if (amount === null) missingFx += 1
      else parts.consumption -= amount
    }
  }

  for (const entry of input.household) {
    const parts = raw.get(entry.month)
    if (!parts) continue
    const rate = entry.currency === input.display ? 1 : input.householdRate(entry.currency, entry.month)
    if (rate === null) { missingFx += 1; continue }
    parts.household += entry.unreturned * rate
    parts.householdExcess += entry.excessIncome * rate
    pendingHousehold += entry.pending * rate
  }

  const { completeThrough, quietAccounts } = coverage(input.statements, input.spending?.asOf ?? null)
  const hasConsumption = input.spending !== null
  const total = emptyParts()

  const build = (month: string, parts: Parts, complete: boolean): CashFlowMonth => {
    const incomeMinor = parts.earned + parts.financial + parts.other + parts.householdExcess
    const expensesMinor = EXPENSE_KEYS.reduce((sum, key) => sum + parts[key], 0)
    const expenseParts = Object.fromEntries(EXPENSE_KEYS.map((key) =>
      [key, key === 'consumption' && !hasConsumption ? null : fromMinor(parts[key])])) as Record<ExpenseKey, number | null>
    return {
      month,
      income: fromMinor(incomeMinor),
      incomeParts: { earned: fromMinor(parts.earned), financial: fromMinor(parts.financial), other: fromMinor(parts.other), householdExcess: fromMinor(parts.householdExcess) },
      expenses: hasConsumption ? fromMinor(expensesMinor) : null,
      expenseParts,
      reimbursement: fromMinor(parts.reimbursement),
      leftOver: hasConsumption ? fromMinor(incomeMinor - expensesMinor) : null,
      complete,
    }
  }

  const result: CashFlowMonth[] = months.map((month) => {
    const minor = emptyParts()
    for (const key of Object.keys(minor) as (keyof Parts)[]) {
      minor[key] = toMinor(raw.get(month)![key])
      total[key] += minor[key]
    }
    const end = monthEnd(month)
    const beforeLedger = Boolean(input.spending?.firstDate) && end < input.spending!.firstDate!
    return build(month, minor, completeThrough !== null && end <= completeThrough && !beforeLedger)
  })
  const totals = build('', total, false)

  return {
    months: result,
    totals: {
      income: totals.income, expenses: totals.expenses, leftOver: totals.leftOver,
      incomeParts: totals.incomeParts, expenseParts: totals.expenseParts, reimbursement: totals.reimbursement,
    },
    completeThrough,
    quietAccounts,
    unclassified: { count: unclassifiedCount, amount: fromMinor(toMinor(unclassifiedAmount)) },
    pendingHousehold: fromMinor(toMinor(pendingHousehold)),
    droppedOverlaps,
    missingFx,
  }
}
