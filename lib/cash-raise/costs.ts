import { DEFAULT_KR_COMMISSION_PCT, DEFAULT_KR_TRANSACTION_TAX_PCT, DEFAULT_US_COMMISSION_PCT } from '@/lib/cash-raise/cost-defaults'
import type { TaxPlanCandidate } from '@/lib/tax-planning'
import { assumptionNumber, type TaxPolicy } from '@/lib/tax-policy'

/** The share of a sale's proceeds, in percent, that a Korea-listed or US-listed sale costs. Other markets cost nothing here. */
export function sellingCostPct(row: { market: string; currency: string }, policy: TaxPolicy): number {
  if (row.market === 'KR' && row.currency === 'KRW') {
    return (
      Math.max(assumptionNumber(policy, 'KR', 'securitiesTransactionTaxPct', DEFAULT_KR_TRANSACTION_TAX_PCT), 0) +
      Math.max(assumptionNumber(policy, 'KR', 'brokerCommissionPct', DEFAULT_KR_COMMISSION_PCT), 0)
    )
  }
  if (row.market === 'US' && row.currency === 'USD') {
    return Math.max(assumptionNumber(policy, 'US', 'brokerCommissionPct', DEFAULT_US_COMMISSION_PCT), 0)
  }
  return 0
}

/** What selling the candidate costs, in won; zero for one with no valuation. */
export function sellingCostKrw(candidate: TaxPlanCandidate, policy: TaxPolicy): number {
  if (candidate.proceedsKrw == null) return 0
  return (Number(candidate.proceedsKrw) * sellingCostPct(candidate, policy)) / 100
}

/** The candidate with `costKrw` taken from its proceeds and so from its gain, in won and in the lot's currency. */
export function afterSellingCosts(candidate: TaxPlanCandidate, costKrw: number, usdKrwRate: number): TaxPlanCandidate {
  if (!(costKrw > 0) || candidate.proceedsKrw == null || candidate.gainKrw == null) return candidate
  const fx = candidate.currency === 'KRW' ? 1 : (candidate.usdKrwRate ?? usdKrwRate)
  const native = (value: number | null) => (value == null || !(fx > 0) ? value : value - costKrw / fx)
  return {
    ...candidate,
    proceedsKrw: candidate.proceedsKrw - costKrw,
    gainKrw: candidate.gainKrw - costKrw,
    proceedsNative: native(candidate.proceedsNative),
    gainNative: native(candidate.gainNative),
  }
}
