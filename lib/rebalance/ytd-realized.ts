import { isCollectible } from '@/lib/collectibles'
import { krTaxable } from '@/lib/tax-planning'
import type { TaxPolicy } from '@/lib/tax-policy'

export type RealizedLotRow = {
  market: string
  sold_date: string
  tax_term: string | null
  realized_gl_krw: number | null
  native_realized_gl: number | null
  currency: string
  account_wrapper: string | null
  superseded_by: number | null
  /** Optional: absent in older databases. With acquisition_cost_usd, gives a non-USD lot's US gain. */
  proceeds_krw?: number | null
  acquisition_cost_usd?: number | null
  /** The won cost at the acquisition-date rate, else the stored won cost: Korea's cost of the lot. */
  acquisition_cost_krw?: number | null
  cost_basis_krw?: number | null
  /** USD/KRW of the sale date; absent where the database keeps no rate history that far back. */
  sold_usd_krw_rate?: number | null
  /** With asset_class, tells a collectible (physical gold, a gold fund) from a stock; absent in older callers. */
  ticker?: string | null
  asset_class?: string | null
}

export type YtdRealized = {
  year: number
  krTaxableGainKrw: number
  usShortUsd: number
  usLongUsd: number
  /** The US-market part of usShortUsd/usLongUsd: the US-source share Korea's credit is measured on. */
  usSourceShortUsd: number
  usSourceLongUsd: number
  /** The part of usLongUsd that is collectible gain (physical gold, gold funds): taxed at up to 28%. Absent counts as none. */
  usCollectibleLongUsd?: number
  lotCount: number
}

export type YtdComparison = {
  derived: YtdRealized
  manual: { krTaxableGainKrw: number | null; usShortUsd: number | null; usLongUsd: number | null }
}

function num(value: number | null | undefined) {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0
}

function krGainKrw(row: RealizedLotRow) {
  const cost = row.acquisition_cost_krw ?? row.cost_basis_krw
  return row.proceeds_krw == null || cost == null ? num(row.realized_gl_krw) : num(row.proceeds_krw) - num(cost)
}

/**
 * Sums the tax year's realized gains from realized lots, superseded rows excluded.
 * The US short/long totals are worldwide (a US taxpayer): every market's lots, in
 * USD, from taxable accounts (null counts as taxable) and from the wrappers in
 * `usTaxableWrappers` (those the tax policy treats as US-taxable, such as an ISA).
 * The KR pool (krTaxableGainKrw) takes taxable accounts only, limited to lots
 * krTaxable accepts; without a policy the domestic-stock flags are off, so only
 * US-market lots feed it.
 *
 * A closed lot's figures do not move with today's rate: Korea's gain is the won
 * proceeds less the won cost (as the ingest's kr_ytd_realized check measures it),
 * and a non-USD lot's dollar proceeds are taken at the rate of its sale date.
 * usdKrwRate stands in only where a lot has no sale-date rate.
 */
export function deriveYtdRealized(rows: RealizedLotRow[], year: number, usdKrwRate: number, usTaxableWrappers: string[] = []): YtdRealized {
  let krTaxableGainKrw = 0
  let usShortUsd = 0
  let usLongUsd = 0
  let usSourceShortUsd = 0
  let usSourceLongUsd = 0
  let usCollectibleLongUsd = 0
  let lotCount = 0
  for (const row of rows) {
    if (row.superseded_by != null) continue
    const wrapper = row.account_wrapper ?? 'taxable'
    if (wrapper !== 'taxable' && !usTaxableWrappers.includes(wrapper)) continue
    if (Number(String(row.sold_date).slice(0, 4)) !== year) continue
    lotCount += 1
    if (wrapper === 'taxable' && krTaxable(row)) krTaxableGainKrw += krGainKrw(row)
    // A non-USD lot with a USD acquisition cost is its proceeds in USD less that cost, as
    // tax-planning usGainUsd measures an open lot; otherwise the KRW gain at the same rate.
    const rate = num(row.sold_usd_krw_rate) > 0 ? num(row.sold_usd_krw_rate) : usdKrwRate
    const usd =
      row.currency === 'USD'
        ? num(row.native_realized_gl)
        : !(rate > 0)
          ? 0
          : row.acquisition_cost_usd != null && row.proceeds_krw != null
            ? num(row.proceeds_krw) / rate - num(row.acquisition_cost_usd)
            : num(row.realized_gl_krw) / rate
    const long = /long/i.test(row.tax_term ?? '')
    if (long) usLongUsd += usd
    else usShortUsd += usd
    if (long && isCollectible({ ticker: row.ticker ?? '', currency: row.currency, asset_class: row.asset_class })) usCollectibleLongUsd += usd
    if (row.market === 'US') {
      if (long) usSourceLongUsd += usd
      else usSourceShortUsd += usd
    }
  }
  return { year, krTaxableGainKrw, usShortUsd, usLongUsd, usSourceShortUsd, usSourceLongUsd, usCollectibleLongUsd, lotCount }
}

function manualValue(policy: TaxPolicy, jurisdiction: string, key: string): number | null {
  const raw = policy.jurisdictions.find((item) => item.code === jurisdiction)?.manualAssumptions[key]
  if (raw == null || raw === '') return null
  const parsed = Number(raw)
  return Number.isFinite(parsed) ? parsed : null
}

export function compareWithPolicy(derived: YtdRealized, policy: TaxPolicy): YtdComparison {
  return {
    derived,
    manual: {
      krTaxableGainKrw: manualValue(policy, 'KR', 'ytdRealizedTaxableGainKrw'),
      usShortUsd: manualValue(policy, 'US', 'ytdRealizedShortGainLossUsd'),
      usLongUsd: manualValue(policy, 'US', 'ytdRealizedLongGainLossUsd'),
    },
  }
}

/** Returns a deep copy of the policy with the derived YTD figures written over the manual ones. */
export function withDerivedYtd(policy: TaxPolicy, derived: YtdRealized): TaxPolicy {
  const copy = structuredClone(policy)
  const set = (code: string, key: string, value: number) => {
    let target = copy.jurisdictions.find((item) => item.code === code)
    if (!target) {
      target = { code, enabled: true, filingCurrency: code === 'US' ? 'USD' : 'KRW', manualAssumptions: {} }
      copy.jurisdictions.push(target)
    }
    if (!target.manualAssumptions || typeof target.manualAssumptions !== 'object') target.manualAssumptions = {}
    target.manualAssumptions[key] = value
  }
  set('KR', 'ytdRealizedTaxableGainKrw', derived.krTaxableGainKrw)
  set('US', 'ytdRealizedShortGainLossUsd', derived.usShortUsd)
  set('US', 'ytdRealizedLongGainLossUsd', derived.usLongUsd)
  set('US', 'ytdRealizedUsSourceShortGainLossUsd', derived.usSourceShortUsd)
  set('US', 'ytdRealizedUsSourceLongGainLossUsd', derived.usSourceLongUsd)
  set('US', 'ytdRealizedCollectibleLongGainLossUsd', derived.usCollectibleLongUsd ?? 0)
  set('US', 'taxInputYear', derived.year)
  return copy
}
