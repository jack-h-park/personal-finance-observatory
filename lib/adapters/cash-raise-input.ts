import { createHash } from 'node:crypto'
import fs from 'node:fs'
import Database from 'better-sqlite3'
import { config } from '@/config'
import { displayAccount } from '@/lib/account-label'
import { allAssetsTable, POSITION_QUANTITY_TOLERANCE, selfOnlyAnd } from '@/lib/adapters/portfolio-db'
import { getRebalanceInput, readRealizedLots } from '@/lib/adapters/rebalance-input'
import { getFinanceOverview } from '@/lib/application/finance-overview'
import { classifyInstrument, readKrInstrumentTypes, readListedFundTickers, type NotComputedReason } from '@/lib/cash-raise/classify'
import { isUsBrokerage, isUsCashInstitution } from '@/lib/fbar'
import type { RebalancePosition } from '@/lib/rebalance/allocation'
import { accountKey, defaultAccountRule, getAllocationPolicy, type AccountRule } from '@/lib/rebalance/allocation-policy'
import { staleAccount } from '@/lib/rebalance/sell-selection'
import { deriveYtdRealized, type RealizedLotRow, type YtdRealized } from '@/lib/rebalance/ytd-realized'
import type { TaxPlanningLot } from '@/lib/tax-planning'
import { getTaxPolicyState, usTaxableWrappers, wrapperTreatment } from '@/lib/tax-policy'

export type CashRaisePosition = {
  id: string
  brokerage: string | null
  account: string
  accountLabel: string
  ticker: string
  name: string
  market: 'KR' | 'US' | 'CRYPTO'
  currency: string
  quantity: number
  valueKrw: number | null
  rule: AccountRule
}
export type SellablePosition = CashRaisePosition & { lots: TaxPlanningLot[] } // oldest first
export type HeldBack = CashRaisePosition & { reason: NotComputedReason | 'lot_mismatch' | 'unpriced' | 'managed' }
export type CashAccount = { id: string; label: string; currency: string; krw: number; asOf: string | null; excludedByPolicy: boolean }
export type CashRaiseInput = {
  asOf: string
  /** 0 when no rate is stored (`no_fx_rate`): there is nothing to convert with. */
  usdKrwRate: number
  fxAsOf: string | null
  priceAsOf: string | null // oldest holding date among the positions
  positions: SellablePosition[]
  heldBack: HeldBack[]
  cash: CashAccount[]
  recentBuys: { ticker: string; date: string }[]
  ytd: YtdRealized
  staleAccounts: string[]
  caveats: ('isa_not_measurable' | 'no_fx_rate' | 'no_fund_list')[]
}

/** The allocation policy example's staleDataDays, for a host with no allocation policy. */
const DEFAULT_STALE_DAYS = 35

const shortId = (value: string) => createHash('sha256').update(value).digest('hex').slice(0, 16)
const positionKey = (row: { brokerage: string | null; account: string; ticker: string }) =>
  `${accountKey(row.brokerage, row.account)}|${row.ticker}`

/** A Korean broker's sheet files its US securities under market KR; the currency says what they are. */
const usMarket = <T extends { market: string; currency?: string | null }>(row: T): T =>
  row.market === 'KR' && row.currency === 'USD' ? { ...row, market: 'US' } : row

/** One position per account and ticker, whatever market each stored row carries. */
function mergeByTicker(rows: RebalancePosition[]): RebalancePosition[] {
  const merged = new Map<string, RebalancePosition>()
  for (const row of rows.map(usMarket)) {
    const key = positionKey(row)
    const seen = merged.get(key)
    if (!seen) {
      merged.set(key, { ...row })
      continue
    }
    if (row.currency === 'USD') Object.assign(seen, { currency: 'USD', market: row.market })
    seen.quantity += row.quantity
    seen.valueKrw = seen.valueKrw == null || row.valueKrw == null ? null : seen.valueKrw + row.valueKrw
    if (row.dataAsOf && (!seen.dataAsOf || row.dataAsOf > seen.dataAsOf)) seen.dataAsOf = row.dataAsOf
  }
  return [...merged.values()]
}

/** Per position and currency, the holding's unit price in that currency, as getTaxPlanningLots derives it. */
function readUnitPrices(conn: Database.Database): Map<string, number> {
  const table = allAssetsTable(conn, 'holdings')
  const rows = conn
    .prepare(
      `select brokerage, account, ticker, currency,
              coalesce(max(coalesce(native_price, case when currency = base_currency then current_price end)),
                       max(case when quantity > 0 then native_market_value / quantity end)) as price
         from ${table} where 1 = 1${selfOnlyAnd(conn, table)}
        group by brokerage, account, ticker, currency`
    )
    .all() as { brokerage: string | null; account: string; ticker: string; currency: string; price: number | null }[]
  return new Map(rows.flatMap((row) => (row.price == null ? [] : [[`${positionKey(row)}|${row.currency}`, row.price]])))
}

/**
 * getTaxPlanningLots prices a lot with no value of its own from the holding of the same market, so a USD
 * sheet lot filed under KR finds none. Price it here by account, ticker and currency instead.
 */
function priced(lot: TaxPlanningLot, prices: Map<string, number>): TaxPlanningLot {
  if (lot.native_market_value != null) return lot
  const price = prices.get(`${positionKey(lot)}|${lot.currency}`)
  if (price == null) return lot
  const value = lot.open_quantity * price
  return { ...lot, native_market_value: value, native_unrealized_gl: value - lot.native_cost_basis }
}

function readCashAccounts(dbPath: string, wrappers: string[], rules: Record<string, AccountRule>) {
  const overview = getFinanceOverview(dbPath)
  const cash: CashAccount[] = overview.included
    .filter((row) => {
      const institution = row.institution ?? ''
      return (
        row.assetClass === 'cash' &&
        row.valueKrw! > 0 &&
        wrappers.includes(row.wrapper ?? 'taxable') &&
        !isUsCashInstitution(institution) &&
        !isUsBrokerage(institution, row.account ?? '')
      )
    })
    .map((row) => {
      const key = accountKey(row.institution ?? null, row.account ?? '')
      const currency = row.currency ?? 'KRW'
      return {
        id: shortId(`${key}|${currency}`),
        label: displayAccount(row.institution, row.account),
        currency,
        krw: row.valueKrw!,
        asOf: row.asOf,
        excludedByPolicy: rules[key]?.excludedCash ?? false,
      }
    })
  return { cash, fxAsOf: overview.fxAsOf }
}

/**
 * The cash and positions held outside the US institutions that the cash raise planner may use: the
 * maintainer's own taxable accounts, plus ISA when asked for and measurable. Reads only.
 */
export function getCashRaiseInput(opts: { today: string; includeIsa: boolean; dbPath?: string }): CashRaiseInput {
  const dbPath = opts.dbPath ?? config.stockDbPath
  const allocation = getAllocationPolicy()
  // A file that cannot be read must not pass as "no rules": it may name accounts that are never sold from.
  if (allocation.error) throw new Error(allocation.error)
  const rules = allocation.policy?.accounts ?? {}
  const taxPolicy = getTaxPolicyState().policy

  const caveats: CashRaiseInput['caveats'] = []
  const isaMeasurable = wrapperTreatment(taxPolicy, 'US', 'isa') === 'taxable'
  if (opts.includeIsa && !isaMeasurable) caveats.push('isa_not_measurable')
  const wrappers = opts.includeIsa && isaMeasurable ? ['taxable', 'isa'] : ['taxable']

  const rebalance = getRebalanceInput(opts.today, dbPath, wrappers)
  const { cash, fxAsOf } = readCashAccounts(dbPath, wrappers, rules)
  if (fxAsOf == null) caveats.push('no_fx_rate')
  // Not rebalance.usdKrwRate alone: with no stored rate it holds a fallback.
  const usdKrwRate = fxAsOf == null ? 0 : rebalance.usdKrwRate
  if (!fs.existsSync(config.stockCashRaiseExclusionsPath)) caveats.push('no_fund_list')

  let prices: Map<string, number>
  let realized: RealizedLotRow[]
  const conn = new Database(dbPath, { readonly: true, fileMustExist: true })
  try {
    prices = readUnitPrices(conn)
    realized = readRealizedLots(conn)
  } finally {
    conn.close()
  }

  const lotsByPosition = new Map<string, TaxPlanningLot[]>()
  for (const lot of rebalance.lots) {
    const key = positionKey(lot)
    lotsByPosition.set(key, [...(lotsByPosition.get(key) ?? []), usMarket(priced(lot, prices))])
  }

  const refs = { krTypes: readKrInstrumentTypes(), listedFunds: readListedFundTickers() }
  const positions: SellablePosition[] = []
  const heldBack: HeldBack[] = []
  const stale = new Set<string>()
  const staleCtx = {
    input: rebalance,
    policy: allocation.policy ?? ({ bounds: { staleDataDays: DEFAULT_STALE_DAYS } } as NonNullable<typeof allocation.policy>),
  }
  let priceAsOf: string | null = null

  for (const row of mergeByTicker(rebalance.positions)) {
    if (isUsBrokerage(row.brokerage, row.account)) continue
    const key = positionKey(row)
    const lots = (lotsByPosition.get(key) ?? []).sort((a, b) => a.acquired_date.localeCompare(b.acquired_date) || a.id - b.id)
    const lotQuantity = lots.reduce((n, lot) => n + lot.open_quantity, 0)
    if (!(row.quantity > 0) && !lots.length) continue

    const account = accountKey(row.brokerage, row.account)
    const accountLabel = displayAccount(row.brokerage, row.account)
    const rule = rules[account] ?? defaultAccountRule(row.market)
    const position: CashRaisePosition = {
      id: shortId(key),
      brokerage: row.brokerage,
      account: row.account,
      accountLabel,
      ticker: row.ticker,
      name: row.name,
      market: row.market as CashRaisePosition['market'],
      currency: row.currency,
      quantity: row.quantity,
      valueKrw: row.valueKrw,
      rule,
    }
    if (staleAccount(staleCtx, account)) stale.add(accountLabel)

    const kind = classifyInstrument(row, refs)
    const reason: HeldBack['reason'] | null = rule.managedBy
      ? 'managed'
      : kind !== 'computed'
        ? kind
        : (row.currency === 'USD' && fxAsOf == null) || lots.some((lot) => lot.native_market_value == null)
          ? 'unpriced'
          : Math.abs(lotQuantity - row.quantity) > POSITION_QUANTITY_TOLERANCE
            ? 'lot_mismatch'
            : null
    if (reason) {
      heldBack.push({ ...position, reason })
      continue
    }
    positions.push({ ...position, lots })
    if (row.dataAsOf && (!priceAsOf || row.dataAsOf < priceAsOf)) priceAsOf = row.dataAsOf
  }

  return {
    asOf: opts.today,
    usdKrwRate,
    fxAsOf,
    priceAsOf,
    positions,
    heldBack,
    cash,
    recentBuys: rebalance.recentBuys.map(({ ticker, date }) => ({ ticker, date })),
    // Derived again, not taken from rebalance.ytd: USD sales filed under KR count as US-market, and no
    // fallback rate converts a won gain.
    ytd: deriveYtdRealized(realized.map(usMarket), Number(opts.today.slice(0, 4)), usdKrwRate, usTaxableWrappers(taxPolicy)),
    staleAccounts: [...stale].sort(),
    caveats,
  }
}
