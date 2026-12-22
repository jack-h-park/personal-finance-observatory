import { createHash } from 'node:crypto'
import fs from 'node:fs'
import Database from 'better-sqlite3'
import { config } from '@/config'
import { displayAccount } from '@/lib/account-label'
import { allAssetsTable, POSITION_QUANTITY_TOLERANCE, selfOnlyAnd } from '@/lib/adapters/portfolio-db'
import { getRebalanceInput, readRealizedLots } from '@/lib/adapters/rebalance-input'
import { getFinanceOverview } from '@/lib/application/finance-overview'
import { classifyInstrument, readKrInstrumentTypes, readListedFundTickers, type NotComputedReason } from '@/lib/cash-raise/classify'
import { pricePeak, yearBefore, type Close, type PricePeak } from '@/lib/cash-raise/price-peak'
import { isUsBrokerage, isUsCashInstitution } from '@/lib/fbar'
import type { RebalancePosition } from '@/lib/rebalance/allocation'
import { accountKey, defaultAccountRule, getAllocationPolicy, type AccountRule } from '@/lib/rebalance/allocation-policy'
import { staleAccount } from '@/lib/rebalance/sell-selection'
import { usMarket } from '@/lib/rebalance/us-market'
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
  /** The account's wrapper (`taxable` or `isa`); absent on a row read before wrappers existed: taxable. */
  wrapper?: string
  /** Its price against the highest close of the past year; null when the stored closes cannot say. */
  peak?: PricePeak | null
}
/**
 * Holdings of the maintainer's own accounts that the plan never reads, by why: an ISA left out (by
 * the form or by the tax settings), a pension wrapper, another wrapper, or a US brokerage.
 * `valueKrw` is null when a holding there has no value.
 */
export type OutOfScope = { kind: 'isa' | 'pension' | 'other_wrapper' | 'us_brokerage'; accounts: number; holdings: number; valueKrw: number | null }
export type SellablePosition = CashRaisePosition & { lots: TaxPlanningLot[] } // oldest first
/**
 * `atGain`: every open lot is priced, the lots cover the holding, and each is at a gain on the won and,
 * where known, the dollar measure. Only such a holding is sold first despite a recent buy.
 */
export type HeldBack = CashRaisePosition & { reason: NotComputedReason | 'lot_mismatch' | 'unpriced' | 'managed'; atGain: boolean }
/** Cash that is not spendable money and is listed but not counted unless the reader asks. */
export type CashOffByDefault = 'housing_subscription' | 'household_transit'
/**
 * `kind` is the stored cash kind ('cash' for a brokerage pool). `derived` marks a balance computed from
 * other records rather than read from a statement.
 */
export type CashAccount = {
  id: string
  label: string
  currency: string
  krw: number
  asOf: string | null
  excludedByPolicy: boolean
  kind: string
  derived: boolean
  offByDefault: CashOffByDefault | null
}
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
  /** In-scope cash the overview leaves out: a negative balance, or two sources that disagree on one date. */
  cashOmissions: { label: string; currency: string; reason: 'negative' | 'conflicting' }[]
  outOfScope: OutOfScope[]
}

/** The allocation policy example's staleDataDays, for a host with no allocation policy. */
const DEFAULT_STALE_DAYS = 35

const shortId = (value: string) => createHash('sha256').update(value).digest('hex').slice(0, 16)
const positionKey = (row: { brokerage: string | null; account: string; ticker: string }) =>
  `${accountKey(row.brokerage, row.account)}|${row.ticker}`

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
 * Reads a ticker's stored daily closes since `from`, in one currency: under its own market, or else
 * under any market, because a US stock held at a Korean broker can have its closes stored under KR.
 * The sample database has no currency column and gets its own market only.
 */
function closesReader(conn: Database.Database, from: string): (market: string, ticker: string, currency: string) => Close[] {
  const columns = new Set((conn.prepare('pragma table_info(historical_prices)').all() as { name: string }[]).map((c) => c.name))
  if (!columns.size) return () => []
  const select = 'select price_date as date, close from historical_prices where'
  if (!columns.has('currency')) {
    const own = conn.prepare(`${select} market = ? and ticker = ? and price_date >= ?`)
    return (market, ticker) => own.all(market, ticker, from) as Close[]
  }
  const own = conn.prepare(`${select} market = ? and ticker = ? and price_date >= ? and currency = ?`)
  return (market, ticker, currency) => {
    for (const m of [market, ...['KR', 'US', 'CRYPTO'].filter((other) => other !== market)]) {
      const rows = own.all(m, ticker, from, currency) as Close[]
      if (rows.length) return rows
    }
    return []
  }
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

const PENSION_WRAPPERS = new Set(['irp', 'pension_savings'])

/**
 * Each in-scope account's wrapper, and the maintainer's own holdings the plan does not read, summed by
 * why. Only holdings with a quantity count.
 */
function readScope(conn: Database.Database, wrappers: string[]): { wrapperOf: Map<string, string>; outOfScope: OutOfScope[] } {
  const table = allAssetsTable(conn, 'holdings')
  const columns = new Set((conn.prepare(`pragma table_info(${table})`).all() as { name: string }[]).map((c) => c.name))
  const wrapper = columns.has('account_wrapper') ? "coalesce(account_wrapper, 'taxable')" : "'taxable'"
  const rows = conn
    .prepare(
      `select brokerage, account, ${wrapper} as wrapper, ticker,
              case when count(base_market_value) = count(*) then sum(base_market_value) end as valueKrw
         from ${table} where quantity > 0${selfOnlyAnd(conn, table)}
        group by brokerage, account, ${wrapper}, ticker`
    )
    .all() as { brokerage: string | null; account: string; wrapper: string; ticker: string; valueKrw: number | null }[]
  const wrapperOf = new Map<string, string>()
  const groups = new Map<OutOfScope['kind'], { accounts: Set<string>; holdings: number; valueKrw: number | null }>()
  for (const row of rows) {
    const account = accountKey(row.brokerage, row.account)
    const inScope = wrappers.includes(row.wrapper)
    const kind: OutOfScope['kind'] | null = !inScope
      ? row.wrapper === 'isa' ? 'isa' : PENSION_WRAPPERS.has(row.wrapper) ? 'pension' : 'other_wrapper'
      : isUsBrokerage(row.brokerage, row.account) ? 'us_brokerage' : null
    if (!kind) {
      wrapperOf.set(account, row.wrapper)
      continue
    }
    const group = groups.get(kind) ?? { accounts: new Set<string>(), holdings: 0, valueKrw: 0 }
    group.accounts.add(account)
    group.holdings += 1
    group.valueKrw = group.valueKrw == null || row.valueKrw == null ? null : group.valueKrw + row.valueKrw
    groups.set(kind, group)
  }
  const order: OutOfScope['kind'][] = ['isa', 'pension', 'other_wrapper', 'us_brokerage']
  const outOfScope = order.flatMap((kind) => {
    const group = groups.get(kind)
    return group ? [{ kind, accounts: group.accounts.size, holdings: group.holdings, valueKrw: group.valueKrw }] : []
  })
  return { wrapperOf, outOfScope }
}

type PoolFlags = { derived: boolean; transit: boolean }

/**
 * Per account and currency, whether a latest brokerage pool balance is derived (its source starts with
 * `derived:`) and whether it is the household transit pool, which holds the maintainer's own dollars in
 * a household member's account (scripts/household-transit.mjs). Latest is per pool, as
 * getFinanceOverview reduces them. The wrapper of each account comes along for the omissions.
 */
function readPools(conn: Database.Database) {
  const flags = new Map<string, PoolFlags>()
  const wrappers = new Map<string, string>()
  const exists = conn.prepare("select 1 from sqlite_master where name = 'brokerage_cash' and type in ('table', 'view')").get()
  if (!exists) return { flags, wrappers }
  const columns = new Set((conn.prepare('pragma table_info(brokerage_cash)').all() as { name: string }[]).map((c) => c.name))
  const source = columns.has('source') ? 'source' : 'null as source'
  const wrapper = columns.has('account_wrapper') ? 'account_wrapper' : "'taxable' as account_wrapper"
  const rows = conn
    .prepare(`select institution, account, currency, pool, ${source}, ${wrapper} from brokerage_cash order by as_of_date, id`)
    .all() as { institution: string; account: string; currency: string; pool: string; source: string | null; account_wrapper: string | null }[]
  const latest = new Map<string, (typeof rows)[number]>()
  for (const row of rows) latest.set(JSON.stringify([row.institution, row.account, row.currency, row.pool]), row)
  for (const row of latest.values()) {
    const key = JSON.stringify([row.institution, row.account, row.currency])
    const seen = flags.get(key) ?? { derived: false, transit: false }
    const text = row.source ?? ''
    flags.set(key, { derived: seen.derived || text.startsWith('derived:'), transit: seen.transit || text === 'derived:household_transit' })
    wrappers.set(JSON.stringify([row.institution, row.account]), row.account_wrapper ?? 'taxable')
  }
  return { flags, wrappers }
}

function readCashAccounts(dbPath: string, wrappers: string[], rules: Record<string, AccountRule>, pools: ReturnType<typeof readPools>) {
  const overview = getFinanceOverview(dbPath)
  const outsideUs = (institution: string, account: string) => !isUsCashInstitution(institution) && !isUsBrokerage(institution, account)
  const cash: CashAccount[] = overview.included
    .filter((row) => {
      const institution = row.institution ?? ''
      return (
        row.assetClass === 'cash' &&
        row.valueKrw! > 0 &&
        wrappers.includes(row.wrapper ?? 'taxable') &&
        outsideUs(institution, row.account ?? '')
      )
    })
    .map((row) => {
      const key = accountKey(row.institution ?? null, row.account ?? '')
      const currency = row.currency ?? 'KRW'
      const pool = pools.flags.get(JSON.stringify([row.institution ?? '', row.account ?? '', currency]))
      const kind = row.cashKind ?? 'cash'
      return {
        id: shortId(`${key}|${currency}`),
        label: displayAccount(row.institution, row.account),
        currency,
        krw: row.valueKrw!,
        asOf: row.asOf,
        excludedByPolicy: rules[key]?.excludedCash ?? false,
        kind,
        derived: Boolean(row.derived) || Boolean(pool?.derived),
        offByDefault: kind === 'housing-subscription' ? 'housing_subscription' : pool?.transit ? 'household_transit' : null,
      } satisfies CashAccount
    })

  const cashOmissions: CashRaiseInput['cashOmissions'] = []
  for (const omission of overview.omissions) {
    if (!omission.assetKey.startsWith('cash:')) continue
    const [institution, account] = JSON.parse(omission.accountId) as [string, string]
    const currency = omission.assetKey.slice('cash:'.length)
    if (!outsideUs(institution, account) || !wrappers.includes(pools.wrappers.get(omission.accountId) ?? 'taxable')) continue
    const conflicting = omission.reason === 'conflicting-same-date-sources'
    // With no stored rate a dollar balance has no won value; the no_fx_rate caveat already says so.
    if (!conflicting && currency !== 'KRW' && overview.fxAsOf == null) continue
    cashOmissions.push({ label: displayAccount(institution, account), currency, reason: conflicting ? 'conflicting' : 'negative' })
  }
  cashOmissions.sort((a, b) => a.label.localeCompare(b.label) || a.currency.localeCompare(b.currency))
  return { cash, cashOmissions, fxAsOf: overview.fxAsOf }
}

/** Every lot priced, covering the holding, and at a gain on the won and, where known, the dollar measure. */
function lotsAtGain(lots: TaxPlanningLot[], heldQuantity: number, usdKrwRate: number) {
  const quantity = lots.reduce((n, lot) => n + lot.open_quantity, 0)
  if (!lots.length || Math.abs(quantity - heldQuantity) > POSITION_QUANTITY_TOLERANCE) return false
  return lots.every((lot) => {
    if (lot.native_market_value == null || !(lot.native_market_value - lot.native_cost_basis > 0)) return false
    if (lot.currency === 'KRW') {
      return lot.acquisition_cost_usd == null || (usdKrwRate > 0 && lot.native_market_value / usdKrwRate - lot.acquisition_cost_usd > 0)
    }
    return usdKrwRate > 0 && lot.native_market_value * usdKrwRate - Number(lot.acquisition_cost_krw ?? lot.cost_basis_krw) > 0
  })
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

  let prices: Map<string, number>
  let realized: RealizedLotRow[]
  let pools: ReturnType<typeof readPools>
  let scope: ReturnType<typeof readScope>
  const peaks = new Map<string, PricePeak | null>()
  const conn = new Database(dbPath, { readonly: true, fileMustExist: true })
  try {
    prices = readUnitPrices(conn)
    realized = readRealizedLots(conn)
    pools = readPools(conn)
    scope = readScope(conn, wrappers)
    const closes = closesReader(conn, yearBefore(opts.today))
    for (const row of mergeByTicker(rebalance.positions)) {
      if (isUsBrokerage(row.brokerage, row.account)) continue
      const key = positionKey(row)
      const price = prices.get(`${key}|${row.currency}`) ?? null
      peaks.set(key, pricePeak({ price, priceDate: row.dataAsOf, currency: row.currency, closes: closes(row.market, row.ticker, row.currency), asOf: opts.today }))
    }
  } finally {
    conn.close()
  }

  const { cash, cashOmissions, fxAsOf } = readCashAccounts(dbPath, wrappers, rules, pools)
  if (fxAsOf == null) caveats.push('no_fx_rate')
  // Not rebalance.usdKrwRate alone: with no stored rate it holds a fallback.
  const usdKrwRate = fxAsOf == null ? 0 : rebalance.usdKrwRate
  if (!fs.existsSync(config.stockCashRaiseExclusionsPath)) caveats.push('no_fund_list')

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
  const visited = new Set<string>()

  for (const row of mergeByTicker(rebalance.positions)) {
    const key = positionKey(row)
    visited.add(key)
    if (isUsBrokerage(row.brokerage, row.account)) continue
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
      wrapper: scope.wrapperOf.get(account) ?? 'taxable',
      peak: peaks.get(key) ?? null,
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
      heldBack.push({ ...position, reason, atGain: lotsAtGain(lots, row.quantity, usdKrwRate) })
      continue
    }
    positions.push({ ...position, lots })
    if (row.dataAsOf && (!priceAsOf || row.dataAsOf < priceAsOf)) priceAsOf = row.dataAsOf
  }

  // Open lots with no holding row at all: a mismatch like any other, listed and never sold.
  for (const [key, lots] of lotsByPosition) {
    const first = lots[0]
    const quantity = lots.reduce((n, lot) => n + lot.open_quantity, 0)
    if (visited.has(key) || isUsBrokerage(first.brokerage, first.account) || !(quantity > POSITION_QUANTITY_TOLERANCE)) continue
    const market = (lots.some((lot) => lot.market === 'US') ? 'US' : first.market) as CashRaisePosition['market']
    heldBack.push({
      id: shortId(key),
      brokerage: first.brokerage,
      account: first.account,
      accountLabel: displayAccount(first.brokerage, first.account),
      ticker: first.ticker,
      name: first.name,
      market,
      currency: lots.some((lot) => lot.currency === 'USD') ? 'USD' : first.currency,
      quantity: 0,
      valueKrw: null,
      rule: rules[accountKey(first.brokerage, first.account)] ?? defaultAccountRule(market),
      reason: 'lot_mismatch',
      atGain: false,
    })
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
    cashOmissions,
    outOfScope: scope.outOfScope,
  }
}
