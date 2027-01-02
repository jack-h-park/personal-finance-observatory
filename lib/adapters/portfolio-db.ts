import { positionQuantity, type HoldingsForSale, type SalePosition } from '@/lib/domain/taxes/holding-sale'
import type { GiftEntry, OpenStockLot, PropertyArrival, PropertyEntry } from '@/lib/domain/asset-sources'
import { pairRemittances, purchaseDates, type PoolBalance, type PoolInflow, type PoolSale, type Region, type SaleTraceInput, type ShareMove, type TraceLot, type TraceRealized } from '@/lib/domain/sale-trace'
import { CRYPTO_PRICE_STALE_MS, FX_RATE_STALE_MS, priceStaleAfterMs } from '@/lib/price-staleness'
import { buildValuationBasis, quoteWindow, securityValuationBasis, sourceText, type CashRange, type ValuationBasisItem } from '@/lib/valuation-basis'
import { cryptoStatementCoverageEnd, cryptoStatementPeriods, strictIsoDate } from '@/lib/domain/assets/query-coverage'
import { readStatementPeriodEvidence, type StatementPeriodEvidence } from '@/lib/domain/assets/statement-periods'
import { collectAssetCoverage, dateRange } from '@/lib/application/asset-coverage'
import { getFinanceOverview } from '@/lib/application/finance-overview'
import { SUPPLEMENTARY_KR_ACCOUNT, type CoverageCalendarRowInput, type CoveragePeriod } from '@/lib/application/coverage-calendar'
import { maskFileName } from '@/lib/cli/sources-status'
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import Database from 'better-sqlite3'
import { rateOnOrBefore, toRealizedView, type RealizedLotRow, type RealizedLotView } from '@/lib/realized-lots'
import { config } from '@/config'
import { listingMarket, periodStart, type Period, type Position, type ReturnsInput, type RowKey } from '@/lib/investment-returns'
import { monthEndBefore } from '@/lib/total-assets-change'
import { datedAmountSql, NET_DIVIDEND_SQL, type DisplayCurrency } from '@/lib/adapters/income-fx'
import { buildTaxPlan, longTermEligibleOn, summarizeTaxCandidates, type TaxPlanningLot } from '@/lib/tax-planning'
import { allocateTax, buildInvestmentEpisodes, mergeAssetEvents, type AssetEvent, type ClosedLot, type DividendRow, type InflowEvent, type OpenLot } from '@/lib/asset-events'
import { MARKET_GAP_HOLD_PCT, SHORT_TERM_WATCH_PCT, getRebalancePolicy, marketTargetsFor } from '@/lib/rebalance-policy'
import { deriveUsTargetPct, getAllocationPolicy } from '@/lib/rebalance/allocation-policy'
import { getTaxPolicyState, usTaxableWrappers, wrapperTreatment, type TaxPolicy, type WrapperTreatment } from '@/lib/tax-policy'
import { ASSET_CLASSES, depositsSeries, totalAssetsSeries, type CashBalanceRow, type HistoricalGoldTrade, type NetWorth, type TotalAssetsSeries } from '@/lib/net-worth'
import type { PensionContributionYear } from '@/lib/pension'
import { summarizeAllocation, type AssetAllocation } from '@/lib/asset-allocation'
import { getInstrumentClasses } from '@/lib/rebalance/instrument-classes'
import { displayNames } from '@/lib/rebalance/display-names'
import { displayAccount, maskAccountLabel } from '@/lib/account-label'
import { groupAccountRanges, type AccountDataRange, type AssetType, type RangeKind, type RangeRow } from '@/lib/account-ranges'
import { foreignAccountMaxima, isUsBrokerage, isUsCashInstitution, maxBalance, treasuryRateFor, type BalancePoint, type ForeignAccountInput, type ForeignAccountMaxima } from '@/lib/fbar'
import treasuryRates from '@/data/treasury-reporting-rates.json'
import { isActivePensionEntry, loadAccountMap } from '@/scripts/account-map.mjs'
import { bankAccountGroup, bankAccountName, brokerageAccountLabel, retiredBankAccounts, retiredBrokerageAccounts, type BankAccountEntry } from '@/lib/bank-accounts'
import { createLotValuer } from '@/scripts/lot-valuation.mjs'
import { buildWashSaleWindows, type WashSaleBuy, type WashSaleLot, type WashSaleWindow } from '@/lib/wash-sale'
import { lastPerMonth } from '@/lib/snapshot-density'
import type { DayChangeRow } from '@/lib/day-change'
import {
  GOLD_ETF_TICKERS,
  addGoldBooks,
  emptyGoldBook,
  goldScopeFields,
  physicalGoldBookAt,
  type GoldBook,
  type GoldPricePoint,
  type GoldScopeFields,
  type GoldTrade,
} from '@/lib/gold-trend'

/**
 * The default (Stocks) view: taxable and ISA securities only. Every holdings total goes through this.
 * Keep in step with STOCK_WRAPPERS in scripts/account-map.mjs.
 */
export const STOCK_WRAPPER_SQL = "account_wrapper in ('taxable','isa')"

/** The same filter with the column qualified, for a query that aliases holdings or joins another table that has the column. */
function stockWrapperFor(alias: string) {
  return `${alias}.${STOCK_WRAPPER_SQL}`
}

/** Keep in step with STOCK_ROW_PREDICATE in scripts/ingest-stock-data.mjs. */
export const STOCK_ROW_SQL = "account_wrapper in ('taxable', 'isa') and asset_class = 'security'"

/** Pension holdings in holdings_all: the two Korean pension wrappers. */
const PENSION_ROW_SQL = "account_wrapper in ('irp', 'pension_savings')"
/** Physical gold in holdings_all, whatever its wrapper. */
const GOLD_ROW_SQL = "asset_class = 'gold'"

/**
 * The maintainer's own rows. A child's account (owner `child:<name>`) is never
 * inside a total-assets, FBAR or tax figure; it is shown apart, labelled.
 * `coalesce` keeps a row from before the column default reading as someone else's.
 */
const SELF_OWNER_SQL = "coalesce(owner, 'self') = 'self'"

/** `and <self only>` when `table` has an owner column, '' for a database older than it. */
export function selfOnlyAnd(conn: Database.Database, table: string) {
  const has = (conn.prepare(`pragma table_info(${table})`).all() as { name: string }[]).some((column) => column.name === 'owner')
  return has ? ` and ${SELF_OWNER_SQL}` : ''
}

/** The unfiltered table behind a stock-only view, or the plain table in a database older than the views. */
export function allAssetsTable(conn: Database.Database, name: 'holdings' | 'tax_lots' | 'transactions' | 'dividends' | 'realized_lots') {
  const found = conn.prepare("select 1 from sqlite_master where type = 'table' and name = ?").get(`${name}_all`)
  return found ? `${name}_all` : name
}

export type Holding = {
  id: number
  market: string
  currency: string
  brokerage: string | null
  account: string
  ticker: string
  name: string
  quantity: number
  native_cost: number
  native_market_value: number | null
  native_unrealized_gl: number | null
  native_unrealized_gl_pct: number | null
  base_cost: number | null
  base_market_value: number | null
  base_unrealized_gl: number | null
  total_cost_krw: number
  long_term_qty: number | null
  short_term_qty: number | null
  lot_count: number | null
}

/** A Holdings-page row: the holding plus whether its cost can be relied on, and why. */
export type HoldingWithCostStatus = Holding & {
  cost_status: CostBasisStatus
  cost_note: string
}

export type CostBasisStatus = 'ready' | 'missing_cost' | 'estimated' | 'unpriced'

export type HealthCheck = {
  id: number
  name: string
  status: 'pass' | 'fail'
  detail: string
  severity: 'error' | 'warning'
  /** `stock` checks guard the Stocks view; `supplementary` ones cover deposits, pensions and gold. */
  scope: CheckScope
}

export type CheckScope = 'stock' | 'supplementary'

/** The scope column, or `'stock'` for a database written before checks had one. */
function checkScopeSql(conn: Database.Database) {
  const columns = (conn.prepare('pragma table_info(validation_checks)').all() as { name: string }[]).map((column) => column.name)
  return columns.includes('scope') ? 'scope' : "'stock'"
}

export type EvidenceReport = {
  id: number
  name: string
  category: string
  filename: string
  path: string
  account_hint: string | null
  pages: number | null
  row_count: number | null
  metrics_json: string | null
}

export type FxEvent = {
  id: number
  institution: string
  account: string
  date: string
  time: string | null
  event_type: 'EXCHANGE' | 'EXCHANGE_CANCEL' | 'TRANSFER'
  direction: string
  usd_amount: number
  krw_amount: number | null
  applied_rate: number | null
  rate_status: string
  preference_rate: number | null
  reference_base_rate: number | null
  reference_customer_rate: number | null
  reference_source: string | null
  spread_cost_krw: number | null
  spread_savings_krw: number | null
  realized_fx_gl_krw: number | null
  counterparty: string | null
  match_status: string
  confidence: string
  method: string
  balance_usd: number | null
  source: string
  page: number | null
  note: string | null
}

export type FxDashboard = {
  summary: {
    exchangeCount: number
    usdBought: number
    krwSpent: number
    weightedAverageRate: number | null
    spreadSavingsKrw: number
    realizedFxGlKrw: number | null
    realizedEventCount: number
    estimatedCount: number
    actualCount: number
    transferCount: number
    missingDestinationCount: number
    hanaOutboundTransferCount: number
    hanaOutboundUsd: number
    hanaKnownMiraeUsd: number
    hanaUnknownDestinationUsd: number
    hanaOutboundCostKrw: number
    hanaOutboundValueKrw: number
    hanaOutboundUnrealizedKrw: number
    hanaOutboundEstimatedCostRate: number | null
    hanaOutboundConfirmedUnrealizedKrw: number
    hanaOutboundEstimatedUnrealizedKrw: number
    hanaTossMatchedUsd: number
    hanaTossUnmatchedUsd: number
    hanaOtherInboundUsd: number
    currentUsdKrw: number | null
    currentUsdKrwAsOf: string | null
  }
  institutions: Array<{
    institution: string
    exchangeCount: number
    usdBought: number
    krwSpent: number
    weightedAverageRate: number | null
    estimatedCount: number
    actualCount: number
    spreadSavingsKrw: number
    latestBalanceUsd: number | null
    latestBalanceDate: string | null
  }>
  exchangeBreakdown: Array<{
    institution: string
    rateStatus: string
    exchangeCount: number
    usdBought: number
    krwSpent: number
    weightedAverageRate: number | null
    unrealizedKrw: number | null
  }>
  monthly: Array<{ month: string; usdBought: number; krwSpent: number; averageRate: number | null; spreadSavingsKrw: number }>
  transfers: FxEvent[]
  recent: FxEvent[]
}

export type PositionSourceRef = {
  source: string
  usages: string[]
  file: {
    name: string
    filename: string
    path: string
    bytes: number
    mtime_ms: number
    sha256: string
    row_count: number
  } | null
}

export type PositionDetail = {
  market: string
  ticker: string
  name: string
  currency: string
  holdings: Holding[]
  lots: any[]
  transactions: any[]
  dividends: any[]
  transactionSummary: { type: string; count: number; amount: number | null }[]
  totals: {
    account_count: number
    holding_count: number
    quantity: number
    native_cost: number
    native_market_value: number | null
    native_unrealized_gl: number | null
    base_cost: number
    base_market_value: number | null
    base_unrealized_gl: number | null
    long_term_qty: number
    short_term_qty: number
    lot_count: number
  }
  lotTotals: {
    lot_count: number
    open_quantity: number
    native_cost_basis: number
    cost_basis_krw: number
    long_term_count: number
    short_term_count: number
  }
  dividendTotals: {
    count: number
    native_amount: number
    amount_krw: number
  }
  sources: PositionSourceRef[]
}

export type FreshnessStatus = 'fresh' | 'stale' | 'drift' | 'missing'

/** What a freshness row says, as a code and its values; the sentence is copy (`common.freshness.detail`). */
export type FreshnessDetail =
  | { code: 'PRICE_SNAPSHOT'; count: number; marketDate: string | null; source?: string | null; quotedNewest?: string | null; quotedOldest?: string | null }
  | { code: 'CRYPTO_SNAPSHOT'; count: number; quotes: string[]; source?: string | null; quotedNewest?: string | null; quotedOldest?: string | null }
  | { code: 'FX_RATE'; rate: number; source: string }
  | { code: 'FX_RATE_MISSING' }
  | { code: 'SOURCE_MISSING' }
  | { code: 'SOURCE_CHANGED'; recordedBytes: number; currentBytes: number }
  | { code: 'SOURCE_MTIME_ONLY' }
  | { code: 'SOURCE_MATCHES' }
  | { code: 'SNAPSHOT_PRICE_DATES'; markets: { market: 'KR' | 'US' | 'CRYPTO'; newest: string; oldest: string | null }[] }

export type FreshnessSnapshotKey = 'kr_prices' | 'us_prices' | 'crypto_prices' | 'fx_rates' | 'snapshot_prices'

export type FreshnessItem = {
  key: string
  /** A snapshot's key (its name is copy), or a source file's name (data). */
  label: string
  category: 'price' | 'fx' | 'source'
  status: FreshnessStatus
  observedAt: string | null
  thresholdMs: number | null
  ageMs: number | null
  detail: FreshnessDetail
  path?: string | null
  rowCount?: number | null
}

export type OperationalHealth = {
  generatedAt: string
  items: FreshnessItem[]
  snapshots: FreshnessItem[]
  sourceDrift: FreshnessItem[]
  staleItems: FreshnessItem[]
  summary: {
    fresh: number
    stale: number
    drift: number
    missing: number
  }
}

export type AccountCoverageStatus = 'current' | 'due_soon' | 'action_needed' | 'missing' | 'unconfirmed'

/** What an account's coverage needs, as a code the page renders through its copy module. */
export type CoverageArtifact =
  | { code: 'KR_STATEMENT' }
  | { code: 'KR_CERTIFICATE'; brokerage: string; account: string }
  | { code: 'TOSS_STATEMENT_WITH_API' }
  | { code: 'SAMSUNG_STOCK_COMP_STATEMENT' }
  | { code: 'US_HOLDINGS_AND_TRANSACTIONS_CSV'; brokerage: string }
  | { code: 'ROBINHOOD_MCP_SNAPSHOT' }
  | { code: 'ROBINHOOD_TRANSACTIONS_CSV' }
  | { code: 'BITHUMB_PDF_AND_XLSX' }
  | { code: 'ROBINHOOD_CRYPTO_STATEMENT' }

/** What to do to bring the account current. */
export type CoverageAction =
  | { code: 'DOWNLOAD_TO_INBOX' }
  | { code: 'KR_CERTIFICATE'; brokerage: string; account: string }
  | { code: 'TOSS_API_OR_STATEMENT' }
  | { code: 'SAMSUNG_STOCK_COMP' }
  | { code: 'US_HOLDINGS_AND_TRANSACTIONS'; brokerage: string }
  | { code: 'ROBINHOOD_SNAPSHOT' }
  | { code: 'ROBINHOOD_SNAPSHOT_AND_CSV' }
  | { code: 'BITHUMB_SAME_PERIOD' }
  | { code: 'CRYPTO_MONTHLY_STATEMENT' }
  | { code: 'NONE_NEEDED' }
  | { code: 'NONE_NEEDED_DUE_SOON' }
  | { code: 'CONFIRM_QUERY_END' }

/**
 * How the coverage date is computed. `checkDetail` carries the validation
 * check's own text when the branch has one; it is ingest output, not copy.
 */
export type CoverageDetail =
  | { code: 'STATEMENT_PERIOD_END'; checkDetail?: string }
  | { code: 'ROBINHOOD_OLDER_OF_TWO' }
  | { code: 'ROBINHOOD_SNAPSHOT_FETCHED_AT'; checkDetail?: string }
  | { code: 'OLDER_OF_TWO_CSVS' }
  | { code: 'USER_CONFIRMED_QUERY_END' }
  | { code: 'BITHUMB_DECLARED_PERIODS' }
  | { code: 'MONTHLY_STATEMENT_CONTINUITY' }
  | { code: 'TOSS_STATEMENT_AND_API'; checkDetail?: string }
  | { code: 'UNCONFIRMED_PERIOD'; lastTransaction: string | null }

/**
 * One of the separate artifacts an account's coverage is made of, when there is
 * more than one and each goes stale on its own. Robinhood is the case: its
 * positions come from the MCP snapshot and its trades from hand-downloaded CSVs,
 * and a fresh snapshot says nothing about whether the CSVs reach the same day.
 */
export type AccountCoverageSource = {
  /** Short name for a table cell: 'MCP', 'CSV'. */
  label: string
  method: 'inbox' | 'manual' | 'mcp'
  coveredThrough: string | null
  downloadFrom: string | null
  lagDays: number | null
  maxLagDays: number
  overdueDays: number | null
  status: AccountCoverageStatus
  /** Printed by the briefing summary, the reminder script and the CLI; the page renders `artifact`. */
  requiredArtifact: string
  artifact: CoverageArtifact
  destination: string
  /**
   * Tickers whose disposal is missing from this artifact's history: the broker
   * no longer holds them, the replay still does. Non-empty forces the source to
   * 'action_needed' however recent its last row, because the sale is in the
   * window the next download covers and its gain is off the books until then.
   */
  missingDisposals?: string[]
}

export type AccountCoverage = {
  id: string
  market: string
  brokerage: string
  account: string
  coveredThrough: string | null
  downloadFrom: string | null
  lagDays: number | null
  apiCoveredThrough: string | null
  apiLagDays: number | null
  /** Only a declared statement period end; never inferred from lots or transactions. */
  statementPeriodEnd?: string | null
  statementPeriodEvidence?: StatementPeriodEvidence
  statementCoveredThrough: string | null
  statementLagDays: number | null
  maxLagDays: number
  overdueDays: number | null
  status: AccountCoverageStatus
  // 'manual': downloaded, but the inbox cannot file it, so it is named and
  // placed by hand. A Robinhood transactions CSV carries no account, and which
  // account it is exists only in the name someone gives it.
  method: 'inbox' | 'manual' | 'api' | 'mcp' | 'mixed'
  /**
   * Printed by the briefing summary, the reminder script and the CLI; the page renders `artifacts`.
   * It leaves the machine, so any account it names is masked (maskAccountLabel).
   */
  requiredArtifact: string
  artifacts: CoverageArtifact[]
  format: string
  destination: string
  lastFile: string | null
  action: CoverageAction
  detail: CoverageDetail
  /**
   * Non-empty when the row stands for several artifacts that age separately. The row's
   * own date, status and method are those of the one furthest behind, so a
   * reader that ignores this still reports the account as stale when any part is.
   */
  sources: AccountCoverageSource[]
  /** Tickers with a missing disposal in this account (see AccountCoverageSource). */
  missingDisposals: string[]
}

export type AccountCoverageSummary = {
  rows: AccountCoverage[]
  actionNeeded: number
  dueSoon: number
  current: number
  generatedAt: string
}

export type RefreshStep = {
  name: string
  command: string
  startedAt: string
  finishedAt: string | null
  durationMs: number | null
  status: 'success' | 'failed' | 'running'
  exitCode: number | null
  signal?: string | null
  stdoutTail?: string
  stderrTail?: string
}

export type RefreshRun = {
  id: string
  startedAt: string
  finishedAt: string | null
  durationMs: number | null
  status: 'success' | 'failed' | 'running'
  /**
   * Optional steps that failed while the run still succeeded.
   *
   * A run is degraded, not failed, when only optional steps broke: the figures
   * are complete and correct, one third-party source is just running on older
   * data. Kept separate from `status` so a consumer asking "can I trust these
   * numbers" and one asking "is anything stale" get different answers.
   */
  degradedSteps: string[]
  steps: RefreshStep[]
}

/** One code per rule in `retentionFor`, named for the file's role. */
export const RETENTION_REASON_CODES = [
  'DERIVED_ARTIFACT',
  'BRIEFING_ARCHIVE',
  'BRIEFING_ARCHIVE_BACKUP',
  'KR_STATEMENT_SUPERSEDED',
  'KR_STATEMENT_OVERLAP',
  'KR_STATEMENT',
  'BANK_STATEMENT',
  'PENSION_EVIDENCE',
  'PENSION_SNAPSHOT',
  'MERRILL_LOT_FALLBACK',
  'US_NEWER_TRANSACTIONS',
  'US_EARLIER_EXPORT',
  'MANUAL_LOT_WORKBOOK',
  'LEGACY_KR_EXTRACT',
  'DATA_DIR_README',
  'NEEDS_REVIEW',
  'TRACKED_SOURCE',
] as const

export type RetentionReasonCode = (typeof RETENTION_REASON_CODES)[number]

/** The file categories `fileCategory` names; /accounts/sources renders each from copy. */
export const FILE_CATEGORY_CODES = [
  'kr sheet payload',
  'generated output',
  'extracted text',
  'drive pdf cache',
  'us csv export',
  'pdf evidence',
  'tsv payload',
  'workbook',
  'json snapshot',
  'database',
  'image artifact',
  'text artifact',
  'documentation',
] as const

export type FileCategoryCode = (typeof FILE_CATEGORY_CODES)[number]

export type SourceInventoryItem = {
  id: string
  name: string
  filename: string
  relativePath: string
  path: string
  category: string
  status: 'used' | 'unused' | 'drift' | 'missing' | 'derived' | 'archive'
  bytes: number | null
  mtimeMs: number | null
  rowCount: number | null
  sha256: string | null
  /** A tracked file carries its freshness code; an untracked file a sentence. */
  detail: FreshnessDetail | string
  retention: 'active' | 'fallback' | 'archive' | 'derived' | 'review'
  /** Why the file is kept, as a code; /accounts/sources renders the sentence from copy. */
  retentionReason: RetentionReasonCode
}

export type SourceInventory = {
  dataDir: string
  tracked: SourceInventoryItem[]
  untracked: SourceInventoryItem[]
  items: SourceInventoryItem[]
  summary: {
    used: number
    unused: number
    drift: number
    missing: number
    totalBytes: number
  }
}

export type ReviewPosition = {
  market: string
  currency: string
  ticker: string
  name: string
  account_count: number
  quantity: number
  native_cost: number
  native_market_value: number | null
  native_unrealized_gl: number | null
  native_unrealized_gl_pct: number | null
  base_cost: number
  base_market_value: number | null
  base_unrealized_gl: number | null
  base_unrealized_gl_pct: number | null
  long_term_qty: number
  short_term_qty: number
  short_term_ratio: number | null
  lot_count: number
}

/**
 * One market's figures in BOTH its own currency and the base currency.
 *
 * `PortfolioReview.byMarket` reports base amounts only, which is right for the
 * review screen — every row is comparable there. Consumers outside this app want
 * the native figure too ("US +$802"), and the pair has to be grouped together:
 * a market's native sum is only meaningful alongside the currency it is denominated
 * in, so `currency` is part of the grain rather than a label bolted on after.
 */
export type MarketBreakdown = {
  market: string
  currency: string
  position_count: number
  /** How many of those rows actually carry a market value. See `native_cost`. */
  priced_position_count: number
  native_cost: number
  native_market_value: number | null
  native_unrealized_gl: number | null
  native_unrealized_gl_pct: number | null
  base_cost: number
  base_market_value: number | null
  base_unrealized_gl: number | null
}

export type PortfolioReview = {
  totals: {
    position_count: number
    market_count: number
    account_count: number
    base_cost: number
    base_market_value: number
    base_unrealized_gl: number
    positive_positions: number
    negative_positions: number
  }
  concentration: {
    top1Share: number
    top5Share: number
    top10Share: number
  }
  byMarket: {
    market: string
    position_count: number
    base_cost: number
    base_market_value: number
    base_unrealized_gl: number
  }[]
  topGainers: ReviewPosition[]
  topLosers: ReviewPosition[]
  largestPositions: ReviewPosition[]
  shortTermHeavy: ReviewPosition[]
  noMarketValue: ReviewPosition[]
}

export type IncomeReview = {
  currency: DisplayCurrency
  totals: {
    row_count: number
    tickerless_count: number
    base_income: number
    dividend_base_income: number
    interest_base_income: number
    other_base_income: number
    krw_income: number
    usd_income: number
    ytd_base_income: number
    trailing_12m_base_income: number
    undated_count: number
    yield_on_market: number | null
    yield_on_cost: number | null
  }
  byMonth: {
    month: string
    base_income: number
    dividend_base_income: number
    interest_base_income: number
    other_base_income: number
    row_count: number
  }[]
  byYear: {
    year: string
    currency: string
    native_income: number
    base_income: number
    row_count: number
  }[]
  byMarket: {
    market: string
    currency: string
    native_income: number
    base_income: number
    row_count: number
  }[]
  byPosition: {
    market: string
    currency: string
    ticker: string
    name: string
    native_income: number
    base_income: number
    row_count: number
    market_value: number | null
    cost_basis: number | null
    trailing_yield: number | null
    yield_on_cost: number | null
  }[]
  tickerless: {
    market: string
    currency: string
    name: string | null
    type: string | null
    native_income: number
    base_income: number
    row_count: number
  }[]
}

export type RebalanceReasonCode = 'missing_market_value' | 'short_term_heavy'

export type RebalanceReview = {
  policy: {
    baseCurrency: 'KRW'
    marketTargets: { market: string; targetPct: number }[]
    positionCapPct: number
    /** Where the KR/US split comes from: the allocation policy's equity targets, or the standalone split file. */
    marketSplitSource: 'allocation_policy' | 'market_split'
  }
  totals: {
    base_market_value: number
    base_cost: number
    position_count: number
  }
  marketGaps: {
    market: string
    currentValue: number
    currentPct: number
    targetPct: number
    targetValue: number
    gapValue: number
    gapPct: number
    action: 'Add' | 'Reduce' | 'Hold'
  }[]
  reduceCandidates: (ReviewPosition & { currentPct: number; capGapPct: number; capGapValue: number })[]
  addContext: {
    market: string
    gapValue: number
    gapPct: number
    candidateCount: number
  }[]
  watchCandidates: (ReviewPosition & { reason: string; reasonCode: RebalanceReasonCode })[]
  taxSensitive: (ReviewPosition & { reason: string; reasonCode: RebalanceReasonCode })[]
  untargetedMarkets: {
    market: string
    currentValue: number
    currentPctOfPortfolio: number
  }[]
}

export type ActionPriority = 'high' | 'medium' | 'low'
export type DataOpsQueueKind = 'validation' | 'source_freshness' | 'manual_mappings' | 'position_breaks' | 'valuation'
/** One row of the /data-ops work queue; the page says what the kind means (`dataOps.queue`). */
export type ActionQueueItem = { kind: DataOpsQueueKind; priority: ActionPriority; count: number; href: string }
/**
 * Where each queue row leads: the card that lists its items, never the queue's
 * own page. `#` ids are Cards on the page named (tests/work-queue.test.ts
 * checks each one renders there).
 */
export const WORK_QUEUE_HREF: Record<DataOpsQueueKind, string> = {
  validation: '/health',
  source_freshness: '/health',
  manual_mappings: '/data-ops/mappings#data-ops-manual-mappings',
  position_breaks: '/data-ops/reconciliation#reconciliation-breaks',
  valuation: '/data-ops/mappings#data-ops-valuation',
}
export type TickerlessSuggestion = 'keep_interest' | 'keep_stock_lending' | 'keep_other' | 'review_override'
export type ValuationReason = 'price_snapshot_missing' | 'ticker_missing_from_price_snapshot' | 'source_missing_market_value'
export type PositionBreakStatus = 'holding_only' | 'lot_only' | 'quantity_break' | 'cost_break'

export type DataOpsReview = {
  manualMappings: {
    path: string
    version: number | null
    incomeRuleCount: number
    overrideCount: number
    instrumentAliasCount: number
  }
  mappingSummary: {
    mapping_status: string
    income_category: string
    row_count: number
    base_income: number
  }[]
  tickerlessIncome: {
    market: string
    currency: string
    brokerage: string | null
    account: string
    income_category: string
    mapping_status: string
    type: string | null
    name: string | null
    source: string | null
    row_count: number
    native_income: number
    base_income: number
    suggestion: TickerlessSuggestion
    suggestedRule: string
  }[]
  missingValuation: {
    market: string
    currency: string
    brokerage: string | null
    account: string
    ticker: string
    name: string
    quantity: number
    native_cost: number
    base_cost: number | null
    reason: ValuationReason
  }[]
  actionQueue: ActionQueueItem[]
  mappingSuggestions: {
    id: string
    market: string
    brokerage: string | null
    source: string | null
    income_category: string
    row_count: number
    base_income: number
    rule: string
    note: TickerlessSuggestion
  }[]
  valuationFixes: {
    market: string
    ticker: string
    name: string
    brokerage: string | null
    reason: ValuationReason
  }[]
  sourceIssues: FreshnessItem[]
  validationIssues: HealthCheck[]
}

export type ReconciliationReview = {
  totals: {
    market_count: number
    brokerage_count: number
    position_count: number
    lot_position_count: number
    tickerless_income_count: number
    missing_valuation_count: number
    source_issue_count: number
    validation_issue_count: number
  }
  coverage: {
    market: string
    brokerage: string
    holding_positions: number
    holding_accounts: number
    holding_base_cost: number
    lot_positions: number
    lot_rows: number
    lot_base_cost: number
    transaction_rows: number
    dividend_rows: number
  }[]
  positionBreaks: {
    market: string
    brokerage: string
    ticker: string
    name: string
    holding_accounts: number
    holding_quantity: number | null
    lot_quantity: number | null
    quantity_diff: number | null
    holding_base_cost: number | null
    lot_base_cost: number | null
    base_cost_diff: number | null
    status: PositionBreakStatus
  }[]
  incomeBreaks: {
    market: string
    currency: string
    brokerage: string | null
    income_category: string
    row_count: number
    base_income: number
  }[]
  valuationBreaks: {
    market: string
    currency: string
    brokerage: string | null
    ticker: string
    name: string
    native_cost: number
    base_cost: number | null
  }[]
}

function db(dbPath: string = config.stockDbPath) {
  return new Database(dbPath, { readonly: true, fileMustExist: true })
}

export function dbAvailable() {
  return fs.existsSync(config.stockDbPath)
}

export function getMeta() {
  const conn = db()
  try {
    return Object.fromEntries(conn.prepare('select key, value from meta').all().map((r: any) => [r.key, r.value])) as Record<
      string,
      string
    >
  } finally {
    conn.close()
  }
}

/** When the last ingest finished, or null for a database that never recorded it. */
export function getIngestedAt(): string | null {
  const conn = db()
  try {
    const row = conn.prepare("select value from meta where key = 'ingested_at'").get() as { value: string } | undefined
    return row?.value ?? null
  } catch {
    return null
  } finally {
    conn.close()
  }
}

export function getOverview() {
  const conn = db()
  try {
    const totals = conn
      .prepare(
        `with holding_terms as (
          select
            h.*,
            coalesce(sum(l.open_quantity), 0) as lot_term_qty,
            coalesce(sum(case when l.tax_term = 'Long-term' then l.open_quantity else 0 end), 0) as lot_long_term_qty,
            coalesce(sum(case when l.tax_term = 'Short-term' then l.open_quantity else 0 end), 0) as lot_short_term_qty,
            -- Short-term lots whose first long-term day (acquired + 1 year + 1 day, as
            -- longTermEligibleOn) falls within the next 90 days.
            coalesce(sum(case
              when l.tax_term = 'Short-term'
               and date(substr(l.acquired_date, 1, 10), '+1 year', '+1 day') <= date('now', '+90 days')
              then l.open_quantity else 0 end), 0) as lot_soon_long_qty
          from holdings h
          left join tax_lots l
            on l.market = h.market
           and l.account = h.account
           and l.ticker = h.ticker
          where ${stockWrapperFor("h")}
          group by h.id
        ), term_ready_holdings as (
          select
            *,
            case
              when coalesce(long_term_qty, 0) + coalesce(short_term_qty, 0) > 0 then coalesce(long_term_qty, 0)
              when lot_term_qty > 0 then lot_long_term_qty
              else 0
            end as term_long_qty,
            case
              when coalesce(long_term_qty, 0) + coalesce(short_term_qty, 0) > 0 then coalesce(short_term_qty, 0)
              when lot_term_qty > 0 then lot_short_term_qty
              else 0
            end as term_short_qty
          from holding_terms
        )
        select
          count(*) as holding_count,
          coalesce(sum(quantity), 0) as share_count,
          coalesce(sum(case when currency = 'KRW' then native_cost else 0 end), 0) as krw_cost,
          coalesce(sum(case when currency = 'KRW' then native_market_value else 0 end), 0) as krw_market_value,
          coalesce(sum(case when currency = 'KRW' then native_unrealized_gl else 0 end), 0) as krw_unrealized_gl,
          coalesce(sum(case when currency = 'USD' then native_cost else 0 end), 0) as usd_cost,
          coalesce(sum(case when currency = 'USD' then native_market_value else 0 end), 0) as usd_market_value,
          coalesce(sum(case when currency = 'USD' then native_unrealized_gl else 0 end), 0) as usd_unrealized_gl,
          coalesce(sum(base_cost), 0) as global_base_cost,
          coalesce(sum(case when base_market_value is not null then base_cost else 0 end), 0) as global_priced_base_cost,
          coalesce(sum(base_market_value), 0) as global_base_market_value,
          coalesce(sum(case when base_market_value is not null then base_market_value - base_cost else 0 end), 0) as global_base_unrealized_gl,
          -- Market-scoped totals in the base currency, alongside the
          -- currency-scoped ones above. The two used to be interchangeable
          -- because KR meant KRW and US meant USD. Crypto breaks that: it holds
          -- KRW positions on Bithumb and USD positions on Robinhood, so a card
          -- labelled "KR" that sums by CURRENCY would quietly include Korean
          -- crypto, and one labelled "US" would include the Robinhood coins.
          coalesce(sum(case when market = 'KR' then base_cost else 0 end), 0) as kr_base_cost,
          coalesce(sum(case when market = 'KR' and base_market_value is not null then base_cost else 0 end), 0) as kr_priced_base_cost,
          coalesce(sum(case when market = 'KR' then base_market_value else 0 end), 0) as kr_base_market_value,
          coalesce(sum(case when market = 'KR' and base_market_value is not null then base_market_value - base_cost else 0 end), 0) as kr_base_unrealized_gl,
          coalesce(sum(case when market = 'US' then base_cost else 0 end), 0) as us_base_cost,
          coalesce(sum(case when market = 'US' and base_market_value is not null then base_cost else 0 end), 0) as us_priced_base_cost,
          coalesce(sum(case when market = 'US' then base_market_value else 0 end), 0) as us_base_market_value,
          coalesce(sum(case when market = 'US' and base_market_value is not null then base_market_value - base_cost else 0 end), 0) as us_base_unrealized_gl,
          coalesce(sum(case when market = 'CRYPTO' then base_cost else 0 end), 0) as crypto_base_cost,
          coalesce(sum(case when market = 'CRYPTO' and base_market_value is not null then base_cost else 0 end), 0) as crypto_priced_base_cost,
          coalesce(sum(case when market = 'CRYPTO' then base_market_value else 0 end), 0) as crypto_base_market_value,
          coalesce(sum(case when market = 'CRYPTO' and base_market_value is not null then base_market_value - base_cost else 0 end), 0) as crypto_base_unrealized_gl,
          coalesce(sum(term_long_qty), 0) as long_term_qty,
          coalesce(sum(term_short_qty), 0) as short_term_qty,
          coalesce(sum(case
            when coalesce(term_long_qty, 0) + coalesce(term_short_qty, 0) > 0
            then coalesce(base_market_value, base_cost, 0)
            else 0
          end), 0) as term_classified_base_value,
          coalesce(sum(case
            when coalesce(term_long_qty, 0) + coalesce(term_short_qty, 0) > 0
            then coalesce(base_market_value, base_cost, 0) * coalesce(term_long_qty, 0) / (coalesce(term_long_qty, 0) + coalesce(term_short_qty, 0))
            else 0
          end), 0) as term_long_base_value,
          coalesce(sum(case
            when coalesce(term_long_qty, 0) + coalesce(term_short_qty, 0) > 0
            then coalesce(base_market_value, base_cost, 0) * coalesce(term_short_qty, 0) / (coalesce(term_long_qty, 0) + coalesce(term_short_qty, 0))
            else 0
          end), 0) as term_short_base_value,
          coalesce(sum(case
            when coalesce(term_long_qty, 0) + coalesce(term_short_qty, 0) = 0
            then coalesce(base_market_value, base_cost, 0)
            else 0
          end), 0) as term_unclassified_base_value,
          -- Lot-derived only: a broker's long/short split carries no dates.
          coalesce(sum(case
            when coalesce(long_term_qty, 0) + coalesce(short_term_qty, 0) = 0 and lot_term_qty > 0
            then coalesce(base_market_value, base_cost, 0) * lot_soon_long_qty / lot_term_qty
            else 0
          end), 0) as term_soon_long_base_value,
          coalesce(sum(case
            when market = 'KR' and coalesce(term_long_qty, 0) + coalesce(term_short_qty, 0) > 0
            then coalesce(base_market_value, base_cost, 0) * coalesce(term_short_qty, 0) / (coalesce(term_long_qty, 0) + coalesce(term_short_qty, 0))
            else 0
          end), 0) as kr_term_short_base_value,
          coalesce(sum(case
            when market = 'US' and coalesce(term_long_qty, 0) + coalesce(term_short_qty, 0) > 0
            then coalesce(base_market_value, base_cost, 0) * coalesce(term_short_qty, 0) / (coalesce(term_long_qty, 0) + coalesce(term_short_qty, 0))
            else 0
          end), 0) as us_term_short_base_value,
          coalesce(sum(case
            when market = 'CRYPTO' and coalesce(term_long_qty, 0) + coalesce(term_short_qty, 0) > 0
            then coalesce(base_market_value, base_cost, 0) * coalesce(term_short_qty, 0) / (coalesce(term_long_qty, 0) + coalesce(term_short_qty, 0))
            else 0
          end), 0) as crypto_term_short_base_value
        from term_ready_holdings`
      )
      .get() as any
    const dividends = conn
      .prepare(
        `select
          count(*) as count,
          coalesce(sum(case when currency = 'KRW' then native_amount else 0 end), 0) as krw_amount,
          coalesce(sum(case when currency = 'USD' then native_amount else 0 end), 0) as usd_amount
         from dividends`
      )
      .get() as any
    const realized = conn
      .prepare('select count(*) as count, coalesce(sum(realized_gl_krw), 0) as amount from realized_lots')
      .get() as any
    const tx = conn.prepare('select count(*) as count, min(date) as first_date, max(date) as last_date from transactions').get() as any
    // The badge counts stock checks only: a supplementary warning is not a Stocks-view problem.
    const checks = conn
      .prepare(`select count(*) as failed from validation_checks where status != 'pass' and ${checkScopeSql(conn)} = 'stock'`)
      .get() as any
    const fxRates = conn.prepare('select * from fx_rates order by as_of_date desc, from_currency').all() as any[]
    return { totals, dividends, realized, tx, failedChecks: checks.failed as number, fxRates }
  } finally {
    conn.close()
  }
}

export type PortfolioSnapshot = {
  snapshot_date: string
  captured_at: string
  global_base_cost: number
  global_base_market_value: number | null
  global_base_unrealized_gl: number | null
  global_base_return_pct: number | null
  market_value_coverage: number | null
  priced_base_cost: number | null
  position_coverage: number | null
  kr_market_value_coverage: number | null
  us_market_value_coverage: number | null
  crypto_market_value_coverage: number | null
  kr_market_value: number | null
  us_market_value_base: number | null
  crypto_market_value_base: number | null
  kr_cost_basis: number | null
  us_cost_basis_base: number | null
  crypto_cost_basis_base: number | null
  kr_unrealized_gl: number | null
  us_unrealized_gl_base: number | null
  crypto_unrealized_gl_base: number | null
  kr_return_pct: number | null
  us_return_pct: number | null
  crypto_return_pct: number | null
  // Cumulative realized G/L in KRW as of the snapshot date. Not stored on the
  // snapshot row: derived from realized_lots when the series is read, so every
  // past snapshot picks up a lot the ingest learns about later.
  global_realized_gl: number | null
  kr_realized_gl: number | null
  us_realized_gl_base: number | null
  crypto_realized_gl_base: number | null
  // The gold scope's fields (lib/gold-trend.ts). Not stored on the snapshot row:
  // withGoldScope() derives them when the Overview asks for that scope.
  gold_market_value?: number | null
  gold_cost_basis?: number | null
  gold_unrealized_gl?: number | null
  gold_return_pct?: number | null
  gold_market_value_coverage?: number | null
  gold_realized_gl?: number | null
  krw_cost: number
  usd_cost: number
  dividends_krw: number
  dividends_usd: number
  holding_count: number
  share_count: number
  // Market dates of the prices the row was valued with (newest and oldest per
  // market). Null on month-end backfill rows and on rows written before the
  // columns existed.
  kr_price_date_newest: string | null
  kr_price_date_oldest: string | null
  us_price_date_newest: string | null
  us_price_date_oldest: string | null
  crypto_price_date_newest: string | null
  crypto_price_date_oldest: string | null
}

const PRICE_DATE_COLUMNS = [
  'kr_price_date_newest',
  'kr_price_date_oldest',
  'us_price_date_newest',
  'us_price_date_oldest',
  'crypto_price_date_newest',
  'crypto_price_date_oldest',
] as const

/**
 * Stored snapshots within the last `days`, oldest first. Daily rows exist for the
 * /holdings charts; without `daily: true` only the last row of each month is kept.
 */
export function getPortfolioSnapshots(days = 3650, options: { daily?: boolean } = {}): PortfolioSnapshot[] {
  const conn = db()
  try {
    const table = conn
      .prepare("select 1 from sqlite_master where type = 'table' and name = 'portfolio_snapshots'")
      .get()
    if (!table) return []
    const columns = new Set(
      (conn.prepare('pragma table_info(portfolio_snapshots)').all() as { name: string }[]).map((column) => column.name)
    )
    const optional = (name: string, fallback = 'null') => columns.has(name) ? name : `${fallback} as ${name}`
    const costCoverage = columns.has('priced_base_cost') ? 'market_value_coverage' : 'null as market_value_coverage'
    const snapshots = conn
      .prepare(
        `select snapshot_date, captured_at, global_base_cost, global_base_market_value,
          global_base_unrealized_gl, global_base_return_pct, ${costCoverage},
          ${optional('priced_base_cost')}, ${optional('position_coverage')},
          ${optional('kr_market_value_coverage')},
          ${optional('us_market_value_coverage')},
          ${optional('crypto_market_value_coverage')},
          kr_market_value, us_market_value_base, crypto_market_value_base,
          kr_cost_basis, us_cost_basis_base, crypto_cost_basis_base,
          kr_unrealized_gl, us_unrealized_gl_base, crypto_unrealized_gl_base,
          kr_return_pct, us_return_pct, crypto_return_pct,
          krw_cost, usd_cost, dividends_krw, dividends_usd, holding_count, share_count,
          ${PRICE_DATE_COLUMNS.map((name) => optional(name)).join(', ')}
         from portfolio_snapshots
         where snapshot_date >= date('now', ?)
         order by snapshot_date`
      )
      .all(`-${Math.max(1, Math.floor(days))} days`) as PortfolioSnapshot[]
    const withRealized = withCumulativeRealized(conn, snapshots)
    if (options.daily) return withRealized
    const kept = new Set(lastPerMonth(withRealized.map((row) => row.snapshot_date)))
    return withRealized.filter((row) => kept.has(row.snapshot_date))
  } finally {
    conn.close()
  }
}

/** One security's position at one snapshot date, from the per-security month-end and today's rows. */
export type PositionSnapshotRow = {
  date: string
  market: 'KR' | 'US' | 'CRYPTO'
  ticker: string
  name: string
  quantity: number
  costKrw: number
  /** Null when any contributing account row was unpriced. */
  marketValueKrw: number | null
}

/** Position rows at the given dates, or null when the requested history table is absent. */
export function getPositionSnapshots(dates: string[], { longPeriod = false } = {}): PositionSnapshotRow[] | null {
  const conn = db()
  try {
    const table = longPeriod ? 'long_period_position_snapshots' : 'position_snapshots'
    const exists = conn.prepare("select 1 from sqlite_master where type = 'table' and name = ?").get(table)
    if (!exists) return null
    if (dates.length === 0) return []
    const rows = conn
      .prepare(
        `select snapshot_date, market, ticker, coalesce(name, ticker) as name, quantity, cost_krw, market_value_krw
         from ${table}
         where snapshot_date in (${dates.map(() => '?').join(', ')})
         order by snapshot_date, market, ticker`
      )
      .all(...dates) as {
      snapshot_date: string
      market: PositionSnapshotRow['market']
      ticker: string
      name: string
      quantity: number
      cost_krw: number
      market_value_krw: number | null
    }[]
    return rows.map((row) => ({
      date: row.snapshot_date,
      market: row.market,
      ticker: row.ticker,
      name: row.name,
      quantity: row.quantity,
      costKrw: row.cost_krw,
      marketValueKrw: row.market_value_krw,
    }))
  } finally {
    conn.close()
  }
}

/**
 * Every position row from the last `days`, for the holdings trend column.
 * Null when the database has no position_snapshots table (the sample has none),
 * so the page can leave the column out rather than draw empty lines.
 */
export function getPositionTrendRows(days = 400): PositionSnapshotRow[] | null {
  const conn = db()
  try {
    const table = conn.prepare("select 1 from sqlite_master where type = 'table' and name = 'position_snapshots'").get()
    if (!table) return null
    return conn
      .prepare(
        `select snapshot_date as date, market, ticker, coalesce(name, ticker) as name, quantity, cost_krw as costKrw, market_value_krw as marketValueKrw
         from position_snapshots
         where snapshot_date >= date('now', ?)
         order by snapshot_date`
      )
      .all(`-${Math.max(1, Math.floor(days))} days`) as PositionSnapshotRow[]
  } finally {
    conn.close()
  }
}

type FileQuote = { price: number; asOfDate: string; currency: string | null; previousClose: number | null; previousCloseDate: string | null }

/**
 * Each ticker's price and quote date from one market's price file. KR and US
 * files have one entry per ticker and are keyed by ticker. The crypto file has
 * one entry per venue, each with its currency, so it is keyed by ticker and
 * currency: BTC on a KRW venue and BTC on a USD venue are separate quotes. An
 * entry without a usable price or date is left out, and the map is empty when
 * the file is missing.
 */
function quotesFromPriceFile(filePath: string, byCurrency: boolean): Map<string, FileQuote> {
  const quotes = new Map<string, FileQuote>()
  const prices = readJson(filePath)?.prices
  const entries: any[] = Array.isArray(prices) ? prices : prices && typeof prices === 'object' ? Object.values(prices) : []
  for (const entry of entries) {
    const ticker = typeof entry?.ticker === 'string' ? entry.ticker.toUpperCase() : ''
    const asOf = typeof entry?.asOfDate === 'string' ? entry.asOfDate.slice(0, 10) : ''
    const price = Number(entry?.price)
    const currency = typeof entry?.currency === 'string' && entry.currency ? entry.currency.toUpperCase() : null
    if (!ticker || !/^\d{4}-\d{2}-\d{2}$/.test(asOf) || !Number.isFinite(price) || price <= 0) continue
    if (byCurrency && !currency) continue
    // The previous session's close, written by the price fetch from the same daily bars.
    const previousClose = Number(entry?.previousClose)
    const previousCloseDate = typeof entry?.previousCloseDate === 'string' ? entry.previousCloseDate.slice(0, 10) : ''
    const hasPrevious = Number.isFinite(previousClose) && previousClose > 0 && /^\d{4}-\d{2}-\d{2}$/.test(previousCloseDate) && previousCloseDate < asOf
    quotes.set(byCurrency ? `${ticker}\t${currency}` : ticker, {
      price,
      asOfDate: asOf,
      currency,
      previousClose: hasPrevious ? previousClose : null,
      previousCloseDate: hasPrevious ? previousCloseDate : null,
    })
  }
  return quotes
}

const EXCHANGE_TIME_ZONES: Record<string, string> = { KR: 'Asia/Seoul', US: 'America/New_York', CRYPTO: 'UTC' }

/** The calendar date of an instant on the exchange's own clock, or null for an unreadable instant. */
function exchangeDate(instant: unknown, market: string): string | null {
  if (typeof instant !== 'string' || !instant) return null
  const at = new Date(instant)
  if (Number.isNaN(at.getTime())) return null
  const timeZone = EXCHANGE_TIME_ZONES[market] ?? 'UTC'
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at)
}

/**
 * Holdings with the inputs for the day's change: today's price and FX, and the last close
 * strictly before the date of that price.
 *
 * Price and quote date always come as a pair. When the market's price file quotes the ticker
 * (in the holding's currency, where the entry states one), both come from that entry. Otherwise
 * the row keeps its own price: a Toss row then takes the Toss fetch time on the exchange's clock
 * as its date, because its as_of_date is the UTC date of the fetch and runs a day ahead after the
 * US close; any other row takes as_of_date.
 *
 * The previous close comes from the same price-file entry when the entry carries one (the
 * close of the session before its asOfDate). Otherwise it is looked up in historical_prices,
 * where it must be in the holding's currency. It is looked up under the holding's own market
 * first, then under any market quoting that currency, because a US stock held through a Korean
 * broker can have its closes stored under KR. Crypto closes are stored in USD, so a KRW crypto
 * row finds none and is left out. A historical_prices table without a currency column (the
 * sample database) gets the same-market lookup without the currency check. Empty when a table
 * is missing.
 *
 * With `referenceDate` the row measures from an older date instead: the file's previous close is
 * ignored, and the reference close is the latest close on or before that date (own market, then
 * any market, same currency rules). A holding with no close that early takes its earliest close
 * after the date. Either way the close stays strictly before the quote date. Price and quote
 * date are chosen as before.
 */
export function getDayChangeRows(options: { referenceDate?: string } = {}): DayChangeRow[] {
  const referenceDate = options.referenceDate
  const conn = db()
  try {
    const has = (name: string) => Boolean(conn.prepare("select 1 from sqlite_master where type in ('table', 'view') and name = ?").get(name))
    if (!has('holdings') || !has('historical_prices')) return []
    const hasFx = has('historical_fx_rates')
    const columnsOf = (table: string) => new Set((conn.prepare(`pragma table_info(${table})`).all() as { name: string }[]).map((column) => column.name))
    const sourceColumn = columnsOf('holdings').has('source_system') ? 'source_system' : 'null'
    const holdings = conn
      .prepare(
        `select market, ticker, coalesce(name, ticker) as name, currency, quantity, native_price as price, as_of_date as asOfDate, fx_rate_to_base as fxNow,
                ${sourceColumn} as sourceSystem
         from holdings
         where quantity != 0
         order by market, ticker`
      )
      .all() as { market: string; ticker: string; name: string; currency: string; quantity: number; price: number | null; asOfDate: string | null; fxNow: number | null; sourceSystem: string | null }[]
    const fileQuotes: Record<string, Map<string, FileQuote>> = {
      KR: quotesFromPriceFile(config.stockKrPricesPath, false),
      US: quotesFromPriceFile(config.stockUsPricesPath, false),
      CRYPTO: quotesFromPriceFile(config.stockCryptoPricesPath, true),
    }
    const tossFetchedAt = readJson(config.stockTossSnapshotPath)?.fetchedAt
    const hasCurrency = columnsOf('historical_prices').has('currency')
    const sameMarket = hasCurrency
      ? conn.prepare(
          'select price_date as date, close from historical_prices where market = ? and ticker = ? and currency = ? and price_date < ? order by price_date desc limit 1'
        )
      : conn.prepare('select price_date as date, close from historical_prices where market = ? and ticker = ? and price_date < ? order by price_date desc limit 1')
    // Listing the markets lets the lookup use idx_historical_prices_lookup(market, ticker, price_date).
    const sameCurrency = hasCurrency
      ? conn.prepare(
          "select price_date as date, close from historical_prices where market in ('KR', 'US', 'CRYPTO') and ticker = ? and currency = ? and price_date < ? order by price_date desc limit 1"
        )
      : null
    // Reference-date lookups, prepared only when a reference date is given. Each is bounded by the
    // quote date as well, so a reference at or after the quote date cannot return the quote's own close.
    const currencyClause = hasCurrency ? ' and currency = ?' : ''
    const refSql = (marketClause: string, order: 'desc' | 'asc', dateClause: string) =>
      `select price_date as date, close from historical_prices where ${marketClause} and ticker = ?${currencyClause} and ${dateClause} and price_date < ? order by price_date ${order} limit 1`
    const refStatements = referenceDate
      ? {
          beforeOwn: conn.prepare(refSql('market = ?', 'desc', 'price_date <= ?')),
          beforeAny: hasCurrency ? conn.prepare(refSql("market in ('KR', 'US', 'CRYPTO')", 'desc', 'price_date <= ?')) : null,
          afterOwn: conn.prepare(refSql('market = ?', 'asc', 'price_date > ?')),
          afterAny: hasCurrency ? conn.prepare(refSql("market in ('KR', 'US', 'CRYPTO')", 'asc', 'price_date > ?')) : null,
        }
      : null
    const fxOnOrBefore = hasFx ? conn.prepare('select rate from historical_fx_rates where price_date <= ? order by price_date desc limit 1') : null
    return holdings.map((row) => {
      const ticker = String(row.ticker).toUpperCase()
      const currency = String(row.currency ?? '').toUpperCase()
      const quotes = fileQuotes[row.market]
      const fileQuote = row.market === 'CRYPTO' ? quotes?.get(`${ticker}\t${currency}`) : quotes?.get(ticker)
      const usable = fileQuote && (fileQuote.currency == null || fileQuote.currency === currency) ? fileQuote : undefined
      const ownDate = row.sourceSystem === 'toss_open_api' ? (exchangeDate(tossFetchedAt, row.market) ?? row.asOfDate) : row.asOfDate
      const price = usable ? usable.price : row.price
      const quoteDate = usable ? usable.asOfDate : ownDate ? ownDate.slice(0, 10) : null
      // The quote file's own previous close is fresher than the daily history, which
      // the six-hourly refresh fetches and which lagged a whole session for Korean
      // stocks on 2026-11-23. Its currency is the entry's, already matched above.
      let prev: { date: string; close: number } | undefined =
        !refStatements && usable?.previousClose != null && usable.previousCloseDate ? { date: usable.previousCloseDate, close: usable.previousClose } : undefined
      if (!prev && quoteDate && refStatements && referenceDate) {
        const own = (statement: typeof refStatements.beforeOwn) =>
          (hasCurrency ? statement.get(row.market, row.ticker, row.currency, referenceDate, quoteDate) : statement.get(row.market, row.ticker, referenceDate, quoteDate)) as typeof prev
        const any = (statement: typeof refStatements.beforeOwn | null) =>
          (statement ? statement.get(row.ticker, row.currency, referenceDate, quoteDate) : undefined) as typeof prev
        prev = own(refStatements.beforeOwn) ?? any(refStatements.beforeAny) ?? own(refStatements.afterOwn) ?? any(refStatements.afterAny)
      } else if (!prev && quoteDate) {
        prev = (hasCurrency ? sameMarket.get(row.market, row.ticker, row.currency, quoteDate) : sameMarket.get(row.market, row.ticker, quoteDate)) as typeof prev
        if (!prev && sameCurrency) prev = sameCurrency.get(row.ticker, row.currency, quoteDate) as typeof prev
      }
      const prevFx = prev && fxOnOrBefore ? ((fxOnOrBefore.get(prev.date) as { rate: number } | undefined)?.rate ?? null) : null
      return {
        market: row.market,
        ticker: row.ticker,
        name: row.name,
        currency: row.currency,
        quantity: Number(row.quantity),
        price,
        quoteDate,
        fxNow: row.fxNow,
        prevClose: prev?.close ?? null,
        prevCloseDate: prev?.date ?? null,
        prevFx,
      }
    })
  } finally {
    conn.close()
  }
}

/** A sale's realized gain, one row per lot sold. */
export type RealizedGainRow = { market: string; ticker: string; soldDate: string; realizedKrw: number }

/**
 * Realized gains from lots sold after `after` and on or before `through`. Reads
 * the stock view like the cumulative series does, so crypto is included and the
 * totals agree with the page's investment result; superseded replay rows are skipped.
 */
export function getRealizedGains(after: string, through: string): RealizedGainRow[] {
  const conn = db()
  try {
    const table = conn.prepare("select 1 from sqlite_master where type in ('table', 'view') and name = 'realized_lots'").get()
    if (!table) return []
    const columns = new Set((conn.prepare('pragma table_info(realized_lots)').all() as { name: string }[]).map((column) => column.name))
    if (!columns.has('sold_date') || !columns.has('realized_gl_krw')) return []
    const notSuperseded = columns.has('superseded_by') ? "and coalesce(superseded_by, '') = ''" : ''
    const rows = conn
      .prepare(
        `select market, ticker, substr(sold_date, 1, 10) as sold_date, realized_gl_krw
         from realized_lots
         where sold_date is not null and sold_date != '' and realized_gl_krw is not null
           and substr(sold_date, 1, 10) > ? and substr(sold_date, 1, 10) <= ? ${notSuperseded}
         order by sold_date, market, ticker`
      )
      .all(after, through) as { market: string; ticker: string; sold_date: string; realized_gl_krw: number }[]
    return rows.map((row) => ({ market: row.market, ticker: row.ticker, soldDate: row.sold_date, realizedKrw: row.realized_gl_krw }))
  } finally {
    conn.close()
  }
}

const REALIZED_MARKET_FIELDS = {
  KR: 'kr_realized_gl',
  US: 'us_realized_gl_base',
  CRYPTO: 'crypto_realized_gl_base',
} as const

// Running sum of realized_gl_krw over every lot sold on or before each snapshot
// date, per market. The sum starts at the first sale ever, not at the start of
// the requested window, so a 2Y chart opens at the balance already realized.
// A replay row that a 1099-B filing replaced carries superseded_by and is
// skipped: counting both would realize the same sale twice.
function withCumulativeRealized(conn: Database.Database, snapshots: PortfolioSnapshot[]): PortfolioSnapshot[] {
  const empty = { global_realized_gl: null, kr_realized_gl: null, us_realized_gl_base: null, crypto_realized_gl_base: null }
  // realized_lots is a stock-only view in a current database and a table in an
  // older one; either is what this chart should read.
  const table = conn
    .prepare("select 1 from sqlite_master where type in ('table', 'view') and name = 'realized_lots'")
    .get()
  const columns = table
    ? new Set((conn.prepare('pragma table_info(realized_lots)').all() as { name: string }[]).map((column) => column.name))
    : new Set<string>()
  if (!columns.has('sold_date') || !columns.has('realized_gl_krw')) return snapshots.map((snapshot) => ({ ...snapshot, ...empty }))
  const notSuperseded = columns.has('superseded_by') ? "and coalesce(superseded_by, '') = ''" : ''
  const sales = conn
    .prepare(
      `select market, substr(sold_date, 1, 10) as sold_date, sum(realized_gl_krw) as amount
       from realized_lots
       where sold_date is not null and sold_date != '' and realized_gl_krw is not null ${notSuperseded}
       group by market, substr(sold_date, 1, 10)
       order by sold_date`
    )
    .all() as { market: string; sold_date: string; amount: number }[]
  const running = { KR: 0, US: 0, CRYPTO: 0 }
  let next = 0
  return snapshots.map((snapshot) => {
    while (next < sales.length && sales[next].sold_date <= snapshot.snapshot_date) {
      const market = sales[next].market as keyof typeof running
      if (market in running) running[market] += sales[next].amount
      next += 1
    }
    const realized = Object.fromEntries(
      Object.entries(REALIZED_MARKET_FIELDS).map(([market, field]) => [field, running[market as keyof typeof running]])
    ) as Pick<PortfolioSnapshot, (typeof REALIZED_MARKET_FIELDS)[keyof typeof REALIZED_MARKET_FIELDS]>
    return { ...snapshot, ...realized, global_realized_gl: running.KR + running.US + running.CRYPTO }
  })
}

/** Physical gold's trades and the KRX prices, as the gold book is rebuilt from them. */
function readGoldTradesAndPrices(conn: Database.Database): { trades: GoldTrade[]; prices: GoldPricePoint[] } {
  const columns = new Set((conn.prepare('pragma table_info(transactions_all)').all() as { name: string }[]).map((column) => column.name))
  const feeSql = columns.has('fee') && columns.has('tax') ? 'abs(coalesce(fee, 0)) + abs(coalesce(tax, 0))' : '0'
  const trades = columns.has('asset_class')
    ? (
        conn
          .prepare(
            `select substr(date, 1, 10) as date, type, abs(coalesce(quantity, 0)) as grams,
                    abs(coalesce(amount_krw, settlement_krw, 0)) as costKrw, ${feeSql} as feeKrw
               from transactions_all where asset_class = 'gold' and type in ('BUY', 'SELL') order by date, id`
          )
          .all() as GoldTrade[]
      ).filter((trade) => trade.grams > 0)
    : []
  const hasPrices = conn.prepare("select 1 from sqlite_master where type in ('table', 'view') and name = 'gold_prices'").get()
  const prices = hasPrices ? (conn.prepare('select date, price from gold_prices order by date').all() as GoldPricePoint[]) : []
  return { trades, prices }
}

/**
 * Adds the gold scope's fields to each snapshot: physical gold (금현물) plus the
 * gold ETFs in GOLD_ETF_TICKERS. Derived on read, like the cumulative realized
 * G/L, so past snapshots need no backfill and a late-learned lot reaches them.
 *
 * - Physical gold: rebuilt from its BUY/SELL rows and gold_prices on each date.
 * - ETFs on a past date: tax lots valued at the historical close, the same
 *   valuer the month-end backfill uses.
 * - The last snapshot is the live row, so both parts read the holdings instead.
 * - Realized: ETF sales from realized_lots plus physical gold sales (matched first
 *   in, first out by the ingest), cumulative, in won.
 */
export function withGoldScope(snapshots: PortfolioSnapshot[]): PortfolioSnapshot[] {
  if (snapshots.length === 0) return snapshots
  const conn = db()
  try {
    const hasTable = (name: string) =>
      Boolean(conn.prepare("select 1 from sqlite_master where type in ('table', 'view') and name = ?").get(name))
    const columnsOf = (name: string) =>
      new Set((conn.prepare(`pragma table_info(${name})`).all() as { name: string }[]).map((column) => column.name))
    const tickers = [...GOLD_ETF_TICKERS]
    const marks = tickers.map(() => '?').join(', ')

    const { trades, prices } = readGoldTradesAndPrices(conn)

    const openLots = hasTable('tax_lots')
      ? (conn
          .prepare(
            `select market, account, ticker, acquired_date, open_quantity, cost_basis_krw from tax_lots where ticker in (${marks})`
          )
          .all(...tickers) as { market: string; account: string; ticker: string; acquired_date: string; open_quantity: number; cost_basis_krw: number }[])
      : []
    const realizedColumns = hasTable('realized_lots') ? columnsOf('realized_lots') : new Set<string>()
    const notSuperseded = realizedColumns.has('superseded_by') ? "and coalesce(superseded_by, '') = ''" : ''
    const realizedLots = realizedColumns.has('sold_date')
      ? (conn
          .prepare(
            `select market, account, ticker, acquired_date, sold_date, quantity_sold, cost_basis_krw
               from realized_lots where ticker in (${marks}) ${notSuperseded}`
          )
          .all(...tickers) as { market: string; account: string; ticker: string; acquired_date: string | null; sold_date: string | null; quantity_sold: number | null; cost_basis_krw: number | null }[])
      : []
    const sales: { sold_date: string; amount: number }[] = realizedColumns.has('sold_date') && realizedColumns.has('realized_gl_krw')
      ? (conn
          .prepare(
            `select substr(sold_date, 1, 10) as sold_date, sum(realized_gl_krw) as amount
               from realized_lots
              where ticker in (${marks}) and sold_date is not null and sold_date != ''
                and realized_gl_krw is not null ${notSuperseded}
              group by substr(sold_date, 1, 10) order by sold_date`
          )
          .all(...tickers) as { sold_date: string; amount: number }[])
      : []
    // Physical gold sales: the ingest writes them to realized_lots_all (the stock view leaves them out).
    const goldSales =
      hasTable('realized_lots_all') && columnsOf('realized_lots_all').has('asset_class')
        ? (conn
            .prepare(
              `select substr(sold_date, 1, 10) as sold_date, sum(realized_gl_krw) as amount
                 from realized_lots_all
                where asset_class = 'gold' and sold_date is not null and sold_date != '' and realized_gl_krw is not null
                  and coalesce(superseded_by, '') = ''
                group by substr(sold_date, 1, 10)`
            )
            .all() as { sold_date: string; amount: number }[])
        : []
    sales.push(...goldSales)
    sales.sort((a, b) => a.sold_date.localeCompare(b.sold_date))
    const historicalPrices = hasTable('historical_prices')
      ? (conn
          .prepare(
            `select market, ticker, ${columnsOf('historical_prices').has('currency') ? 'currency' : "case when market = 'KR' then 'KRW' end as currency"}, price_date, close
               from historical_prices where ticker in (${marks}) order by market, ticker, price_date`
          )
          .all(...tickers) as { market: string; ticker: string; currency: string | null; price_date: string; close: number }[])
      : []
    const historicalFxRates = hasTable('historical_fx_rates')
      ? (conn.prepare('select price_date, rate from historical_fx_rates order by price_date').all() as { price_date: string; rate: number }[])
      : []
    const valuer = createLotValuer({ openLots, realizedLots, historicalPrices, historicalFxRates })

    // The live book: holdings of the ETFs (stock view) and the gold account(s).
    const liveBook = (): GoldBook => {
      const book = emptyGoldBook()
      const add = (row: { cost: number | null; marketValue: number | null }) => {
        const cost = Number(row.cost ?? 0)
        book.cost += cost
        book.positions += 1
        if (row.marketValue != null && Number.isFinite(Number(row.marketValue))) {
          book.pricedCost += cost
          book.marketValue += Number(row.marketValue)
        }
      }
      if (hasTable('holdings')) {
        for (const row of conn
          .prepare(`select base_cost as cost, base_market_value as marketValue from holdings where quantity != 0 and ticker in (${marks})`)
          .all(...tickers) as { cost: number | null; marketValue: number | null }[]) add(row)
      }
      if (hasTable('holdings_all') && columnsOf('holdings_all').has('asset_class')) {
        for (const row of conn
          .prepare("select base_cost as cost, base_market_value as marketValue from holdings_all where quantity != 0 and asset_class = 'gold'")
          .all() as { cost: number | null; marketValue: number | null }[]) add(row)
      }
      return book
    }

    let next = 0
    let realized = 0
    const lastIndex = snapshots.length - 1
    return snapshots.map((snapshot, index): PortfolioSnapshot => {
      while (next < sales.length && sales[next].sold_date <= snapshot.snapshot_date) {
        realized += sales[next].amount
        next += 1
      }
      const book =
        index === lastIndex
          ? liveBook()
          : addGoldBooks(
              physicalGoldBookAt(trades, prices, snapshot.snapshot_date),
              valuer.valuedPositionsAt(snapshot.snapshot_date).reduce((sum: GoldBook, position: { cost: number; marketValue: number | null }) => {
                const priced = position.marketValue != null
                return addGoldBooks(sum, {
                  cost: position.cost,
                  pricedCost: priced ? position.cost : 0,
                  marketValue: priced ? Number(position.marketValue) : 0,
                  positions: 1,
                })
              }, emptyGoldBook())
            )
      const fields: GoldScopeFields = goldScopeFields(book, realized)
      return { ...snapshot, ...fields }
    })
  } finally {
    conn.close()
  }
}

// USD/KRW on a date: the latest historical rate on or before it, else the
// current spot rate. Shared by the deposits series and the total-assets series
// so both convert a dated balance the same way.
function usdKrwRateAt(conn: Database.Database): (date: string) => number | null {
  const hasTable = (name: string) =>
    Boolean(conn.prepare("select 1 from sqlite_master where type = 'table' and name = ?").get(name))
  const usd = hasTable('fx_rates')
    ? (conn
        .prepare("select rate from fx_rates where from_currency = 'USD' and to_currency = 'KRW' order by as_of_date desc limit 1")
        .get() as { rate: number } | undefined)
    : undefined
  const rates = hasTable('historical_fx_rates')
    ? (conn.prepare('select price_date, rate from historical_fx_rates order by price_date').all() as { price_date: string; rate: number }[])
    : []
  return (date: string) => rates.filter((r) => r.price_date <= date).at(-1)?.rate ?? usd?.rate ?? null
}

// Every cash_balances row in (date, id) order, so a repeated date keeps its last
// row, the same as the latest-balance read in getNetWorth.
function cashBalanceRows(conn: Database.Database): CashBalanceRow[] {
  const hasCash = conn.prepare("select 1 from sqlite_master where type = 'table' and name = 'cash_balances'").get()
  return hasCash
    ? (conn.prepare('select institution, account, currency, as_of_date as date, balance from cash_balances order by as_of_date, id').all() as CashBalanceRow[])
    : []
}

// Estimated balances of accounts no statement covers (cash_estimates), as cash
// rows. Their institution is prefixed so an estimate never shares a key with a
// statement account in depositsSeries.
function cashEstimateRows(conn: Database.Database): CashBalanceRow[] {
  const has = conn.prepare("select 1 from sqlite_master where type = 'table' and name = 'cash_estimates'").get()
  return has
    ? (conn
        .prepare("select 'estimate:' || institution as institution, account, currency, as_of_date as date, balance from cash_estimates order by as_of_date, id")
        .all() as CashBalanceRow[])
    : []
}

// Uninvested brokerage cash outside the pension wrappers (brokerage_cash), as
// cash rows: getNetWorth counts each pool's latest balance as cash today, so the
// past points must count it too, or every change from a past date gains the
// whole balance. Each pool and currency is its own key in depositsSeries.
function brokerageCashRows(conn: Database.Database): CashBalanceRow[] {
  const has = conn.prepare("select 1 from sqlite_master where type = 'table' and name = 'brokerage_cash'").get()
  if (!has) return []
  const columns = new Set((conn.prepare('pragma table_info(brokerage_cash)').all() as { name: string }[]).map((column) => column.name))
  const wrapper = columns.has('account_wrapper') ? " where coalesce(account_wrapper, 'taxable') not in ('irp', 'pension_savings')" : ''
  return conn
    .prepare(
      `select 'brokerage:' || institution as institution, account || '|' || currency || '|' || pool as account, currency, as_of_date as date, balance
       from brokerage_cash${wrapper} order by as_of_date, id`
    )
    .all() as CashBalanceRow[]
}

// The Hana USD account's running balance, as cash rows. The account is a
// pass-through: dollars arrive from a brokerage and leave in a wire within days,
// so the statement's balance at the first and last date is zero and cash_balances
// holds no row for it. Without these rows a month-end that falls inside a
// pass-through leaves the dollars out of the total, and the same dollars then read
// as new money in whichever account receives them next.
//
// An event read from a screenshot carries no printed balance (a wire out, a
// dollar purchase). Skipping those left the balance of the last printed event in
// force after the dollars had gone, so a year-end that fell between a wire out
// and the next printed balance counted dollars that were no longer there. A
// balance-less event is therefore walked from the balance before it: in adds,
// out subtracts, and a printed balance resets the walk. The last event of a day
// wins.
function hanaUsdRows(conn: Database.Database): CashBalanceRow[] {
  const has = conn.prepare("select 1 from sqlite_master where type = 'table' and name = 'fx_events'").get()
  if (!has) return []
  const columns = new Set((conn.prepare('pragma table_info(fx_events)').all() as { name: string }[]).map((column) => column.name))
  if (!['institution', 'account', 'date', 'direction', 'usd_amount', 'balance_usd'].every((column) => columns.has(column))) return []
  const events = conn
    .prepare(
      `select account, date, time, direction, usd_amount as amount, balance_usd as printed
       from fx_events where institution = 'Hana Bank' order by date, coalesce(time, ''), id`
    )
    .all() as { account: string; date: string; time: string | null; direction: string; amount: number | null; printed: number | null }[]
  const rows: CashBalanceRow[] = []
  const running = new Map<string, number>()
  const sign = (direction: string) => (direction === 'OUT' ? -1 : direction === 'IN' || direction === 'BUY_USD' ? 1 : 0)
  const days = new Map<string, typeof events>()
  for (const event of events) days.set(`${event.account}|${event.date}`, [...(days.get(`${event.account}|${event.date}`) ?? []), event])
  for (const group of days.values()) {
    const account = group[0].account
    let ordered = group
    // Events of one day without a time are listed in no particular order, and the balance
    // printed after each only makes sense in the order they happened: a wire out after the
    // arrivals that funded it. Chain them: the next event is the one whose printed balance,
    // less its own move, is the balance now. Reading the file order instead left the day's
    // closing at a balance the account had already spent.
    if (group.some((event) => !event.time)) {
      const left = [...group]
      ordered = []
      let now = running.get(account) ?? 0
      while (left.length) {
        let next = left.find((event) => event.printed != null && event.amount != null && Math.abs(event.printed - sign(event.direction) * Number(event.amount) - now) < 0.5)
        next ??= left.find((event) => event.printed == null)
        next ??= left[0]
        left.splice(left.indexOf(next), 1)
        ordered.push(next)
        now = next.printed ?? now + sign(next.direction) * Number(next.amount ?? 0)
      }
    }
    for (const event of ordered) {
      let balance: number | undefined = event.printed ?? undefined
      if (balance == null) {
        const before = running.get(event.account)
        if (before == null || event.amount == null) continue
        balance = before + sign(event.direction) * Number(event.amount)
      }
      running.set(event.account, balance)
      rows.push({ institution: 'fx-ledger:Hana Bank', account: event.account, currency: 'USD', date: event.date, balance })
    }
  }
  return rows
}

// Deposits in KRW on each of the given dates: the cash class of the total-assets series.
export function getDepositsSeries(dates: string[]): ReturnType<typeof depositsSeries> {
  const conn = db()
  try {
    return depositsSeries(dates, cashBalanceRows(conn), usdKrwRateAt(conn))
  } finally {
    conn.close()
  }
}

/**
 * Dollars held on each of the given dates, and the USD/KRW rate that day: the
 * native cost of USD-currency holdings on the latest snapshot on or before the
 * date (`usd_cost`), plus every dollar cash balance the total-assets cash class
 * counts (statements, estimates, brokerage cash and the Hana pass-through), each
 * account at its latest balance on or before the date. The asset sources bridge
 * multiplies it by the month's rate move: the revaluation of principal that the
 * investment result, valued at one rate, leaves out. `usd` is null when no
 * snapshot is that old.
 */
export function getUsdExposureSeries(dates: string[]): { date: string; usd: number | null; rate: number | null }[] {
  const conn = db()
  try {
    const rateAt = usdKrwRateAt(conn)
    const hasSnapshots = conn.prepare("select 1 from sqlite_master where type = 'table' and name = 'portfolio_snapshots'").get()
    const snapshots = hasSnapshots
      ? (conn.prepare('select snapshot_date as date, usd_cost as usd from portfolio_snapshots order by snapshot_date').all() as { date: string; usd: number | null }[])
      : []
    const cash = [...cashBalanceRows(conn), ...cashEstimateRows(conn), ...brokerageCashRows(conn), ...hanaUsdRows(conn)].filter((row) => row.currency === 'USD')
    const byAccount = new Map<string, CashBalanceRow[]>()
    for (const row of cash) byAccount.set(`${row.institution}|${row.account}`, [...(byAccount.get(`${row.institution}|${row.account}`) ?? []), row])
    const accounts = [...byAccount.values()].map((list) => [...list].sort((a, b) => a.date.localeCompare(b.date)))
    return dates.map((date) => {
      const snapshot = snapshots.filter((row) => row.date <= date).at(-1)
      const cashUsd = accounts.reduce((sum, list) => sum + (list.filter((row) => row.date <= date).at(-1)?.balance ?? 0), 0)
      return { date, usd: snapshot ? Number(snapshot.usd ?? 0) + cashUsd : null, rate: rateAt(date) }
    })
  } finally {
    conn.close()
  }
}

/**
 * Money received as gifts or inheritances, in won by month: the bank inflows filed as `gift`, and the
 * gift ledger's entries (scripts/gift-ledger.mjs), which bank statements do not show. Null for the
 * ledger when the database predates its table.
 */
export function getReceivedMoney(): { bankByMonth: Map<string, number>; ledger: GiftEntry[] | null } {
  const conn = db()
  try {
    const has = (name: string) => Boolean(conn.prepare("select 1 from sqlite_master where type = 'table' and name = ?").get(name))
    const bankByMonth = new Map<string, number>()
    if (has('bank_inflows')) {
      const rows = conn
        .prepare(`select substr(date, 1, 7) as month, sum(${datedAmountSql('KRW', 'amount')}) as krw from bank_inflows where category = 'gift' group by month`)
        .all() as { month: string; krw: number }[]
      for (const row of rows) bankByMonth.set(row.month, row.krw)
    }
    const ledger = has('gift_ledger')
      ? (conn.prepare('select id, label, date, amount_krw as amountKrw, kind from gift_ledger order by date, id').all() as GiftEntry[])
      : null
    return { bankByMonth, ledger }
  } finally {
    conn.close()
  }
}

/**
 * The property ledger and the arrivals of each sale, as the ingest stored them
 * (scripts/property-ledger.mjs). Null when the database predates the tables.
 */
export function getPropertyLedger(): { entries: PropertyEntry[]; arrivals: PropertyArrival[] } | null {
  const conn = db()
  try {
    const has = (name: string) => Boolean(conn.prepare("select 1 from sqlite_master where type = 'table' and name = ?").get(name))
    if (!has('property_ledger') || !has('property_arrivals')) return null
    const entries = (
      conn
        .prepare(
          `select id, label, acquired, acquisition_cost_krw as acquisitionCostKrw, improvements_krw as improvementsKrw,
             loan_at_purchase_krw as loanAtPurchaseKrw, sold, proceeds_krw as proceedsKrw, sale_costs_krw as saleCostsKrw,
             tax_paid_krw as taxPaidKrw, tax_paid_from_proceeds as taxPaidFromProceeds, loan_repaid_at_sale_krw as loanRepaidAtSaleKrw
           from property_ledger order by acquired, id`
        )
        .all() as (Omit<PropertyEntry, 'taxPaidFromProceeds'> & { taxPaidFromProceeds: number })[]
    ).map((row) => ({ ...row, taxPaidFromProceeds: row.taxPaidFromProceeds === 1 }))
    const arrivals = conn.prepare('select property_id as propertyId, date, amount_krw as amountKrw from property_arrivals order by date').all() as PropertyArrival[]
    return { entries, arrivals }
  } finally {
    conn.close()
  }
}

/** Today in the ingest's time zone, the same calendar the snapshot dates use (scripts/portfolio-snapshot.mjs). */
export function portfolioToday(at: Date = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: process.env.STOCK_TIME_ZONE || 'America/Los_Angeles',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(at)
}

/** Year and month (1-12) of `at` in the ingest's time zone. */
export function portfolioYearMonth(at: Date = new Date()) {
  const [year, month] = new Intl.DateTimeFormat('en-CA', {
    timeZone: process.env.STOCK_TIME_ZONE || 'America/Los_Angeles',
    year: 'numeric',
    month: '2-digit',
  })
    .format(at)
    .split('-')
    .map(Number)
  return { year, month }
}

/**
 * Snapshot dates within the last `days`, oldest first: the dates the total-assets chart plots.
 * Without `daily: true` only the last date of each month is returned.
 */
export function getSnapshotDates(days = 3650, options: { daily?: boolean } = {}): string[] {
  const conn = db()
  try {
    const table = conn.prepare("select 1 from sqlite_master where type = 'table' and name = 'portfolio_snapshots'").get()
    if (!table) return []
    const dates = (
      conn
        .prepare("select snapshot_date from portfolio_snapshots where snapshot_date >= date('now', ?) order by snapshot_date")
        .all(`-${Math.max(1, Math.floor(days))} days`) as { snapshot_date: string }[]
    ).map((row) => row.snapshot_date)
    return options.daily ? dates : lastPerMonth(dates)
  } finally {
    conn.close()
  }
}

/**
 * Total assets by class on each date, for the stacked trend: stocks (KR + US)
 * and crypto from portfolio_snapshots, cash from cash_balances, pensions from
 * the certificate and snapshot totals in pension_points, gold from its BUY rows
 * and gold_prices. Then today is appended from getNetWorth(), replacing any
 * date on or after it, so the last point is the Total assets card exactly.
 */
export function getTotalAssetsSeries(dates: string[], precomputed?: NetWorth): TotalAssetsSeries {
  // A page that already has the net worth passes it, so getOverview() runs once.
  const netWorth = precomputed ?? getNetWorth()
  const today = portfolioToday()
  const conn = db()
  try {
    const hasTable = (name: string) =>
      Boolean(conn.prepare("select 1 from sqlite_master where type = 'table' and name = ?").get(name))
    const columnsOf = (name: string) =>
      new Set((conn.prepare(`pragma table_info(${name})`).all() as { name: string }[]).map((column) => column.name))
    const past = [...new Set(dates)].filter((date) => date < today).sort()

    const snapshots = new Map(
      (hasTable('portfolio_snapshots')
        ? (conn
            .prepare('select snapshot_date as date, kr_market_value as kr, us_market_value_base as us, crypto_market_value_base as crypto from portfolio_snapshots')
            .all() as { date: string; kr: number | null; us: number | null; crypto: number | null }[])
        : []
      ).map((row) => [row.date, row])
    )
    const stocks: Record<string, number | null> = {}
    const crypto: Record<string, number | null> = {}
    for (const date of past) {
      const row = snapshots.get(date)
      stocks[date] = !row || (row.kr == null && row.us == null) ? null : Number(row.kr ?? 0) + Number(row.us ?? 0)
      crypto[date] = row?.crypto == null ? null : Number(row.crypto)
    }
    // Cash includes the estimates, so money parked in a 파킹통장 or a closed CMA
    // does not read as a fall in total assets, uninvested brokerage cash, which
    // today's point counts too, and the Hana USD pass-through balance. Today's point is the card's own
    // figure, which leaves them out; every estimate is zero by then.
    const cash = Object.fromEntries(
      depositsSeries(past, [...cashBalanceRows(conn), ...cashEstimateRows(conn), ...brokerageCashRows(conn), ...hanaUsdRows(conn)], usdKrwRateAt(conn)).series.map((point) => [point.date, point.krw])
    )
    const pensionPoints = hasTable('pension_points')
      ? (conn
          .prepare(`select account, date, value_krw as valueKrw from pension_points where 1 = 1${selfOnlyAnd(conn, 'pension_points')} order by date, id`)
          .all() as { account: string; date: string; valueKrw: number }[])
      : []
    // Preserve account identities and self-owner scope while replaying both sides.
    // Older synthetic/legacy tables may not have fees or account metadata.
    const goldColumns = hasTable('transactions_all') ? columnsOf('transactions_all') : new Set<string>()
    const goldTrades: HistoricalGoldTrade[] = goldColumns.has('asset_class')
      ? (conn.prepare(`select substr(date, 1, 10) as date, type, quantity, amount_krw, settlement_krw,
            ${goldColumns.has('fee') ? 'fee' : '0'} as fee, ${goldColumns.has('tax') ? 'tax' : '0'} as tax,
            ${goldColumns.has('brokerage') ? 'brokerage' : "''"} as institution,
            ${goldColumns.has('account') ? 'account' : "''"} as account
          from transactions_all where asset_class = 'gold' and type in ('BUY', 'SELL')${selfOnlyAnd(conn, 'transactions_all')}
          order by date, id`).all() as { date: string | null; type: 'BUY' | 'SELL'; quantity: number | null;
            amount_krw: number | null; settlement_krw: number | null; fee: number | null; tax: number | null;
            institution: string | null; account: string | null }[]).map(row => ({
              date: row.date ?? '', type: row.type, accountId: JSON.stringify([row.institution ?? '', row.account ?? '']),
              grams: row.quantity == null ? null : Math.abs(Number(row.quantity)),
              costKrw: row.amount_krw == null && row.settlement_krw == null ? null : Math.abs(Number(row.amount_krw ?? row.settlement_krw)),
              feeKrw: Math.abs(Number(row.fee ?? 0)) + Math.abs(Number(row.tax ?? 0)),
            }))
      : []
    const goldPrices = hasTable('gold_prices') ? (conn.prepare('select date, price from gold_prices order by date').all() as { date: string; price: number }[]) : []

    const history = totalAssetsSeries({ dates: past, stocks, crypto, cash, pensionPoints, gold: { trades: goldTrades, prices: goldPrices } })
    // Today, from the card's own figures. A class that is zero today and never
    // had data stays null, so it does not "start" on the last point.
    const latest = { date: today, total: netWorth.totalKrw } as TotalAssetsSeries['points'][number]
    for (const key of ASSET_CLASSES) {
      const value = netWorth.byClass[key]
      latest[key] = value !== 0 || history.startsOn[key] ? value : null
    }
    const startsOn = { ...history.startsOn }
    for (const key of ASSET_CLASSES) if (!startsOn[key] && latest[key] != null) startsOn[key] = today
    return { points: [...history.points, latest], startsOn }
  } finally {
    conn.close()
  }
}

export function getNetWorth(precomputed?: ReturnType<typeof getOverview>): NetWorth {
  // Retain the call signature while scoping current assets independently of the
  // investment-only overview (which has different ownership/inclusion rules).
  void precomputed
  const summary = getFinanceOverview()
  const dated = summary.included.filter(row => row.assetClass !== 'cash' && row.asOf && ['snapshot', 'cost'].includes(row.method))
  const notes = [...new Map(dated.map(row => [JSON.stringify([row.assetClass, row.account, row.asOf]), { assetClass: row.assetClass, label: row.account ?? row.accountId, asOf: row.asOf! }])).values()].sort((a,b) => a.label.localeCompare(b.label) || a.asOf.localeCompare(b.asOf))
  const oldestCash = summary.included.filter(row => row.assetClass === 'cash' && row.valueKrw !== 0 && row.asOf).sort((a,b) => a.asOf!.localeCompare(b.asOf!))[0]
  if (oldestCash) notes.push({ assetClass: 'cash', label: oldestCash.account ?? oldestCash.accountId, asOf: oldestCash.asOf! })
  return {
    totalKrw: summary.totalKrw,
    byClass: summary.byClass,
    valuationDates: Object.fromEntries(['market', 'snapshot', 'cost'].map(method => [method, dateRange(summary.included.filter(row => row.assetClass !== 'cash' && row.valueKrw !== 0 && row.method === method).map(row => row.asOf))])),
    fxAsOf: summary.fxAsOf,
    asOfNotes: notes,
    cash: summary.included.filter(row => row.assetClass === 'cash' && row.nativeAmount != null && (row.currency === 'USD' || row.currency === 'KRW')).map(row => ({ institution: row.institution ?? '', account: row.account ?? row.accountId, kind: row.cashKind ?? 'cash', currency: row.currency as 'USD' | 'KRW', asOfDate: row.asOf ?? '', balance: row.nativeAmount!, derived: row.derived ?? false, krw: row.valueKrw })),
    unpricedCash: summary.omissions.filter(row => row.assetKey.startsWith('cash:')).map(row => row.accountId),
    coverage: { omittedAssetCount: summary.omissions.length, sourceCoverageConfirmed: false, liabilitiesSupported: false },
  }
}

/**
 * The net worth split by asset class and by wrapper. Stock rows are valued the
 * way the overview totals are (an unpriced row adds nothing) and pension rows
 * the way getNetWorth counts them (at cost when unpriced), so the total is the
 * net worth's total.
 */
export function getAssetAllocation(netWorth: NetWorth = getNetWorth()): AssetAllocation {
  void netWorth
  const summary = getFinanceOverview()
  return summarizeAllocation({
    securities: summary.included.map(row => ({ wrapper: row.wrapper ?? 'taxable', market: row.market ?? '', ticker: row.ticker ?? row.assetKey, name: row.name ?? row.account ?? row.assetKey, asset_class: row.asset_class ?? (row.assetClass === 'cash' ? 'cash' : row.assetClass === 'gold' ? 'gold' : 'security'), valueKrw: row.valueKrw! })),
    cryptoKrw: 0, goldKrw: 0, cashKrw: 0, classes: getInstrumentClasses(),
  })
}

/**
 * Per-currency balance series of one account as one dollar series: on each date
 * a section changes, the sum of every section's latest balance. USD counts as it
 * stands and KRW at `krwPerUsd(date)`; a date whose won cannot be converted is
 * left out, and so is any other currency (cash_balances holds KRW and USD only).
 *
 * A date's `peakKrw` is the sum of each section's intraday peak where that
 * section printed one on the date (its latest balance otherwise). The sections'
 * peaks need not have happened at the same moment, so this is an upper bound on
 * the account's true intraday high; the statements print each currency's rows
 * separately with no shared clock that would let them be aligned exactly.
 */
function sumInUsd(byCurrency: Map<string, BalancePoint[]>, krwPerUsd: (date: string) => number | null): BalancePoint[] {
  const changes = [...byCurrency].flatMap(([currency, points]) => points.map((point) => ({ currency, ...point })))
  changes.sort((a, b) => a.date.localeCompare(b.date))
  const latest = new Map<string, number>()
  let peaks = new Map<string, number>()
  const out: BalancePoint[] = []
  for (let i = 0; i < changes.length; i += 1) {
    const change = changes[i]
    latest.set(change.currency, change.valueKrw)
    if (change.peakKrw != null) peaks.set(change.currency, Math.max(peaks.get(change.currency) ?? -Infinity, change.peakKrw))
    if (changes[i + 1]?.date === change.date) continue
    const date = change.date
    const inUsd = (values: Map<string, number>) => {
      let usd = 0
      let convertible = true
      for (const [currency, value] of values) {
        if (currency === 'USD') usd += value
        else if (currency === 'KRW') {
          const krw = krwPerUsd(date)
          if (krw) usd += value / krw
          else convertible = convertible && value === 0
        }
      }
      return convertible ? usd : null
    }
    const usd = inUsd(latest)
    if (usd != null) {
      const peak = peaks.size ? inUsd(new Map([...latest].map(([currency, value]) => [currency, Math.max(value, peaks.get(currency) ?? value)]))) : null
      out.push(peak != null && peak > usd ? { date, valueKrw: usd, peakKrw: peak } : { date, valueKrw: usd })
    }
    peaks = new Map()
  }
  return out
}

/**
 * A closed account's balance history: the points up to `retiredOn`, then zero
 * from the next day through the end of that year, so the closing year is read
 * as complete and nothing is carried past the closure.
 */
function closedOn(points: BalancePoint[], retiredOn: string): BalancePoint[] {
  const next = new Date(Date.parse(`${retiredOn}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10)
  const yearEnd = `${retiredOn.slice(0, 4)}-12-31`
  return [...points.filter((point) => point.date <= retiredOn), { date: next, valueKrw: 0 }, { date: next > yearEnd ? next : yearEnd, valueKrw: 0 }]
}

/**
 * Each foreign account's maximum value in `year`, for FBAR and Form 8938. Foreign
 * is everything not held at a US institution:
 *
 * - cash outside the US banks (isUsCashInstitution), from daily balances
 *   carried forward; a USD account's maximum is read in dollars. A bankAccounts
 *   entry with `retiredOn` ends its account's series on that date. A series
 *   with derived rows (a closed term deposit's principal) is `derived`, never
 *   `daily`: no bank printed it;
 * - stock accounts outside the US brokerages (isUsBrokerage), KR and US market
 *   alike, so a Korean broker's US stocks count: month-end values of the lots
 *   held times the historical price, converted at that date's USD/KRW rate when
 *   the quote is in dollars (the reconstruction the month-end backfill uses),
 *   at cost where no price reaches a position, plus the uninvested cash the
 *   statements print (brokerage_cash) carried forward to each month-end, but
 *   never past or between the statement periods (brokerage_cash_coverage);
 *   `cashIncluded` says whether any reached the year. A brokerageAccounts
 *   entry with `retiredOn` ends its account's series on that date;
 * - crypto exchange accounts outside the US firms, valued the same way from
 *   their lots, as reference rows kept out of the aggregate;
 * - pension accounts, from their certificate and snapshot totals;
 * - the gold account, grams held times the latest KRX price, at cost before
 *   the first stored price (partial when any of the year is at cost).
 *
 * USD figures use the Treasury year-end rate in data/treasury-reporting-rates.json.
 * An account with nothing in or before the year, or a zero maximum, is left out.
 * A USD account no rate of any kind can convert stays in, with a null won figure.
 * Rows are identified by `institution|account`; for pensions and gold the
 * institution is the account name before its parenthesis. This can differ from
 * the institution `/net-worth/pension` shows, which comes from the account map entry.
 */
export function getForeignAccountMaxima(year: number): ForeignAccountMaxima {
  const rate = treasuryRateFor(year, treasuryRates.rates)
  const today = portfolioToday()
  const start = `${year}-01-01`
  const end = `${year}-12-31`
  const conn = db()
  try {
    const hasTable = (name: string) =>
      Boolean(conn.prepare("select 1 from sqlite_master where type = 'table' and name = ?").get(name))
    const columnsOf = (name: string) =>
      new Set((conn.prepare(`pragma table_info(${name})`).all() as { name: string }[]).map((column) => column.name))
    const accounts: ForeignAccountInput[] = []
    const institutionOf = (account: string) => account.split('(')[0].trim() || account
    const add = (
      institution: string,
      account: string,
      kind: ForeignAccountInput['kind'],
      found: { maxKrw: number | null; date: string; coverage: ForeignAccountInput['coverage'] } | null,
      extra: Partial<ForeignAccountInput> = {}
    ) => {
      if (!found) return
      const positive = found.maxKrw != null ? found.maxKrw > 0 : (extra.maxUsdNative ?? 0) > 0
      if (positive) accounts.push({ institution, account, kind, maxKrw: found.maxKrw, maxDate: found.date, coverage: found.coverage, ...extra })
    }

    // Cash: one series per (institution, account), in the account's own currency.
    // A retired account (the map's `retiredOn`) holds nothing after that date:
    // its series closes at zero, and a later year has no row for it. A
    // multi-currency account (a `"multiCurrency": true` entry, filed as one series
    // per currency) is one account: its sections are summed per date in dollars.
    let retired = new Map<string, string | null>()
    let retiredBrokerage = new Map<string, string | null>()
    let bankEntries: BankAccountEntry[] = []
    try {
      const accountMap = loadAccountMap(config.stockAccountMapPath)
      bankEntries = accountMap.bankAccounts
      retired = retiredBankAccounts(accountMap.bankAccounts)
      retiredBrokerage = retiredBrokerageAccounts(accountMap.brokerageAccounts)
    } catch {
      // An unreadable map is the ingest's failure to report; here no account is retired.
    }
    const rateAt = usdKrwRateAt(conn)
    const cashByAccount = new Map<string, { institution: string; account: string; derived: boolean; byCurrency: Map<string, BalancePoint[]> }>()
    if (hasTable('cash_balances')) {
      const cashColumns = columnsOf('cash_balances')
      const derivedColumn = cashColumns.has('derived') ? 'derived' : '0 as derived'
      // day_max_balance: the day's highest printed balance, where the statement prints one per row.
      const dayMaxColumn = cashColumns.has('day_max_balance') ? 'day_max_balance' : 'null as day_max_balance'
      // FBAR is per filer: a child's account is the child's, never in these rows.
      const rows = conn
        .prepare(
          `select institution, account, currency, as_of_date as date, balance, ${dayMaxColumn}, ${derivedColumn} from cash_balances
            where 1 = 1${selfOnlyAnd(conn, 'cash_balances')} order by as_of_date, id`
        )
        .all() as { institution: string; account: string; currency: string; date: string; balance: number; day_max_balance: number | null; derived: number }[]
      for (const row of rows) {
        if (isUsCashInstitution(row.institution)) continue
        const account = bankAccountGroup(bankEntries, row.institution, row.account)
        const key = `${row.institution}|${account}`
        const entry = cashByAccount.get(key) ?? { institution: row.institution, account, derived: false, byCurrency: new Map<string, BalancePoint[]>() }
        const points = entry.byCurrency.get(row.currency) ?? []
        points.push({ date: row.date, valueKrw: Number(row.balance), peakKrw: row.day_max_balance == null ? null : Number(row.day_max_balance) })
        entry.byCurrency.set(row.currency, points)
        if (row.derived) entry.derived = true
        cashByAccount.set(key, entry)
      }
    }
    for (const [key, { institution, account, derived, byCurrency }] of cashByAccount) {
      // One currency: the series as filed. Several: their sum in dollars, so the
      // account is read like any USD account below.
      const [currency, history] =
        byCurrency.size === 1 ? [...byCurrency][0] : ['USD', sumInUsd(byCurrency, (date) => rate?.krwPerUsd ?? rateAt(date))]
      const retiredOn = retired.get(key) ?? null
      if (retiredOn && retiredOn < start) continue
      const points = retiredOn ? closedOn(history, retiredOn) : history
      const reached = maxBalance(points, year)
      if (!reached) continue
      // Carried forward day by day, but not printed by any bank: understated.
      const found = derived && reached.coverage === 'daily' ? { ...reached, coverage: 'derived' as const } : reached
      if (currency === 'USD') {
        // Dollars in, dollars out. Without a Treasury rate the won figure falls
        // back to the market rate on the date of the maximum, and with neither
        // it is null: the row stays, the page says why it has no won figure.
        const krwPerUsd = rate?.krwPerUsd ?? rateAt(found.date)
        add(institution, account, 'cash', { ...found, maxKrw: krwPerUsd == null ? null : found.maxKrw * krwPerUsd }, { maxUsdNative: found.maxKrw })
      } else if (currency === 'KRW') {
        add(institution, account, 'cash', found)
      }
    }

    // Brokerage and crypto exchange accounts outside the US firms: month-end
    // values, with the prior year-end as 1 January. Securities are the lots held
    // times the historical price (the month-end backfill's reconstruction); a
    // brokerage account adds its uninvested cash where the statements print it.
    const monthEnds = [`${year - 1}-12-31`]
    for (let month = 1; month <= 12; month += 1) monthEnds.push(new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10))
    const dates = monthEnds.filter((d) => d <= today)
    const identities = new Map<string, { institution: string; account: string; kind: 'brokerage' | 'crypto' }>()
    const identify = <T extends { brokerage: string | null; account: string }>(lots: T[], kind: 'brokerage' | 'crypto') =>
      lots
        .filter((lot) => !isUsBrokerage(lot.brokerage, lot.account))
        .map((lot) => {
          const institution = lot.brokerage?.trim() || institutionOf(lot.account)
          // Keyed by kind too: an account holding both stocks and crypto gets a
          // brokerage row and a crypto row, not one row that flips between them.
          const id = `${kind}|${institution}|${lot.account}`
          identities.set(id, { institution, account: lot.account, kind })
          // The valuer groups by account, so each lot's account becomes its identity.
          return { ...lot, account: id }
        })
    type OpenLot = { market: string; brokerage: string | null; account: string; ticker: string; acquired_date: string; open_quantity: number; cost_basis_krw: number }
    type RealizedLot = {
      market: string
      brokerage: string | null
      account: string
      ticker: string
      acquired_date: string | null
      sold_date: string | null
      quantity_sold: number | null
      cost_basis_krw: number | null
    }
    const lotsTable = hasTable('tax_lots_all') ? 'tax_lots_all' : hasTable('tax_lots') ? 'tax_lots' : null
    const realizedTable = hasTable('realized_lots_all') ? 'realized_lots_all' : hasTable('realized_lots') ? 'realized_lots' : null
    const stockOnly = (table: string) => (columnsOf(table).has('asset_class') ? ` and ${STOCK_ROW_SQL}` : '')
    const brokerageOf = (table: string) => (columnsOf(table).has('brokerage') ? 'brokerage' : 'null as brokerage')
    // Crypto lots carry no wrapper that matters; every exchange account counts.
    const lotFilter = { brokerage: (table: string) => `market in ('KR', 'US')${stockOnly(table)}`, crypto: () => "market = 'CRYPTO'" }
    const openLots: OpenLot[] = []
    const realizedLots: RealizedLot[] = []
    for (const kind of ['brokerage', 'crypto'] as const) {
      if (lotsTable) {
        openLots.push(
          ...identify(
            conn
              .prepare(
                `select market, ${brokerageOf(lotsTable)}, account, ticker, acquired_date, open_quantity, cost_basis_krw
                   from ${lotsTable} where ${lotFilter[kind](lotsTable)}`
              )
              .all() as OpenLot[],
            kind
          )
        )
      }
      if (lotsTable && realizedTable) {
        realizedLots.push(
          ...identify(
            conn
              .prepare(
                `select market, ${brokerageOf(realizedTable)}, account, ticker, acquired_date, sold_date, quantity_sold, cost_basis_krw
                   from ${realizedTable} where ${lotFilter[kind](realizedTable)}`
              )
              .all() as RealizedLot[],
            kind
          )
        )
      }
    }
    const historicalPrices =
      lotsTable && hasTable('historical_prices')
        ? (conn
            .prepare(
              `select market, ticker, ${columnsOf('historical_prices').has('currency') ? 'currency' : "case when market = 'KR' then 'KRW' end as currency"}, price_date, close
                 from historical_prices order by market, ticker, price_date`
            )
            .all() as { market: string; ticker: string; currency: string | null; price_date: string; close: number }[])
        : []
    const historicalFxRates = hasTable('historical_fx_rates')
      ? (conn.prepare('select price_date, rate from historical_fx_rates order by price_date').all() as { price_date: string; rate: number }[])
      : []
    const valuer = createLotValuer({ openLots, realizedLots, historicalPrices, historicalFxRates })
    const firstLot = new Map<string, string>()
    for (const lot of [...openLots, ...realizedLots]) {
      const date = String(lot.acquired_date ?? '').slice(0, 10)
      if (date && (!firstLot.has(lot.account) || date < firstLot.get(lot.account)!)) firstLot.set(lot.account, date)
    }
    const securities = new Map<string, Map<string, number>>()
    for (const date of dates) {
      const totals = new Map<string, number>()
      // A position no price reaches counts at cost rather than at nothing.
      for (const position of valuer.valuedPositionsAt(date)) totals.set(position.account, (totals.get(position.account) ?? 0) + (position.marketValue ?? position.cost))
      for (const [id, first] of firstLot) {
        if (first > date) continue
        const byDate = securities.get(id) ?? new Map<string, number>()
        byDate.set(date, totals.get(id) ?? 0)
        securities.set(id, byDate)
      }
    }

    // Uninvested cash: each pool's printed balance, carried forward, but only
    // inside the periods the account's statements cover. Stock wrappers only,
    // like the lots: a pension's cash is in its certificate totals.
    const cashPools = new Map<string, Map<string, { currency: string; points: { date: string; balance: number }[] }>>()
    if (hasTable('brokerage_cash')) {
      const filter = columnsOf('brokerage_cash').has('asset_class') ? ` where ${STOCK_ROW_SQL}` : ''
      const rows = conn
        .prepare(`select institution, account, pool, currency, as_of_date as date, balance from brokerage_cash${filter} order by as_of_date, id`)
        .all() as { institution: string; account: string; pool: string; currency: string; date: string; balance: number }[]
      for (const row of rows) {
        if (isUsBrokerage(row.institution, row.account)) continue
        const id = `brokerage|${row.institution}|${row.account}`
        if (!identities.has(id)) identities.set(id, { institution: row.institution, account: row.account, kind: 'brokerage' })
        const pools = cashPools.get(id) ?? new Map()
        const pool = pools.get(row.pool) ?? { currency: row.currency, points: [] }
        const last = pool.points.at(-1)
        // A repeated date keeps its last row.
        if (last?.date === row.date) last.balance = Number(row.balance)
        else pool.points.push({ date: row.date, balance: Number(row.balance) })
        pools.set(row.pool, pool)
        cashPools.set(id, pools)
      }
    }
    // Each account's statement periods, merged where they meet or overlap. An
    // older database without the table falls back to the account's first and
    // last cash row.
    const periods = new Map<string, { start: string; end: string }[]>()
    if (hasTable('brokerage_cash_coverage')) {
      const rows = conn
        .prepare('select institution, account, period_start as start, period_end as end from brokerage_cash_coverage order by period_start, id')
        .all() as { institution: string; account: string; start: string; end: string }[]
      for (const row of rows) {
        const id = `brokerage|${row.institution}|${row.account}`
        if (cashPools.has(id)) periods.set(id, [...(periods.get(id) ?? []), { start: row.start, end: row.end }])
      }
    }
    for (const [id, pools] of cashPools) {
      if (periods.has(id)) continue
      const all = [...pools.values()].flatMap((pool) => pool.points.map((p) => p.date)).sort()
      periods.set(id, [{ start: all[0], end: all.at(-1)! }])
    }
    const dayAfter = (date: string) => new Date(Date.parse(`${date}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10)
    for (const [id, list] of periods) {
      const merged: { start: string; end: string }[] = []
      for (const period of [...list].sort((a, b) => a.start.localeCompare(b.start))) {
        const last = merged.at(-1)
        if (last && period.start <= dayAfter(last.end)) last.end = period.end > last.end ? period.end : last.end
        else merged.push({ ...period })
      }
      periods.set(id, merged)
    }
    const periodOn = (id: string, date: string) => (periods.get(id) ?? []).find((p) => p.start <= date && date <= p.end)
    const cashAt = (id: string, date: string): number | null => {
      const period = periodOn(id, date)
      if (!period) return null
      let total: number | null = null
      for (const { currency, points } of cashPools.get(id)?.values() ?? []) {
        // Only this period's lines: a balance from before a gap does not reach across it.
        const point = points.filter((p) => p.date >= period.start && p.date <= date).at(-1)
        if (!point) continue
        // A pool's currency, not its name, decides conversion: Toss's dollar
        // section is printed in won and is added as it stands.
        const krwPer = currency === 'KRW' ? 1 : currency === 'USD' ? valuer.fxRate(date) : null
        // A pool no rate converts adds nothing; the row is understated already.
        if (krwPer == null) continue
        total = (total ?? 0) + point.balance * krwPer
      }
      return total
    }
    // The cash history covers the year only when one unbroken statement period
    // runs from 1 January to 31 December and a cash line inside it falls on or
    // before 1 January. A first line in March leaves the months before it with
    // no cash, so that year is partial.
    const cashCovers = (id: string, until: string) => {
      const period = (periods.get(id) ?? []).find((p) => p.start <= start && p.end >= until)
      if (!period) return false
      return [...(cashPools.get(id)?.values() ?? [])].some((pool) => pool.points.some((p) => p.date >= period.start && p.date <= start))
    }

    for (const [id, { institution, account, kind }] of identities) {
      // A closed account (the map's brokerageAccounts `retiredOn`) holds nothing
      // after that date, whatever balance its last statement line left: its
      // series closes at zero, and a later year has no row for it.
      const retiredOn = kind === 'brokerage' ? (retiredBrokerage.get(account) ?? null) : null
      if (retiredOn && retiredOn < start) continue
      const points: BalancePoint[] = []
      let cashIncluded = false
      for (const date of dates) {
        const held = securities.get(id)?.get(date)
        const cash = kind === 'brokerage' ? cashAt(id, date) : null
        if (held == null && cash == null) continue
        if (cash != null) cashIncluded = true
        points.push({ date, valueKrw: (held ?? 0) + (cash ?? 0) })
      }
      // An account with no lots needs cash inside the year, not only a balance
      // carried in from the year before.
      if (!securities.has(id) && !points.some((point) => point.date >= start)) continue
      const closesInYear = retiredOn != null && retiredOn <= end
      const found = maxBalance(retiredOn ? closedOn(points, retiredOn) : points, year, 'month_end')
      // The year it closed needs cash only up to the closing date.
      const covered = cashCovers(id, closesInYear ? retiredOn : end)
      add(institution, account, kind, found && cashIncluded && !covered ? { ...found, coverage: 'partial' } : found, { cashIncluded })
    }

    // Pensions: certificate and snapshot totals, the filer's own accounts only.
    if (hasTable('pension_points')) {
      const rows = conn
        .prepare(`select account, date, value_krw as valueKrw from pension_points where 1 = 1${selfOnlyAnd(conn, 'pension_points')} order by date, id`)
        .all() as {
        account: string
        date: string
        valueKrw: number
      }[]
      const byAccount = new Map<string, BalancePoint[]>()
      for (const row of rows) byAccount.set(row.account, [...(byAccount.get(row.account) ?? []), { date: row.date, valueKrw: Number(row.valueKrw) }])
      for (const [account, points] of byAccount) add(institutionOf(account), account, 'pension', maxBalance(points, year, 'year_end'))
    }

    // Gold: the value changes only on a purchase or a price date, so a point on
    // each of those (and today, the holding still standing) is the daily series.
    if (hasTable('transactions_all') && columnsOf('transactions_all').has('asset_class')) {
      const buys = (
        conn
          .prepare(
            `select account, substr(date, 1, 10) as date, abs(coalesce(quantity, 0)) as grams, abs(coalesce(amount_krw, settlement_krw, 0)) as costKrw
               from transactions_all where asset_class = 'gold' and type = 'BUY' order by date, id`
          )
          .all() as { account: string; date: string; grams: number; costKrw: number }[]
      ).filter((buy) => buy.grams > 0)
      const prices = hasTable('gold_prices') ? (conn.prepare('select date, price from gold_prices order by date').all() as { date: string; price: number }[]) : []
      const byAccount = new Map<string, typeof buys>()
      for (const buy of buys) byAccount.set(buy.account, [...(byAccount.get(buy.account) ?? []), buy])
      for (const [account, list] of byAccount) {
        const valueOn = (date: string) => {
          const held = list.filter((buy) => buy.date <= date)
          const price = prices.filter((row) => row.date <= date).at(-1)
          return {
            valueKrw: price ? held.reduce((sum, buy) => sum + buy.grams, 0) * price.price : held.reduce((sum, buy) => sum + buy.costKrw, 0),
            atCost: held.length > 0 && !price,
          }
        }
        const dates = [...new Set([...list.map((buy) => buy.date), ...prices.map((row) => row.date).filter((d) => d >= list[0].date), today])].sort()
        const found = maxBalance(
          dates.map((date) => ({ date, valueKrw: valueOn(date).valueKrw })),
          year
        )
        if (!found) continue
        // Prices only accrue, so the year is at cost somewhere exactly when its first held day is.
        const firstHeld = list[0].date > start ? list[0].date : start
        const atCost = firstHeld <= end && valueOn(firstHeld).atCost
        add(institutionOf(account), account, 'gold', atCost ? { ...found, coverage: 'partial' } : found)
      }
    }

    return foreignAccountMaxima(year, rate, accounts)
  } finally {
    conn.close()
  }
}

export type PensionHolding = {
  name: string
  kind: 'ETF' | 'FUND' | 'CASH'
  valueKrw: number
  costKrw: number
  valuationSource: string | null
  /** The holding row's as-of date: the snapshot date for a snapshot-valued row. */
  asOf: string | null
}

export type PensionAccount = {
  account: string
  wrapper: string
  /** 'self', or the owner token of a child's account (`child:<name>`). */
  owner: string
  /** The account map's display label for a non-self owner, such as 자녀(…). Null for 'self'. */
  ownerLabel: string | null
  valueKrw: number
  costKrw: number
  returnPct: number | null
  /** The newest as-of date among the account's holdings: the snapshot it was read from. */
  snapshotDate: string | null
  holdings: PensionHolding[]
  contributionsByYear: PensionContributionYear[]
}

/**
 * One entry per pension account (IRP and pension savings), from holdings_all and
 * pension_flows. Cost is the holdings' cost basis, as the snapshot reports it.
 * A year's employer contribution is null unless the account's evidence names an
 * employer contribution in some year: unknown, not zero.
 */
export function getPensionAccounts(): PensionAccount[] {
  const conn = db()
  try {
    const hasTable = (name: string) =>
      Boolean(conn.prepare("select 1 from sqlite_master where type = 'table' and name = ?").get(name))
    const hasHoldings = hasTable('holdings_all')
    const hasFlows = hasTable('pension_flows')
    if (!hasHoldings && !hasFlows) return []
    const accountSources = [
      hasHoldings ? `select account, account_wrapper from holdings_all where ${PENSION_ROW_SQL}` : null,
      hasFlows ? `select account, account_wrapper from pension_flows where ${PENSION_ROW_SQL}` : null,
    ].filter(Boolean)
    const accounts = conn
      .prepare(`select account, account_wrapper as wrapper from (${accountSources.join(' union ')}) order by account_wrapper, account`)
      .all() as { account: string; wrapper: string }[]
    const owners = accountOwners(conn)
    const holdingsStmt = hasHoldings
      ? conn.prepare(
          `select ticker, name, coalesce(base_market_value, base_cost, 0) as valueKrw, coalesce(base_cost, total_cost_krw, 0) as costKrw,
                  valuation_source as valuationSource, as_of_date as asOf
             from holdings_all
            where account = ? and account_wrapper = ?
            order by id`
        )
      : null
    const flowsStmt = hasFlows
      ? conn.prepare(
          `select cast(substr(date, 1, 4) as integer) as year,
                  coalesce(sum(case when kind = 'contribution' then amount_krw end), 0) as ownKrw,
                  coalesce(sum(case when kind = 'employer_contribution' then amount_krw end), 0) as employerKrw,
                  count(case when kind = 'employer_contribution' then 1 end) as employerRows
             from pension_flows
            where account = ? and account_wrapper = ? and kind in ('contribution', 'employer_contribution')
            group by year
            order by year`
        )
      : null
    // A pension fund is `PENSION:<token>:<slug>`, cash `PENSION:<token>:cash:<slug>` (scripts/pension-ids.mjs), and an ETF its KR ticker.
    const kindOf = (ticker: string): PensionHolding['kind'] =>
      /^PENSION:[^:]+:cash:/.test(ticker) ? 'CASH' : ticker.startsWith('PENSION:') ? 'FUND' : 'ETF'
    return accounts.map(({ account, wrapper }) => {
      const holdings = ((holdingsStmt?.all(account, wrapper) ?? []) as (Omit<PensionHolding, 'kind'> & { ticker: string })[]).map(
        ({ ticker, ...row }) => ({ ...row, kind: kindOf(ticker), valueKrw: Number(row.valueKrw), costKrw: Number(row.costKrw) })
      )
      const flows = (flowsStmt?.all(account, wrapper) ?? []) as { year: number; ownKrw: number; employerKrw: number; employerRows: number }[]
      const hasEmployer = flows.some((row) => row.employerRows > 0)
      const valueKrw = holdings.reduce((sum, row) => sum + row.valueKrw, 0)
      const costKrw = holdings.reduce((sum, row) => sum + row.costKrw, 0)
      const owned = owners.get(account)
      return {
        account,
        wrapper,
        owner: owned?.owner ?? 'self',
        ownerLabel: owned?.label ?? null,
        valueKrw,
        costKrw,
        returnPct: costKrw > 0 ? ((valueKrw - costKrw) / costKrw) * 100 : null,
        snapshotDate: holdings.map((row) => row.asOf).filter((d): d is string => Boolean(d)).sort().at(-1) ?? null,
        holdings,
        contributionsByYear: flows.map((row) => ({
          year: Number(row.year),
          ownKrw: Number(row.ownKrw),
          employerKrw: hasEmployer ? Number(row.employerKrw) : null,
        })),
      }
    })
  } finally {
    conn.close()
  }
}

/** account -> its non-self owner and label, from account_owners. Empty in a database older than the table. */
function accountOwners(conn: Database.Database) {
  const found = conn.prepare("select 1 from sqlite_master where type = 'table' and name = 'account_owners'").get()
  if (!found) return new Map<string, { owner: string; label: string | null }>()
  const rows = conn.prepare('select account, owner, owner_label as label from account_owners').all() as { account: string; owner: string; label: string | null }[]
  return new Map(rows.filter((row) => row.owner && row.owner !== 'self').map((row) => [row.account, { owner: row.owner, label: row.label }]))
}

export type ChildAccount = { account: string; valueKrw: number; asOf: string | null }
export type ChildOwner = {
  owner: string
  label: string
  totalKrw: number
  accounts: ChildAccount[]
  /**
   * How the history before the first snapshot was derived, when it was: from
   * the certificate's trades valued at each day's close ('replay'), or from the
   * cumulative net contributions ('contributions'). Null when every point is a
   * stored total. `derivedFrom`/`derivedUntil` bound the derived stretch.
   */
  derivation: 'replay' | 'contributions' | 'mixed' | null
  derivedFrom: string | null
  derivedUntil: string | null
}
export type ChildAssets = {
  owners: ChildOwner[]
  /** On each date asked for, every child's total (null before any of their accounts starts), and the sum. */
  points: { date: string; byOwner: Record<string, number | null>; total: number | null }[]
}

/**
 * The children's accounts, apart from every self total: today's value from
 * holdings_all and their history from pension_points, both where owner is not
 * 'self'. `dates` are the trend's dates; today's (and any later) point is the
 * current holdings value, as the Total assets card's last point is.
 */
export function getChildAssets(dates: string[] = []): ChildAssets {
  const conn = db()
  try {
    const hasTable = (name: string) => Boolean(conn.prepare("select 1 from sqlite_master where type = 'table' and name = ?").get(name))
    const columnsOf = (table: string) => new Set((conn.prepare(`pragma table_info(${table})`).all() as { name: string }[]).map((column) => column.name))
    const hasOwner = (table: string) => columnsOf(table).has('owner')
    if (!hasTable('holdings_all') || !hasOwner('holdings_all')) return { owners: [], points: dates.map((date) => ({ date, byOwner: {}, total: null })) }
    const labels = accountOwners(conn)
    const rows = conn
      .prepare(
        `select owner, account, coalesce(sum(coalesce(base_market_value, base_cost, 0)), 0) as valueKrw, max(as_of_date) as asOf
           from holdings_all
          where ${PENSION_ROW_SQL} and not (${SELF_OWNER_SQL})
          group by owner, account
          order by owner, account`
      )
      .all() as { owner: string; account: string; valueKrw: number; asOf: string | null }[]
    const byOwner = new Map<string, ChildOwner>()
    for (const row of rows) {
      const entry = byOwner.get(row.owner) ?? {
        owner: row.owner,
        label: labels.get(row.account)?.label || row.owner,
        totalKrw: 0,
        accounts: [],
        derivation: null,
        derivedFrom: null,
        derivedUntil: null,
      }
      entry.accounts.push({ account: row.account, valueKrw: Number(row.valueKrw), asOf: row.asOf })
      entry.totalKrw += Number(row.valueKrw)
      byOwner.set(row.owner, entry)
    }
    const owners = [...byOwner.values()]
    const history =
      hasTable('pension_points') && hasOwner('pension_points')
        ? (conn
            .prepare(
              `select owner, account, date, value_krw as valueKrw, ${columnsOf('pension_points').has('derivation') ? 'derivation' : 'null as derivation'}
                 from pension_points where not (${SELF_OWNER_SQL}) order by date, id`
            )
            .all() as { owner: string; account: string; date: string; valueKrw: number; derivation: string | null }[])
        : []
    for (const owner of owners) {
      const derived = history.filter((point) => point.owner === owner.owner && point.derivation)
      if (!derived.length) continue
      const methods = new Set(derived.map((point) => point.derivation))
      owner.derivation = methods.size > 1 ? 'mixed' : (derived[0].derivation as 'replay' | 'contributions')
      owner.derivedFrom = derived[0].date
      owner.derivedUntil = derived.at(-1)!.date
    }
    const today = portfolioToday()
    const points = [...new Set(dates)].sort().map((date) => {
      const values: Record<string, number | null> = {}
      for (const owner of owners) {
        if (date >= today) {
          values[owner.owner] = owner.totalKrw
          continue
        }
        const own = history.filter((point) => point.owner === owner.owner)
        values[owner.owner] = steppedSum(own, date)
      }
      const present = Object.values(values).filter((value): value is number => value != null)
      return { date, byOwner: values, total: present.length ? present.reduce((sum, value) => sum + value, 0) : null }
    })
    return { owners, points }
  } finally {
    conn.close()
  }
}

/** Each account's latest point on or before `date`, summed; null when no account has started. */
function steppedSum(points: { account: string; date: string; valueKrw: number }[], date: string): number | null {
  const latest = new Map<string, number>()
  for (const point of points) if (point.date <= date) latest.set(point.account, Number(point.valueKrw))
  return latest.size ? [...latest.values()].reduce((sum, value) => sum + value, 0) : null
}

export function getHoldings(limit = 200, showApprovedCurrent = false): HoldingWithCostStatus[] {
  const conn = db()
  try {
    const rows = conn
      .prepare(
        `select id, market, currency, brokerage, account, ticker, name, quantity, native_cost, native_market_value,
          native_unrealized_gl, native_unrealized_gl_pct, base_cost, base_market_value, base_unrealized_gl,
          total_cost_krw, long_term_qty, short_term_qty, lot_count, source_system
         from holdings
         where ${STOCK_WRAPPER_SQL}
         order by market, currency, native_cost desc
         limit ?`
      )
      .all(limit) as (Holding & { source_system: string | null })[]
    const current = new Map(showApprovedCurrent
      ? getFinanceOverview().included
        .filter(row => row.approvedConnector && row.assetClass === 'stocks')
        .map(row => [JSON.stringify([row.institution, row.account, row.ticker]), row])
      : [])
    return rows.map(({ source_system, ...row }) => {
      const observed = current.get(JSON.stringify([row.brokerage, row.account, row.ticker]))
      if (observed?.quantity == null || observed.quantity === row.quantity) {
        return { ...row, ...costBasisStatus({ ...row, source_system }) }
      }
      // The approved observation provides a quantity and current value. The
      // existing costs and lot ledger describe the prior position quantity.
      return { ...row, quantity: observed.quantity, native_market_value: observed.nativeAmount ?? null,
        base_market_value: observed.valueKrw, native_unrealized_gl: null,
        native_unrealized_gl_pct: null, base_unrealized_gl: null, long_term_qty: null,
        short_term_qty: null, lot_count: null, cost_status: 'estimated',
        cost_note: 'The recorded cost is for the previous quantity. Gains and lot counts need matching evidence.' }
    })
  } finally {
    conn.close()
  }
}

/**
 * Whether a holding's cost can be relied on. Read from the holdings row alone:
 * no cost, no current value, or cost that tax lots do not back.
 */
export function costBasisStatus(row: {
  native_cost: number | null
  native_market_value: number | null
  lot_count: number | null
  source_system: string | null
}): Pick<HoldingWithCostStatus, 'cost_status' | 'cost_note'> {
  const cost = Number(row.native_cost ?? 0)
  const value = row.native_market_value == null ? null : Number(row.native_market_value)
  const lotCount = row.lot_count == null ? null : Number(row.lot_count)
  const sourceSystem = String(row.source_system ?? '').trim()
  if (cost <= 0) {
    return {
      cost_status: 'missing_cost',
      cost_note: 'Total Cost is missing or zero; verify this before relying on the row.',
    }
  }
  if (value == null) {
    return {
      cost_status: 'unpriced',
      cost_note: 'Cost exists, but current value/price is missing.',
    }
  }
  if (lotCount == null || lotCount === 0 || sourceSystem.includes('csv')) {
    return {
      cost_status: 'estimated',
      cost_note: 'Cost is usable for manual sync, but tax-lot coverage is incomplete or CSV-derived.',
    }
  }
  return {
    cost_status: 'ready',
    cost_note: 'Cost and current value are present.',
  }
}

function addSource(sourceMap: Map<string, Set<string>>, source: string | null | undefined, usage: string) {
  if (!source) return
  const trimmed = String(source).trim()
  if (!trimmed) return
  if (!sourceMap.has(trimmed)) sourceMap.set(trimmed, new Set())
  sourceMap.get(trimmed)!.add(usage)
}

function sourceMatchesFile(source: string, file: any) {
  return source === file.filename || source === file.name || file.filename.includes(source) || source.includes(file.filename)
}

export function positionHref(market: string, ticker: string) {
  return `/positions/${encodeURIComponent(market)}/${encodeURIComponent(ticker)}`
}

function readJson(path: string) {
  try {
    return JSON.parse(fs.readFileSync(path, 'utf8')) as any
  } catch {
    return null
  }
}

function asRefreshRun(value: any): RefreshRun | null {
  if (!value || typeof value !== 'object') return null
  if (!value.id || !value.startedAt || !Array.isArray(value.steps)) return null
  const status = ['success', 'failed', 'running'].includes(value.status) ? value.status : 'failed'
  return {
    id: String(value.id),
    startedAt: String(value.startedAt),
    finishedAt: value.finishedAt ? String(value.finishedAt) : null,
    durationMs: Number.isFinite(Number(value.durationMs)) ? Number(value.durationMs) : null,
    status,
    degradedSteps: Array.isArray(value.degradedSteps) ? value.degradedSteps.map((name: any) => String(name)) : [],
    steps: value.steps.map((step: any) => ({
      name: String(step.name ?? ''),
      command: String(step.command ?? ''),
      startedAt: String(step.startedAt ?? ''),
      finishedAt: step.finishedAt ? String(step.finishedAt) : null,
      durationMs: Number.isFinite(Number(step.durationMs)) ? Number(step.durationMs) : null,
      status: ['success', 'failed', 'running'].includes(step.status) ? step.status : 'failed',
      exitCode: Number.isFinite(Number(step.exitCode)) ? Number(step.exitCode) : null,
      signal: step.signal ? String(step.signal) : null,
      stdoutTail: step.stdoutTail ? String(step.stdoutTail) : '',
      stderrTail: step.stderrTail ? String(step.stderrTail) : '',
    })),
  }
}

function statMtimeIso(path: string) {
  try {
    return new Date(fs.statSync(path).mtimeMs).toISOString()
  } catch {
    return null
  }
}

function ageMs(observedAt: string | null) {
  if (!observedAt) return null
  const ms = Date.now() - new Date(observedAt).getTime()
  return Number.isFinite(ms) ? ms : null
}

function freshnessStatus(observedAt: string | null, thresholdMs: number): FreshnessStatus {
  const age = ageMs(observedAt)
  if (age == null) return 'missing'
  return age > thresholdMs ? 'stale' : 'fresh'
}

function snapshotFreshness({
  key,
  category,
  path,
  observedAt,
  thresholdMs,
  detail,
}: {
  key: FreshnessSnapshotKey
  category: 'price' | 'fx'
  path: string
  observedAt: string | null
  thresholdMs: number
  detail: FreshnessDetail
}): FreshnessItem {
  const age = ageMs(observedAt)
  return {
    key,
    label: key,
    category,
    status: freshnessStatus(observedAt, thresholdMs),
    observedAt,
    thresholdMs,
    ageMs: age,
    detail,
    path,
  }
}

function sourceFreshness(source: any): FreshnessItem {
  if (!fs.existsSync(source.path)) {
    return {
      key: `source:${source.name}`,
      label: source.name,
      category: 'source',
      status: 'missing',
      observedAt: null,
      thresholdMs: null,
      ageMs: null,
      detail: { code: 'SOURCE_MISSING' },
      path: source.path,
      rowCount: source.row_count,
    }
  }
  const stat = fs.statSync(source.path)
  const recordedMtime = Number(source.mtime_ms)
  const mtimeChanged = Math.abs(stat.mtimeMs - recordedMtime) > 1000
  const sizeChanged = stat.size !== Number(source.bytes)
  // Generated snapshots can be rewritten with identical content, which changes
  // mtime without changing the source data. Use the recorded content hash as
  // the authoritative signal whenever it is available; retain the metadata
  // fallback for legacy source rows that predate SHA-256 recording.
  const currentSha256 = source.sha256 && !sizeChanged
    ? createHash('sha256').update(fs.readFileSync(source.path)).digest('hex')
    : null
  const contentChanged = sizeChanged || (source.sha256 ? currentSha256 !== source.sha256 : mtimeChanged)
  const observedAt = new Date(recordedMtime).toISOString()
  return {
    key: `source:${source.name}`,
    label: source.name,
    category: 'source',
    status: contentChanged ? 'drift' : 'fresh',
    observedAt,
    thresholdMs: null,
    ageMs: ageMs(observedAt),
    detail:
      contentChanged
        ? { code: 'SOURCE_CHANGED', recordedBytes: Number(source.bytes), currentBytes: stat.size }
        : mtimeChanged
          ? { code: 'SOURCE_MTIME_ONLY' }
          : { code: 'SOURCE_MATCHES' },
    path: source.path,
    rowCount: source.row_count,
  }
}

/**
 * The category /accounts/sources shows for a file.
 * A FileCategoryCode shows its copy label; `xyz file` and `file` show raw.
 */
function fileCategory(filePath: string, relativePath: string): FileCategoryCode | `${string} file` | 'file' {
  const ext = path.extname(filePath).toLowerCase()
  if (relativePath.startsWith('.codex_sheet_payloads/')) return 'kr sheet payload'
  if (relativePath.startsWith('outputs/')) return 'generated output'
  if (relativePath.startsWith('.codex_drive_pdfs/text/')) return 'extracted text'
  if (relativePath.startsWith('.codex_drive_pdfs/')) return 'drive pdf cache'
  if (ext === '.csv') return 'us csv export'
  if (ext === '.pdf') return 'pdf evidence'
  if (ext === '.tsv') return 'tsv payload'
  if (ext === '.xlsx' || ext === '.xls') return 'workbook'
  if (ext === '.json') return 'json snapshot'
  if (ext === '.db' || ext === '.sqlite' || ext === '.sqlite3') return 'database'
  if (ext === '.png') return 'image artifact'
  if (ext === '.txt') return 'text artifact'
  if (ext === '.md') return 'documentation'
  return ext ? `${ext.slice(1)} file` : 'file'
}

function inventoryCandidate(filePath: string) {
  const ext = path.extname(filePath).toLowerCase()
  // .xls: some banks still export statements in the old Excel format.
  return new Set(['.csv', '.pdf', '.tsv', '.xlsx', '.xls', '.json', '.db', '.sqlite', '.sqlite3', '.png', '.txt', '.md']).has(ext)
}

function walkFiles(root: string, maxFiles = 2000) {
  const out: string[] = []
  function walk(dir: string) {
    if (out.length >= maxFiles) return
    let entries: fs.Dirent[]
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (out.length >= maxFiles) break
      const fullPath = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        walk(fullPath)
      } else if (entry.isFile() && inventoryCandidate(fullPath)) {
        out.push(fullPath)
      }
    }
  }
  walk(root)
  return out
}

function relativeToDataDir(dataDir: string, filePath: string) {
  const rel = path.relative(dataDir, filePath)
  return rel && !rel.startsWith('..') ? rel : filePath
}

function retentionFor(
  relativePath: string,
  status: SourceInventoryItem['status']
): Pick<SourceInventoryItem, 'retention' | 'retentionReason'> {
  if (status === 'derived') {
    return {
      retention: 'derived' as const,
      retentionReason: 'DERIVED_ARTIFACT',
    }
  }
  if (relativePath.startsWith('briefing-archive/')) {
    return {
      retention: 'active' as const,
      retentionReason: 'BRIEFING_ARCHIVE',
    }
  }
  if (relativePath.startsWith('briefing-archive.backup-')) {
    return {
      retention: 'archive' as const,
      retentionReason: 'BRIEFING_ARCHIVE_BACKUP',
    }
  }
  if (relativePath.startsWith('kr-statements-superseded/')) {
    return {
      retention: 'archive' as const,
      retentionReason: 'KR_STATEMENT_SUPERSEDED',
    }
  }
  if (relativePath.startsWith('kr-statements/_partial-overlap/')) {
    return {
      retention: 'fallback' as const,
      retentionReason: 'KR_STATEMENT_OVERLAP',
    }
  }
  if (relativePath.startsWith('kr-statements/')) {
    return {
      retention: 'active' as const,
      retentionReason: 'KR_STATEMENT',
    }
  }
  // The supplementary originals: kept like the broker statements, because the
  // deposit balances, pension holdings and pension totals are rebuilt from them.
  if (relativePath.startsWith('bank-statements/')) {
    return {
      retention: 'active' as const,
      retentionReason: 'BANK_STATEMENT',
    }
  }
  if (relativePath.startsWith('pension/evidence/')) {
    return {
      retention: 'active' as const,
      retentionReason: 'PENSION_EVIDENCE',
    }
  }
  if (relativePath.startsWith('pension/')) {
    return {
      retention: 'active' as const,
      retentionReason: 'PENSION_SNAPSHOT',
    }
  }
  if (
    relativePath === 'us-holdings/merrill-holdings-20260715.csv' ||
    relativePath === 'us-holdings/merrill-holdings-20260801.csv'
  ) {
    return {
      retention: 'fallback' as const,
      retentionReason: 'MERRILL_LOT_FALLBACK',
    }
  }
  if (
    relativePath === 'us-transactions/chase-transactions-20260715-20260805.csv' ||
    relativePath === 'us-transactions/fidelity-transactions-20260721-20260811.csv'
  ) {
    return {
      retention: 'fallback' as const,
      retentionReason: 'US_NEWER_TRANSACTIONS',
    }
  }
  if (relativePath.startsWith('us-holdings/') || relativePath.startsWith('us-transactions/')) {
    return {
      retention: 'archive' as const,
      retentionReason: 'US_EARLIER_EXPORT',
    }
  }
  if (relativePath === 'korea_stock_tax_lots_updated.xlsx') {
    return {
      retention: 'fallback' as const,
      retentionReason: 'MANUAL_LOT_WORKBOOK',
    }
  }
  if (relativePath === '.codex_extracted_korea.json') {
    return {
      retention: 'archive' as const,
      retentionReason: 'LEGACY_KR_EXTRACT',
    }
  }
  if (relativePath === 'README.md') {
    return {
      retention: 'archive' as const,
      retentionReason: 'DATA_DIR_README',
    }
  }
  return {
    retention: status === 'unused' ? 'review' as const : 'active' as const,
    retentionReason: status === 'unused' ? 'NEEDS_REVIEW' : 'TRACKED_SOURCE',
  }
}

function trackedInventoryItem(dataDir: string, source: any): SourceInventoryItem {
  const freshness = sourceFreshness(source)
  const status = freshness.status === 'fresh' || freshness.status === 'stale' ? 'used' : freshness.status
  const retention = retentionFor(relativeToDataDir(dataDir, source.path), status)
  return {
    id: `tracked:${source.name}`,
    name: source.name,
    filename: source.filename,
    relativePath: relativeToDataDir(dataDir, source.path),
    path: source.path,
    category: fileCategory(source.path, relativeToDataDir(dataDir, source.path)),
    status,
    bytes: Number(source.bytes ?? 0),
    mtimeMs: Number(source.mtime_ms ?? 0),
    rowCount: Number(source.row_count ?? 0),
    sha256: source.sha256,
    detail: freshness.detail,
    ...retention,
  }
}

function untrackedInventoryItem(dataDir: string, filePath: string): SourceInventoryItem {
  const stat = fs.statSync(filePath)
  const relativePath = relativeToDataDir(dataDir, filePath)
  const derived =
    relativePath.startsWith('.codex_drive_pdfs/') ||
    relativePath.startsWith('.codex_sheet_payloads/') ||
    relativePath.startsWith('outputs/') ||
    relativePath.includes('/briefing-archive.backup-') ||
    relativePath.includes('.bak-') ||
    relativePath.endsWith('.sample.txt')
  const retention = retentionFor(relativePath, derived ? 'derived' : 'unused')
  return {
    id: `untracked:${relativePath}`,
    name: path.basename(filePath),
    filename: path.basename(filePath),
    relativePath,
    path: filePath,
    category: fileCategory(filePath, relativePath),
    status: derived ? 'derived' : 'unused',
    bytes: stat.size,
    mtimeMs: stat.mtimeMs,
    rowCount: null,
    sha256: null,
    detail: derived
      ? 'Derived, cached, or generated artifact; not a canonical ingest source.'
      : 'Detected in STOCK_DATA_DIR but not recorded in the latest ingest source_files table.',
    ...retention,
  }
}

/**
 * The prices the figures on the pages were actually valued with: the latest
 * snapshot row's price dates, aged by when the ingest wrote it. The file entries
 * above say what was last fetched; this one says what reached the database. A
 * refresh that fetched prices and then failed at the ingest leaves the files
 * fresh and this entry stale, which is the case the file entries cannot show.
 * Absent when no snapshot row carries price dates yet.
 */
function snapshotPriceFreshness(conn: Database.Database, thresholdMs: number): FreshnessItem[] {
  const table = conn.prepare("select 1 from sqlite_master where type = 'table' and name = 'portfolio_snapshots'").get()
  if (!table) return []
  const columns = new Set((conn.prepare('pragma table_info(portfolio_snapshots)').all() as { name: string }[]).map((column) => column.name))
  if (!PRICE_DATE_COLUMNS.every((name) => columns.has(name))) return []
  const row = conn
    .prepare(`select captured_at, ${PRICE_DATE_COLUMNS.join(', ')} from portfolio_snapshots order by snapshot_date desc limit 1`)
    .get() as (Record<(typeof PRICE_DATE_COLUMNS)[number], string | null> & { captured_at: string }) | undefined
  if (!row) return []
  const markets = (
    [
      ['KR', row.kr_price_date_newest, row.kr_price_date_oldest],
      ['US', row.us_price_date_newest, row.us_price_date_oldest],
      ['CRYPTO', row.crypto_price_date_newest, row.crypto_price_date_oldest],
    ] as const
  ).flatMap(([market, newest, oldest]) => (newest ? [{ market, newest, oldest: oldest && oldest < newest ? oldest : null }] : []))
  if (markets.length === 0) return []
  return [
    snapshotFreshness({
      key: 'snapshot_prices',
      category: 'price',
      path: config.stockDbPath,
      observedAt: row.captured_at,
      thresholdMs,
      detail: { code: 'SNAPSHOT_PRICE_DATES', markets },
    }),
  ]
}

/**
 * What each input to the total is valued as of, and from where (lib/valuation-basis.ts),
 * read from the same price, FX and gold files as getOperationalHealth. Gold is described
 * only when `withGold` is set, so a portfolio without gold does not show a missing gold
 * price; cash is described when its balance range is passed.
 */
export function getValuationBasis({ cash, withGold }: { cash?: CashRange | null; withGold: boolean }): ValuationBasisItem[] {
  return buildValuationBasis({
    kr: readJson(config.stockKrPricesPath),
    us: readJson(config.stockUsPricesPath),
    crypto: readJson(config.stockCryptoPricesPath),
    ...(withGold ? { gold: readJson(config.stockGoldPricesPath) } : {}),
    fx: readJson(config.stockFxRatesPath),
    ...(cash !== undefined ? { cash } : {}),
    now: new Date(),
  })
}

/**
 * The valuation basis of total assets as /net-worth and the Overview show it: every price file,
 * the rate and the cash balance dates, with crypto and gold only when the total holds them so
 * an absent class shows no missing price.
 */
export function getTotalValuationBasis(netWorth: NetWorth, review: { cash: CashRange } | null): ValuationBasisItem[] {
  return getValuationBasis({ cash: review?.cash ?? null, withGold: netWorth.byClass.gold !== 0 }).filter(
    (item) => item.key !== 'CRYPTO' || netWorth.byClass.crypto !== 0
  )
}

/** One security's own quote and the rate, for its position page (lib/valuation-basis securityValuationBasis). */
export function getSecurityValuationBasis(market: string, ticker: string): ValuationBasisItem[] {
  const now = new Date()
  const key = market === 'KR' || market === 'US' || market === 'CRYPTO' ? market : null
  const path = key === 'KR' ? config.stockKrPricesPath : key === 'US' ? config.stockUsPricesPath : config.stockCryptoPricesPath
  const security = key ? securityValuationBasis(key, readJson(path), ticker, now) : []
  return [...security, ...(key === 'US' ? buildValuationBasis({ fx: readJson(config.stockFxRatesPath), now }) : [])]
}

export function getOperationalHealth(): OperationalHealth {
  const conn = db()
  try {
    const sourceRows = conn.prepare('select * from source_files order by name').all() as any[]
    const krPrices = readJson(config.stockKrPricesPath)
    const usPrices = readJson(config.stockUsPricesPath)
    const cryptoPrices = readJson(config.stockCryptoPricesPath)
    const fxRates = readJson(config.stockFxRatesPath)
    const fxRate = fxRates?.rates?.[0]
    // A stock price is stale after 36 hours, or after two once its market has been open for a while
    // and the half-hourly price job should have refreshed it (lib/price-staleness.ts).
    const krPriceThresholdMs = priceStaleAfterMs('KR')
    const usPriceThresholdMs = priceStaleAfterMs('US')
    const cryptoPriceThresholdMs = CRYPTO_PRICE_STALE_MS
    const fxThresholdMs = FX_RATE_STALE_MS
    const snapshots: FreshnessItem[] = [
      snapshotFreshness({
        key: 'kr_prices',
        category: 'price',
        path: config.stockKrPricesPath,
        observedAt: krPrices?.generatedAt ?? statMtimeIso(config.stockKrPricesPath),
        thresholdMs: krPriceThresholdMs,
        detail: {
          code: 'PRICE_SNAPSHOT',
          count: krPrices?.prices?.length ?? 0,
          marketDate: krPrices?.prices?.[0]?.asOfDate ?? null,
          source: sourceText(krPrices?.source),
          ...quoteWindow(krPrices?.prices),
        },
      }),
      snapshotFreshness({
        key: 'us_prices',
        category: 'price',
        path: config.stockUsPricesPath,
        observedAt: usPrices?.generatedAt ?? statMtimeIso(config.stockUsPricesPath),
        thresholdMs: usPriceThresholdMs,
        detail: {
          code: 'PRICE_SNAPSHOT',
          count: usPrices?.prices?.length ?? 0,
          marketDate: usPrices?.prices?.[0]?.asOfDate ?? null,
          source: sourceText(usPrices?.source),
          ...quoteWindow(usPrices?.prices),
        },
      }),
      snapshotFreshness({
        key: 'crypto_prices',
        category: 'price',
        path: config.stockCryptoPricesPath,
        observedAt: cryptoPrices?.generatedAt ?? statMtimeIso(config.stockCryptoPricesPath),
        thresholdMs: cryptoPriceThresholdMs,
        detail: {
          code: 'CRYPTO_SNAPSHOT',
          count: cryptoPrices?.prices?.length ?? 0,
          quotes: cryptoPrices?.prices?.map((price: any) => `${price.venue} ${price.symbol}`) ?? [],
          source: sourceText(cryptoPrices?.source),
          ...quoteWindow(cryptoPrices?.prices),
        },
      }),
      snapshotFreshness({
        key: 'fx_rates',
        category: 'fx',
        path: config.stockFxRatesPath,
        observedAt: fxRate?.asOfDate ? `${fxRate.asOfDate}T00:00:00.000Z` : statMtimeIso(config.stockFxRatesPath),
        thresholdMs: fxThresholdMs,
        detail: fxRate
          ? { code: 'FX_RATE', rate: fxRate.rate, source: fxRate.source }
          : { code: 'FX_RATE_MISSING' },
      }),
      ...snapshotPriceFreshness(conn, Math.min(krPriceThresholdMs, usPriceThresholdMs)),
    ]
    const sourceDrift = sourceRows.map(sourceFreshness)
    const items = [...snapshots, ...sourceDrift]
    const summary = {
      fresh: items.filter((item) => item.status === 'fresh').length,
      stale: items.filter((item) => item.status === 'stale').length,
      drift: items.filter((item) => item.status === 'drift').length,
      missing: items.filter((item) => item.status === 'missing').length,
    }
    return {
      generatedAt: new Date().toISOString(),
      items,
      snapshots,
      sourceDrift,
      staleItems: items.filter((item) => item.status !== 'fresh'),
      summary,
    }
  } finally {
    conn.close()
  }
}

function reviewPositionSelect() {
  return `select
    market,
    currency,
    ticker,
    name,
    count(distinct account) as account_count,
    coalesce(sum(quantity), 0) as quantity,
    coalesce(sum(native_cost), 0) as native_cost,
    sum(native_market_value) as native_market_value,
    sum(native_unrealized_gl) as native_unrealized_gl,
    case
      when coalesce(sum(native_cost), 0) = 0 or sum(native_unrealized_gl) is null then null
      else sum(native_unrealized_gl) / sum(native_cost) * 100
    end as native_unrealized_gl_pct,
    coalesce(sum(coalesce(base_cost, total_cost_krw)), 0) as base_cost,
    sum(base_market_value) as base_market_value,
    sum(base_unrealized_gl) as base_unrealized_gl,
    case
      when coalesce(sum(coalesce(base_cost, total_cost_krw)), 0) = 0 or sum(base_unrealized_gl) is null then null
      else sum(base_unrealized_gl) / sum(coalesce(base_cost, total_cost_krw)) * 100
    end as base_unrealized_gl_pct,
    coalesce(sum(long_term_qty), 0) as long_term_qty,
    coalesce(sum(short_term_qty), 0) as short_term_qty,
    case
      when coalesce(sum(long_term_qty), 0) + coalesce(sum(short_term_qty), 0) = 0 then null
      else coalesce(sum(short_term_qty), 0) / (coalesce(sum(long_term_qty), 0) + coalesce(sum(short_term_qty), 0)) * 100
    end as short_term_ratio,
    coalesce(sum(lot_count), 0) as lot_count
   from holdings
   where ${STOCK_WRAPPER_SQL}
   group by market, currency, ticker, name`
}

export function getPortfolioReview(): PortfolioReview {
  const conn = db()
  try {
    const totals = conn
      .prepare(
        `select
          count(*) as position_count,
          count(distinct market) as market_count,
          count(distinct account) as account_count,
          coalesce(sum(coalesce(base_cost, total_cost_krw)), 0) as base_cost,
          coalesce(sum(base_market_value), 0) as base_market_value,
          coalesce(sum(base_unrealized_gl), 0) as base_unrealized_gl,
          sum(case when coalesce(base_unrealized_gl, 0) > 0 then 1 else 0 end) as positive_positions,
          sum(case when coalesce(base_unrealized_gl, 0) < 0 then 1 else 0 end) as negative_positions
         from holdings where ${STOCK_WRAPPER_SQL}`
      )
      .get() as PortfolioReview['totals']

    const byMarket = conn
      .prepare(
        `select market,
          count(*) as position_count,
          coalesce(sum(coalesce(base_cost, total_cost_krw)), 0) as base_cost,
          coalesce(sum(base_market_value), 0) as base_market_value,
          coalesce(sum(base_unrealized_gl), 0) as base_unrealized_gl
         from holdings
         where ${STOCK_WRAPPER_SQL}
         group by market
         order by base_market_value desc, base_cost desc`
      )
      .all() as PortfolioReview['byMarket']

    const baseSelect = reviewPositionSelect()
    const largestPositions = conn
      .prepare(`select * from (${baseSelect}) order by coalesce(base_market_value, base_cost) desc limit 10`)
      .all() as ReviewPosition[]
    const topGainers = conn
      .prepare(`select * from (${baseSelect}) where base_unrealized_gl is not null order by base_unrealized_gl desc limit 10`)
      .all() as ReviewPosition[]
    const topLosers = conn
      .prepare(`select * from (${baseSelect}) where base_unrealized_gl is not null order by base_unrealized_gl asc limit 10`)
      .all() as ReviewPosition[]
    const shortTermHeavy = conn
      .prepare(
        `select * from (${baseSelect})
         where short_term_ratio is not null and short_term_qty > 0
         order by short_term_ratio desc, coalesce(base_market_value, base_cost) desc
         limit 10`
      )
      .all() as ReviewPosition[]
    const noMarketValue = conn
      .prepare(
        `select * from (${baseSelect})
         where base_market_value is null or native_market_value is null
         order by base_cost desc
         limit 10`
      )
      .all() as ReviewPosition[]

    const topValue = (n: number) =>
      largestPositions.slice(0, n).reduce((sum, row) => sum + Number(row.base_market_value ?? row.base_cost ?? 0), 0)

    // Value the whole portfolio the way the numerator values its slice: market
    // value where there is one, cost where there is not. `totals.base_market_value`
    // cannot serve here — it sums the column, so a position with no price adds
    // nothing to it while still adding its cost to the numerator, and the share
    // runs past 100%. Positions without a market value are an expected state, not
    // an edge case: `noMarketValue` below exists to list them.
    //
    // Computed over the grouped select, not raw `holdings`, so the grain matches
    // too. A ticker whose lots are only partly priced sums to that partial value
    // on both sides; falling back per-row would put cost in the denominator that
    // the numerator never sees.
    const denominator = Number(
      (
        conn
          .prepare(`select coalesce(sum(coalesce(base_market_value, base_cost)), 0) as base_valuation from (${baseSelect})`)
          .get() as { base_valuation: number }
      ).base_valuation
    )
    const share = (value: number) => (denominator > 0 ? (value / denominator) * 100 : 0)

    return {
      totals,
      concentration: {
        top1Share: share(topValue(1)),
        top5Share: share(topValue(5)),
        top10Share: share(topValue(10)),
      },
      byMarket,
      topGainers,
      topLosers,
      largestPositions,
      shortTermHeavy,
      noMarketValue,
    }
  } finally {
    conn.close()
  }
}

/**
 * Per-market totals, native and base side by side.
 *
 * Grouped by market AND currency deliberately. Grouping by market alone would
 * sum native amounts across whatever currencies that market happens to hold and
 * produce a number in no currency at all; this way a market that ever holds two
 * reports two rows rather than one wrong one.
 */
export function getMarketBreakdown(): MarketBreakdown[] {
  const conn = db()
  try {
    return conn
      .prepare(
        `select market,
          currency,
          count(*) as position_count,
          sum(case when base_market_value is not null then 1 else 0 end) as priced_position_count,
          coalesce(sum(native_cost), 0) as native_cost,
          sum(native_market_value) as native_market_value,
          sum(native_unrealized_gl) as native_unrealized_gl,
          case
            when coalesce(sum(native_cost), 0) = 0 or sum(native_unrealized_gl) is null then null
            else sum(native_unrealized_gl) / sum(native_cost) * 100
          end as native_unrealized_gl_pct,
          coalesce(sum(coalesce(base_cost, total_cost_krw)), 0) as base_cost,
          sum(base_market_value) as base_market_value,
          sum(base_unrealized_gl) as base_unrealized_gl
         from holdings
         where ${STOCK_WRAPPER_SQL}
         group by market, currency
         order by base_market_value desc, base_cost desc`
      )
      .all() as MarketBreakdown[]
  } finally {
    conn.close()
  }
}

export function getIncomeReview(display: DisplayCurrency): IncomeReview {
  const conn = db()
  try {
    const v = datedAmountSql(display)
    const vKrw = datedAmountSql('KRW')
    const currentYear = String(new Date().getFullYear())
    const trailingStart = new Date()
    trailingStart.setMonth(trailingStart.getMonth() - 12)
    const trailingStartMonth = trailingStart.toISOString().slice(0, 7)
    const portfolioTotals = conn
      .prepare(
        `select
          coalesce(sum(base_market_value), 0) as market_value,
          coalesce(sum(coalesce(base_cost, total_cost_krw)), 0) as cost_basis
         from holdings where ${STOCK_WRAPPER_SQL}`
      )
      .get() as { market_value: number; cost_basis: number }
    const totals = conn
      .prepare(
        `select
          count(*) as row_count,
          sum(case when ticker is null or trim(ticker) = '' then 1 else 0 end) as tickerless_count,
          coalesce(sum(${v}), 0) as base_income,
          coalesce(sum(case when income_category = 'dividend' then ${v} else 0 end), 0) as dividend_base_income,
          coalesce(sum(case when income_category = 'interest' then ${v} else 0 end), 0) as interest_base_income,
          coalesce(sum(case when income_category not in ('dividend', 'interest') then ${v} else 0 end), 0) as other_base_income,
          coalesce(sum(case when currency = 'KRW' then native_amount else 0 end), 0) as krw_income,
          coalesce(sum(case when currency = 'USD' then native_amount else 0 end), 0) as usd_income,
          coalesce(sum(case when substr(date, 1, 4) = ? then ${v} else 0 end), 0) as ytd_base_income,
          coalesce(sum(case when substr(date, 1, 7) >= ? then ${v} else 0 end), 0) as trailing_12m_base_income,
          coalesce(sum(case when substr(date, 1, 7) >= ? then ${vKrw} else 0 end), 0) as trailing_12m_krw,
          coalesce(sum(case when usd_krw_rate_dated = 0 and currency != ? then 1 else 0 end), 0) as undated_count
         from dividends`
      )
      .get(currentYear, trailingStartMonth, trailingStartMonth, display) as Omit<IncomeReview['totals'], 'yield_on_market' | 'yield_on_cost'> & { trailing_12m_krw: number }
    const byMonth = conn
      .prepare(
        `select
          substr(date, 1, 7) as month,
          coalesce(sum(${v}), 0) as base_income,
          coalesce(sum(case when income_category = 'dividend' then ${v} else 0 end), 0) as dividend_base_income,
          coalesce(sum(case when income_category = 'interest' then ${v} else 0 end), 0) as interest_base_income,
          coalesce(sum(case when income_category not in ('dividend', 'interest') then ${v} else 0 end), 0) as other_base_income,
          count(*) as row_count
         from dividends
         group by substr(date, 1, 7)
         order by month desc
         limit 24`
      )
      .all() as IncomeReview['byMonth']
    const byYear = conn
      .prepare(
        `select
          substr(date, 1, 4) as year,
          currency,
          coalesce(sum(native_amount), 0) as native_income,
          coalesce(sum(${v}), 0) as base_income,
          count(*) as row_count
         from dividends
         group by substr(date, 1, 4), currency
         order by year, currency`
      )
      .all() as IncomeReview['byYear']
    const byMarket = conn
      .prepare(
        `select market, currency, coalesce(sum(native_amount), 0) as native_income, coalesce(sum(${v}), 0) as base_income, count(*) as row_count
         from dividends
         group by market, currency
         order by base_income desc`
      )
      .all() as IncomeReview['byMarket']
    const byPosition = conn
      .prepare(
        `with income as (
           select market, currency, ticker, max(coalesce(name, ticker)) as name,
             coalesce(sum(native_amount), 0) as native_income,
             coalesce(sum(${v}), 0) as base_income,
             coalesce(sum(${vKrw}), 0) as base_income_krw,
             count(*) as row_count
           from dividends
           where ticker is not null and trim(ticker) != ''
           group by market, currency, ticker
         ),
         holding_values as (
           select market, ticker,
             sum(base_market_value) as market_value,
             sum(coalesce(base_cost, total_cost_krw)) as cost_basis
           from holdings
           where ${STOCK_WRAPPER_SQL}
           group by market, ticker
         )
         select income.*,
           holding_values.market_value,
           holding_values.cost_basis,
           case when holding_values.market_value > 0 then income.base_income_krw / holding_values.market_value * 100 else null end as trailing_yield,
           case when holding_values.cost_basis > 0 then income.base_income_krw / holding_values.cost_basis * 100 else null end as yield_on_cost
         from income
         left join holding_values on holding_values.market = income.market and holding_values.ticker = income.ticker
         order by income.base_income desc
         limit 20`
      )
      .all() as IncomeReview['byPosition']
    const tickerless = conn
      .prepare(
        `select market, currency, name, type,
          coalesce(sum(native_amount), 0) as native_income,
          coalesce(sum(${v}), 0) as base_income,
          count(*) as row_count
         from dividends
         where ticker is null or trim(ticker) = ''
         group by market, currency, name, type
         order by base_income desc
         limit 20`
      )
      .all() as IncomeReview['tickerless']
    // Holdings are valued in KRW, so the yields divide the KRW figure whatever the display currency is.
    const { trailing_12m_krw: trailing12mKrw, ...totalsOut } = totals
    return {
      currency: display,
      totals: {
        ...totalsOut,
        yield_on_market: portfolioTotals.market_value > 0 ? (trailing12mKrw / portfolioTotals.market_value) * 100 : null,
        yield_on_cost: portfolioTotals.cost_basis > 0 ? (trailing12mKrw / portfolioTotals.cost_basis) * 100 : null,
      },
      byMonth: byMonth.reverse(),
      byYear,
      byMarket,
      byPosition,
      tickerless,
    }
  } finally {
    conn.close()
  }
}

/**
 * Earned income is salary, bonus and expense (an employer's payment into the
 * account it pays expenses to); investment income is dividends and interest.
 */
export type CashInflowCategory = 'salary' | 'bonus' | 'expense' | 'dividend' | 'interest' | 'other' | 'reimbursement' | 'unclassified'
export type CashInflowPeriod = {
  /** Dividends and interest by the country of the account. */
  dividendKR: number
  dividendUS: number
  interestKR: number
  interestUS: number
  period: string
  salary: number
  bonus: number
  expense: number
  dividend: number
  interest: number
  other: number
  reimbursement: number
  unclassified: number
  total: number
  /** Yearly view only: the year before's total under the same filter and scope, or null when there is none.
   *  For the current year it covers January to this month of last year, so a part year meets a part year. */
  previousTotal: number | null
  /** Set on the current year's row: the month ('YYYY-MM' of last year) the comparison runs to. */
  previousThrough: string | null
}
export type CashInflowFigure = { amount: number; change: number | null; monthlyAverage: number | null }
export type CashInflowTotals = {
  /** The selected range, for the selected categories. */
  rangeTotal: number
  /** Calendar months in the range (All time: from the first credit to this month). */
  rangeMonths: number
  /** The completed months the averages divide by: the month in progress is left out. */
  averageMonths: number
  /** Null when the range holds no completed month. */
  monthlyAverage: number | null
  /** The range's counted categories, whatever the filter. */
  salary: number
  investment: number
  counted: number
  investmentShare: number | null
  /**
   * The change compares completed months only: when the range ends in the month
   * in progress, that month and the last month of the window before it both drop
   * out, so a half-month never reads as a fall. `previousTotal` is that earlier
   * window's total; null under All time or when it holds nothing.
   */
  previousTotal: number | null
  change: number | null
  /** The last month the change counts ('YYYY-MM'), or null when there is no change. */
  changeThrough: string | null
  /** The counted category whose amount moved most between the two windows; null for a one-category filter or no change. */
  changeDriver: { category: CashInflowCategory; delta: number } | null
  /**
   * Every category over the range, whatever the filter: `amount` sums the whole
   * range like `rangeTotal`; `change` uses the same whole-month windows as
   * `change` above, and is null when there is no window before or it held nothing.
   */
  byCategory: Record<CashInflowCategory, CashInflowFigure>
  /** Earned income (salary, bonus, expense) and financial income (dividends, interest), whatever the filter. */
  groups: Record<'earned' | 'financial', CashInflowFigure>
  financialByCountry: Record<'KR' | 'US', CashInflowFigure>
}
export type CashInflow = {
  currency: DisplayCurrency
  granularity: 'month' | 'year'
  periods: CashInflowPeriod[]
  totals: CashInflowTotals
  unclassifiedCount: number
  undatedCount: number
  hasBankData: boolean
  /** The month in progress ('YYYY-MM') in the app's time zone; its period is partial. */
  currentMonth: string
}
/**
 * Why a row has its category: a bankInflowRules entry (`reason` is its note, else
 * its id), the ingest's description default (dividend/interest words), the
 * broker's own type word for a dividend-table row, or nothing (unclassified).
 */
export type CashInflowReasonKind = 'rule' | 'default' | 'broker' | 'none'
export type CashInflowRow = {
  date: string
  source: 'bank' | 'dividend'
  category: CashInflowCategory
  label: string
  account: string
  currency: string
  native: number
  amount: number
  reason: string | null
  reasonKind: CashInflowReasonKind
  /** Dividend-table rows only, in the row's own currency: gross paid and the withholding taken from it. */
  ticker: string | null
  gross: number | null
  withheld: number | null
  /** Where the receiving account is; null for an institution or venue with no mapping. */
  country: 'KR' | 'US' | null
}

/**
 * What the page's category filter selects. `earned` is salary, bonus and
 * expense; `nonEarned` is every other counted category, so the smaller amounts
 * get a chart scale of their own; `investment` is dividends plus interest.
 */
export type CashInflowFilter =
  | 'All' | 'nonEarned' | 'earned' | 'salary' | 'bonus' | 'expense'
  | 'investment' | 'dividend' | 'interest' | 'other' | 'reimbursement' | 'unclassified'
export const CASH_INFLOW_FILTERS: CashInflowFilter[] = [
  'All', 'nonEarned', 'investment', 'earned', 'salary', 'bonus', 'expense', 'dividend', 'interest', 'other', 'reimbursement', 'unclassified',
]
/** The counted categories that make up earned income, in chart order. */
export const EARNED_CATEGORIES: CashInflowCategory[] = ['salary', 'bonus', 'expense']
/** Bank is bank_inflows; broker is the dividends table. */
export type CashInflowSource = 'All' | 'bank' | 'broker'
export const CASH_INFLOW_SOURCES: CashInflowSource[] = ['All', 'bank', 'broker']
/** The credit's own currency, not the display currency. */
export type CashInflowCurrency = 'All' | 'KRW' | 'USD'
export const CASH_INFLOW_CURRENCIES: CashInflowCurrency[] = ['All', 'KRW', 'USD']
export type CashInflowRange = '12m' | '24m' | 'ytd' | 'lastYear' | 'all'
export const CASH_INFLOW_RANGES: CashInflowRange[] = ['12m', '24m', 'ytd', 'lastYear', 'all']
/** Where the receiving account is, not where the income arose or which currency it is in. */
export type CashInflowCountry = 'All' | 'KR' | 'US'
export const CASH_INFLOW_COUNTRIES: CashInflowCountry[] = ['All', 'KR', 'US']
/** Every institution `extract-bank-statements.py` writes; one missing here counts under All only. */
export const BANK_INSTITUTION_COUNTRY: Record<string, 'KR' | 'US'> = {
  hana: 'KR', kb: 'KR', mg: 'KR', mirae: 'KR', tossbank: 'KR',
  amex: 'US', boa: 'US', chase: 'US', fidelity: 'US', 'robinhood-bank': 'US',
}
export type CashInflowScope = { source?: CashInflowSource; currency?: CashInflowCurrency; range?: CashInflowRange; country?: CashInflowCountry }

function bankCountrySql() {
  const cases = Object.entries(BANK_INSTITUTION_COUNTRY).map(([name, country]) => `when '${name}' then '${country}'`).join(' ')
  return `case institution ${cases} end`
}

/** The categories a filter sums. `All` is every counted category; unclassified is only ever its own filter. */
export function cashInflowCategories(filter: CashInflowFilter): CashInflowCategory[] {
  if (filter === 'All') return [...EARNED_CATEGORIES, 'dividend', 'interest', 'other']
  if (filter === 'earned') return EARNED_CATEGORIES
  if (filter === 'nonEarned') return ['dividend', 'interest', 'other']
  if (filter === 'investment') return ['dividend', 'interest']
  return [filter]
}

// Dividend-table rows that are not cash arriving: in-kind rewards, and the
// pre-conversion FX difference (선환전차액입금), which returns the user's own money.
const NON_CASH_DIVIDEND_TYPES = ['SHARE_REWARD', 'STAKING_REWARD', '선환전차액입금']

// Bank credits (transfers between own accounts, money from the spouse and asset sale proceeds are never read) unioned with
// dividend-table rows, one shape: date, source, category, label, account,
// currency, native, amount (display currency, own-date rate), dated (0/1),
// reason, reason_kind, ticker, gross, withheld.
function cashInflowUnion(conn: Database.Database, display: DisplayCurrency) {
  const hasBank = Boolean(conn.prepare("select 1 from sqlite_master where type = 'table' and name = 'bank_inflows'").get())
  const excluded = NON_CASH_DIVIDEND_TYPES.map((t) => `'${t}'`).join(', ')
  // rule_note arrived after bank_inflows did; a database not yet re-ingested lacks it.
  const hasNote = hasBank && (conn.prepare('pragma table_info(bank_inflows)').all() as { name: string }[]).some((c) => c.name === 'rule_note')
  const reason = hasNote ? 'coalesce(rule_note, rule)' : 'rule'
  const bank = hasBank
    ? `select date, 'bank' as source, category, coalesce(description, '') as label, account, currency, amount as native,
         ${datedAmountSql(display, 'amount')} as amount, usd_krw_rate_dated as dated, ${reason} as reason,
         case when rule is not null then 'rule' when category in ('dividend', 'interest') then 'default' else 'none' end as reason_kind,
         null as ticker, null as gross, null as withheld, ${bankCountrySql()} as country
       from bank_inflows where category not in ('transfer', 'household', 'asset_sale', 'gift')`
    : `select null as date, null as source, null as category, null as label, null as account, null as currency, 0 as native, 0 as amount, 1 as dated,
         null as reason, null as reason_kind, null as ticker, null as gross, null as withheld, null as country where 0`
  // A dividend row's market is the side its record came from; a crypto row's is `CRYPTO`, so its venue
  // decides. A database without these columns has no country.
  const dividendColumns = new Set((conn.prepare('pragma table_info(dividends)').all() as { name: string }[]).map((c) => c.name))
  const venue = dividendColumns.has('brokerage') ? "case brokerage when 'Bithumb' then 'KR' when 'Robinhood' then 'US' end" : 'null'
  const dividendCountry = dividendColumns.has('market') ? `case when market in ('KR', 'US') then market else ${venue} end` : 'null'
  const netNative = `(${NET_DIVIDEND_SQL})`
  return `${bank}
    union all
    select date, 'dividend', case income_category when 'dividend' then 'dividend' when 'interest' then 'interest' else 'other' end,
      coalesce(name, ticker, ''), account, currency, ${netNative}, ${datedAmountSql(display, netNative)}, usd_krw_rate_dated,
      coalesce(type, income_category), case when coalesce(type, income_category) is null then 'none' else 'broker' end,
      ticker,
      -- A Toss foreign dividend is booked net, its 제세금 apart: gross adds it back.
      ${TOSS_NET_SQL} then native_amount + coalesce(native_tax_withheld, 0) else native_amount end,
      ${TOSS_NET_SQL} then coalesce(native_tax_withheld, 0) else native_amount - ${netNative} end,
      ${dividendCountry}
    from dividends where upper(coalesce(type, '')) not in (${excluded})`
}

// The dividend rows NET_DIVIDEND_SQL treats as booked already net of withholding.
const TOSS_NET_SQL = `case when source_system = 'korea_statement' and type = '외화증권배당금입금'`

// The source and currency narrowing, as a where clause and its bound values.
function cashInflowWhere(scope: CashInflowScope) {
  const source = scope.source ?? 'All'
  const currency = scope.currency ?? 'All'
  const country = scope.country ?? 'All'
  return {
    sql: `date is not null and (? = 'All' or source = ?) and (? = 'All' or currency = ?) and (? = 'All' or country = ?)`,
    params: [source, source === 'broker' ? 'dividend' : source, currency, currency, country, country],
  }
}

const CASH_INFLOW_CATEGORIES = ['salary', 'bonus', 'expense', 'dividend', 'interest', 'other', 'reimbursement', 'unclassified'] as const

function cashInflowPeriods(
  conn: Database.Database,
  display: DisplayCurrency,
  len: number,
  categories: CashInflowCategory[],
  scope: CashInflowScope
): CashInflowPeriod[] {
  const sums = CASH_INFLOW_CATEGORIES.map((c) => `coalesce(sum(case when category = '${c}' then amount end), 0) as ${c}`).join(', ')
  const byCountry = (['dividend', 'interest'] as const)
    .flatMap((category) => (['KR', 'US'] as const).map((c) => `coalesce(sum(case when category = '${category}' and country = '${c}' then amount end), 0) as ${category}${c}`))
    .join(', ')
  const where = cashInflowWhere(scope)
  const rows = conn
    .prepare(`select substr(date, 1, ${len}) as period, ${sums}, ${byCountry} from (${cashInflowUnion(conn, display)}) where ${where.sql} group by period order by period`)
    .all(...where.params) as Omit<CashInflowPeriod, 'total' | 'previousTotal' | 'previousThrough'>[]
  return rows.map((r) => ({ ...r, total: categories.reduce((sum, c) => sum + r[c], 0), previousTotal: null, previousThrough: null }))
}

const monthKey = (year: number, month: number) => {
  const d = new Date(Date.UTC(year, month - 1, 1))
  return d.toISOString().slice(0, 7)
}
const monthsBetween = (start: string, end: string) =>
  (Number(end.slice(0, 4)) - Number(start.slice(0, 4))) * 12 + Number(end.slice(5, 7)) - Number(start.slice(5, 7)) + 1

/** The range's first and last month ('YYYY-MM'), and the window just before it of the same length (null under All time). */
export function cashInflowWindow(range: CashInflowRange, nowYear: number, nowMonth: number, firstMonth: string | null) {
  const current = monthKey(nowYear, nowMonth)
  const span =
    range === '12m' ? { start: monthKey(nowYear, nowMonth - 11), end: current, back: 12 }
    : range === '24m' ? { start: monthKey(nowYear, nowMonth - 23), end: current, back: 24 }
    : range === 'ytd' ? { start: monthKey(nowYear, 1), end: current, back: 12 }
    : range === 'lastYear' ? { start: monthKey(nowYear - 1, 1), end: monthKey(nowYear - 1, 12), back: 12 }
    : { start: firstMonth && firstMonth < current ? firstMonth : current, end: current, back: null }
  const shift = (key: string, by: number) => monthKey(Number(key.slice(0, 4)), Number(key.slice(5, 7)) - by)
  const previous = span.back == null ? null : { start: shift(span.start, span.back), end: shift(span.end, span.back) }
  return { start: span.start, end: span.end, months: monthsBetween(span.start, span.end), previous }
}

/**
 * Salary, bonus, expense, dividends (net of withholding), interest and other credits by month or
 * year in the display currency, each row at its own date's USD/KRW rate.
 * `total` sums the filter's categories (every counted one for `All`, so it leaves
 * out `unclassified`); the per-category fields are always all there. The scope
 * narrows by source and the credit's own currency and picks the range; periods
 * are limited to the range (yearly: every year it touches). `now` exists so tests
 * control the window. Shares are of all counted inflow, whatever the filter.
 */
export function getCashInflow(
  granularity: 'month' | 'year',
  display: DisplayCurrency,
  now: Date = new Date(),
  filter: CashInflowFilter = 'All',
  scope: CashInflowScope = {}
): CashInflow {
  const conn = db()
  try {
    const categories = cashInflowCategories(filter)
    const months = cashInflowPeriods(conn, display, 7, categories, scope)
    // The current month is the month in the app's time zone, not UTC's.
    const { year: nowYear, month: nowMonth } = portfolioYearMonth(now)
    const sumMonths = (from: string, to: string, pick: (p: CashInflowPeriod) => number) =>
      months.filter((p) => p.period >= from && p.period <= to).reduce((s, p) => s + pick(p), 0)
    const counted = (p: CashInflowPeriod) => p.salary + p.bonus + p.expense + p.dividend + p.interest + p.other

    const window = cashInflowWindow(scope.range ?? '12m', nowYear, nowMonth, months[0]?.period ?? null)
    const rangeTotal = sumMonths(window.start, window.end, (p) => p.total)
    const salary = sumMonths(window.start, window.end, (p) => p.salary)
    const investment = sumMonths(window.start, window.end, (p) => p.dividend + p.interest)
    const countedRange = sumMonths(window.start, window.end, counted)
    // The change leaves out the month in progress, and the matching month of the
    // window before, so both sides hold the same number of whole months.
    const currentMonth = monthKey(nowYear, nowMonth)
    const back = (key: string) => monthKey(Number(key.slice(0, 4)), Number(key.slice(5, 7)) - 1)
    const trims = window.end === currentMonth
    // Averages count completed months only: a few days of a new month would pull them down.
    const averageEnd = trims ? back(window.end) : window.end
    const averageMonths = trims ? window.months - 1 : window.months
    const average = (pick: (p: CashInflowPeriod) => number) => (averageMonths > 0 ? sumMonths(window.start, averageEnd, pick) / averageMonths : null)
    const compared = window.previous
      ? {
          start: window.start,
          end: trims ? back(window.end) : window.end,
          previousStart: window.previous.start,
          previousEnd: trims ? back(window.previous.end) : window.previous.end,
        }
      : null
    const comparable = compared != null && compared.start <= compared.end
    const currentCompared = comparable ? sumMonths(compared.start, compared.end, (p) => p.total) : 0
    const previousRaw = comparable ? sumMonths(compared.previousStart, compared.previousEnd, (p) => p.total) : null
    // Nothing (or less than nothing) to compare with reads as n/a, never a divide by zero or a flipped sign.
    const previousTotal = previousRaw != null && previousRaw > 0 ? previousRaw : null
    const change = previousTotal ? (currentCompared - previousTotal) / previousTotal : null
    const driverCategories = categories.filter((c) => c !== 'unclassified' && c !== 'reimbursement')
    const changeDriver =
      change != null && compared && driverCategories.length > 1
        ? driverCategories
            .map((category) => ({
              category,
              delta: sumMonths(compared.start, compared.end, (p) => p[category]) - sumMonths(compared.previousStart, compared.previousEnd, (p) => p[category]),
            }))
            .reduce((best, next) => (Math.abs(next.delta) > Math.abs(best.delta) ? next : best))
        : null

    const summed = (pick: (p: CashInflowPeriod) => number) => {
      const amount = sumMonths(window.start, window.end, pick)
      const before = comparable && compared ? sumMonths(compared.previousStart, compared.previousEnd, pick) : 0
      const now = comparable && compared ? sumMonths(compared.start, compared.end, pick) : 0
      return { amount, change: before > 0 ? (now - before) / before : null, monthlyAverage: average(pick) }
    }
    const byCategory = Object.fromEntries(
      CASH_INFLOW_CATEGORIES.map((category) => [category, summed((p) => p[category])])
    ) as CashInflowTotals['byCategory']
    const groups = {
      earned: summed((p) => EARNED_CATEGORIES.reduce((sum, category) => sum + p[category], 0)),
      financial: summed((p) => p.dividend + p.interest),
    }
    const financialByCountry = { KR: summed((p) => p.dividendKR + p.interestKR), US: summed((p) => p.dividendUS + p.interestUS) }

    let periods: CashInflowPeriod[]
    if (granularity === 'month') {
      periods = months.filter((p) => p.period >= window.start && p.period <= window.end)
    } else {
      const years = cashInflowPeriods(conn, display, 4, categories, scope)
      const byYear = new Map(years.map((y) => [y.period, y.total]))
      periods = years
        .filter((y) => y.period >= window.start.slice(0, 4) && y.period <= window.end.slice(0, 4))
        .map((y) => {
          if (Number(y.period) === nowYear) {
            // A part year against the same months a year earlier, not the whole of last year.
            const through = monthKey(nowYear - 1, nowMonth)
            const sameMonths = sumMonths(`${nowYear - 1}-01`, through, (p) => p.total)
            return { ...y, previousTotal: sameMonths > 0 ? sameMonths : null, previousThrough: through }
          }
          const prev = byYear.get(String(Number(y.period) - 1))
          return { ...y, previousTotal: prev != null && prev > 0 ? prev : null }
        })
    }

    const hasBank = Boolean(conn.prepare("select 1 from sqlite_master where type = 'table' and name = 'bank_inflows'").get())
    const hasBankData = hasBank && Boolean(conn.prepare('select 1 from bank_inflows limit 1').get())
    // The badges count within the chosen source, currency and range, like every figure beside them.
    const where = cashInflowWhere(scope)
    const inRange = `substr(date, 1, 7) between ? and ?`
    const unclassifiedCount = (
      conn
        .prepare(`select count(*) as n from (${cashInflowUnion(conn, display)}) where ${where.sql} and ${inRange} and category = 'unclassified'`)
        .get(...where.params, window.start, window.end) as { n: number }
    ).n
    const undatedCount = (
      conn
        .prepare(`select count(*) as n from (${cashInflowUnion(conn, display)}) where ${where.sql} and ${inRange} and dated = 0 and currency != '${display}'`)
        .get(...where.params, window.start, window.end) as { n: number }
    ).n
    return {
      currency: display,
      granularity,
      periods,
      totals: {
        rangeTotal,
        rangeMonths: window.months,
        averageMonths,
        monthlyAverage: average((p) => p.total),
        salary,
        investment,
        counted: countedRange,
        investmentShare: countedRange === 0 ? null : investment / countedRange,
        previousTotal,
        change,
        changeThrough: change != null && compared ? compared.end : null,
        changeDriver: changeDriver && changeDriver.delta !== 0 ? changeDriver : null,
        byCategory,
        groups,
        financialByCountry,
      },
      unclassifiedCount,
      undatedCount,
      hasBankData,
      currentMonth,
    }
  } finally {
    conn.close()
  }
}

/**
 * The rows behind one period ('YYYY-MM' or 'YYYY'), oldest first. `categories`
 * narrows them to one cell or one filter; without it every counted category and
 * unclassified rows are returned (transfers never are). `scope` narrows by source
 * and currency as the page does.
 */
export function getCashInflowRows(period: string, display: DisplayCurrency, categories?: CashInflowCategory[], scope: CashInflowScope = {}): CashInflowRow[] {
  const conn = db()
  try {
    const wanted = categories ?? CASH_INFLOW_CATEGORIES.filter((category) => category !== 'reimbursement')
    const placeholders = wanted.map(() => '?').join(', ')
    const where = cashInflowWhere(scope)
    const rows = conn
      .prepare(
        `select date, source, category, label, coalesce(account, '') as account, coalesce(currency, '') as currency, native, amount,
           reason, reason_kind as reasonKind, ticker, gross, withheld, country
         from (${cashInflowUnion(conn, display)})
         where ${where.sql} and substr(date, 1, length(?)) = ? and category in (${placeholders})
         order by date, source, label`
      )
      .all(...where.params, period, period, ...wanted) as CashInflowRow[]
    // A description default carries no text of its own; the kind says it.
    return rows.map((r) => ({ ...r, reason: r.reasonKind === 'default' ? null : r.reason }))
  } finally {
    conn.close()
  }
}

/** Each quoted ticker's long name, else its short one, from one market's price file. */
function quoteNames(filePath: string): Map<string, string> {
  const names = new Map<string, string>()
  const prices = readJson(filePath)?.prices
  for (const entry of Array.isArray(prices) ? prices : []) {
    const ticker = typeof entry?.ticker === 'string' ? entry.ticker.toUpperCase() : ''
    const name = String(entry?.longName || entry?.shortName || '').trim()
    if (ticker && name) names.set(ticker, name)
  }
  return names
}

// Broker money market sweep funds are not quoted, and their records carry only the code.
const SWEEP_FUND_NAMES: ReadonlyArray<readonly [string, string]> = [
  ['SPAXX', 'Fidelity Government Money Market Fund'],
  ['FDRXX', 'Fidelity Government Cash Reserves'],
  ['FZFXX', 'Fidelity Treasury Money Market Fund'],
  ['SPRXX', 'Fidelity Money Market Fund'],
]

/**
 * One name per security code. A US security takes the name its price quote
 * carries, since broker exports spell it in capitals, cut it short or repeat the
 * code. Anything unquoted takes the name of the largest position held or once
 * held. Codes are looked up without a market, since a Korean brokerage books a US
 * stock under its own side and the two code shapes do not collide.
 */
export function getSecurityNames(): Map<string, string> {
  const conn = db()
  try {
    const tables = ['holdings_all', 'tax_lots_all', 'realized_lots_all'].filter((table) =>
      conn.prepare("select 1 from sqlite_master where type in ('table', 'view') and name = ?").get(table))
    const names = new Map<string, string>()
    // Earlier tables win: what is held names a security better than a closed lot.
    for (const table of tables) {
      const value = table === 'holdings_all' ? 'native_market_value' : '0'
      const rows = conn.prepare(`select ticker, name, ${value} as value from ${table}`).all() as { ticker: string; name: string; value: number | null }[]
      const named = rows.filter((r) => String(r.name ?? '').trim().toUpperCase() !== String(r.ticker).toUpperCase())
      const found = displayNames(named.map((r) => ({ market: '', ticker: r.ticker, name: r.name, valueKrw: r.value })))
      for (const [key, name] of found) {
        const ticker = key.slice(key.indexOf(':') + 1)
        if (!names.has(ticker)) names.set(ticker, name)
      }
    }
    for (const [ticker, name] of [...SWEEP_FUND_NAMES, ...quoteNames(config.stockUsPricesPath)]) names.set(ticker, name)
    return names
  } finally {
    conn.close()
  }
}

export type CashInflowUnclassifiedGroup = {
  institution: string
  account: string
  description: string
  count: number
  /** In the display currency, each credit at its own date's rate. */
  total: number
  first: string
  last: string
  rows: { date: string; native: number; currency: string; amount: number }[]
}

/**
 * Unclassified bank credits grouped by where they came from (institution,
 * account, description), largest total first, within the scope's range, source
 * and currency: the to-do list a bankInflowRules entry clears. Broker rows are
 * never unclassified, so the broker source returns nothing.
 */
export function getCashInflowUnclassified(display: DisplayCurrency, scope: CashInflowScope = {}, now: Date = new Date()): CashInflowUnclassifiedGroup[] {
  const conn = db()
  try {
    const hasBank = Boolean(conn.prepare("select 1 from sqlite_master where type = 'table' and name = 'bank_inflows'").get())
    if (!hasBank || scope.source === 'broker') return []
    const { year, month } = portfolioYearMonth(now)
    // All time starts at the earliest month there could be.
    const window = cashInflowWindow(scope.range ?? '12m', year, month, '0000-01')
    const currency = scope.currency ?? 'All'
    const country = scope.country ?? 'All'
    const rows = conn
      .prepare(
        `select institution, account, coalesce(description, '') as description, date, amount as native, currency,
           ${datedAmountSql(display, 'amount')} as amount
         from bank_inflows
         where category = 'unclassified' and substr(date, 1, 7) between ? and ? and (? = 'All' or currency = ?) and (? = 'All' or ${bankCountrySql()} = ?)
         order by date`
      )
      .all(window.start, window.end, currency, currency, country, country) as (CashInflowUnclassifiedGroup['rows'][number] & { institution: string; account: string; description: string })[]
    const groups = new Map<string, CashInflowUnclassifiedGroup>()
    for (const r of rows) {
      // Trimmed, as the suggested rule matches it, so a stray space does not split one sender in two.
      const description = r.description.trim()
      const key = JSON.stringify([r.institution, r.account, description])
      const g = groups.get(key) ?? { institution: r.institution, account: r.account, description, count: 0, total: 0, first: r.date, last: r.date, rows: [] }
      g.count += 1
      g.total += r.amount ?? 0
      g.last = r.date
      g.rows.push({ date: r.date, native: r.native, currency: r.currency, amount: r.amount })
      groups.set(key, g)
    }
    return [...groups.values()].sort((a, b) => b.total - a.total)
  } finally {
    conn.close()
  }
}

export type CryptoPremium = {
  generatedAt: string | null
  fx: { rate: number; asOfDate: string } | null
  /** One row per symbol quoted on both a KRW book and a USD book. */
  spot: {
    symbol: string
    krwPrice: number
    usdPrice: number
    impliedKrw: number
    premiumPct: number
    krwAsOfDate: string
    usdAsOfDate: string
    /** Held on a KRW venue, so the premium is actually carried. */
    heldQuantity: number
    heldValueKrw: number
    /** KRW of that value attributable to the premium — what reverting to parity costs. */
    premiumValueKrw: number
  }[]
  history: { date: string; bySymbol: Record<string, number> }[]
  symbols: string[]
  /** Portfolio-level: premium-bearing value, and the part of it that is premium. */
  exposure: { heldValueKrw: number; premiumValueKrw: number; weightedPremiumPct: number | null }
}

/**
 * The Korea premium — the gap between a coin's won order book and its dollar one.
 *
 * Worth watching separately from the position itself: it is a second, independent
 * way to lose money on a KRW-venue holding. A position can be flat in dollar
 * terms and still fall in won if the premium compresses, and that exposure is
 * invisible on every other screen, because each venue is marked at its own book
 * precisely so the premium does not distort valuation.
 */
export function getCryptoPremium(): CryptoPremium {
  const snapshot = readJson(config.stockCryptoPricesPath)
  const spotRows = snapshot?.premium?.spot ?? []
  const historyRows = snapshot?.premium?.history ?? []

  // Quantities come from the database rather than the price snapshot, so exposure
  // is measured against the positions the rest of the app reports.
  const conn = db()
  let held: { ticker: string; quantity: number }[] = []
  try {
    held = conn
      .prepare(
        `select ticker, coalesce(sum(quantity), 0) as quantity
         from holdings
         where ${STOCK_WRAPPER_SQL} and market = 'CRYPTO' and currency = 'KRW'
         group by ticker`
      )
      .all() as { ticker: string; quantity: number }[]
  } finally {
    conn.close()
  }
  const heldByTicker = new Map(held.map((row) => [String(row.ticker).toUpperCase(), Number(row.quantity) || 0]))

  const spot: CryptoPremium['spot'] = spotRows.map((row: any) => {
    const quantity = heldByTicker.get(String(row.symbol).toUpperCase()) ?? 0
    const heldValueKrw = quantity * Number(row.krwPrice)
    return {
      symbol: String(row.symbol),
      krwPrice: Number(row.krwPrice),
      usdPrice: Number(row.usdPrice),
      impliedKrw: Number(row.impliedKrw),
      premiumPct: Number(row.premiumPct),
      krwAsOfDate: String(row.krwAsOfDate ?? ''),
      usdAsOfDate: String(row.usdAsOfDate ?? ''),
      heldQuantity: quantity,
      heldValueKrw,
      premiumValueKrw: heldValueKrw - quantity * Number(row.impliedKrw),
    }
  })

  const byDate = new Map<string, Record<string, number>>()
  for (const row of historyRows as any[]) {
    const bucket = byDate.get(row.date) ?? {}
    bucket[row.symbol] = Number(row.premiumPct)
    byDate.set(row.date, bucket)
  }

  const heldValueKrw = spot.reduce((sum, row) => sum + row.heldValueKrw, 0)
  const premiumValueKrw = spot.reduce((sum, row) => sum + row.premiumValueKrw, 0)
  const impliedTotal = heldValueKrw - premiumValueKrw

  return {
    generatedAt: snapshot?.generatedAt ?? null,
    fx: spotRows[0] ? { rate: Number(spotRows[0].fxRate), asOfDate: String(spotRows[0].fxAsOfDate ?? '') } : null,
    spot: spot.sort((a, b) => b.heldValueKrw - a.heldValueKrw || a.symbol.localeCompare(b.symbol)),
    history: [...byDate.entries()]
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([date, bySymbol]) => ({ date, bySymbol })),
    symbols: [...new Set(historyRows.map((row: any) => String(row.symbol)))].sort() as string[],
    exposure: {
      heldValueKrw,
      premiumValueKrw,
      // Value-weighted, not a mean of the per-coin percentages: a 5% premium on a
      // 10,000-won USDT position is not worth the same as 5% on 13m won of BTC.
      weightedPremiumPct: impliedTotal > 0 ? (premiumValueKrw / impliedTotal) * 100 : null,
    },
  }
}

export function getRebalanceReview(): RebalanceReview {
  const conn = db()
  try {
    // With an allocation policy, its position cap and its KR/US equity split take over from the
    // standalone market-split file and the old fixed 15% cap.
    const allocation = getAllocationPolicy().policy
    const derivedUs = allocation ? deriveUsTargetPct(allocation) : null
    const marketTargets = derivedUs != null ? marketTargetsFor(derivedUs) : getRebalancePolicy().marketTargets
    const positionCapPct = allocation ? allocation.bounds.positionCapPct : 15
    const totals = conn
      .prepare(
        `select
          coalesce(sum(base_market_value), 0) as base_market_value,
          coalesce(sum(coalesce(base_cost, total_cost_krw)), 0) as base_cost,
          count(*) as position_count
         from holdings where ${STOCK_WRAPPER_SQL}`
      )
      .get() as RebalanceReview['totals']
    const baseSelect = reviewPositionSelect()
    const positions = conn
      .prepare(`select * from (${baseSelect}) order by coalesce(base_market_value, base_cost) desc`)
      .all() as ReviewPosition[]

    // Every ratio below — market gaps, position caps — divides by this, so it has
    // to value a position the same way the numerators do: market value where there
    // is one, cost where there is not. `sum(base_market_value)` cannot serve, as it
    // coalesces a missing price to zero: an unpriced position would count toward a
    // cap breach while adding nothing to the total it is measured against, pushing
    // every share up and tipping positions over the cap that are not over it.
    //
    // Derived from the grouped positions rather than a second query over holdings,
    // so the market totals and the position totals cannot drift apart at a ticker
    // whose lots are only partly priced.
    const positionValue = (row: ReviewPosition) => Number(row.base_market_value ?? row.base_cost ?? 0)
    const totalValue = positions.reduce((sum, row) => sum + positionValue(row), 0)
    const marketValue = (market: string) =>
      positions.reduce((sum, row) => (row.market === market ? sum + positionValue(row) : sum), 0)

    // Market gaps are measured against the TARGETED markets only, not the whole
    // portfolio. The KR/US policy is a split between two equity books; a market
    // with no target — crypto — is not a third slice of it. Dividing by the full
    // portfolio would push both KR and US below their targets purely because
    // crypto exists, reporting "Add" on both sides of a split that is already
    // balanced, and the suggested amounts would be wrong by the crypto weight.
    //
    // Untargeted markets are returned separately rather than dropped, so a
    // position class with no policy is visible as exactly that instead of
    // silently missing from the rebalance view. Position caps below still divide
    // by the full portfolio: a 15% cap is a concentration limit over everything
    // held, and exempting crypto from it would be the wrong direction.
    const targetedValue = marketTargets.reduce((sum, target) => sum + marketValue(target.market), 0)
    const targetedMarkets = new Set(marketTargets.map((target) => target.market))
    const untargetedMarkets = [...new Set(positions.map((row) => row.market))]
      .filter((market) => !targetedMarkets.has(market))
      .map((market) => ({
        market,
        currentValue: marketValue(market),
        currentPctOfPortfolio: totalValue > 0 ? (marketValue(market) / totalValue) * 100 : 0,
      }))
      .filter((row) => row.currentValue > 0)
      .sort((a, b) => b.currentValue - a.currentValue)

    const marketGaps = marketTargets.map((target) => {
      const currentValue = marketValue(target.market)
      const currentPct = targetedValue > 0 ? (currentValue / targetedValue) * 100 : 0
      const targetValue = targetedValue * (target.targetPct / 100)
      const gapValue = targetValue - currentValue
      const gapPct = target.targetPct - currentPct
      return {
        market: target.market,
        currentValue,
        currentPct,
        targetPct: target.targetPct,
        targetValue,
        gapValue,
        gapPct,
        action: Math.abs(gapPct) < MARKET_GAP_HOLD_PCT ? 'Hold' : gapValue > 0 ? 'Add' : 'Reduce',
      } as RebalanceReview['marketGaps'][number]
    })

    const reduceCandidates = positions
      .map((row) => {
        const currentPct = totalValue > 0 ? (positionValue(row) / totalValue) * 100 : 0
        const capGapPct = currentPct - positionCapPct
        const capGapValue = totalValue * (capGapPct / 100)
        return { ...row, currentPct, capGapPct, capGapValue }
      })
      .filter((row) => row.capGapPct > 0)
      .slice(0, 10)
    const addContext = marketGaps
      .filter((row) => row.action === 'Add')
      .map((row) => ({
        market: row.market,
        gapValue: row.gapValue,
        gapPct: row.gapPct,
        candidateCount: positions.filter((position) => position.market === row.market).length,
      }))
    const watchCandidates = positions
      .filter((row) => row.base_market_value == null || row.native_market_value == null)
      .map((row) => ({ ...row, reason: 'Missing market value; refresh price data before sizing action.', reasonCode: 'missing_market_value' as const }))
      .slice(0, 10)
    const taxSensitive = positions
      .filter((row) => Number(row.short_term_ratio ?? 0) >= SHORT_TERM_WATCH_PCT && Number(row.base_market_value ?? row.base_cost ?? 0) > 0)
      .map((row) => ({ ...row, reason: 'Short-term lot exposure is high; review lots before reducing.', reasonCode: 'short_term_heavy' as const }))
      .slice(0, 10)
    return {
      policy: {
        baseCurrency: 'KRW',
        marketTargets,
        positionCapPct,
        marketSplitSource: derivedUs != null ? 'allocation_policy' : 'market_split',
      },
      totals,
      marketGaps,
      reduceCandidates,
      addContext,
      watchCandidates,
      taxSensitive,
      untargetedMarkets,
    }
  } finally {
    conn.close()
  }
}

function tickerlessSuggestion(category: string | null | undefined): TickerlessSuggestion {
  if (category === 'interest') return 'keep_interest'
  if (category === 'stock_lending') return 'keep_stock_lending'
  if (category === 'other') return 'keep_other'
  return 'review_override'
}

/**
 * The `note` inside a suggested rule. The rule is JSON the operator pastes into
 * data/manual-mappings.json, so this is file content, not page copy, and stays
 * English; the page shows the suggestion through `dataOps.tickerlessSuggestion`.
 * The English values there match these notes; change both together
 * (lib/ui-copy/pages/dataOps.ts).
 */
const TICKERLESS_RULE_NOTE: Record<TickerlessSuggestion, string> = {
  keep_interest: 'Keep tickerless; category explains non-position cash interest.',
  keep_stock_lending: 'Keep tickerless or add source-specific ticker override only when position identity matters.',
  keep_other: 'Keep tickerless as other income unless the source row clearly belongs to a security.',
  review_override: 'Review source/name and add dividendOverrides entry if this income belongs to a specific ticker.',
}

function compactRuleValue(value: string | null | undefined) {
  const text = String(value ?? '').trim()
  if (!text) return ''
  return text.replace(/\s+/g, ' ').slice(0, 80)
}

function mappingRuleSuggestion(row: {
  income_category: string
  mapping_status: string
  type: string | null
  name: string | null
  source: string | null
}) {
  const match: Record<string, string> = {}
  const type = compactRuleValue(row.type)
  const name = compactRuleValue(row.name)
  const source = compactRuleValue(row.source)
  if (type) match.typeIncludes = type
  if (!type && name) match.nameIncludes = name
  if (source && row.mapping_status.includes('tickerless')) match.sourceIncludes = source
  const category = row.income_category || 'dividend'
  const payload = {
    match,
    category,
    note: TICKERLESS_RULE_NOTE[tickerlessSuggestion(category)],
  }
  return JSON.stringify(payload)
}

/**
 * Which price snapshot backs a market. Crypto has its own because it is priced
 * per venue rather than per exchange listing, and because a KRW-quoted crypto
 * holding is not in the KR equity snapshot.
 */
function priceSnapshotNameFor(market: string) {
  if (market === 'KR') return 'kr_prices'
  if (market === 'CRYPTO') return 'crypto_prices'
  return 'us_prices'
}

function priceSnapshotPathFor(market: string) {
  if (market === 'KR') return config.stockKrPricesPath
  if (market === 'CRYPTO') return config.stockCryptoPricesPath
  return config.stockUsPricesPath
}

function valuationReason(row: { market: string; ticker: string }): ValuationReason {
  const prices = readJson(priceSnapshotPathFor(row.market))
  const tickers = new Set((prices?.prices ?? []).map((price: any) => String(price.ticker ?? '').toUpperCase()))
  if (!prices) return 'price_snapshot_missing'
  if (!tickers.has(String(row.ticker).toUpperCase())) return 'ticker_missing_from_price_snapshot'
  return 'source_missing_market_value'
}

function calendarAgeDays(value: string | null) {
  if (!value) return null
  const match = String(value).match(/^(\d{4})-(\d{2})-(\d{2})/)
  if (!match) return null
  const then = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
  const now = new Date()
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())
  return Math.max(0, Math.floor((today - then) / 86400000))
}

function isoDate(value: string | null | undefined) {
  if (!value) return null
  const match = String(value).match(/^(\d{4}-\d{2}-\d{2})/)
  return match?.[1] ?? null
}

function subtractCalendarDays(value: string | null, days: number) {
  if (!value) return null
  const date = new Date(`${value}T00:00:00Z`)
  date.setUTCDate(date.getUTCDate() - days)
  return date.toISOString().slice(0, 10)
}

function coverageStatus(lagDays: number | null, maxLagDays: number): AccountCoverageStatus {
  if (lagDays == null) return 'missing'
  if (lagDays > maxLagDays) return 'action_needed'
  if (lagDays >= Math.max(1, maxLagDays - 4)) return 'due_soon'
  return 'current'
}

function latestSourceFilename(sourceRows: any[], needles: string[]) {
  const matches = sourceRows.filter((row) => needles.some((needle) => String(row.filename ?? '').toLowerCase().includes(needle)))
  return matches.sort((a, b) => Number(b.mtime_ms ?? 0) - Number(a.mtime_ms ?? 0))[0]?.filename ?? null
}

type CoverageDbRow = { market: string; brokerage: string; account: string; account_type: string | null; covered_through: string | null }

const COVERAGE_STATUS_RANK: Record<AccountCoverageStatus, number> = { unconfirmed: 0, missing: 0, action_needed: 1, due_soon: 2, current: 3 }

function coverageSource(
  input: Pick<AccountCoverageSource, 'label' | 'method' | 'coveredThrough' | 'maxLagDays' | 'requiredArtifact' | 'artifact' | 'destination'>
): AccountCoverageSource {
  const lagDays = calendarAgeDays(input.coveredThrough)
  return {
    ...input,
    // A regenerated snapshot has no start date; only a download does.
    downloadFrom: input.method === 'mcp' ? null : subtractCalendarDays(input.coveredThrough, 1),
    lagDays,
    overdueDays: lagDays == null ? null : Math.max(0, lagDays - input.maxLagDays),
    status: coverageStatus(lagDays, input.maxLagDays),
  }
}

/** The source the account's own status should report: the worst status, then the oldest date. */
function worstSource(sources: AccountCoverageSource[]) {
  return [...sources].sort(
    (a, b) =>
      COVERAGE_STATUS_RANK[a.status] - COVERAGE_STATUS_RANK[b.status] ||
      String(a.coveredThrough ?? '').localeCompare(String(b.coveredThrough ?? ''))
  )[0]
}

/**
 * The name one Robinhood account goes by on both sides of the database.
 *
 * Transactions carry the strategy name the CSV was filed under ("Mid-term", in
 * `account_type`), holdings the last four of the account number ("Robinhood
 * 1234"), so the same account used to arrive here as two rows. The snapshot is
 * what ties them: each of its accounts has both. Without a snapshot the lots
 * come from the Gain/Loss PDFs, which know only the number, and the two names
 * are left apart — a wrong fold would put one account's trades under another's
 * positions, where two rows for one account only cost a line of the table.
 */
function robinhoodAccountResolver(snapshot: any, transactionRows: CoverageDbRow[]) {
  const strategies = new Set(
    transactionRows
      .filter((row) => row.market === 'US' && row.brokerage === 'Robinhood' && row.account_type)
      .map((row) => String(row.account_type))
  )
  const strategyByLabel = new Map<string, string>()
  for (const account of snapshot?.accounts ?? []) {
    const nickname = String(account?.nickname ?? '').trim()
    const hint = String(account?.accountNumber ?? account?.account_number ?? '').slice(-4)
    const label = String(account?.account ?? '').trim() || `Robinhood ${hint}`.trim()
    if (nickname) { strategies.add(nickname); strategyByLabel.set(label, nickname) }
  }
  return (row: CoverageDbRow) => {
    const accountType = String(row.account_type ?? '')
    if (strategies.has(accountType) && row.account === `Robinhood ${accountType}`) return accountType
    return strategyByLabel.get(row.account) ?? row.account
  }
}

// Written by the ingest on fills it bridges from the MCP's orders after the
// newest CSV (docs/robinhood-orders-bridge.md). Not a CSV, so not CSV coverage.
const ROBINHOOD_ORDERS_SOURCE_SYSTEM = 'robinhood_mcp_orders'

/** The last day a Robinhood transactions file says it covers, from its name. */
export function robinhoodCsvPeriodEnd(filename: string): { account: string; end: string } | null {
  const match = path.basename(filename).match(/^robinhood-transactions-([a-z]+)-(\d{8}-\d{8}|\d{4}-\d{4}|\d{8})\.csv$/i)
  if (!match) return null
  const period = match[2]
  const ymd = (value: string) => `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}`
  const end = /^\d{8}-\d{8}$/.test(period) ? ymd(period.slice(9)) : /^\d{4}-\d{4}$/.test(period) ? `${period.slice(5)}-12-31` : ymd(period)
  const start = /^\d{8}-\d{8}$/.test(period) ? strictIsoDate(ymd(period.slice(0,8))) : null
  if (!strictIsoDate(end) || (/^\d{8}-\d{8}$/.test(period) && (!start || start > end))) return null
  return { account: match[1].toLowerCase(), end }
}

/**
 * How far each Robinhood account's transaction CSVs reach, keyed by the
 * strategy name the CSVs are filed under ("Mid-term").
 *
 * Only the query period deliberately recorded in a
 * CSV's name establishes coverage. The row alone understated a quiet account: an export
 * asked for through 10-09 whose last trade was 09-23 read as covering 09-23,
 * and the reminder kept asking for a file that had already been downloaded.
 * The name is what says which days the export answers for, and the ingest's
 * seam resolution reads it the same way.
 *
 * Fills bridged from orders are excluded. They are in the same table under the
 * same account, and counting them made a two-week-old CSV read current for as
 * long as the account kept trading.
 */
function robinhoodCsvCoverage(conn: Database.Database, sourceRows: any[], snapshot: any) {
  const through = new Map<string, string>()
  const raise = (account: string, date: string | null) => {
    if (date && date > (through.get(account) ?? '')) through.set(account, date)
  }
  const rows = conn
    .prepare(`select account_type, max(date) as last from transactions
              where market = 'US' and brokerage = 'Robinhood' and coalesce(source_system, '') != ?
              group by account_type`)
    .all(ROBINHOOD_ORDERS_SOURCE_SYSTEM) as { account_type: string | null; last: string | null }[]
  // The filename token is the strategy name lowercased to fit the filename
  // grammar ("midterm" for "Mid-term"), so the two are matched the same way.
  const byToken = new Map<string, string>()
  for (const row of rows) {
    if (!row.account_type) continue
    byToken.set(row.account_type.toLowerCase().replace(/[^a-z]/g, ''), row.account_type)

  }
  for (const account of snapshot?.accounts ?? []) {
    if (account.nickname) byToken.set(String(account.nickname).toLowerCase().replace(/[^a-z]/g,''), String(account.nickname))
  }
  // A period ending after today is a typo in a hand-typed name, not coverage;
  // trusting it would mark the account current until that day arrives.
  const today = new Date().toISOString().slice(0, 10)
  for (const source of sourceRows) {
    const period = robinhoodCsvPeriodEnd(String(source.filename ?? ''))
    const account = period && byToken.get(period.account)
    if (account && period.end <= today) raise(account, period.end)
  }
  return through
}

/**
 * "Robinhood Mid-term · 1234" for a folded account; the plain label otherwise.
 * Separated by spaces, not wrapped in brackets, so the briefing summary's
 * account masking reads the number as the bare token it already knows.
 */
function robinhoodAccountLabel(key: string, names: string[]) {
  const primary = names.find((name) => name === `Robinhood ${key}`)
  if (!primary) return names.join(' / ')
  const others = names.filter((name) => name !== primary).map((name) => name.replace(/^Robinhood\s+/, ''))
  return [primary, ...others].join(' · ')
}

/**
 * Translate the ingest's source and validation evidence into an account-level
 * checklist. File fingerprints answer “did the file change?”; this answers
 * the operator's separate question: “how far through the account's activity
 * have the numbers actually reached, and what should I obtain next?”
 */
export function getBrokerageAccountHints(): Map<string, { suffix: string | null; retired: boolean }> {
  const map = loadAccountMap(config.stockAccountMapPath)
  const retired = retiredBrokerageAccounts(map.brokerageAccounts)
  const hints = new Map<string, { suffix: string | null; retired: boolean }>()
  for (const entry of map.brokerageAccounts ?? []) {
    const label = brokerageAccountLabel(entry)
    if (!label) continue
    const number = String(entry.accountNumber ?? '').replace(/[^A-Za-z0-9]/g, '')
    hints.set(label, { suffix: number.length >= 4 ? `…${number.slice(-4)}` : null, retired: retired.has(label) })
  }
  return hints
}

type ConfirmedSourceCoverage = { scope: string; institution: string; account: string; kind: string; through_date: string; empty_holdings: number }

function confirmedSourceCoverage(conn: Database.Database): ConfirmedSourceCoverage[] {
  if (!conn.prepare("select 1 from sqlite_master where type = 'table' and name = 'source_coverage_confirmations'").get()) return []
  return conn.prepare('select scope, institution, account, kind, through_date, empty_holdings from source_coverage_confirmations').all() as ConfirmedSourceCoverage[]
}

export function getAccountCoverage(): AccountCoverageSummary {
  const conn = db()
  try {
    const sourceRows = conn.prepare('select * from source_files order by name').all() as any[]
    const confirmations = confirmedSourceCoverage(conn)
    const holdingRows = conn
      .prepare(`select market, coalesce(brokerage, 'Unknown') as brokerage, account, account_type, max(as_of_date) as covered_through
                from holdings where ${STOCK_WRAPPER_SQL} group by market, brokerage, account, account_type`)
      .all() as CoverageDbRow[]
    const transactionRows = conn
      .prepare(`select market, coalesce(brokerage, 'Unknown') as brokerage, account, account_type, max(date) as covered_through
                from transactions group by market, brokerage, account, account_type`)
      .all() as CoverageDbRow[]
    // The period end each Korean 거래내역서 declares, per account, written by
    // extract-kr-statements.py beside its TSVs. This is what a KR account's
    // statement actually covers. The newest open tax lot, used here before, is
    // not: 삼성증권 never holds an open lot (every vest moves straight to Toss),
    // so its coverage read as its last vest, weeks before the statement's own
    // end; and 토스증권's lots include fills bridged from the Open API, so its
    // "statement" date ran ahead of the statement.
    const krStatementMetadata = readJson(path.join(config.stockKrStatementsDir, 'as-of.json'))
    const cryptoActivity = readJson(config.stockCryptoActivityPath)
    const checkRows = conn.prepare('select name, detail, status from validation_checks').all() as { name: string; detail: string; status: string }[]
    const checks = new Map(checkRows.map((row) => [row.name, row]))
    const robinhoodSnapshot = readJson(config.stockRobinhoodSnapshotPath)
    const robinhoodAccount = robinhoodAccountResolver(robinhoodSnapshot, transactionRows)
    const robinhoodCsvThrough = robinhoodCsvCoverage(conn, sourceRows, robinhoodSnapshot)
    // Written by the ingest per account (the strategy name, which is the
    // Robinhood coverage key). Absent from a database older than the table.
    const missingDisposalsByAccount = new Map<string, string[]>()
    if (conn.prepare("select 1 from sqlite_master where type = 'table' and name = 'missing_disposals'").get()) {
      for (const row of conn
        .prepare('select brokerage, account_type, ticker from missing_disposals order by ticker')
        .all() as { brokerage: string; account_type: string; ticker: string }[]) {
        const key = `${row.brokerage}|${row.account_type}`
        missingDisposalsByAccount.set(key, [...(missingDisposalsByAccount.get(key) ?? []), row.ticker])
      }
    }
    const coverageKey = (row: CoverageDbRow) => {
      if (row.market === 'US' && row.brokerage === 'Robinhood') return `US|Robinhood|${robinhoodAccount(row)}`
      return `${row.market}|${row.brokerage}|${row.account}`
    }
    const holdingsByKey = new Map<string, (typeof holdingRows)[number]>()
    const txByKey = new Map<string, (typeof transactionRows)[number]>()
    const accountNames = new Map<string, Set<string>>()
    for (const row of holdingRows) {
      const key = coverageKey(row)
      accountNames.set(key, (accountNames.get(key) ?? new Set()).add(row.account))
      const previous = holdingsByKey.get(key)
      if (!previous || String(row.covered_through ?? '') > String(previous.covered_through ?? '')) holdingsByKey.set(key, row)
    }
    for (const row of transactionRows) {
      const key = coverageKey(row)
      accountNames.set(key, (accountNames.get(key) ?? new Set()).add(row.account))
      const previous = txByKey.get(key)
      if (!previous || String(row.covered_through ?? '') > String(previous.covered_through ?? '')) txByKey.set(key, row)
    }
    const accountHints = getBrokerageAccountHints()
    // Declared quiet statements and registered accounts remain visible without rows.
    const registered = [...accountHints.keys(), ...Object.keys(krStatementMetadata?.statementPeriods?.accounts ?? {})]
      .filter(account => !SUPPLEMENTARY_KR_ACCOUNT.test(account))
      .map(account => ({ market: 'KR', brokerage: account.includes('미래에셋') ? '미래에셋증권' : account.includes('삼성') ? '삼성증권' : account.includes('토스') ? '토스증권' : '', account, account_type: null, covered_through: null }))
      .filter(row => row.brokerage)
    for (const entry of robinhoodSnapshot?.accounts ?? []) {
      if (entry.nickname) registered.push({market:'US',brokerage:'Robinhood',account:`Robinhood ${entry.nickname}`,account_type:entry.nickname,covered_through:null})
    }
    for (const receipt of confirmations.filter(row => row.scope === 'investment')) registered.push({market:'US',brokerage:receipt.institution,account:receipt.account,account_type:null,covered_through:null})
    for (const doc of cryptoActivity?.documents ?? []) {
      if (['bithumb_statement','robinhood_crypto_statement'].includes(doc.category) && doc.venue && doc.account) registered.push({market:'CRYPTO',brokerage:doc.venue,account:doc.account,account_type:null,covered_through:null})
    }
    for (const row of registered) accountNames.set(coverageKey(row), (accountNames.get(coverageKey(row)) ?? new Set()).add(row.account))
    const keys = new Set([...holdingRows, ...transactionRows, ...registered].map(coverageKey))
    const rows: AccountCoverage[] = []

    for (const key of keys) {
      const [market, brokerage, rawAccount] = key.split('|')
      const holding = holdingsByKey.get(key)
      const transaction = txByKey.get(key)
      const names = [...(accountNames.get(key) ?? new Set<string>())]
      const account = (market === 'US' && brokerage === 'Robinhood' ? robinhoodAccountLabel(rawAccount, names) : names.join(' / ')) || rawAccount || brokerage
      const hint = accountHints.get(account)
      if (hint?.retired) continue
      let sources: AccountCoverageSource[] = []
      let missingDisposals: string[] = []
      let coveredThrough = isoDate(holding?.covered_through ?? transaction?.covered_through)
      let apiCoveredThrough: string | null = null
      const statementPeriodEvidence = readStatementPeriodEvidence(market === 'KR' ? krStatementMetadata : null, account)
      const statementCoveredThrough = market === 'KR' && statementPeriodEvidence.periodEnd && statementPeriodEvidence.periodEnd <= new Date().toISOString().slice(0,10) ? statementPeriodEvidence.periodEnd : null
      let maxLagDays = market === 'US' ? 14 : market === 'CRYPTO' ? 35 : 35
      let method: AccountCoverage['method'] = 'inbox'
      let requiredArtifact = '최근 거래내역서'
      let artifacts: CoverageArtifact[] = [{ code: 'KR_STATEMENT' }]
      let format = 'PDF'
      let destination = 'kr-statements/'
      let action: CoverageAction = { code: 'DOWNLOAD_TO_INBOX' }
      let detail: CoverageDetail = { code: 'STATEMENT_PERIOD_END' }
      const brokerLower = brokerage.toLowerCase()

      if (market === 'KR') coveredThrough = statementCoveredThrough

      if (market === 'US' && brokerLower === 'robinhood') {
        // Two artifacts, aging separately. The snapshot gives positions and lots;
        // the CSVs give the trades the replay checks walk. Reading the snapshot
        // alone, a freshly regenerated one marked every account current while
        // its CSVs stopped two months earlier, and the ingest failed on sales
        // with no disposal behind them — so the account is only as current as
        // the older of the two, and each says what to do about itself.
        const snapshotDate =
          strictIsoDate(String(robinhoodSnapshot?.fetchedAt ?? '').slice(0,10))
        sources = [coverageSource({
          label: 'MCP',
          method: 'mcp',
          coveredThrough: snapshotDate,
          maxLagDays: 7,
          requiredArtifact: 'Robinhood MCP snapshot + tax lots',
          artifact: { code: 'ROBINHOOD_MCP_SNAPSHOT' },
          destination: 'data/robinhood-snapshot.json',
        })]
        // An account the CSVs do not know by name (a holdings label with no
        // snapshot to translate it) keeps the snapshot alone, as before, rather
        // than reporting transactions it may well have under another label.
        if (transaction || robinhoodCsvThrough.has(rawAccount) || robinhoodSnapshot?.accounts?.some((entry:any) => entry.nickname === rawAccount)) {
          const token = rawAccount.toLowerCase().replace(/[^a-z]/g, '')
          const csv = coverageSource({
            label: 'CSV',
            method: 'manual',
            coveredThrough: robinhoodCsvThrough.get(rawAccount) ?? null,
            maxLagDays: 14,
            requiredArtifact: 'Robinhood transactions CSV',
            artifact: { code: 'ROBINHOOD_TRANSACTIONS_CSV' },
            // The export names no account, so the file is named by hand; the
            // window shape is what the ingest reads beside the year-to-date.
            destination: `us-transactions/robinhood-transactions-${token}-YYYYMMDD-YYYYMMDD.csv`,
          })
          missingDisposals = missingDisposalsByAccount.get(`${brokerage}|${rawAccount}`) ?? []
          sources.push(missingDisposals.length ? { ...csv, status: 'action_needed', missingDisposals } : !csv.coveredThrough ? {...csv,status:'unconfirmed'} : csv)
        }
        const behind = worstSource(sources)
        method = behind.method
        requiredArtifact = sources.map((source) => source.requiredArtifact).join(' + ')
        artifacts = sources.map((source) => source.artifact)
        format = sources.length > 1 ? 'JSON + CSV' : 'JSON'
        destination = sources.length > 1 ? 'data/robinhood-snapshot.json + us-transactions/' : 'data/robinhood-snapshot.json'
        coveredThrough = behind.coveredThrough
        maxLagDays = behind.maxLagDays
        // The missing-disposal prefix is rendered by the page from missingDisposals.
        action = { code: sources.length > 1 ? 'ROBINHOOD_SNAPSHOT_AND_CSV' : 'ROBINHOOD_SNAPSHOT' }
        detail = sources.length > 1
          ? { code: 'ROBINHOOD_OLDER_OF_TWO' }
          : { code: 'ROBINHOOD_SNAPSHOT_FETCHED_AT', checkDetail: checks.get('robinhood_snapshot_fresh')?.detail }
      } else if (market === 'US') {
        requiredArtifact = `${brokerage} holdings CSV + transactions CSV`
        artifacts = [{ code: 'US_HOLDINGS_AND_TRANSACTIONS_CSV', brokerage }]
        format = 'CSV × 2'
        destination = 'us-holdings/ + us-transactions/'
        action = { code: 'US_HOLDINGS_AND_TRANSACTIONS', brokerage }
        detail = { code: 'OLDER_OF_TWO_CSVS' }
        const confirmed = confirmations.filter(row => row.scope === 'investment' && row.institution === brokerage && names.includes(row.account))
        const confirmedDate = (kind: string) => confirmed.filter(row => row.kind === kind).map(row => row.through_date).sort().at(-1)
        const dates = [latestOf(confirmedDate('holdings'), holding?.covered_through), confirmedDate('transactions')]
        if (confirmed.length) detail = { code: 'USER_CONFIRMED_QUERY_END' }
        coveredThrough = dates.every(Boolean) ? (dates as string[]).sort()[0] : null
      } else if (market === 'CRYPTO' && brokerLower === 'bithumb') {
        requiredArtifact = '빗썸 거래내역확인서 PDF + 기간별 거래내역 XLSX'
        artifacts = [{ code: 'BITHUMB_PDF_AND_XLSX' }]
        format = 'PDF + XLSX'
        destination = 'crypto-bithumb/'
        maxLagDays = 14
        // Crypto holdings are derived with a quote's as-of date, which can be
        // today even when no recent activity occurred. The PDF's declared
        // full-scope, contiguous query periods establish coverage instead.
        coveredThrough = cryptoStatementCoverageEnd(cryptoActivity, {venue: brokerage, account: rawAccount, category: 'bithumb_statement', today: new Date().toISOString().slice(0, 10)})
        action = { code: 'BITHUMB_SAME_PERIOD' }
        detail = { code: 'BITHUMB_DECLARED_PERIODS' }
      } else if (market === 'CRYPTO') {
        requiredArtifact = 'Robinhood Crypto monthly statement'
        artifacts = [{ code: 'ROBINHOOD_CRYPTO_STATEMENT' }]
        format = 'PDF'
        destination = 'crypto-robinhood/'
        coveredThrough = cryptoStatementCoverageEnd(cryptoActivity, {venue: brokerage, account: rawAccount, category: 'robinhood_crypto_statement', today: new Date().toISOString().slice(0, 10)})
        action = { code: 'CRYPTO_MONTHLY_STATEMENT' }
        detail = { code: 'MONTHLY_STATEMENT_CONTINUITY' }
      } else if (market === 'KR' && (brokerLower.includes('toss') || brokerLower.includes('토스'))) {
        method = 'mixed'
        requiredArtifact = '토스증권 거래내역서 PDF (Open API 보완)'
        artifacts = [{ code: 'TOSS_STATEMENT_WITH_API' }]
        maxLagDays = 35
        action = { code: 'TOSS_API_OR_STATEMENT' }
        detail = { code: 'TOSS_STATEMENT_AND_API', checkDetail: checks.get('toss_positions_fresh')?.detail }
        const api = readJson(config.stockTossSnapshotPath)
        apiCoveredThrough = api?.accounts?.length ? strictIsoDate(String(api.fetchedAt ?? '').slice(0, 10)) : null
        // The API fills the days after the statement, so the account is as current
        // as the newer of the two. The download range below still starts from the
        // statement, since a 거래내역서 is what a download would replace.
        coveredThrough = [statementCoveredThrough, apiCoveredThrough].filter(Boolean).sort().at(-1) ?? null
      } else if (market === 'KR' && brokerLower.includes('삼성')) {
        requiredArtifact = '삼성증권 주식보상 계좌거래내역서'
        artifacts = [{ code: 'SAMSUNG_STOCK_COMP_STATEMENT' }]
        maxLagDays = 120
        action = { code: 'SAMSUNG_STOCK_COMP' }
        detail = { code: 'STATEMENT_PERIOD_END', checkDetail: checks.get('samsung_statement_fresh')?.detail }
      } else if (market === 'KR') {
        // This text leaves the machine (briefing summary, Telegram reminder, CLI),
        // so it names the account masked; the typed codes keep the raw label.
        requiredArtifact = `${brokerage} ${maskAccountLabel(account)} 거래내역증명서`
        artifacts = [{ code: 'KR_CERTIFICATE', brokerage, account }]
        action = { code: 'KR_CERTIFICATE', brokerage, account }
        coveredThrough = statementCoveredThrough
      }

      const lagDays = calendarAgeDays(coveredThrough)
      // Ask for one day before the last covered date so the next export has a
      // deliberate overlap and cannot hide an edge-of-window transaction. With
      // separate sources, the one that is downloaded is the one that has a start.
      const downloadFrom = sources.length
        ? sources.find((source) => source.method !== 'mcp')?.downloadFrom ?? null
        : subtractCalendarDays(method === 'mixed' ? statementCoveredThrough ?? coveredThrough : coveredThrough, 1)
      const apiLagDays = calendarAgeDays(apiCoveredThrough)
      const statementLagDays = calendarAgeDays(statementCoveredThrough)
      const overdueDays = lagDays == null ? null : Math.max(0, lagDays - maxLagDays)
      const status = sources.length ? worstSource(sources).status : coveredThrough ? coverageStatus(lagDays, maxLagDays) : (holding || transaction ? 'unconfirmed' : 'missing')
      if (status === 'current') action = { code: 'NONE_NEEDED' }
      if (status === 'due_soon') action = { code: 'NONE_NEEDED_DUE_SOON' }
      if (status === 'unconfirmed') {
        detail = { code: 'UNCONFIRMED_PERIOD', lastTransaction: isoDate(transaction?.covered_through) }
        action = { code: 'CONFIRM_QUERY_END' }
        // Read by the reminder and the CLI only; the page renders `action`.
        requiredArtifact = '조회기간 확인'
      }
      const sourceNeedles = [brokerLower.replace(/증권|\s+/g, ''), account.toLowerCase().replace(/\s+/g, '')]
      rows.push({
        id: key,
        market,
        brokerage,
        account: hint?.suffix ? `${account} · ${hint.suffix}` : account,
        coveredThrough,
        downloadFrom,
        lagDays,
        apiCoveredThrough,
        apiLagDays,
        statementCoveredThrough,
        // Only parser-recorded receipts; legacy as-of pins/transaction fallbacks are independent.
        statementPeriodEnd: statementPeriodEvidence.periodEnd,
        statementPeriodEvidence,
        statementLagDays,
        maxLagDays,
        overdueDays,
        status,
        method,
        requiredArtifact,
        artifacts,
        format,
        destination,
        lastFile: latestSourceFilename(sourceRows, sourceNeedles),
        action,
        detail,
        sources,
        missingDisposals,
      })
    }

    rows.sort((a, b) => {
      const score = { action_needed: 0, missing: 1, unconfirmed: 1, due_soon: 2, current: 3 }
      return score[a.status] - score[b.status] || (b.lagDays ?? 999) - (a.lagDays ?? 999) || a.brokerage.localeCompare(b.brokerage)
    })
    return {
      rows,
      actionNeeded: rows.filter((row) => row.status === 'action_needed' || row.status === 'missing' || row.status === 'unconfirmed').length,
      dueSoon: rows.filter((row) => row.status === 'due_soon').length,
      current: rows.filter((row) => row.status === 'current').length,
      generatedAt: new Date().toISOString(),
    }
  } finally {
    conn.close()
  }
}

/**
 * Every account in the database, with the first and last date each table
 * reaches for it. Tax lots span from the oldest open acquisition to the
 * snapshot that listed them; the other tables span their own date column.
 */
export function getAccountDataRanges(): AccountDataRange[] {
  const conn = db()
  try {
    // /accounts lists every account, pensions included, so it reads the tables
    // behind the stock-only views.
    const spans: {
      kind: RangeKind
      table: 'holdings' | 'tax_lots' | 'transactions' | 'dividends' | 'realized_lots'
      start: string
      end: string
      type: string
    }[] = [
      { kind: 'transactions', table: 'transactions', start: 'date', end: 'date', type: 'account_type' },
      { kind: 'dividends', table: 'dividends', start: 'date', end: 'date', type: 'account_type' },
      { kind: 'holdings', table: 'holdings', start: 'as_of_date', end: 'as_of_date', type: 'account_type' },
      { kind: 'lots', table: 'tax_lots', start: 'acquired_date', end: 'as_of_date', type: 'account_type' },
      { kind: 'realized', table: 'realized_lots', start: 'sold_date', end: 'sold_date', type: 'null' },
    ]
    const rows: RangeRow[] = []
    for (const span of spans) {
      const table = allAssetsTable(conn, span.table)
      const columns = new Set((conn.prepare(`pragma table_info(${table})`).all() as { name: string }[]).map((column) => column.name))
      // A database older than the wrapper and asset-class columns holds stock rows only.
      const assetType = [
        columns.has('account_wrapper') ? `when ${PENSION_ROW_SQL} then 'pension'` : '',
        columns.has('asset_class') ? `when ${GOLD_ROW_SQL} then 'gold'` : '',
      ].join(' ')
      const assetTypeSql = assetType.trim() ? `case ${assetType} else 'stock' end` : `'stock'`
      const found = conn
        .prepare(
          `select market, coalesce(brokerage, 'Unknown') as brokerage, account, max(${span.type}) as account_type, ${assetTypeSql} as asset_type,
                  min(${span.start}) as start, max(${span.end}) as end, count(*) as count
             from ${table} group by market, brokerage, account, asset_type`
        )
        .all() as { market: string; brokerage: string; account: string; account_type: string | null; asset_type: AssetType; start: string | null; end: string | null; count: number }[]
      for (const row of found) {
        rows.push({
          kind: span.kind,
          market: row.market,
          brokerage: row.brokerage,
          account: row.account,
          accountType: row.account_type || null,
          start: isoDate(row.start),
          end: isoDate(row.end),
          count: row.count,
          assetType: row.asset_type,
        })
      }
    }
    const hasBalances = conn.prepare("select 1 from sqlite_master where type = 'table' and name = 'cash_balances'").get()
    const balanceSpans = hasBalances
      ? (conn
          .prepare(
            `select 'CASH' as market, institution as brokerage, account, max(kind) as account_type,
                    min(as_of_date) as start, max(as_of_date) as end, count(*) as count
               from cash_balances group by institution, account`
          )
          .all() as { market: string; brokerage: string; account: string; account_type: string | null; start: string | null; end: string | null; count: number }[])
      : []
    for (const row of balanceSpans) {
      rows.push({ kind: 'balances', market: row.market, brokerage: row.brokerage, account: row.account, accountType: row.account_type, start: isoDate(row.start), end: isoDate(row.end), count: row.count })
    }
    for (const receipt of confirmedSourceCoverage(conn)) {
      if (receipt.scope !== 'investment' || receipt.kind !== 'holdings' || !receipt.empty_holdings) continue
      if (rows.some(row => row.kind === 'holdings' && row.market === 'US' && row.brokerage === receipt.institution && row.count > 0 && String(row.end) >= receipt.through_date)) continue
      rows.push({kind:'holdings',market:'US',brokerage:receipt.institution,account:receipt.account,accountType:null,start:receipt.through_date,end:receipt.through_date,count:0})
    }
    return groupAccountRanges(rows)
  } finally {
    conn.close()
  }
}

export type SupplementaryCoverageKind = 'deposit' | 'cma' | 'pension' | 'gold' | 'gold_price'

export type SupplementaryCoverageRow = {
  kind: SupplementaryCoverageKind
  label: string
  latestDate: string | null
  lagDays: number | null
  maxLagDays: number
  status: AccountCoverageStatus
  /** Existing source status captured before historical-gap action overrides. Absent in older producers. */
  freshnessStatus?: AccountCoverageStatus
  /** What to file next, in the reminder's words. */
  action: string
  historyGap?: { from: string; to: string }
  staleWithHistoryGap?: boolean
}

export type SupplementaryCoverage = {
  rows: SupplementaryCoverageRow[]
  /** Names of the failing `supplementary` validation checks. */
  failingChecks: string[]
}

/** Days each kind may go without a newer file before the reminder names it. */
const SUPPLEMENTARY_MAX_LAG_DAYS: Record<SupplementaryCoverageKind, number> = {
  deposit: 30,
  cma: 30,
  pension: 180,
  gold: 90,
  gold_price: 7,
}

/**
 * How far each supplementary asset's files reach: one row per cash account (less
 * the ones the map marks `retired` or `retiredOn`), per
 * pension account in the map, per gold account, and one for the gold price.
 * Dates, labels and status only, never an amount: this feeds the weekly
 * reminder, which leaves the machine. Deposits, pensions and gold have no
 * download schedule of their own, so like the broker statements they go stale
 * only when nobody files the next export, and nothing said so.
 */
/** The latest ISO date among the given ones, ignoring nulls. */
function latestOf(...dates: (string | null | undefined)[]): string | null {
  return dates.filter((d): d is string => Boolean(d)).sort().at(-1) ?? null
}

export function getSupplementaryCoverage(): SupplementaryCoverage {
  const conn = db()
  try {
    const hasTable = (name: string) =>
      Boolean(conn.prepare("select 1 from sqlite_master where type = 'table' and name = ?").get(name))
    const hasColumn = (table: string, column: string) =>
      (conn.prepare(`pragma table_info(${table})`).all() as { name: string }[]).some((c) => c.name === column)
    const rows: SupplementaryCoverageRow[] = []
    const push = (kind: SupplementaryCoverageKind, label: string, latest: string | null, action: string, unconfirmed = false) => {
      const latestDate = isoDate(latest)
      const lagDays = calendarAgeDays(latestDate)
      const maxLagDays = SUPPLEMENTARY_MAX_LAG_DAYS[kind]
      const status = unconfirmed && !latestDate ? 'unconfirmed' : coverageStatus(lagDays, maxLagDays)
      rows.push({ kind, label, latestDate, lagDays, maxLagDays, status, freshnessStatus: status, action: status === 'current' ? '추가 자료 필요 없음' : status === 'due_soon' ? '현재 추가 자료 필요 없음 · 곧 갱신 예정' : action })
    }

    // The map's retired accounts, and its pension list. An unreadable map is the
    // ingest's failure to report; here it means none of either.
    let accountMap: ReturnType<typeof loadAccountMap> | null = null
    try {
      accountMap = loadAccountMap(config.stockAccountMapPath)
    } catch {
      accountMap = null
    }
    const retired = retiredBankAccounts(accountMap?.bankAccounts)
    const seenBanks = new Set<string>()
    const confirmations = confirmedSourceCoverage(conn)
    const declaredBanks = hasTable('bank_statement_coverage') ? conn.prepare('select institution,account,period_start,period_end from bank_statement_coverage').all() as {institution:string;account:string;period_start:string|null;period_end:string}[] : []
    const bankEnd = (institution:string,account:string) => latestOf(
      ...declaredBanks.filter(row => row.institution === institution && bankAccountGroup(accountMap?.bankAccounts,institution,row.account) === bankAccountGroup(accountMap?.bankAccounts,institution,account)).map(row => row.period_end),
      ...confirmations.filter(row => row.scope === 'bank' && row.kind === 'transactions' && row.institution === institution && row.account === account).map(row => row.through_date))
    const bankAction = (label:string,latest:string|null) => latest ? `${label} 거래내역을 ${latest} ~ ${portfolioToday()} 기간으로 받아 inbox에 넣으세요` : `${label} 기존 자료의 조회 종료일을 확인해주세요. 마지막 거래일로 다운로드 필요 여부를 판단하지 않습니다.`

    if (hasTable('cash_balances')) {
      const cash = conn
        .prepare(
          `select institution, account, max(case when kind = 'cma' then 1 else 0 end) as isCma, max(as_of_date) as latest,
                  ${hasColumn('cash_balances', 'source') ? 'group_concat(distinct source)' : 'null'} as sources
             from cash_balances group by institution, account order by institution, account`
        )
        .all() as { institution: string; account: string; isCma: number; latest: string | null; sources: string | null }[]
      for (const row of cash) {
        // A closed account has nothing more to download. A multi-currency account's
        // per-currency series are retired by its one entry.
        if (retired.has(`${row.institution}|${bankAccountGroup(accountMap?.bankAccounts, row.institution, row.account)}`)) continue
        seenBanks.add(`${row.institution}|${bankAccountGroup(accountMap?.bankAccounts, row.institution, row.account)}`)
        const label = `${row.institution} ${row.account}`
        // Neither a balance observation nor a row-derived filename proves a query end.
        const latest = bankEnd(row.institution,row.account)
        push(row.isCma ? 'cma' : 'deposit', label, latest, bankAction(label,latest), true)
      }
    }

    // Empty but successfully parsed statements still establish query coverage.
    for (const row of [...declaredBanks,...confirmations.filter(row => row.scope === 'bank' && row.kind === 'transactions').map(row => ({institution:row.institution,account:row.account,period_end:row.through_date}))]) {
      const key = `${row.institution}|${bankAccountGroup(accountMap?.bankAccounts,row.institution,row.account)}`
      if (retired.has(key) || seenBanks.has(key)) continue
      const label = `${row.institution} ${row.account}`
      const entry = accountMap?.bankAccounts?.find((entry: BankAccountEntry) => entry.institution === row.institution && bankAccountGroup(accountMap?.bankAccounts,row.institution,row.account) === bankAccountName(entry))
      const latest = bankEnd(row.institution,row.account)
      push(entry?.kind === 'cma' ? 'cma' : 'deposit',label,latest,bankAction(label,latest),true)
      seenBanks.add(key)
    }

    for (const entry of accountMap?.bankAccounts ?? []) {
      if (!entry?.institution) continue
      const name = bankAccountName(entry)
      const key = `${entry.institution}|${name}`
      const hanaLedgerKey = entry.institution === 'hana' && entry.kind === 'fx' ? 'Hana Bank|USD account' : null
      if (retired.has(key) || seenBanks.has(key) || (hanaLedgerKey && seenBanks.has(hanaLedgerKey))) continue
      const label = `${entry.institution} ${name}`
      push(entry.kind === 'cma' ? 'cma' : 'deposit', label, null, `${label} 거래내역을 가능한 전체 기간 ~ ${portfolioToday()}까지 받아 inbox에 넣으세요`)
      seenBanks.add(key)
    }

    // Explicitly requested historical coverage is separate from freshness.
    for (const entry of accountMap?.bankAccounts ?? []) {
      const start = strictIsoDate(entry.historyFrom)
      if (!start || !entry.institution) continue
      const institution = String(entry.institution)
      const name = bankAccountName(entry)
      const row = rows.find(item => item.label === `${institution} ${name}`)
      if (!row) continue
      const periods = declaredBanks.filter(item => item.institution === institution && bankAccountGroup(accountMap?.bankAccounts, institution, item.account) === name && strictIsoDate(item.period_start) && strictIsoDate(item.period_end)).sort((a,b) => String(a.period_start).localeCompare(String(b.period_start)))
      if (!periods.length) continue
      let cursor = start
      for (const period of periods) {
        if (period.period_end < cursor) continue
        if (period.period_start! > cursor) {
          const before = new Date(`${period.period_start}T00:00:00Z`); before.setUTCDate(before.getUTCDate() - 1)
          row.historyGap = { from: cursor, to: before.toISOString().slice(0,10) }
          row.staleWithHistoryGap = row.status === 'action_needed'
          const freshnessAction = row.staleWithHistoryGap ? ` ${row.action}` : ''
          row.status = 'action_needed'
          row.action = `${row.label} 거래내역을 ${row.historyGap.from} ~ ${row.historyGap.to} 기간으로 받아 inbox에 넣으세요.${freshnessAction}`
          break
        }
        const next = new Date(`${period.period_end}T00:00:00Z`); next.setUTCDate(next.getUTCDate() + 1); cursor = next.toISOString().slice(0,10)
      }
    }

    // Every pension account the map lists, filed or not: one with no snapshot yet
    // is 'missing', which is the reminder's whole point.
    // A closed or token-less entry (a child's retired account) is known, never reminded.
    // A child's account is listed under its owner's label, on the same cadence.
    const pensionAccounts: { token?: unknown; account?: unknown; wrapper?: unknown; owner?: unknown; ownerLabel?: unknown; bankSaladCash?: unknown }[] = (
      accountMap?.pensionAccounts ?? []
    ).filter(isActivePensionEntry)
    const snapshotStmt = hasTable('holdings_all')
      ? conn.prepare(
          `select max(as_of_date) as latest from holdings_all where account = ? and (? is null or account_wrapper = ?) and ${PENSION_ROW_SQL}`
        )
      : null
    for (const entry of pensionAccounts) {
      const token = String(entry?.token ?? '').trim()
      const account = String(entry?.account ?? '').trim()
      if (!token || !account) continue
      const wrapper = String(entry?.wrapper ?? '').trim() || null
      const snapshotSources = hasTable('source_files') ? conn.prepare('select filename from source_files where name like ?').all(`pension:${token}-holdings-%`) as {filename:string}[] : []
      const snapshotDates = snapshotSources.flatMap(row => {
        const match = row.filename.match(/-holdings-(\d{4})(\d{2})(\d{2})\.csv$/)
        const day = match && strictIsoDate(`${match[1]}-${match[2]}-${match[3]}`)
        return day && day <= new Date().toISOString().slice(0,10) ? [day] : []
      })
      const latest = latestOf((snapshotStmt?.get(account, wrapper, wrapper) as { latest: string | null } | undefined)?.latest, ...snapshotDates)
      const owner = String(entry?.owner ?? '').trim()
      const ownerLabel = String(entry?.ownerLabel ?? '').trim()
      const label = owner && owner !== 'self' ? `${ownerLabel || owner} ${account}` : account
      push('pension', label, latest, entry?.bankSaladCash
        ? `${label} 잔고가 들어 있는 뱅크샐러드 엑셀을 내보내 inbox에 넣으세요`
        : `${label} 보유 현황을 캡처해 pension/${token}-holdings-YYYYMMDD.csv로 넣으세요`)
    }

    // Gold certificate periods are independent of whether any trade occurred.
    const krMetadata = hasTable('transactions_all') ? readJson(path.join(config.stockKrStatementsDir,'as-of.json')) : null
    const goldAccounts = new Set(Object.keys(krMetadata?.statementPeriods?.accounts ?? {}).filter(account => account.includes('금현물')))
    if (hasTable('transactions_all')) for (const row of conn.prepare(`select distinct account from transactions_all where ${GOLD_ROW_SQL}`).all() as {account:string}[]) goldAccounts.add(row.account)
    for (const account of goldAccounts) {
      const declaredEnd = readStatementPeriodEvidence(krMetadata,account).periodEnd
      const latest = declaredEnd && declaredEnd <= new Date().toISOString().slice(0,10) ? declaredEnd : null
      push('gold',account,latest,latest ? `${account} 금현물 거래내역증명서를 ${latest} ~ ${portfolioToday()} 기간으로 받아 inbox에 넣으세요` : `${account} 기존 증명서의 조회 종료일을 확인해주세요`,true)
    }
    const holdsGold = hasTable('holdings_all') && Boolean(conn.prepare(`select 1 from holdings_all where ${GOLD_ROW_SQL} limit 1`).get())
    if (holdsGold) {
      const latest = hasTable('gold_prices')
        ? ((conn.prepare('select max(date) as latest from gold_prices').get() as { latest: string | null }).latest ?? null)
        : null
      push('gold_price', 'KRX 금 시세', latest, 'KRX 금 시세를 갱신하세요 (pnpm fetch:gold-price)')
    }

    const failingChecks = hasTable('validation_checks')
      ? (
          conn
            .prepare(`select name from validation_checks where status != 'pass' and ${checkScopeSql(conn)} = 'supplementary' order by name`)
            .all() as { name: string }[]
        ).map((row) => row.name)
      : []
    return { rows, failingChecks }
  } finally {
    conn.close()
  }
}

/**
 * Every declared or confirmed period each account's sources cover, for the
 * coverage calendar (lib/application/coverage-calendar.ts decides what a month
 * shows). Bank and CMA rows are the supplementary adapter's bank rows, in its
 * order and with its retired accounts dropped; investment rows are the Korean
 * statement receipts; crypto rows are the accepted crypto statements. Only an
 * eight-character hash prefix and a masked file name leave this function.
 */
export function getCoveragePeriods(): CoverageCalendarRowInput[] {
  const conn = db()
  try {
    const hasTable = (name: string) =>
      Boolean(conn.prepare("select 1 from sqlite_master where type = 'table' and name = ?").get(name))
    let accountMap: ReturnType<typeof loadAccountMap> | null = null
    try {
      accountMap = loadAccountMap(config.stockAccountMapPath)
    } catch {
      accountMap = null
    }
    const entries: BankAccountEntry[] | undefined = accountMap?.bankAccounts
    const group = (institution: string, account: string) => bankAccountGroup(entries, institution, account)
    const prefix = (sha256: unknown) => String(sha256 ?? '').slice(0, 8)

    // Bank and CMA: the keys getSupplementaryCoverage collects, in its order.
    const retired = retiredBankAccounts(entries)
    const declaredBanks = hasTable('bank_statement_coverage')
      ? (conn.prepare('select institution, account, source, period_start, period_end, sha256 from bank_statement_coverage').all() as { institution: string; account: string; source: string; period_start: string | null; period_end: string; sha256: string }[])
      : []
    const bankConfirmations = hasTable('source_coverage_confirmations')
      ? (conn.prepare("select institution, account, through_date, source, sha256 from source_coverage_confirmations where scope = 'bank' and kind = 'transactions'").all() as { institution: string; account: string; through_date: string; source: string; sha256: string }[])
      : []
    const bankKeys: { institution: string; name: string }[] = []
    const seenBanks = new Set<string>()
    const addBank = (institution: string, name: string) => {
      const key = `${institution}|${name}`
      if (retired.has(key) || seenBanks.has(key)) return
      seenBanks.add(key)
      bankKeys.push({ institution, name })
    }
    if (hasTable('cash_balances')) {
      for (const row of conn.prepare('select institution, account from cash_balances group by institution, account order by institution, account').all() as { institution: string; account: string }[]) {
        addBank(row.institution, group(row.institution, row.account))
      }
    }
    for (const row of [...declaredBanks, ...bankConfirmations]) addBank(row.institution, group(row.institution, row.account))
    for (const entry of entries ?? []) {
      if (!entry?.institution) continue
      const hanaLedgerKey = entry.institution === 'hana' && entry.kind === 'fx' ? 'Hana Bank|USD account' : null
      if (hanaLedgerKey && seenBanks.has(hanaLedgerKey)) continue
      addBank(String(entry.institution), bankAccountName(entry))
    }
    const rows: CoverageCalendarRowInput[] = bankKeys.map(({ institution, name }) => {
      const periods: CoveragePeriod[] = [
        ...declaredBanks
          .filter((row) => row.institution === institution && group(institution, row.account) === name)
          .map((row): CoveragePeriod => ({ start: row.period_start ?? null, end: row.period_end, basis: row.period_start == null ? 'confirmed' : 'declared', source: maskFileName(String(row.source ?? '')), sha256Prefix: prefix(row.sha256) })),
        ...bankConfirmations
          .filter((row) => row.institution === institution && group(institution, row.account) === name)
          .map((row): CoveragePeriod => ({ start: null, end: row.through_date, basis: 'confirmed', source: maskFileName(String(row.source ?? '')), sha256Prefix: prefix(row.sha256) })),
      ]
      const entry = entries?.find((item) => item?.institution === institution && bankAccountName(item) === name)
      return {
        id: `bankCma:${institution}|${name}`,
        group: 'bankCma',
        label: `${institution} ${name}`,
        periods,
        receiptState: periods.length ? 'declared' : 'unavailable',
        disputedSources: [],
        historyFrom: strictIsoDate(entry?.historyFrom) ?? undefined,
      }
    })

    // Investments: the Korean statement receipts, minus closed accounts.
    const krMetadata = readJson(path.join(config.stockKrStatementsDir, 'as-of.json'))
    const statementAccounts = krMetadata?.statementPeriods?.accounts
    const retiredBrokerage = retiredBrokerageAccounts(accountMap?.brokerageAccounts)
    const receiptStates = { declared: 'declared', conflicting: 'conflicting', unconfirmed: 'unavailable' } as const
    const investments: CoverageCalendarRowInput[] = (statementAccounts && typeof statementAccounts === 'object' && !Array.isArray(statementAccounts) ? Object.keys(statementAccounts) : [])
      .filter((account) => !retiredBrokerage.has(account))
      .map((account): CoverageCalendarRowInput => {
        const evidence = readStatementPeriodEvidence(krMetadata, account)
        return {
          id: `investments:${account}`,
          group: 'investments',
          label: account,
          periods: evidence.sources.map((source): CoveragePeriod => ({ start: source.start, end: source.end, basis: 'declared', source: maskFileName(source.source), sha256Prefix: prefix(source.sha256) })),
          receiptState: receiptStates[evidence.state],
          disputedSources: evidence.disputedSources.map(maskFileName),
        }
      })
      .sort((a, b) => a.label.localeCompare(b.label))

    // Crypto: one row per venue and account, from the accepted statements of both kinds.
    const activity = readJson(config.stockCryptoActivityPath)
    const categories = ['bithumb_statement', 'robinhood_crypto_statement']
    const cryptoAccounts = new Map<string, { venue: string; account: string }>()
    for (const doc of Array.isArray(activity?.documents) ? activity.documents : []) {
      if (!doc || typeof doc !== 'object' || !categories.includes(doc.category) || typeof doc.venue !== 'string' || typeof doc.account !== 'string') continue
      cryptoAccounts.set(`${doc.venue}|${doc.account}`, { venue: doc.venue, account: doc.account })
    }
    const today = portfolioToday()
    const crypto: CoverageCalendarRowInput[] = [...cryptoAccounts.values()]
      .map(({ venue, account }): CoverageCalendarRowInput => {
        const periods = categories.flatMap((category) =>
          cryptoStatementPeriods(activity, { venue, account, category, today }).map((period): CoveragePeriod => ({ start: period.start, end: period.end, basis: 'declared', source: maskFileName(period.source) }))
        )
        return {
          id: `crypto:${venue}|${account}`,
          group: 'crypto',
          label: account,
          periods,
          receiptState: periods.length ? 'declared' : 'unavailable',
          disputedSources: [],
        }
      })
      .sort((a, b) => a.label.localeCompare(b.label) || a.id.localeCompare(b.id))

    return [...rows, ...investments, ...crypto]
  } finally {
    conn.close()
  }
}

export function getDataOpsReview(): DataOpsReview {
  const operational = getOperationalHealth()
  const manualMappings = readJson(config.stockManualMappingsPath) ?? {}
  const conn = db()
  try {
    const mappingSummary = conn
      .prepare(
        `select
          coalesce(mapping_status, 'unknown') as mapping_status,
          coalesce(income_category, 'unknown') as income_category,
          count(*) as row_count,
          coalesce(sum(amount_krw), 0) as base_income
         from dividends
         group by coalesce(mapping_status, 'unknown'), coalesce(income_category, 'unknown')
         order by mapping_status, income_category`
      )
      .all() as DataOpsReview['mappingSummary']
    const tickerlessIncome = (
      conn
        .prepare(
          `select
            market,
            currency,
            brokerage,
            account,
            coalesce(income_category, 'unknown') as income_category,
            coalesce(mapping_status, 'unknown') as mapping_status,
            type,
            name,
            source,
            count(*) as row_count,
            coalesce(sum(native_amount), 0) as native_income,
            coalesce(sum(amount_krw), 0) as base_income
           from dividends
           where (ticker is null or trim(ticker) = '')
             and coalesce(mapping_status, 'tickerless') = 'tickerless'
           group by market, currency, brokerage, account, income_category, mapping_status, type, name, source
           order by base_income desc
           limit 50`
        )
        .all() as Omit<DataOpsReview['tickerlessIncome'][number], 'suggestion'>[]
    ).map((row) => ({
      ...row,
      suggestion: tickerlessSuggestion(row.income_category),
      suggestedRule: mappingRuleSuggestion(row),
    }))
    const missingValuationRows = conn
      .prepare(
        `select market, currency, brokerage, account, ticker, name, quantity, native_cost, base_cost
         from holdings
         where ${STOCK_WRAPPER_SQL} and (native_market_value is null or base_market_value is null)
           and not (market = 'KR' and length(trim(ticker)) != 6)
         order by coalesce(base_cost, total_cost_krw) desc
         limit 50`
      )
      .all() as Omit<DataOpsReview['missingValuation'][number], 'reason'>[]
    const missingValuation = missingValuationRows.map((row) => ({ ...row, reason: valuationReason(row) }))
    const validationIssues = conn
      .prepare("select * from validation_checks where status != 'pass' order by severity, name")
      .all() as HealthCheck[]
    const mappingSuggestions = tickerlessIncome.slice(0, 20).map((row, index) => ({
      id: `${index}:${row.market}:${row.brokerage}:${row.source}:${row.name}:${row.type}`,
      market: row.market,
      brokerage: row.brokerage,
      source: row.source,
      income_category: row.income_category,
      row_count: row.row_count,
      base_income: row.base_income,
      rule: row.suggestedRule,
      note: row.suggestion,
    }))
    const valuationFixes = missingValuation.slice(0, 20).map((row) => ({
      market: row.market,
      ticker: row.ticker,
      name: row.name,
      brokerage: row.brokerage,
      reason: row.reason,
    }))
    const queued: [DataOpsQueueKind, ActionPriority, number][] = [
      ['validation', 'high', validationIssues.length],
      ['source_freshness', operational.summary.missing || operational.summary.drift ? 'high' : 'medium', operational.staleItems.length],
      ['manual_mappings', 'medium', mappingSuggestions.reduce((sum, row) => sum + Number(row.row_count ?? 0), 0)],
      // The rows /data-ops/reconciliation lists in its breaks card, counted the same way.
      ['position_breaks', 'medium', readPositionBreaks(conn).length],
      ['valuation', 'low', valuationFixes.length],
    ]
    const actionQueue: DataOpsReview['actionQueue'] = queued
      .filter(([, , count]) => count > 0)
      .map(([kind, priority, count]) => ({ kind, priority, count, href: WORK_QUEUE_HREF[kind] }))
    return {
      manualMappings: {
        path: config.stockManualMappingsPath,
        version: typeof manualMappings.version === 'number' ? manualMappings.version : null,
        incomeRuleCount: manualMappings.incomeRules?.length ?? 0,
        overrideCount: manualMappings.dividendOverrides?.length ?? 0,
        instrumentAliasCount: manualMappings.instrumentAliases?.length ?? 0,
      },
      mappingSummary,
      tickerlessIncome,
      missingValuation,
      actionQueue,
      mappingSuggestions,
      valuationFixes,
      sourceIssues: operational.staleItems,
      validationIssues,
    }
  } finally {
    conn.close()
  }
}

export const POSITION_QUANTITY_TOLERANCE = 0.0001

function reconciliationStatus(row: any): ReconciliationReview['positionBreaks'][number]['status'] {
  if (!row.holding_present) return 'lot_only'
  if (!row.lot_present) return 'holding_only'
  if (Math.abs(Number(row.quantity_diff ?? 0)) > POSITION_QUANTITY_TOLERANCE) return 'quantity_break'
  return 'cost_break'
}

/**
 * Positions where holdings and tax lots disagree beyond the tolerance (at most
 * 100): what /data-ops/reconciliation lists in its breaks card and the /data-ops queue
 * counts.
 */
function readPositionBreaks(conn: Database.Database): ReconciliationReview['positionBreaks'] {
  const positionRows = conn
    .prepare(
      `with h as (
         select market, coalesce(brokerage, 'Unassigned') as brokerage, ticker, max(name) as name,
           count(distinct account) as holding_accounts,
           coalesce(sum(quantity), 0) as holding_quantity,
           coalesce(sum(coalesce(base_cost, total_cost_krw)), 0) as holding_base_cost,
           1 as holding_present
         from holdings
         where ${STOCK_WRAPPER_SQL}
         group by market, coalesce(brokerage, 'Unassigned'), ticker
       ),
       l as (
         select market, coalesce(brokerage, 'Unassigned') as brokerage, ticker, max(name) as name,
           coalesce(sum(open_quantity), 0) as lot_quantity,
           coalesce(sum(cost_basis_krw), 0) as lot_base_cost,
           1 as lot_present
         from tax_lots
         group by market, coalesce(brokerage, 'Unassigned'), ticker
       ),
       keys as (
         select market, brokerage, ticker from h
         union
         select market, brokerage, ticker from l
       )
       select keys.market, keys.brokerage, keys.ticker,
         coalesce(h.name, l.name, keys.ticker) as name,
         coalesce(h.holding_accounts, 0) as holding_accounts,
         h.holding_quantity,
         l.lot_quantity,
         case when h.holding_present = 1 and l.lot_present = 1 then h.holding_quantity - l.lot_quantity else null end as quantity_diff,
         h.holding_base_cost,
         l.lot_base_cost,
         case when h.holding_present = 1 and l.lot_present = 1 then h.holding_base_cost - l.lot_base_cost else null end as base_cost_diff,
         coalesce(h.holding_present, 0) as holding_present,
         coalesce(l.lot_present, 0) as lot_present
       from keys
       left join h on h.market = keys.market and h.brokerage = keys.brokerage and h.ticker = keys.ticker
       left join l on l.market = keys.market and l.brokerage = keys.brokerage and l.ticker = keys.ticker
       where h.holding_present is null
          or l.lot_present is null
          or abs(coalesce(h.holding_quantity, 0) - coalesce(l.lot_quantity, 0)) > ${POSITION_QUANTITY_TOLERANCE}
          or abs(coalesce(h.holding_base_cost, 0) - coalesce(l.lot_base_cost, 0)) > 1000
       order by
         case when h.holding_present is null or l.lot_present is null then 0 else 1 end,
         abs(coalesce(h.holding_base_cost, 0) - coalesce(l.lot_base_cost, 0)) desc
       limit 100`
    )
    .all() as any[]
  return positionRows.map((row) => ({
    market: row.market,
    brokerage: row.brokerage,
    ticker: row.ticker,
    name: row.name,
    holding_accounts: row.holding_accounts,
    holding_quantity: row.holding_quantity,
    lot_quantity: row.lot_quantity,
    quantity_diff: row.quantity_diff,
    holding_base_cost: row.holding_base_cost,
    lot_base_cost: row.lot_base_cost,
    base_cost_diff: row.base_cost_diff,
    status: reconciliationStatus(row),
  })) as ReconciliationReview['positionBreaks']
}

export function getReconciliationReview(): ReconciliationReview {
  const conn = db()
  try {
    const operational = getOperationalHealth()
    const validationIssues = conn.prepare("select count(*) as count from validation_checks where status != 'pass'").get() as { count: number }
    const coverage = conn
      .prepare(
        `with holding_summary as (
           select market, coalesce(brokerage, 'Unassigned') as brokerage,
             count(distinct ticker) as holding_positions,
             count(distinct account) as holding_accounts,
             coalesce(sum(coalesce(base_cost, total_cost_krw)), 0) as holding_base_cost
           from holdings
           where ${STOCK_WRAPPER_SQL}
           group by market, coalesce(brokerage, 'Unassigned')
         ),
         lot_summary as (
           select market, coalesce(brokerage, 'Unassigned') as brokerage,
             count(distinct ticker) as lot_positions,
             count(*) as lot_rows,
             coalesce(sum(cost_basis_krw), 0) as lot_base_cost
           from tax_lots
           group by market, coalesce(brokerage, 'Unassigned')
         ),
         transaction_summary as (
           select market, coalesce(brokerage, 'Unassigned') as brokerage, count(*) as transaction_rows
           from transactions
           group by market, coalesce(brokerage, 'Unassigned')
         ),
         dividend_summary as (
           select market, coalesce(brokerage, 'Unassigned') as brokerage, count(*) as dividend_rows
           from dividends
           group by market, coalesce(brokerage, 'Unassigned')
         ),
         keys as (
           select market, brokerage from holding_summary
           union
           select market, brokerage from lot_summary
           union
           select market, brokerage from transaction_summary
           union
           select market, brokerage from dividend_summary
         )
         select keys.market, keys.brokerage,
           coalesce(holding_summary.holding_positions, 0) as holding_positions,
           coalesce(holding_summary.holding_accounts, 0) as holding_accounts,
           coalesce(holding_summary.holding_base_cost, 0) as holding_base_cost,
           coalesce(lot_summary.lot_positions, 0) as lot_positions,
           coalesce(lot_summary.lot_rows, 0) as lot_rows,
           coalesce(lot_summary.lot_base_cost, 0) as lot_base_cost,
           coalesce(transaction_summary.transaction_rows, 0) as transaction_rows,
           coalesce(dividend_summary.dividend_rows, 0) as dividend_rows
         from keys
         left join holding_summary on holding_summary.market = keys.market and holding_summary.brokerage = keys.brokerage
         left join lot_summary on lot_summary.market = keys.market and lot_summary.brokerage = keys.brokerage
         left join transaction_summary on transaction_summary.market = keys.market and transaction_summary.brokerage = keys.brokerage
         left join dividend_summary on dividend_summary.market = keys.market and dividend_summary.brokerage = keys.brokerage
         order by keys.market, keys.brokerage`
      )
      .all() as ReconciliationReview['coverage']

    const positionBreaks = readPositionBreaks(conn)

    const incomeBreaks = conn
      .prepare(
        `select market, currency, brokerage, income_category,
          count(*) as row_count,
          coalesce(sum(amount_krw), 0) as base_income
         from dividends
         where ticker is null or trim(ticker) = ''
         group by market, currency, brokerage, income_category
         order by row_count desc, base_income desc
         limit 20`
      )
      .all() as ReconciliationReview['incomeBreaks']
    const valuationBreaks = conn
      .prepare(
        `select market, currency, brokerage, ticker, name, native_cost, base_cost
         from holdings
         where ${STOCK_WRAPPER_SQL} and native_market_value is null
           and not (market = 'KR' and length(trim(ticker)) != 6)
         order by coalesce(base_cost, total_cost_krw) desc
         limit 30`
      )
      .all() as ReconciliationReview['valuationBreaks']
    const totals = conn
      .prepare(
        `select
          count(distinct market) as market_count,
          count(distinct coalesce(brokerage, 'Unassigned')) as brokerage_count,
          count(distinct market || ':' || ticker) as position_count
         from holdings where ${STOCK_WRAPPER_SQL}`
      )
      .get() as Pick<ReconciliationReview['totals'], 'market_count' | 'brokerage_count' | 'position_count'>
    const lotTotals = conn.prepare("select count(distinct market || ':' || ticker) as count from tax_lots").get() as { count: number }

    return {
      totals: {
        market_count: totals.market_count,
        brokerage_count: totals.brokerage_count,
        position_count: totals.position_count,
        lot_position_count: lotTotals.count,
        tickerless_income_count: incomeBreaks.reduce((sum, row) => sum + Number(row.row_count ?? 0), 0),
        missing_valuation_count: valuationBreaks.length,
        source_issue_count: operational.staleItems.length,
        validation_issue_count: validationIssues.count,
      },
      coverage,
      positionBreaks,
      incomeBreaks,
      valuationBreaks,
    }
  } finally {
    conn.close()
  }
}

export function getPositionDetail(market: string, ticker: string): PositionDetail | null {
  const conn = db()
  try {
    const holdings = conn
      .prepare(
        `select id, market, currency, brokerage, account, ticker, name, quantity, native_cost, native_market_value,
          native_unrealized_gl, native_unrealized_gl_pct, base_cost, base_market_value, base_unrealized_gl,
          total_cost_krw, long_term_qty, short_term_qty, lot_count
         from holdings
         where ${STOCK_WRAPPER_SQL} and market = ? and ticker = ?
         order by coalesce(base_market_value, base_cost, total_cost_krw) desc, account`
      )
      .all(market, ticker) as Holding[]
    const lots = conn
      .prepare(
        `with holding_prices as (
           select market, brokerage, account, ticker,
             -- The price in the holding's own currency, which is the lot's. current_price is
             -- in the base currency for some sources (crypto stores KRW for a coin quoted in
             -- USD), so it stands in only where the two currencies are the same.
             max(coalesce(native_price, case when currency = base_currency then current_price end)) as current_price,
             max(case when quantity > 0 then native_market_value / quantity else null end) as implied_price
           from holdings
           where ${STOCK_WRAPPER_SQL}
           group by market, brokerage, account, ticker
         )
         select tax_lots.id, tax_lots.market, tax_lots.currency, tax_lots.brokerage, tax_lots.account, tax_lots.ticker,
           tax_lots.name, tax_lots.acquired_date, tax_lots.open_quantity, tax_lots.native_cost_basis,
           coalesce(
             tax_lots.native_market_value,
             tax_lots.open_quantity * coalesce(holding_prices.current_price, holding_prices.implied_price)
           ) as native_market_value,
           coalesce(
             tax_lots.native_unrealized_gl,
             tax_lots.open_quantity * coalesce(holding_prices.current_price, holding_prices.implied_price) - tax_lots.native_cost_basis
           ) as native_unrealized_gl,
           tax_lots.cost_basis_krw, tax_lots.native_unit_cost, tax_lots.unit_cost, tax_lots.holding_days, tax_lots.tax_term, tax_lots.source
         from tax_lots
         left join holding_prices
           on holding_prices.market = tax_lots.market
          and coalesce(holding_prices.brokerage, '') = coalesce(tax_lots.brokerage, '')
          and holding_prices.account = tax_lots.account
          and holding_prices.ticker = tax_lots.ticker
         where tax_lots.market = ? and tax_lots.ticker = ?
         order by tax_lots.account, tax_lots.tax_term, tax_lots.acquired_date desc, tax_lots.native_cost_basis desc`
      )
      .all(market, ticker) as any[]
    const transactions = conn
      .prepare(
        `select market, currency, brokerage, date, account, type, raw_type, ticker, name, quantity, native_amount,
          native_settlement, native_unit_price, amount_krw, settlement_krw, unit_price, fee, tax, source, page
         from transactions
         where market = ? and ticker = ?
         order by date desc, id desc
         limit 500`
      )
      .all(market, ticker) as any[]
    const dividends = conn
      .prepare(
        `select market, currency, brokerage, date, account, ticker, name, native_amount, native_tax_withheld, amount_krw, type, source, page
         from dividends
         where market = ? and ticker = ?
         order by date desc, id desc
         limit 300`
      )
      .all(market, ticker) as any[]

    if (holdings.length === 0 && lots.length === 0 && transactions.length === 0 && dividends.length === 0) return null

    const totals = conn
      .prepare(
        `select
          count(distinct account) as account_count,
          count(*) as holding_count,
          coalesce(sum(quantity), 0) as quantity,
          coalesce(sum(native_cost), 0) as native_cost,
          sum(native_market_value) as native_market_value,
          sum(native_unrealized_gl) as native_unrealized_gl,
          coalesce(sum(coalesce(base_cost, total_cost_krw)), 0) as base_cost,
          sum(base_market_value) as base_market_value,
          sum(base_unrealized_gl) as base_unrealized_gl,
          coalesce(sum(long_term_qty), 0) as long_term_qty,
          coalesce(sum(short_term_qty), 0) as short_term_qty,
          coalesce(sum(lot_count), 0) as lot_count
         from holdings
         where ${STOCK_WRAPPER_SQL} and market = ? and ticker = ?`
      )
      .get(market, ticker) as PositionDetail['totals']
    const lotTotals = conn
      .prepare(
        `select
          count(*) as lot_count,
          coalesce(sum(open_quantity), 0) as open_quantity,
          coalesce(sum(native_cost_basis), 0) as native_cost_basis,
          coalesce(sum(cost_basis_krw), 0) as cost_basis_krw,
          sum(case when tax_term = 'Long-term' then 1 else 0 end) as long_term_count,
          sum(case when tax_term = 'Short-term' then 1 else 0 end) as short_term_count
         from tax_lots
         where market = ? and ticker = ?`
      )
      .get(market, ticker) as PositionDetail['lotTotals']
    const dividendTotals = conn
      .prepare(
        `select count(*) as count, coalesce(sum(native_amount), 0) as native_amount, coalesce(sum(amount_krw), 0) as amount_krw
         from dividends
         where market = ? and ticker = ?`
      )
      .get(market, ticker) as PositionDetail['dividendTotals']
    const transactionSummary = conn
      .prepare(
        `select type, count(*) as count, sum(native_amount) as amount
         from transactions
         where market = ? and ticker = ?
         group by type
         order by count desc, type`
      )
      .all(market, ticker) as PositionDetail['transactionSummary']
    const files = conn.prepare('select * from source_files order by name').all() as any[]

    const sourceMap = new Map<string, Set<string>>()
    const canonicalSources = ['holdings', 'taxlots', 'transactions', 'dividends', 'fx_rates', priceSnapshotNameFor(market)]
    canonicalSources.forEach((source) => addSource(sourceMap, source, 'snapshot'))
    lots.forEach((row) => addSource(sourceMap, row.source, 'tax lots'))
    transactions.forEach((row) => addSource(sourceMap, row.source, 'transactions'))
    dividends.forEach((row) => addSource(sourceMap, row.source, 'dividends'))

    const sources = Array.from(sourceMap.entries())
      .map(([source, usages]) => ({
        source,
        usages: Array.from(usages).sort(),
        file: files.find((file) => sourceMatchesFile(source, file)) ?? null,
      }))
      .sort((a, b) => a.source.localeCompare(b.source))

    const first = holdings[0] ?? lots[0] ?? transactions[0] ?? dividends[0]
    return {
      market,
      ticker,
      name: first.name || ticker,
      currency: first.currency,
      holdings,
      lots,
      transactions,
      dividends,
      transactionSummary,
      totals,
      lotTotals,
      dividendTotals,
      sources,
    }
  } finally {
    conn.close()
  }
}

/**
 * Open lots for the tax planner: the lots of every wrapper whose US treatment is
 * `taxable` in the policy. The brokerage wrapper always is; `isa` is by default,
 * so with the defaults this is exactly the stock view. An `isa` set to anything
 * else drops the ISA lots, and a pension wrapper set to `taxable` adds its lots.
 * A child's lots are never among them: the estimate is the owner's return.
 */
export function getTaxPlanningLots(
  limit = 500,
  policy: TaxPolicy = getTaxPolicyState().policy,
  // Every security lot whatever its wrapper, for a reader that values lots the
  // tax estimate leaves out (the asset events list). The tax planner never sets it.
  { allWrappers = false, dbPath, selfOnly = !allWrappers }: { allWrappers?: boolean; dbPath?: string; selfOnly?: boolean } = {}
): TaxPlanningLot[] {
  const conn = db(dbPath)
  try {
    const wrappers = ['taxable', ...usTaxableWrappers(policy)]
    const lotsTable = allAssetsTable(conn, 'tax_lots')
    const holdingsTable = allAssetsTable(conn, 'holdings')
    // A database older than the *_all tables has only the stock rows, and is
    // read as it always was.
    const scoped = lotsTable === 'tax_lots_all'
    // selfOnly keeps a child's account out: always for the tax estimate, on request when every wrapper is read.
    const owned = (alias: string) => (selfOnly && scoped ? ` and coalesce(${alias}.owner, 'self') = 'self'` : '')
    const rowFilter = (alias: string) =>
      scoped && allWrappers
        ? `${alias}.asset_class = 'security'${owned(alias)}`
        : scoped
        ? `(${alias}.account_wrapper in (${wrappers.map(() => '?').join(', ')}) and ${alias}.asset_class = 'security'${owned(alias)})`
        : alias === 'h'
          ? `${alias}.${STOCK_WRAPPER_SQL}`
          : '1 = 1'
    const params = scoped && !allWrappers ? [...wrappers, ...wrappers, limit] : [limit]
    // A database written before the column existed reads as null, and the
    // planner falls back to cost_basis_krw for it.
    const lotColumns = new Set(
      (conn.prepare(`pragma table_info(${lotsTable})`).all() as { name: string }[]).map((column) => column.name)
    )
    const acquisitionCost = lotColumns.has('acquisition_cost_krw') ? 'tax_lots.acquisition_cost_krw' : 'null'
    const acquisitionCostUsd = lotColumns.has('acquisition_cost_usd') ? 'tax_lots.acquisition_cost_usd' : 'null'
    return conn
      .prepare(
        `with holding_prices as (
           select market, brokerage, account, ticker,
             -- The price in the holding's own currency, which is the lot's. current_price is
             -- in the base currency for some sources (crypto stores KRW for a coin quoted in
             -- USD), so it stands in only where the two currencies are the same.
             max(coalesce(native_price, case when currency = base_currency then current_price end)) as current_price,
             max(case when quantity > 0 then native_market_value / quantity else null end) as implied_price
           from ${holdingsTable} as h
           where ${rowFilter('h')}
           group by market, brokerage, account, ticker
         ),
         enriched_lots as (
           select
             tax_lots.id,
             tax_lots.market,
             tax_lots.currency,
             tax_lots.brokerage,
             tax_lots.account,
             tax_lots.ticker,
             tax_lots.name,
             tax_lots.acquired_date,
             tax_lots.fx_rate_to_base,
             tax_lots.open_quantity,
             tax_lots.native_cost_basis,
             coalesce(
               tax_lots.native_market_value,
               tax_lots.open_quantity * coalesce(holding_prices.current_price, holding_prices.implied_price)
             ) as native_market_value,
             coalesce(
               tax_lots.native_unrealized_gl,
               tax_lots.open_quantity * coalesce(holding_prices.current_price, holding_prices.implied_price) - tax_lots.native_cost_basis
             ) as native_unrealized_gl,
             tax_lots.cost_basis_krw,
             ${acquisitionCost} as acquisition_cost_krw,
             ${acquisitionCostUsd} as acquisition_cost_usd,
             tax_lots.holding_days,
             tax_lots.tax_term,
             tax_lots.account_wrapper
           from ${lotsTable} as tax_lots
           left join holding_prices
             on holding_prices.market = tax_lots.market
            and coalesce(holding_prices.brokerage, '') = coalesce(tax_lots.brokerage, '')
            and holding_prices.account = tax_lots.account
            and holding_prices.ticker = tax_lots.ticker
           where tax_lots.open_quantity > 0
             and ${rowFilter('tax_lots')}
         )
         select *
         from enriched_lots
         order by
           case when native_market_value is null then 1 else 0 end,
           coalesce(native_unrealized_gl, native_market_value - native_cost_basis, 0) asc,
           coalesce(native_market_value, native_cost_basis) desc
         limit ?`
      )
      .all(...params) as TaxPlanningLot[]
  } finally {
    conn.close()
  }
}

/** A dated quote and self-owned open lots for the Holdings sale comparison. */
export function getHoldingsForSale(date: string): HoldingsForSale | null {
  const conn = db()
  try {
    const columns = (table: string) => new Set(
      (conn.prepare(`pragma table_info(${table})`).all() as { name: string }[]).map(column => column.name)
    )
    // Older books cannot establish the ownership and wrapper for this comparison.
    if (!columns('tax_lots_all').has('owner') || !columns('holdings_all').has('owner')) return null
    const positive = (amount: number | null | undefined) =>
      amount != null && Number.isFinite(amount) && amount > 0 ? amount : null
    const priceColumns = columns('historical_prices')
    const fxColumns = columns('fx_rates')
    const readQuote = priceColumns.size ? conn.prepare(
      `select price_date as date, close as usd from historical_prices
        where market = 'US'${priceColumns.has('currency') ? " and currency = 'USD'" : ''}
          and ticker = ? and price_date <= ? order by price_date desc limit 1`
    ) : null
    const readFx = fxColumns.size ? conn.prepare(
      `select substr(as_of_date, 1, 10) as date, rate from fx_rates
        where from_currency = 'USD' and to_currency = 'KRW' and substr(as_of_date, 1, 10) <= ?
        order by as_of_date desc, id desc limit 1`
    ) : null
    const spotFx = readFx?.get(date) as { date: string; rate: number } | undefined
    const historicalFx = positive(spotFx?.rate) == null && columns('historical_fx_rates').size
      ? conn.prepare(
          `select price_date as date, rate from historical_fx_rates
            where price_date <= ? and rate > 0 order by price_date desc limit 1`
        ).get(date) as { date: string; rate: number } | undefined
      : undefined
    const fx = historicalFx ?? spotFx
    const goldFunds = new Set<string>(GOLD_ETF_TICKERS)
    const positionKey = (brokerage: string | null, account: string, ticker: string) =>
      JSON.stringify([brokerage ?? '', account, ticker])
    const holdings = conn.prepare(
      `select coalesce(brokerage, '') as brokerage, account, upper(trim(ticker)) as symbol, sum(quantity) as quantity
        from holdings_all
        where market = 'US' and currency = 'USD' and asset_class = 'security' and account_wrapper = 'taxable'
          and ${SELF_OWNER_SQL} and trim(ticker) <> ''
        group by coalesce(brokerage, ''), account, upper(trim(ticker))
        having sum(quantity) > 0`
    ).all() as { brokerage: string; account: string; symbol: string; quantity: number }[]
    const balances = new Map(holdings.filter(row => !goldFunds.has(row.symbol))
      .map(row => [positionKey(row.brokerage, row.account, row.symbol), row.quantity]))
    const positions = new Map<string, SalePosition>()
    const quotes = new Map<string, SalePosition['quote']>()
    const lots = getTaxPlanningLots(-1, undefined, { allWrappers: true, selfOnly: true })
      .sort((a, b) => (a.acquired_date ?? '').localeCompare(b.acquired_date ?? '') || a.id - b.id)
    for (const lot of lots) {
      const ticker = lot.ticker.trim().toUpperCase()
      if (!ticker || goldFunds.has(ticker) || lot.market !== 'US' || lot.currency !== 'USD' || lot.account_wrapper !== 'taxable') continue
      const key = positionKey(lot.brokerage, lot.account, ticker)
      const holdingQuantity = balances.get(key)
      if (holdingQuantity === undefined) continue
      if (!quotes.has(ticker)) {
        const quote = readQuote?.get(ticker, date) as NonNullable<SalePosition['quote']> | undefined
        quotes.set(ticker, quote && positive(quote.usd) ? quote : null)
      }
      let position = positions.get(key)
      if (!position) {
        position = {
          id: createHash('sha256').update(key).digest('hex'), ticker, accountLabel: displayAccount(lot.brokerage, lot.account),
          holdingQuantity, quote: quotes.get(ticker) ?? null, lots: [],
        }
        positions.set(key, position)
      }

      const acquired = lot.acquired_date
      const epoch = Date.parse(`${acquired}T00:00:00Z`)
      const dated = Number.isFinite(epoch) && new Date(epoch).toISOString().slice(0, 10) === acquired && acquired <= date
      position.lots.push({
        quantity: lot.open_quantity,
        costUsd: positive(lot.acquisition_cost_usd),
        costKrw: positive(lot.acquisition_cost_krw),
        term: dated ? (date >= longTermEligibleOn(acquired) ? 'long' : 'short') : null,
      })
    }

    // An undated lot could be the oldest. Put it first so no partial FIFO
    // estimate can silently assume a newer lot would be sold ahead of it.
    for (const position of positions.values()) {
      position.lots.sort((a, b) => Number(a.term != null) - Number(b.term != null))
    }
    const reconciled = [...positions.values()].filter(position => {
      const lotQuantity = position.lots.reduce((sum, lot) => sum + lot.quantity, 0)
      return Math.abs(lotQuantity - position.holdingQuantity) <= POSITION_QUANTITY_TOLERANCE && positionQuantity(position) > 0
    })
    return {
      date,
      fx: fx && positive(fx.rate) ? fx : null,
      positions: reconciled.sort((a, b) => a.ticker.localeCompare(b.ticker) || a.accountLabel.localeCompare(b.accountLabel)),
      unreconciled: balances.size - reconciled.length,
    }
  } finally {
    conn.close()
  }
}

// A lot's market value in KRW: the native value at the lot's own rate, or the
// rate its cost was booked at, the same way buildTaxPlan converts it.
function lotValueKrw(lot: TaxPlanningLot): number | null {
  if (lot.native_market_value == null) return null
  const basisRate = lot.currency === 'USD' && lot.native_cost_basis > 0 ? lot.cost_basis_krw / lot.native_cost_basis : 0
  const rate = lot.currency === 'KRW' ? 1 : Number(lot.fx_rate_to_base ?? 0) || basisRate
  return rate ? Number(lot.native_market_value) * rate : null
}

/**
 * The owner's open stock lots (KR and US, taxable and ISA; no crypto, pension or gold) at
 * today's price, in won. A dollar lot's cost and value use one rate, so the difference is the
 * gain the holdings pages show, without the exchange-rate move on cost.
 */
export function getOpenStockLots(): OpenStockLot[] {
  return getTaxPlanningLots(-1, undefined, { allWrappers: true, selfOnly: true })
    .filter((lot) => lot.market !== 'CRYPTO' && ['taxable', 'isa'].includes(lot.account_wrapper ?? 'taxable'))
    .map((lot) => ({ acquired: String(lot.acquired_date).slice(0, 10), costKrw: Number(lot.cost_basis_krw ?? 0), valueKrw: lotValueKrw(lot) }))
}

/** What the sale-money trace needs besides the arrivals (lib/domain/sale-trace.ts). */
export type SaleTraceSource = Omit<SaleTraceInput, 'arrivals' | 'end'> & { stocks: TraceLot[]; crypto: TraceLot[]; realized: TraceRealized[] }

/**
 * The balances, inflows, sales and remittances the sale-money trace runs on, and the open lots it
 * shares out. Cash is the total-assets trend's: statement balances, the estimates for accounts no
 * statement covers, brokerage cash outside the pensions and the Hana USD pass-through. So a closed
 * deposit, or money lent and paid back, stays in the pool while it is away, with no entry of its own.
 */
export function getSaleTraceSource(): SaleTraceSource {
  const lots = getTaxPlanningLots(-1, undefined, { allWrappers: true, selfOnly: true }).filter((lot) => ['taxable', 'isa'].includes(lot.account_wrapper ?? 'taxable'))
  const conn = db()
  try {
    const hasTable = (name: string) => Boolean(conn.prepare("select 1 from sqlite_master where type = 'table' and name = ?").get(name))
    const rateAt = usdKrwRateAt(conn)
    const rates = new Map<string, number | null>()
    const rateOn = (date: string) => {
      if (!rates.has(date)) rates.set(date, rateAt(date))
      return rates.get(date) ?? null
    }
    const toKrw = (amount: number, currency: string, date: string) => (currency === 'KRW' ? amount : currency === 'USD' ? amount * (rateOn(date) ?? 0) : 0)
    const brokerRegion = (brokerage: string | null | undefined, account: string): Region => (isUsBrokerage(brokerage, account) ? 'US' : 'KR')

    // An estimate and a brokerage row carry a prefixed institution, so no key is shared.
    const balances: PoolBalance[] = [...cashBalanceRows(conn), ...cashEstimateRows(conn), ...brokerageCashRows(conn), ...hanaUsdRows(conn)].map((row) => {
      const [prefix, name] = row.institution.includes(':') ? row.institution.split(':', 2) : ['', row.institution]
      const region: Region = prefix === 'brokerage' ? brokerRegion(name, row.account) : isUsCashInstitution(name) ? 'US' : 'KR'
      return { region, account: `${row.institution}|${row.account}`, currency: row.currency, date: row.date, balance: row.balance }
    })

    // Own-account moves and household money are not new money; sale proceeds come from the property ledger.
    const bank = hasTable('bank_inflows')
      ? (conn.prepare('select institution, currency, date, amount, category from bank_inflows order by date, id').all() as {
          institution: string; currency: string; date: string; amount: number; category: string
        }[])
      : []
    const bankRegion = (institution: string): Region => (isUsCashInstitution(institution) ? 'US' : 'KR')
    const inflows: PoolInflow[] = bank
      .filter((row) => !['transfer', 'household', 'asset_sale'].includes(row.category))
      .map((row) => ({ region: bankRegion(row.institution), date: row.date, amountKrw: toKrw(row.amount, row.currency, row.date) }))

    const ownedStock = (alias: string) => `coalesce(${alias}.account_wrapper, 'taxable') in ('taxable', 'isa') and coalesce(${alias}.owner, 'self') = 'self'`
    const buys: ShareMove[] = []
    const moves: ShareMove[] = []
    if (hasTable('transactions_all')) {
      const rows = conn
        .prepare(
          `select substr(date, 1, 10) as date, brokerage, account, currency, type, ticker, quantity, coalesce(native_unit_price, unit_price) as unitPrice,
             coalesce(native_amount, 0) as amount
           from transactions_all t
           where type in ('BUY', 'TRANSFER_IN', 'DIVIDEND', 'INTEREST') and ${ownedStock('t')} order by date, id`
        )
        .all() as { date: string; brokerage: string | null; account: string; currency: string; type: string; ticker: string | null; quantity: number | null; unitPrice: number | null; amount: number }[]
      for (const row of rows) {
        if (row.type === 'DIVIDEND' || row.type === 'INTEREST')
          inflows.push({ region: brokerRegion(row.brokerage, row.account), date: row.date, amountKrw: toKrw(Math.abs(row.amount), row.currency, row.date) })
        else if (row.ticker && row.quantity)
          (row.type === 'BUY' ? buys : moves).push({ account: row.account, ticker: row.ticker, date: row.date, quantity: Math.abs(row.quantity), unitPrice: row.unitPrice })
      }
    }
    const purchased = purchaseDates(buys, moves)

    // The replay walk has an acquisition date for every sale; a filed 1099-B row repeats one of its lots.
    const sold = hasTable('realized_lots_all')
      ? (
          conn
            .prepare(
              `select market, substr(sold_date, 1, 10) as date, substr(acquired_date, 1, 10) as acquired, brokerage, account, ticker, quantity_sold as quantity,
                 native_cost_basis as cost, coalesce(proceeds_krw, cost_basis_krw + realized_gl_krw, 0) as proceedsKrw, coalesce(realized_gl_krw, 0) as gainKrw,
                 coalesce(cost_basis_krw, 0) as costKrw
               from realized_lots_all r where basis = 'replay' and sold_date is not null and ${ownedStock('r')} order by sold_date, id`
            )
            .all() as {
            market: string; date: string; acquired: string | null; brokerage: string | null; account: string; ticker: string
            quantity: number | null; cost: number | null; proceedsKrw: number; gainKrw: number; costKrw: number
          }[]
        ).map((row) => ({
          market: row.market,
          gainKrw: row.gainKrw,
          costKrw: row.costKrw,
          sale: {
            region: brokerRegion(row.brokerage, row.account),
            date: row.date,
            purchased: row.acquired ? purchased({ account: row.account, ticker: row.ticker, acquired: row.acquired, unitCost: row.quantity && row.cost != null ? row.cost / row.quantity : null }) : null,
            proceedsKrw: row.proceedsKrw,
          } satisfies PoolSale,
        }))
      : []
    const sales = sold.map((row) => row.sale)
    // A dollar lot's realized_gl_krw is its dollar gain at the sale-date rate: like the open lots, no exchange-rate move on cost.
    const realized: TraceRealized[] = sold
      .filter((row) => row.market !== 'CRYPTO')
      .map((row) => ({ region: row.sale.region, purchased: row.sale.purchased, sold: row.sale.date, costKrw: row.costKrw, proceedsKrw: row.sale.proceedsKrw, gainKrw: row.gainKrw }))

    const wires = hasTable('fx_events')
      ? (conn
          .prepare("select date, usd_amount as amount from fx_events where institution = 'Hana Bank' and event_type = 'TRANSFER' and direction = 'OUT' and usd_amount > 0 order by date, id")
          .all() as { date: string; amount: number }[])
      : []
    const landed = bank.filter((row) => row.category === 'transfer' && row.currency === 'USD' && bankRegion(row.institution) === 'US')
    const remittances = pairRemittances(wires, landed).map((row) => ({ sent: row.sent, arrived: row.arrived, amountKrw: toKrw(row.amount, 'USD', row.sent) }))

    const traced = lots.map((lot) => ({
      market: lot.market,
      lot: {
        region: brokerRegion(lot.brokerage, lot.account),
        account: displayAccount(lot.brokerage, lot.account),
        ticker: lot.ticker,
        name: lot.name || lot.ticker,
        purchased: lot.acquired_date
          ? purchased({ account: lot.account, ticker: lot.ticker, acquired: String(lot.acquired_date).slice(0, 10), unitCost: lot.open_quantity ? Number(lot.native_cost_basis) / lot.open_quantity : null })
          : null,
        costKrw: Number(lot.cost_basis_krw ?? 0),
        valueKrw: lotValueKrw(lot),
      } satisfies TraceLot,
    }))
    return {
      balances,
      inflows,
      sales,
      remittances,
      rateOn,
      stocks: traced.filter((row) => row.market !== 'CRYPTO').map((row) => row.lot),
      crypto: traced.filter((row) => row.market === 'CRYPTO').map((row) => row.lot),
      realized,
    }
  } finally {
    conn.close()
  }
}

/**
 * The large events behind the total-assets trend: labeled money from outside
 * (external_inflows, hidden ones left out) and investment episodes over every
 * security lot, open lots valued at today's price with the tax planner's
 * per-lot estimate. A lot the tax estimate leaves out (a non-taxable wrapper)
 * carries no tax.
 */
export function getAssetEvents(): AssetEvent[] {
  const policy = getTaxPolicyState().policy
  const openLots = getTaxPlanningLots(100_000, policy, { allWrappers: true })
  // The aggregate for selling every taxable open lot now, shared out by gain:
  // a lot's own flat-rate figure leaves out the deduction, netting and credits.
  const candidates = buildTaxPlan({ lots: getTaxPlanningLots(100_000, policy), policy }).candidates
  const aggregate = summarizeTaxCandidates({ candidates, policy, scenario: policy.activeScenario })
  const taxById = allocateTax(candidates, aggregate.combinedTaxAfterCreditsKrw)
  const open: OpenLot[] = openLots.map((lot) => ({
    id: lot.id,
    market: lot.market,
    ticker: lot.ticker,
    name: lot.name,
    acquiredDate: String(lot.acquired_date).slice(0, 10),
    costKrw: Number(lot.cost_basis_krw ?? 0),
    marketValueKrw: lotValueKrw(lot),
    estimatedTaxKrw: lotValueKrw(lot) == null ? null : taxById.get(lot.id) ?? 0,
  }))
  const conn = db()
  try {
    const hasTable = (name: string) => Boolean(conn.prepare("select 1 from sqlite_master where type = 'table' and name = ?").get(name))
    const realizedTable = allAssetsTable(conn, 'realized_lots')
    const securityOnly = realizedTable === 'realized_lots_all' ? " and asset_class = 'security'" : ''
    const closed = (
      hasTable(realizedTable)
        ? (conn
            .prepare(
              // A year a 1099-B covers: its replay rows are superseded but still
              // say when the shares were held, so they give the cost timeline and
              // no gain; the filed rows give the gain and no cost, placed on their
              // acquired date or, for an aggregated "Various" lot, the sale date.
              `select id, market, ticker, name,
                      substr(coalesce(nullif(acquired_date, ''), sold_date), 1, 10) as acquiredDate,
                      substr(sold_date, 1, 10) as soldDate,
                      case when basis = '1099b' then 0 else coalesce(cost_basis_krw, 0) end as costKrw,
                      case when superseded_by is not null then 0 else coalesce(realized_gl_krw, 0) end as realizedKrw
                 from ${realizedTable}
                where nullif(sold_date, '') is not null
                  and (nullif(acquired_date, '') is not null or basis = '1099b')${securityOnly}`
            )
            .all() as ClosedLot[])
        : []
    )
    const dividendsTable = allAssetsTable(conn, 'dividends')
    const dividends = hasTable(dividendsTable)
      ? (conn
          .prepare(
            `select market, ticker, substr(date, 1, 10) as date, amount_krw as amountKrw from ${dividendsTable}
              where ticker is not null${dividendsTable === 'dividends_all' ? " and asset_class = 'security'" : ''}`
          )
          .all() as DividendRow[])
      : []
    const inflows = hasTable('external_inflows')
      ? (
          conn
            .prepare('select first_date as start, last_date as "end", label, category, amount_krw as amountKrw, arrivals from external_inflows where hidden = 0')
            .all() as Omit<InflowEvent, 'kind'>[]
        ).map((row) => ({ kind: 'inflow' as const, ...row }))
      : []
    return mergeAssetEvents(inflows, buildInvestmentEpisodes({ closed, open, dividends }))
  } finally {
    conn.close()
  }
}

export type WrapperReviewRow = {
  account: string
  wrapper: string
  usTreatment: WrapperTreatment
  realizedGainKrw: number
  dividendsKrw: number
  /** Korean funds and ETFs in the account: every `PENSION:` fund id plus every KR ETF ticker, never cash. */
  likelyPficCount: number
}

/**
 * Whether the database holds any supplementary data: a cash balance, or a row
 * in holdings_all outside the stock view (a pension wrapper, or gold). Cheap
 * enough for the layout, which hides the All assets section without it.
 */
export function hasSupplementaryAssets(): boolean {
  if (!dbAvailable()) return false
  const conn = db()
  try {
    const hasTable = (name: string) => Boolean(conn.prepare("select 1 from sqlite_master where type = 'table' and name = ?").get(name))
    if (hasTable('cash_balances') && conn.prepare('select 1 from cash_balances limit 1').get()) return true
    if (hasTable('holdings_all') && conn.prepare(`select 1 from holdings_all where not (${STOCK_ROW_SQL}) limit 1`).get()) return true
    return false
  } finally {
    conn.close()
  }
}

/**
 * One row per account under a wrapper other than `taxable` or `isa`, from the
 * `*_all` tables: what a US preparer needs to settle its treatment. Realized
 * gains and dividends are to date, in KRW. Empty on a database older than the
 * `*_all` tables, which holds no such account.
 */
export function getWrapperReview(policy: TaxPolicy = getTaxPolicyState().policy): WrapperReviewRow[] {
  const conn = db()
  try {
    if (allAssetsTable(conn, 'holdings') !== 'holdings_all') return []
    // The maintainer's tax review: a child's account is the child's, never in it.
    const nonStock = `account_wrapper not in ('taxable', 'isa') and asset_class = 'security' and ${SELF_OWNER_SQL}`
    const accounts = conn
      .prepare(
        `select account, account_wrapper as wrapper from (
           select account, account_wrapper from holdings_all where ${nonStock}
           union select account, account_wrapper from transactions_all where ${nonStock}
           union select account, account_wrapper from tax_lots_all where ${nonStock}
           union select account, account_wrapper from dividends_all where ${nonStock}
           union select account, account_wrapper from realized_lots_all where ${nonStock}
         )
         order by account_wrapper, account`
      )
      .all() as { account: string; wrapper: string }[]
    const realized = conn.prepare(
      'select coalesce(sum(realized_gl_krw), 0) as total from realized_lots_all where account = ? and account_wrapper = ? and superseded_by is null'
    )
    const dividends = conn.prepare(
      'select coalesce(sum(amount_krw), 0) as total from dividends_all where account = ? and account_wrapper = ?'
    )
    // A pension fund is stored under `PENSION:<token>:<slug>` and an ETF under its KR
    // ticker; cash is `PENSION:<token>:cash:<slug>` and is not a PFIC.
    const pfics = conn.prepare(
      `select count(distinct ticker) as total from holdings_all
        where account = ? and account_wrapper = ?
          and ticker not like 'PENSION:%:cash:%'
          and (ticker like 'PENSION:%' or market = 'KR')`
    )
    return accounts.map(({ account, wrapper }) => ({
      account,
      wrapper,
      usTreatment: wrapperTreatment(policy, 'US', wrapper),
      realizedGainKrw: Number((realized.get(account, wrapper) as { total: number }).total),
      dividendsKrw: Number((dividends.get(account, wrapper) as { total: number }).total),
      likelyPficCount: Number((pfics.get(account, wrapper) as { total: number }).total),
    }))
  } finally {
    conn.close()
  }
}

export function getTopHoldings(limit = 10) {
  const conn = db()
  try {
    return conn
      .prepare(
        `select
           min(id) as id,
           market,
           base_currency as currency,
           ticker,
           (
             select h2.name
             from holdings h2
             where ${stockWrapperFor("h2")} and h2.market = holdings.market and h2.ticker = holdings.ticker
             order by coalesce(h2.base_cost, 0) desc, h2.id
             limit 1
           ) as name,
           coalesce(sum(base_cost), 0) as value,
           coalesce(sum(base_cost), 0) as base_cost
         from holdings
         where ${STOCK_WRAPPER_SQL}
         group by market, ticker
         order by base_cost desc, value desc
         limit ?`
      )
      .all(limit) as { id: number; market: string; currency: string; ticker: string; name: string; value: number; base_cost: number }[]
  } finally {
    conn.close()
  }
}

export function getAccountAllocation() {
  const conn = db()
  try {
    return conn
      .prepare(
        `select market, currency, account, coalesce(sum(native_cost), 0) as value, count(*) as count
         from holdings
         where ${STOCK_WRAPPER_SQL}
         group by market, currency, account
         order by market, currency, value desc`
      )
      .all() as { market: string; currency: string; account: string; value: number; count: number }[]
  } finally {
    conn.close()
  }
}

export function getRecentTransactions(limit = 30) {
  const conn = db()
  try {
    return conn
      .prepare(
        `select market, currency, brokerage, date, account, type, ticker, name, quantity, native_amount, amount_krw, source, page
         from transactions
         order by date desc, id desc
         limit ?`
      )
      .all(limit) as any[]
  } finally {
    conn.close()
  }
}

export function getFxDashboard(recentLimit = 120): FxDashboard {
  const conn = db()
  try {
    const events = conn
      .prepare(
        `select id, institution, account, date, time, event_type, direction, usd_amount, krw_amount,
                applied_rate, rate_status, preference_rate, reference_base_rate, reference_customer_rate, reference_source,
                spread_cost_krw, spread_savings_krw, realized_fx_gl_krw, counterparty, match_status,
                confidence, method, balance_usd, source, page, note
           from fx_events
          order by date, coalesce(time, ''), id`
      )
      .all() as FxEvent[]
    const balances = conn
      .prepare(`select institution, as_of_date, balance_usd from fx_account_balances order by as_of_date`)
      .all() as Array<{ institution: string; as_of_date: string; balance_usd: number }>
    const currentRate = conn
      .prepare(
        `select rate, as_of_date from fx_rates
          where from_currency = 'USD' and to_currency = 'KRW'
          order by as_of_date desc, id desc limit 1`
      )
      .get() as { rate: number; as_of_date: string } | undefined
    const historicalRates = conn
      .prepare(`select price_date, rate from historical_fx_rates order by price_date`)
      .all() as Array<{ price_date: string; rate: number }>
    const historicalRateByDate = new Map(historicalRates.map((row) => [row.price_date, row.rate]))
    const tossLots = events
      .filter((event) => event.institution === 'Toss Securities' && event.event_type === 'EXCHANGE' && event.direction === 'BUY_USD')
      .map((event) => ({ remainingUsd: event.usd_amount, costRate: event.usd_amount ? (event.krw_amount ?? 0) / event.usd_amount : null, confirmed: event.rate_status === 'actual' }))
    let tossLotIndex = 0

    const institutions = new Map<string, FxDashboard['institutions'][number]>()
    const monthly = new Map<string, FxDashboard['monthly'][number]>()
    const exchangeBreakdown = new Map<string, FxDashboard['exchangeBreakdown'][number]>()
    let usdBought = 0
    let krwSpent = 0
    let spreadSavingsKrw = 0
    let exchangeCount = 0
    let estimatedCount = 0
    let actualCount = 0
    let transferCount = 0
    let missingDestinationCount = 0
    let hanaOutboundTransferCount = 0
    let hanaOutboundUsd = 0
    let hanaKnownMiraeUsd = 0
    let hanaUnknownDestinationUsd = 0
    let hanaSourceUsd = 0
    let hanaSourceCostKrw = 0
    let hanaConfirmedSourceUsd = 0
    let hanaConfirmedSourceCostKrw = 0
    let hanaTossMatchedUsd = 0
    let hanaTossUnmatchedUsd = 0
    let hanaOtherInboundUsd = 0
    let realizedEventCount = 0
    let realizedFxGlKrw = 0

    for (const event of events) {
      let institution = institutions.get(event.institution)
      if (!institution) {
        institution = {
          institution: event.institution,
          exchangeCount: 0,
          usdBought: 0,
          krwSpent: 0,
          weightedAverageRate: null,
          estimatedCount: 0,
          actualCount: 0,
          spreadSavingsKrw: 0,
          latestBalanceUsd: null,
          latestBalanceDate: null,
        }
        institutions.set(event.institution, institution)
      }
      if (event.balance_usd != null && (!institution.latestBalanceDate || event.date >= institution.latestBalanceDate)) {
        institution.latestBalanceUsd = event.balance_usd
        institution.latestBalanceDate = event.date
      }
      if (event.event_type === 'TRANSFER') {
        transferCount += 1
        if (event.match_status === 'destination_account_missing') missingDestinationCount += 1
        if (event.institution === 'Hana Bank' && event.direction === 'OUT') {
          hanaOutboundTransferCount += 1
          hanaOutboundUsd += event.usd_amount
          if (event.counterparty === 'Mirae Asset Securities') hanaKnownMiraeUsd += event.usd_amount
          else if (!event.counterparty) hanaUnknownDestinationUsd += event.usd_amount
        }
        if (event.institution === 'Hana Bank' && event.direction === 'IN') {
          let matchedUsd = 0
          let matchedCostKrw = 0
          let matchedConfirmedUsd = 0
          if (event.counterparty === 'Toss Securities') {
            let remaining = event.usd_amount
            while (remaining > 0.000001 && tossLotIndex < tossLots.length) {
              const lot = tossLots[tossLotIndex]
              const take = Math.min(remaining, lot.remainingUsd)
              if (lot.costRate != null) {
                matchedUsd += take
                matchedCostKrw += take * lot.costRate
                if (lot.confirmed) matchedConfirmedUsd += take
              }
              remaining -= take
              lot.remainingUsd -= take
              if (lot.remainingUsd <= 0.000001) tossLotIndex += 1
            }
            hanaTossMatchedUsd += matchedUsd
            hanaTossUnmatchedUsd += Math.max(0, event.usd_amount - matchedUsd)
          } else hanaOtherInboundUsd += event.usd_amount
          const assumedRate = historicalRateByDate.get(event.date) ?? currentRate?.rate ?? null
          const estimatedUsd = event.usd_amount - matchedUsd
          hanaSourceUsd += event.usd_amount
          hanaSourceCostKrw += matchedCostKrw + (assumedRate ? estimatedUsd * assumedRate : 0)
          hanaConfirmedSourceUsd += matchedConfirmedUsd
          hanaConfirmedSourceCostKrw += matchedCostKrw
        }
        continue
      }
      const sign = event.event_type === 'EXCHANGE_CANCEL' ? -1 : 1
      exchangeCount += sign
      usdBought += sign * event.usd_amount
      krwSpent += sign * (event.krw_amount ?? 0)
      spreadSavingsKrw += sign * (event.spread_savings_krw ?? 0)
      institution.exchangeCount += sign
      institution.usdBought += sign * event.usd_amount
      institution.krwSpent += sign * (event.krw_amount ?? 0)
      institution.spreadSavingsKrw += sign * (event.spread_savings_krw ?? 0)
      if (event.rate_status === 'estimated') {
        estimatedCount += sign
        institution.estimatedCount += sign
      } else if (event.rate_status === 'actual') {
        actualCount += sign
        institution.actualCount += sign
      }
      if (event.event_type === 'EXCHANGE' && (event.rate_status === 'actual' || event.rate_status === 'estimated')) {
        const key = `${event.institution}|${event.rate_status}`
        const breakdown = exchangeBreakdown.get(key) ?? { institution: event.institution, rateStatus: event.rate_status, exchangeCount: 0, usdBought: 0, krwSpent: 0, weightedAverageRate: null, unrealizedKrw: null }
        breakdown.exchangeCount += sign
        breakdown.usdBought += sign * event.usd_amount
        breakdown.krwSpent += sign * (event.krw_amount ?? 0)
        exchangeBreakdown.set(key, breakdown)
      }
      if (event.realized_fx_gl_krw != null) {
        realizedEventCount += 1
        realizedFxGlKrw += event.realized_fx_gl_krw
      }
      if (event.institution === 'Hana Bank') {
        hanaSourceUsd += sign * event.usd_amount
        hanaSourceCostKrw += sign * (event.krw_amount ?? 0)
        if (event.rate_status === 'actual') {
          hanaConfirmedSourceUsd += sign * event.usd_amount
          hanaConfirmedSourceCostKrw += sign * (event.krw_amount ?? 0)
        }
      }
      const monthKey = event.date.slice(0, 7)
      const month = monthly.get(monthKey) ?? { month: monthKey, usdBought: 0, krwSpent: 0, averageRate: null, spreadSavingsKrw: 0 }
      month.usdBought += sign * event.usd_amount
      month.krwSpent += sign * (event.krw_amount ?? 0)
      month.spreadSavingsKrw += sign * (event.spread_savings_krw ?? 0)
      monthly.set(monthKey, month)
    }
    for (const item of institutions.values()) {
      item.weightedAverageRate = item.usdBought ? item.krwSpent / item.usdBought : null
      const reported = balances.filter((row) => row.institution === item.institution).at(-1)
      if (reported) {
        item.latestBalanceUsd = reported.balance_usd
        item.latestBalanceDate = reported.as_of_date
      }
    }
    for (const item of monthly.values()) item.averageRate = item.usdBought ? item.krwSpent / item.usdBought : null
    for (const item of exchangeBreakdown.values()) {
      item.weightedAverageRate = item.usdBought ? item.krwSpent / item.usdBought : null
      item.unrealizedKrw = currentRate && item.usdBought ? item.usdBought * currentRate.rate - item.krwSpent : null
    }

    const hanaOutboundCostRate = hanaSourceUsd ? hanaSourceCostKrw / hanaSourceUsd : null
    const hanaOutboundCostKrw = hanaOutboundUsd && hanaSourceUsd ? hanaOutboundUsd * hanaOutboundCostRate! : 0
    const hanaOutboundValueKrw = hanaOutboundUsd && currentRate ? hanaOutboundUsd * currentRate.rate : 0
    const hanaConfirmedAllocatedUsd = hanaOutboundUsd && hanaSourceUsd ? hanaOutboundUsd * hanaConfirmedSourceUsd / hanaSourceUsd : 0
    const hanaConfirmedAllocatedCostKrw = hanaConfirmedSourceUsd && hanaSourceUsd ? hanaOutboundUsd * hanaConfirmedSourceCostKrw / hanaSourceUsd : 0
    const hanaOutboundConfirmedUnrealizedKrw = hanaConfirmedAllocatedUsd && currentRate ? hanaConfirmedAllocatedUsd * currentRate.rate - hanaConfirmedAllocatedCostKrw : 0
    const hanaOutboundUnrealizedKrw = hanaOutboundValueKrw - hanaOutboundCostKrw
    const hanaOutboundEstimatedUnrealizedKrw = hanaOutboundUnrealizedKrw - hanaOutboundConfirmedUnrealizedKrw

    return {
      summary: {
        exchangeCount,
        usdBought,
        krwSpent,
        weightedAverageRate: usdBought ? krwSpent / usdBought : null,
        spreadSavingsKrw,
        realizedFxGlKrw: realizedEventCount ? realizedFxGlKrw : null,
        realizedEventCount,
        estimatedCount,
        actualCount,
        transferCount,
        missingDestinationCount,
        hanaOutboundTransferCount,
        hanaOutboundUsd,
        hanaKnownMiraeUsd,
        hanaUnknownDestinationUsd,
        hanaOutboundCostKrw,
        hanaOutboundValueKrw,
        hanaOutboundUnrealizedKrw,
        hanaOutboundEstimatedCostRate: hanaOutboundCostRate,
        hanaOutboundConfirmedUnrealizedKrw,
        hanaOutboundEstimatedUnrealizedKrw,
        hanaTossMatchedUsd,
        hanaTossUnmatchedUsd,
        hanaOtherInboundUsd,
        currentUsdKrw: currentRate?.rate ?? null,
        currentUsdKrwAsOf: currentRate?.as_of_date ?? null,
      },
      institutions: [...institutions.values()].sort((a, b) => b.krwSpent - a.krwSpent),
      exchangeBreakdown: [...exchangeBreakdown.values()].sort((a, b) => a.institution.localeCompare(b.institution) || a.rateStatus.localeCompare(b.rateStatus)),
      monthly: [...monthly.values()].sort((a, b) => a.month.localeCompare(b.month)),
      transfers: events.filter((event) => event.event_type === 'TRANSFER').sort((a, b) => b.date.localeCompare(a.date)),
      recent: events.slice(-recentLimit).reverse(),
    }
  } finally {
    conn.close()
  }
}

export function getTaxLots(limit = 300) {
  const conn = db()
  try {
    return conn
      .prepare(
        `select market, currency, brokerage, account, ticker, name, acquired_date, open_quantity, native_cost_basis, cost_basis_krw,
          native_unit_cost, unit_cost, holding_days, tax_term, source
         from tax_lots
         order by market, holding_days desc, native_cost_basis desc
         limit ?`
      )
      .all(limit) as any[]
  } finally {
    conn.close()
  }
}

/**
 * Every closed lot of the maintainer's own, stocks and crypto, with the dollar figures a US filing needs.
 * Another owner's lots (a child's account) are never returned.
 *
 * Reads the `realized_lots` view, which leaves out physical gold, and skips a
 * replay row that a 1099-B filing replaced: both would count one sale twice.
 * `includeGold` adds the physical gold slices (first in, first out, already in
 * dollars) from `realized_lots_all`, marked as collectibles. A database too old
 * to have the table returns nothing rather than throw.
 * `includeRetirement` adds the IRP and pension-savings lots, which the view
 * leaves out, for a page that has to say how many it does not total.
 */
export function getRealizedLots(options: { includeSuperseded?: boolean; includeGold?: boolean; includeRetirement?: boolean } = {}): RealizedLotView[] {
  const conn = db()
  try {
    const hasTable = (name: string) =>
      Boolean(conn.prepare("select 1 from sqlite_master where type in ('table', 'view') and name = ?").get(name))
    if (!hasTable('realized_lots')) return []
    const read = (table: string, extraWhere: string, collectible: boolean): RealizedLotRow[] => {
      const columns = new Set((conn.prepare(`pragma table_info(${table})`).all() as { name: string }[]).map((c) => c.name))
      const col = (name: string) => (columns.has(name) ? name : `null as ${name}`)
      const notSuperseded = columns.has('superseded_by') && !options.includeSuperseded ? " and coalesce(superseded_by, '') = ''" : ''
      const rows = conn
        .prepare(
          `select market, currency, ${col('brokerage')}, account, ticker, name, acquired_date, sold_date, quantity_sold,
                  cost_basis_krw, proceeds_krw, realized_gl_krw, ${col('acquisition_cost_usd')}, ${col('native_proceeds')}, ${col('proceeds_usd')},
                  ${col('native_realized_gl')}, holding_days, tax_term, ${col('basis')}, ${col('asset_class')}, ${col('form_8949_box')},
                  ${col('covered_status')}, ${col('superseded_by')}, ${col('account_wrapper')}, ${col('acquisition_cost_krw')}
             from ${table} where 1 = 1${extraWhere}${selfOnlyAnd(conn, table)}${notSuperseded}`
        )
        .all() as RealizedLotRow[]
      return collectible ? rows.map((row) => ({ ...row, collectible: true })) : rows
    }
    const lots = read('realized_lots', '', false)
    if (options.includeGold && hasTable('realized_lots_all')) lots.push(...read('realized_lots_all', " and asset_class = 'gold'", true))
    if (options.includeRetirement && hasTable('realized_lots_all'))
      lots.push(...read('realized_lots_all', " and account_wrapper in ('irp', 'pension_savings') and asset_class <> 'gold'", false))
    lots.sort(
      (a, b) =>
        (b.sold_date ?? '').localeCompare(a.sold_date ?? '') ||
        a.market.localeCompare(b.market) ||
        a.ticker.localeCompare(b.ticker) ||
        (a.acquired_date ?? '').localeCompare(b.acquired_date ?? '')
    )
    const rates = hasTable('historical_fx_rates')
      ? (conn.prepare('select price_date, rate from historical_fx_rates order by price_date').all() as { price_date: string; rate: number }[])
      : []
    return lots.map((row) => toRealizedView(row, (date) => rateOnOrBefore(rates, date)))
  } finally {
    conn.close()
  }
}

export function getSourceFiles() {
  const conn = db()
  try {
    return conn.prepare('select * from source_files order by name').all() as any[]
  } finally {
    conn.close()
  }
}

export function getSourceInventory(): SourceInventory {
  const conn = db()
  try {
    const meta = Object.fromEntries(conn.prepare('select key, value from meta').all().map((r: any) => [r.key, r.value])) as Record<
      string,
      string
    >
    const dataDir = meta.data_dir || config.stockDataDir
    const sourceRows = conn.prepare('select * from source_files order by name').all() as any[]
    const tracked = sourceRows.map((source) => trackedInventoryItem(dataDir, source))
    const trackedPaths = new Set(
      sourceRows.map((source) => {
        try {
          return path.resolve(source.path)
        } catch {
          return String(source.path)
        }
      })
    )
    const discovered = fs.existsSync(dataDir)
      ? walkFiles(dataDir)
          .filter((filePath) => !trackedPaths.has(path.resolve(filePath)))
          .map((filePath) => untrackedInventoryItem(dataDir, filePath))
      : []
    const items = [...tracked, ...discovered].sort((a, b) => {
      const statusScore = { missing: 0, drift: 1, unused: 2, archive: 3, derived: 4, used: 5 } as Record<SourceInventoryItem['status'], number>
      return statusScore[a.status] - statusScore[b.status] || a.relativePath.localeCompare(b.relativePath)
    })
    return {
      dataDir,
      tracked,
      untracked: discovered,
      items,
      summary: {
        used: items.filter((item) => item.status === 'used').length,
        unused: items.filter((item) => item.status === 'unused').length,
        drift: items.filter((item) => item.status === 'drift').length,
        missing: items.filter((item) => item.status === 'missing').length,
        totalBytes: items.reduce((sum, item) => sum + Number(item.bytes ?? 0), 0),
      },
    }
  } finally {
    conn.close()
  }
}

export function getRefreshRuns(limit = 10): RefreshRun[] {
  const history = readJson(config.stockRefreshRunsPath)
  if (!history || !Array.isArray(history.runs)) return []
  return history.runs.map(asRefreshRun).filter(Boolean).slice(0, limit) as RefreshRun[]
}

export function getEvidenceReports(): EvidenceReport[] {
  const conn = db()
  try {
    return conn.prepare('select * from evidence_reports order by category, name').all() as EvidenceReport[]
  } finally {
    conn.close()
  }
}

export function getValidationChecks(): HealthCheck[] {
  const conn = db()
  try {
    return conn
      .prepare(
        `select id, name, status, detail, severity, ${checkScopeSql(conn)} as scope from validation_checks order by status desc, severity, name`
      )
      .all() as HealthCheck[]
  } finally {
    conn.close()
  }
}

export type WashSaleReview = {
  /** The day the windows were measured against, in the ingest's time zone. */
  today: string
  /** Latest US transaction date ingested: a buy after it is invisible here. */
  transactionsThrough: string | null
  windows: (WashSaleWindow & {
    /** Accounts that still hold the ticker. A dividend reinvestment there is a buy. */
    stillHeldIn: string[]
  })[]
}

/**
 * Open wash-sale windows on US stocks (lib/wash-sale.ts has the rule).
 *
 * Losses come from the taxable stock view only: a sale inside an IRA has no
 * deductible loss to lose. Buys come from EVERY wrapper of the maintainer's own
 * accounts, because an IRA buy triggers the rule too. A child's account is
 * another taxpayer and is left out. Crypto never enters: market 'US' only.
 */
export function getWashSaleReview(today: string = portfolioToday(), dbPath?: string): WashSaleReview {
  const empty: WashSaleReview = { today, transactionsThrough: null, windows: [] }
  const conn = db(dbPath)
  try {
    const hasTable = (name: string) =>
      Boolean(conn.prepare("select 1 from sqlite_master where type in ('table', 'view') and name = ?").get(name))
    if (!hasTable('realized_lots') || !hasTable('transactions')) return empty
    const columnsOf = (name: string) =>
      new Set((conn.prepare(`pragma table_info(${name})`).all() as { name: string }[]).map((column) => column.name))
    const realizedColumns = columnsOf('realized_lots')
    if (!realizedColumns.has('native_realized_gl')) return empty
    const notSuperseded = realizedColumns.has('superseded_by') ? ' and superseded_by is null' : ''
    // Only sales recent enough to have an open window: the 30 days are cheap to
    // over-fetch, the full history is not.
    const since = new Date(Date.parse(`${today}T00:00:00Z`) - 31 * 86_400_000).toISOString().slice(0, 10)

    const lots = conn
      .prepare(
        `select ticker, sold_date as soldDate, acquired_date as acquiredDate, quantity_sold as quantity,
                native_realized_gl as realizedGl, account
           from realized_lots
          where market = 'US' and ticker is not null and sold_date >= ?${notSuperseded}${selfOnlyAnd(conn, 'realized_lots')}`
      )
      .all(since) as WashSaleLot[]
    if (!lots.some((lot) => lot.realizedGl < 0)) {
      return { ...empty, transactionsThrough: latestUsTransaction(conn) }
    }

    const tickers = [...new Set(lots.filter((lot) => lot.realizedGl < 0).map((lot) => lot.ticker))]
    const marks = tickers.map(() => '?').join(', ')
    const txTable = allAssetsTable(conn, 'transactions')
    const txColumns = columnsOf(txTable)
    const security = txColumns.has('asset_class') ? " and asset_class = 'security'" : ''
    const drip = txColumns.has('placed_agent') ? "type = 'REINVEST' or placed_agent = 'drip'" : "type = 'REINVEST'"
    // 61 days back covers the 30-day lookback of the oldest sale fetched above.
    const buySince = new Date(Date.parse(`${since}T00:00:00Z`) - 31 * 86_400_000).toISOString().slice(0, 10)
    const buys = (
      conn
        .prepare(
          `select ticker, date, quantity, account, case when ${drip} then 1 else 0 end as reinvested
             from ${txTable}
            where market = 'US' and type in ('BUY', 'REINVEST') and coalesce(quantity, 0) > 0
              and date >= ? and ticker in (${marks})${security}${selfOnlyAnd(conn, txTable)}`
        )
        .all(buySince, ...tickers) as (Omit<WashSaleBuy, 'reinvested'> & { reinvested: number })[]
    ).map((row) => ({ ...row, reinvested: row.reinvested === 1 }))

    const holdingsTable = allAssetsTable(conn, 'holdings')
    const held = conn
      .prepare(
        `select distinct ticker, account from ${holdingsTable}
          where market = 'US' and quantity > 0 and ticker in (${marks})${selfOnlyAnd(conn, holdingsTable)}
          order by account`
      )
      .all(...tickers) as { ticker: string; account: string }[]

    return {
      today,
      transactionsThrough: latestUsTransaction(conn),
      windows: buildWashSaleWindows({ lots, buys, today }).map((window) => ({
        ...window,
        stillHeldIn: held.filter((row) => row.ticker === window.ticker).map((row) => row.account),
      })),
    }
  } finally {
    conn.close()
  }
}

function latestUsTransaction(conn: Database.Database): string | null {
  const row = conn.prepare("select max(date) as date from transactions where market = 'US'").get() as { date: string | null } | undefined
  return row?.date ?? null
}

/** Configured-account diagnostics can include other owners; totals remain self-only. */
export function getAssetCoverageReview(summary: NetWorth) {
  return collectAssetCoverage(summary, {
    accounts: getAccountCoverage, supplementary: getSupplementaryCoverage,
    checks: getValidationChecks, files: getOperationalHealth,
  })
}

/**
 * The rows the returns view is built from (lib/investment-returns.ts), for the
 * owner's own accounts. Positions come from the per-security history, so each
 * security can be placed in its listing market. Null with no position history.
 */
export function getInvestmentReturnInput(
  period: Period,
  today: string,
  confirmed: ReadonlySet<string>,
  usdKrwRate: number | null
): { input: ReturnsInput; earliest: Partial<Record<RowKey, string>> } | null {
  const accounts = getPensionAccounts().filter((account) => account.owner === 'self')
  const conn = db()
  try {
    const hasTable = (name: string) =>
      Boolean(conn.prepare("select 1 from sqlite_master where type in ('table', 'view') and name = ?").get(name))
    const tables = ['position_snapshots', 'long_period_position_snapshots'].filter(hasTable)
    if (!tables.includes('position_snapshots')) return null
    const asOf = (conn.prepare('select max(snapshot_date) as date from position_snapshots').get() as { date: string | null }).date
    if (!asOf) return null

    const positionsAt = (table: string, date: string) =>
      conn
        .prepare(`select market, ticker, cost_krw as costKrw, market_value_krw as marketValueKrw from ${table} where snapshot_date = ? order by market, ticker`)
        .all(date) as Position[]
    const start = periodStart(period, today)
    // A past value is held at that day's rate, but its cost at today's. Restate
    // dollar-quoted values at today's rate so a period change has no exchange-rate
    // move in it; with either rate unknown the value is unknown.
    function restated(positions: Position[], date: string): Position[] {
      if (!hasTable('historical_prices') || !hasTable('historical_fx_rates')) return positions
      const dollar = new Set(
        (conn.prepare("select distinct market || ':' || ticker as key from historical_prices where currency = 'USD'").all() as { key: string }[]).map((r) => r.key)
      )
      const then = (conn.prepare('select rate from historical_fx_rates where price_date <= ? order by price_date desc limit 1').get(date) as { rate: number } | undefined)?.rate
      return positions.map((p) =>
        p.marketValueKrw == null || !dollar.has(`${p.market}:${p.ticker}`)
          ? p
          : { ...p, marketValueKrw: then && usdKrwRate ? (p.marketValueKrw * usdKrwRate) / then : null }
      )
    }
    // The history keeps month ends, so a base older than a month before the start is a gap, not the start.
    const latestIn = (table: string, from: string, through: string) =>
      (conn.prepare(`select max(snapshot_date) as date from ${table} where snapshot_date >= ? and snapshot_date <= ?`).get(from, through) as { date: string | null }).date
    let base: Position[] | null = null
    if (start) {
      for (const table of tables) {
        const date = latestIn(table, monthEndBefore(start, 1), start)
        if (!date) continue
        base = restated(positionsAt(table, date), date)
        break
      }
    }

    const income = hasTable('dividends')
      ? (conn
          .prepare(
            `select market, ticker, currency, substr(date, 1, 10) as date, ${datedAmountSql('KRW')} as amountKrw
               from dividends where ${datedAmountSql('KRW')} is not null${selfOnlyAnd(conn, 'dividends')} order by date`
          )
          .all() as ReturnsInput['income'])
      : []
    const sales = hasTable('realized_lots')
      ? (conn
          .prepare(
            `select market, ticker, currency, substr(sold_date, 1, 10) as soldDate, cost_basis_krw as costKrw, realized_gl_krw as realizedKrw
               from realized_lots
              where sold_date is not null and sold_date != '' and realized_gl_krw is not null
                and coalesce(superseded_by, '') = ''${selfOnlyAnd(conn, 'realized_lots')}
              order by sold_date, market, ticker`
          )
          .all() as ReturnsInput['sales'])
      : []

    const { trades, prices } = hasTable('transactions_all') ? readGoldTradesAndPrices(conn) : { trades: [], prices: [] }
    const goldState = (date: string) => {
      const { cost, pricedCost, marketValue } = physicalGoldBookAt(trades, prices, date)
      return { cost, pricedCost, marketValue }
    }
    const goldSales = hasTable('realized_lots_all')
      ? (conn
          .prepare(
            `select 'KR' as market, ticker, 'KRW' as currency, substr(sold_date, 1, 10) as soldDate, cost_basis_krw as costKrw, realized_gl_krw as realizedKrw
               from realized_lots_all
              where asset_class = 'gold' and sold_date is not null and sold_date != '' and realized_gl_krw is not null
                and coalesce(superseded_by, '') = ''${selfOnlyAnd(conn, 'realized_lots_all')}`
          )
          .all() as ReturnsInput['sales'])
      : []
    const firstGoldTrade = trades[0]?.date ?? null

    const flows = hasTable('pension_flows')
      ? conn.prepare('select substr(date, 1, 10) as date, kind, amount_krw as amountKrw from pension_flows where account = ? and account_wrapper = ? order by date')
      : null
    const points = hasTable('pension_points')
      ? conn.prepare(
          `select date, value_krw as valueKrw from pension_points
            where account = ? and account_wrapper = ? and coalesce(derivation, '') != 'contributions' order by date`
        )
      : null
    const pensions = accounts.map((account) => {
      // Cash carries no cost in a holdings file and gains nothing, so its cost is its value.
      const costs = account.holdings.map((h) => (h.kind === 'CASH' && h.costKrw === 0 ? h.valueKrw : h.costKrw))
      return {
        wrapper: account.wrapper as 'pension_savings' | 'irp',
        confirmed: confirmed.has(account.account),
        valueKrw: account.valueKrw,
        costKrw: costs.reduce((total, cost) => total + cost, 0),
        holdingWithoutCost: account.holdings.some((h) => h.kind !== 'CASH' && h.costKrw === 0 && h.valueKrw > 0),
        asOf: account.snapshotDate ?? asOf,
        flows: (flows?.all(account.account, account.wrapper) ?? []) as ReturnsInput['pensions'][number]['flows'],
        points: (points?.all(account.account, account.wrapper) ?? []) as ReturnsInput['pensions'][number]['points'],
      }
    })

    const missingDisposalMarkets = hasTable('missing_disposals')
      ? [...new Set((conn.prepare('select market, ticker from missing_disposals').all() as { market: string; ticker: string }[]).map((r) => listingMarket(r.market, r.ticker)))]
      : []

    const earliest: Partial<Record<RowKey, string>> = {}
    const seen = (key: RowKey, date: string | null | undefined) => {
      if (date && (!earliest[key] || date < earliest[key]!)) earliest[key] = date
    }
    const historyFrom: NonNullable<ReturnsInput['historyFrom']> = {}
    for (const table of tables) {
      for (const row of conn.prepare(`select market, ticker, min(snapshot_date) as date from ${table} group by market, ticker`).all() as { market: string; ticker: string; date: string }[]) {
        const market = listingMarket(row.market, row.ticker)
        seen(market, row.date)
        if (!historyFrom[market] || row.date < historyFrom[market]!) historyFrom[market] = row.date
      }
    }
    for (const sale of sales) seen(listingMarket(sale.market, sale.ticker, sale.currency), sale.soldDate)
    for (const row of income) seen(listingMarket(row.market, row.ticker, row.currency), row.date)
    seen('GOLD', firstGoldTrade)
    for (const pension of pensions) seen(pension.wrapper === 'irp' ? 'IRP' : 'PENSION_SAVINGS', pension.flows[0]?.date)

    return {
      input: {
        asOf,
        now: positionsAt('position_snapshots', asOf),
        base,
        historyFrom,
        sales,
        income,
        gold: firstGoldTrade
          ? { now: goldState(asOf), base: start && firstGoldTrade <= start ? goldState(start) : null, sales: goldSales }
          : null,
        pensions,
        missingDisposalMarkets,
      },
      earliest,
    }
  } finally {
    conn.close()
  }
}
