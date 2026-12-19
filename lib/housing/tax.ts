/**
 * Korean progressive income tax on a taxable base, and the tax an employer loan's below-market
 * interest adds when it is counted as earned income.
 *
 * The table is the one place a change in the law goes: each bracket is its upper bound, its rate,
 * and the progressive deduction that makes `base × rate − deduction` the tax for a base inside it.
 */
export const KR_INCOME_TAX_BRACKETS: readonly { upToKrw: number; rate: number; deductionKrw: number }[] = [
  { upToKrw: 14_000_000, rate: 0.06, deductionKrw: 0 },
  { upToKrw: 50_000_000, rate: 0.15, deductionKrw: 1_260_000 },
  { upToKrw: 88_000_000, rate: 0.24, deductionKrw: 5_760_000 },
  { upToKrw: 150_000_000, rate: 0.35, deductionKrw: 15_440_000 },
  { upToKrw: 300_000_000, rate: 0.38, deductionKrw: 19_940_000 },
  { upToKrw: 500_000_000, rate: 0.4, deductionKrw: 25_940_000 },
  { upToKrw: 1_000_000_000, rate: 0.42, deductionKrw: 35_940_000 },
  { upToKrw: Infinity, rate: 0.45, deductionKrw: 65_940_000 },
]

/** Local income tax, as a share of the national tax. */
const LOCAL_SHARE = 0.1

/** National plus local income tax on `baseKrw`, in whole won. */
export function krIncomeTaxWithLocalKrw(baseKrw: number): number {
  if (!(baseKrw > 0)) return 0
  const bracket = KR_INCOME_TAX_BRACKETS.find((b) => baseKrw <= b.upToKrw)!
  const national = baseKrw * bracket.rate - bracket.deductionKrw
  return Math.round(national * (1 + LOCAL_SHARE))
}

/**
 * The loan's benefit is its balance × (official rate − loan rate) × days used / days in the year,
 * counted as earned income on top of `taxableBaseKrw`; its tax is the tax with it less the tax
 * without it, so a benefit that crosses a bracket is taxed in both.
 */
export function loanBenefitTax(args: {
  loanKrw: number
  loanRatePct: number
  officialRatePct: number
  taxableBaseKrw: number
  daysUsed: number
  daysInYear: number
}): { gapPct: number; imputedKrw: number; taxKrw: number } {
  const gapPct = Math.round(Math.max(args.officialRatePct - args.loanRatePct, 0) * 10_000) / 10_000
  const imputedKrw = Math.round((args.loanKrw * gapPct) / 100 * (args.daysUsed / args.daysInYear))
  const taxKrw = krIncomeTaxWithLocalKrw(args.taxableBaseKrw + imputedKrw) - krIncomeTaxWithLocalKrw(args.taxableBaseKrw)
  return { gapPct, imputedKrw, taxKrw }
}
