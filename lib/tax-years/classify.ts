/**
 * What a closed lot is, and how each country treats its sale.
 *
 * The `market` on a lot says which broker sheet filed it, not what the asset is: a Korean broker
 * files US securities under `KR`. So the bucket is read from the currency, the code and the asset
 * class. Treatment is per bucket and per instrument, not per display group.
 */
import { isCollectible } from '@/lib/collectibles'
import { usMarket } from '@/lib/rebalance/us-market'
import type { TaxPolicy } from '@/lib/tax-policy'

export type SaleBucket = 'foreign_stock' | 'kr_stock' | 'kr_fund' | 'crypto' | 'gold' | 'bond' | 'unclassified'

export type ClassifyRefs = { krTypes: Map<string, string>; listedFunds: Set<string> }

export type ClassifiedRow = { market: string; currency: string; ticker: string; asset_class?: string | null }

export type Treatment = {
  us: 'taxed' | 'collectible' | 'pfic' | 'check'
  kr: 'taxed' | 'not_taxed' | 'not_yet' | 'dividend_income' | 'check'
}

/** US Treasury CUSIPs. */
const TREASURY = /^912[0-9A-Z]{6}$/
/** A Korea exchange code: six characters starting with a digit (`005930`, `00104K`). */
const KR_CODE = /^\d[0-9A-Z]{5}$/
const FUND_TYPES = new Set(['ETF', 'MUTUALFUND'])
/** Korea's crypto taxation is deferred to 2029-01-01. */
const KR_CRYPTO_FROM = 2029

export function classifySale(row: ClassifiedRow, refs: ClassifyRefs): SaleBucket {
  if (row.market === 'CRYPTO') return 'crypto'
  if (isCollectible(row)) return 'gold'
  if (row.asset_class && row.asset_class !== 'security') return 'unclassified'
  const ticker = row.ticker.trim().toUpperCase()
  if (TREASURY.test(ticker)) return 'bond'
  if (usMarket(row).currency === 'USD' || !KR_CODE.test(ticker)) return 'foreign_stock'
  if (refs.listedFunds.has(ticker)) return 'kr_fund'
  const type = refs.krTypes.get(ticker)
  if (type === 'EQUITY') return 'kr_stock'
  return type && FUND_TYPES.has(type) ? 'kr_fund' : 'unclassified'
}

/** Whether the policy puts Korea-listed shares in Korea's capital gains tax. */
function domesticTaxed(policy: TaxPolicy | null): boolean {
  const assumptions = policy?.jurisdictions.find((item) => item.code === 'KR')?.manualAssumptions ?? {}
  return assumptions.domesticMajorShareholder === true || assumptions.domesticListedOffMarketSale === true
}

export function treatmentFor(row: ClassifiedRow, bucket: SaleBucket, year: number, policy: TaxPolicy | null): Treatment {
  switch (bucket) {
    case 'foreign_stock':
      return { us: 'taxed', kr: 'taxed' }
    case 'kr_stock':
      return { us: 'taxed', kr: domesticTaxed(policy) ? 'taxed' : 'not_taxed' }
    case 'kr_fund':
      return { us: 'pfic', kr: 'dividend_income' }
    case 'crypto':
      return { us: 'taxed', kr: year < KR_CRYPTO_FROM ? 'not_yet' : 'check' }
    case 'gold':
      // A foreign gold ETF is foreign stock for Korea; physical gold is an open question.
      return { us: 'collectible', kr: row.currency === 'USD' && row.asset_class !== 'gold' ? 'taxed' : 'check' }
    case 'bond':
      return { us: 'taxed', kr: 'check' }
    default:
      return { us: 'check', kr: 'check' }
  }
}
