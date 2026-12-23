import Database from 'better-sqlite3'
import { config } from '@/config'
import { getCashFlow, getCashFlowForWindow, type CashFlowDeps, type CashFlowRead } from '@/lib/adapters/cash-flow'
import { getCashInflow, getCashInflowRows, portfolioToday } from '@/lib/adapters/portfolio-db'
import type { CapacityMonth } from '@/lib/housing/affordable'
import { completeByCashFlow, koreaMonths, recentMonths, recentParts, yearHasExpenses, type RecentParts } from '@/lib/housing/bases'
import { attributionYearEarned, EARNED_CATEGORIES, incentiveRuleFrom, KOREA_BASIS_YEAR } from '@/lib/housing/income'
import { incentiveSpread, withAverageIncentive, type IncentiveSpread } from '@/lib/housing/rent-range'
import type { HousingSettings } from '@/lib/housing/settings'
import { applySpendingRecord, getSpendingRecord, type CardBill, type OneOff } from '@/lib/housing/spending-record'

/**
 * The two bases for /housing, month by month in KRW, from the figures /cash-flow shows: `recent` is
 * Cash Flow's last 12 months, and `korea` is 2023 by attribution year (see lib/housing/income.ts),
 * with the average year-end incentive in place of 2023's own once two or more years of it are known,
 * with Cash Flow's 2023 expenses, corrected by the private spending record (see
 * lib/housing/spending-record.ts), or the recent averages when 2023 has none, and the recent average
 * for financial income. `koreaInfo.expensesFrom` says which expenses the 2023 basis uses.
 */
export type HousingBases = {
  recent: CapacityMonth[]
  korea: CapacityMonth[]
  koreaInfo: {
    salaryMonths: number
    partial: boolean
    ruleSet: boolean
    ruleMonth: number | null
    shiftedOutKrw: number
    shiftedInKrw: number
    expensesFrom: 'year' | 'recent'
    /** Card use by month replaced that card's bills in 2023. */
    cardDetail: boolean
    /** 2023 spending left out as one-off, in total for the year. */
    oneOffKrw: number
    oneOffs: OneOff[]
    /** The spending record exists but could not be used. */
    recordUnreadable: boolean
    /** The year-end incentives `korea` averages; null when it carries 2023's own. */
    incentives: IncentiveSpread | null
  }
  parts: RecentParts
  /** The 2023 basis's parts: Cash Flow's 2023 when it has expenses, else the recent parts. */
  koreaParts: RecentParts
  spendingState: CashFlowRead['spendingState']
  completeThrough: string | null
  /** False when no month is complete yet, so the months before the current one are counted. */
  completeCounted: boolean
}

/** The card bills the bank accounts paid in `year`, in KRW. */
function cardBills(year: number): CardBill[] {
  const conn = new Database(config.stockDbPath, { readonly: true, fileMustExist: true })
  try {
    if (!conn.prepare("select 1 from sqlite_master where type = 'table' and name = 'bank_outflows'").get()) return []
    return conn.prepare(
      `select substr(date, 1, 7) as month, coalesce(description, '') || ' ' || coalesce(counterparty, '') as text, amount as amountKrw
       from bank_outflows where category = 'card_bill' and currency = 'KRW' and date between ? and ?`
    ).all(`${year}-01-01`, `${year}-12-31`) as CardBill[]
  } finally {
    conn.close()
  }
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
  // Every incentive on record, whatever the year: one year's alone can be the lowest or the highest.
  const incentives = rule ? incentiveSpread(getCashInflowRows('', 'KRW', ['bonus']), rule) : null
  const earned = rule && incentives ? withAverageIncentive(korea.months, incentives, korea.shiftedInKrw, rule.month) : korea.months
  const yearMonths = korea.months.map((m) => m.month)
  const cashFlowYear = getCashFlowForWindow({ start: yearMonths[0], end: yearMonths[yearMonths.length - 1], months: yearMonths }, 'KRW', now, deps).months
  const { record, unreadable } = getSpendingRecord()
  const corrected = applySpendingRecord(cashFlowYear, record.cards.length ? cardBills(KOREA_BASIS_YEAR) : [], record)
  const year = corrected.months
  const ownExpenses = yearHasExpenses(year)
  const koreaBasis = koreaMonths(earned, recent, ownExpenses ? year : [])
  const parts = recentParts(flow.months, recent)

  return {
    recent,
    korea: koreaBasis,
    koreaInfo: {
      salaryMonths: korea.salaryMonths,
      partial: korea.salaryMonths < 12,
      ruleSet: rule != null,
      ruleMonth: rule?.month ?? null,
      shiftedOutKrw: korea.shiftedOutKrw,
      shiftedInKrw: korea.shiftedInKrw,
      expensesFrom: ownExpenses ? 'year' : 'recent',
      cardDetail: corrected.cardDetail,
      oneOffKrw: corrected.oneOffKrw,
      oneOffs: corrected.oneOffs,
      recordUnreadable: unreadable,
      incentives,
    },
    parts,
    koreaParts: ownExpenses ? recentParts(year, koreaBasis) : parts,
    spendingState: flow.spendingState,
    completeThrough: flow.completeThrough,
    completeCounted: completeByCashFlow(flow.months, flow.completeThrough),
  }
}
