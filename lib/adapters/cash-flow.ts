import Database from 'better-sqlite3'
import { config } from '@/config'
import { displayAccount } from '@/lib/account-label'
import { getCashInflow, portfolioToday, type CashInflowRange } from '@/lib/adapters/portfolio-db'
import { readSpendingFxRates } from '@/lib/adapters/spending-fx'
import { loadSpendingPilot } from '@/lib/adapters/spending-view'
import type { DisplayCurrency } from '@/lib/adapters/income-fx'
import {
  cashFlow, cashFlowWindow, OVERLAP_DAYS,
  type BankOutflow, type CashFlowPeriod, type CashFlowResult, type IncomeMonth, type StatementReach,
} from '@/lib/domain/cash-flow'
import { householdPool, type HouseholdFlow } from '@/lib/domain/household-pool'
import { spendingRateOn, type SpendingFxRate } from '@/lib/domain/spending-view'

export type CashFlowRead = CashFlowResult & {
  period: CashFlowPeriod
  window: { start: string; end: string; months: string[] }
  spendingState: 'available' | 'notPublished' | 'unreadable'
  /** Amount is native; the largest 20 by converted amount. */
  unclassifiedGroups: { account: string; description: string; currency: string; count: number; amount: number }[]
}

/** How many unclassified groups the page lists, largest first. */
export const UNCLASSIFIED_GROUP_LIMIT = 20

/** Display units per one native unit; null without a rate. */
function convert(currency: string, display: DisplayCurrency, rate: number | null) {
  if (currency === display) return 1
  if (!rate || !Number.isFinite(rate) || rate <= 0) return null
  return display === 'KRW' ? rate : 1 / rate
}

const lastDay = (month: string) => {
  const [year, m] = month.split('-').map(Number)
  return new Date(Date.UTC(year, m, 0)).toISOString().slice(0, 10)
}

/** 'YYYY-MM-DD' moved by `days`. */
const shiftDay = (date: string, days: number) => {
  const [year, month, day] = date.split('-').map(Number)
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10)
}

function hasTable(conn: Database.Database, name: string) {
  return Boolean(conn.prepare("select 1 from sqlite_master where type = 'table' and name = ?").get(name))
}

/** Test seam: the FX table and the spending snapshot default to the real reads. */
export type CashFlowDeps = { rates?: ReadonlyMap<string, SpendingFxRate>; spending?: ReturnType<typeof loadSpendingPilot> }

export function getCashFlow(period: CashFlowPeriod, display: DisplayCurrency, now: Date = new Date(), deps: CashFlowDeps = {}): CashFlowRead {
  const window = cashFlowWindow(period, portfolioToday(now))
  // 24 months always reach every period, including last year in December.
  return { ...getCashFlowForWindow(window, display, now, deps, '24m'), period }
}

/**
 * The same figures over any run of calendar months, for a page that is not
 * limited to the period list (the asset sources bridge reads every month).
 * `incomeRange` must reach back to `window.start`.
 */
export function getCashFlowForWindow(
  window: { start: string; end: string; months: string[] },
  display: DisplayCurrency,
  now: Date = new Date(),
  deps: CashFlowDeps = {},
  incomeRange: CashInflowRange = 'all'
): Omit<CashFlowRead, 'period'> {
  const today = portfolioToday(now)

  const income: IncomeMonth[] = getCashInflow('month', display, now, 'All', { range: incomeRange }).periods.map((p) => ({
    month: p.period,
    earned: p.salary + p.bonus + p.expense,
    financial: p.dividend + p.interest,
    other: p.other,
    reimbursement: p.reimbursement,
  }))

  const outflows: BankOutflow[] = []
  const groups = new Map<string, { account: string; description: string; currency: string; count: number; amount: number; converted: number }>()
  let flows: HouseholdFlow[] = []
  const statements: StatementReach[] = []

  const conn = new Database(config.stockDbPath, { readonly: true, fileMustExist: true })
  try {
    if (hasTable(conn, 'bank_outflows')) {
      // OVERLAP_DAYS either side as well: a ledger purchase inside the window can be the same money as a
      // bank debit just outside it, and the domain pairs them. It counts only the window's own outflows.
      const rows = conn.prepare(
        `select institution, account, currency, date, amount, coalesce(description, '') as description, category, usd_krw_rate as rate
         from bank_outflows where date between ? and ? order by date`
      ).all(shiftDay(`${window.start}-01`, -OVERLAP_DAYS), shiftDay(lastDay(window.end), OVERLAP_DAYS)) as { institution: string; account: string; currency: 'KRW' | 'USD'; date: string; amount: number; description: string; category: string; rate: number | null }[]
      for (const r of rows) {
        const unit = convert(r.currency, display, r.rate)
        const converted = unit === null ? null : r.amount * unit
        outflows.push({ date: r.date, currency: r.currency, amount: r.amount, category: r.category, converted })
        const month = r.date.slice(0, 7)
        if (r.category !== 'unclassified' || month < window.start || month > window.end) continue
        const description = r.description.trim()
        const account = displayAccount(r.institution, r.account)
        const key = JSON.stringify([account, description, r.currency])
        const group = groups.get(key) ?? { account, description, currency: r.currency, count: 0, amount: 0, converted: 0 }
        group.count += 1
        group.amount += r.amount
        group.converted += converted ?? 0
        groups.set(key, group)
      }
    }
    if (hasTable(conn, 'household_flows')) {
      flows = conn.prepare('select currency, date, direction, amount from household_flows order by date').all() as HouseholdFlow[]
    }
    if (hasTable(conn, 'cash_balances')) {
      const hasCoverage = hasTable(conn, 'bank_statement_coverage')
      const balances = conn.prepare(
        'select institution, account, max(as_of_date) as latest from cash_balances where derived = 0 group by institution, account'
      ).all() as { institution: string; account: string; latest: string }[]
      const coverage = hasCoverage
        ? conn.prepare('select max(period_end) as reach from bank_statement_coverage where institution = ? and account = ?')
        : null
      for (const b of balances) {
        const declared = (coverage?.get(b.institution, b.account) as { reach: string | null } | undefined)?.reach
        statements.push({ account: displayAccount(b.institution, b.account), reach: declared ?? b.latest })
      }
    }
  } finally {
    conn.close()
  }

  // The FX table the spending view reads (historical_fx_rates), with its seven-day fall-back, at the
  // month's last day (today for the month in progress). A USD unit is `rate` won; a won is `1 / rate` dollars.
  const rates = deps.rates ?? readSpendingFxRates()
  const householdRate = (currency: 'KRW' | 'USD', month: string) => {
    const date = lastDay(month) > today ? today : lastDay(month)
    return convert(currency, display, spendingRateOn(rates, date)?.rate ?? null)
  }

  const pilot = deps.spending ?? loadSpendingPilot()
  const spending = pilot.status === 'available'
    ? {
        rows: pilot.snapshot.rows,
        rates,
        asOf: pilot.publicationDate ?? null,
        // The earliest date any ledger account reaches; months that end before it are incomplete.
        firstDate: pilot.snapshot.coverage.reduce<string | null>((min, c) => (c.first && (min === null || c.first < min) ? c.first : min), null),
      }
    : null

  const result = cashFlow({
    window, today, display, income, outflows, spending,
    household: householdPool(flows, today),
    householdRate,
    statements,
  })

  return {
    ...result,
    window,
    spendingState: pilot.status === 'available' ? 'available' : pilot.status === 'disabled' ? 'notPublished' : 'unreadable',
    unclassifiedGroups: [...groups.values()]
      .sort((a, b) => b.converted - a.converted)
      .slice(0, UNCLASSIFIED_GROUP_LIMIT)
      .map(({ converted: _converted, ...group }) => group),
  }
}
