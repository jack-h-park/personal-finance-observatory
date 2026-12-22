import type { CashRaiseResult } from '@/lib/cash-raise/plan'
import type { CompareParams } from '@/lib/housing/params'
import { compactAmount } from '@/lib/chart-format'
import { fmtKrw } from '@/lib/format'
import { loanBenefitTax } from '@/lib/housing/tax'
import type { Language } from '@/lib/i18n'

/** Tax on deposit interest (national 14% plus local 1.4%). */
export const DEPOSIT_INTEREST_TAX = 0.154
/** The sensitivity strip shows the cost gap this many points either side of the entered return. */
export const SENSITIVITY_STEP_PCT = 2
const DAYS_IN_YEAR = 365

/**
 * How a deposit is raised: cash first (what is counted less what is kept back), then the
 * cash-raise planner's best plan. `saleTaxKrw` is null when the plan could not measure its tax.
 */
export type Funding = { targetKrw: number; cashKrw: number; soldKrw: number; saleTaxKrw: number | null; unfundedKrw: number; incomplete: boolean }

const NOTHING: Funding = { targetKrw: 0, cashKrw: 0, soldKrw: 0, saleTaxKrw: 0, unfundedKrw: 0, incomplete: false }

export function fundingFrom(result: CashRaiseResult | null, targetKrw: number, keepBackKrw: number): Funding {
  if (!result || !(targetKrw > 0)) return { ...NOTHING }
  const best = result.plans.find((plan) => plan.kind === result.best) ?? result.plans[0]
  const cashKrw = Math.min(targetKrw, Math.max(result.countedCashKrw - keepBackKrw, 0))
  if (!best) return { targetKrw, cashKrw, soldKrw: 0, saleTaxKrw: 0, unfundedKrw: Math.max(targetKrw - cashKrw, 0), incomplete: false }
  const proceeds = best.years.reduce((sum, year) => sum + year.proceedsKrw, 0)
  return {
    targetKrw,
    cashKrw,
    soldKrw: Math.min(proceeds, result.needKrw),
    saleTaxKrw: best.incomplete ? null : best.taxKrw,
    unfundedKrw: best.unmetKrw,
    incomplete: best.incomplete,
  }
}

export type CostKey = 'loanInterest' | 'loanTax' | 'cashForgone' | 'soldForgone' | 'saleTax' | 'insurance' | 'lossAllowance' | 'rent'
/** A monthly cost line; null when it could not be computed (it counts as 0 and the total is partial). */
export type CostLine = { key: CostKey; monthlyKrw: number | null }
export type OptionCost = { lines: CostLine[]; monthlyKrw: number; partial: boolean }

const total = (lines: CostLine[]) => lines.reduce((sum, line) => sum + (line.monthlyKrw ?? 0), 0)
const fundingPartial = (f: Funding) => f.unfundedKrw > 0 || f.incomplete

/** What the funded money gives up each month, and the sale tax spread over the contract. */
function fundingLines(p: CompareParams, f: Funding, returnPct: number): CostLine[] {
  return [
    { key: 'cashForgone', monthlyKrw: (f.cashKrw * (p.cashRatePct / 100) * (1 - DEPOSIT_INTEREST_TAX)) / 12 },
    { key: 'soldForgone', monthlyKrw: (f.soldKrw * (returnPct / 100)) / 12 },
    { key: 'saleTax', monthlyKrw: f.saleTaxKrw == null ? null : f.saleTaxKrw / (p.years * 12) },
  ]
}

function costs(p: CompareParams, jeonse: Funding, wolse: Funding, returnPct: number): { jeonse: OptionCost; wolse: OptionCost } {
  // No loan, or a loan at or above the official rate, has no benefit to tax, whatever the base.
  const loanTaxLine: number | null = !p.loanTax || p.loanKrw <= 0 || p.loanRatePct >= p.officialRatePct
    ? 0
    : p.taxableBaseKrw == null
      ? null
      : loanBenefitTax({
          loanKrw: p.loanKrw, loanRatePct: p.loanRatePct, officialRatePct: p.officialRatePct,
          taxableBaseKrw: p.taxableBaseKrw, daysUsed: DAYS_IN_YEAR, daysInYear: DAYS_IN_YEAR,
        }).taxKrw / 12
  const jeonseLines: CostLine[] = [
    { key: 'loanInterest', monthlyKrw: (p.loanKrw * (p.loanRatePct / 100)) / 12 },
    { key: 'loanTax', monthlyKrw: loanTaxLine },
    ...fundingLines(p, jeonse, returnPct),
    { key: 'insurance', monthlyKrw: (p.depositKrw * (p.insuranceRatePct / 100)) / 12 },
    { key: 'lossAllowance', monthlyKrw: (p.depositKrw * (p.lossAllowancePct / 100)) / 12 },
  ]
  const wolseLines: CostLine[] = [{ key: 'rent', monthlyKrw: p.rentKrw }, ...fundingLines(p, wolse, returnPct)]
  const partial = (lines: CostLine[], f: Funding) => lines.some((line) => line.monthlyKrw == null) || fundingPartial(f)
  return {
    jeonse: { lines: jeonseLines, monthlyKrw: total(jeonseLines), partial: partial(jeonseLines, jeonse) },
    wolse: { lines: wolseLines, monthlyKrw: total(wolseLines), partial: partial(wolseLines, wolse) },
  }
}

/**
 * The monthly cost of jeonse and of monthly rent (spec § Tab 2), and where the answer flips. The
 * return is entered after tax as one blended rate. The gap (jeonse − monthly rent) is linear in the
 * return, with slope (sold for jeonse − sold for monthly rent) / 12, so the break-even return is
 * solved directly; equal sales mean the answer does not depend on the return.
 */
export function compareHousing(p: CompareParams, jeonse: Funding, wolse: Funding) {
  const at = (returnPct: number) => {
    const c = costs(p, jeonse, wolse, returnPct)
    return c.jeonse.monthlyKrw - c.wolse.monthlyKrw
  }
  const now = costs(p, jeonse, wolse, p.returnPct)
  const gap = now.jeonse.monthlyKrw - now.wolse.monthlyKrw
  const slopePerPoint = (jeonse.soldKrw - wolse.soldKrw) / 100 / 12
  const direction = slopePerPoint === 0 ? 'no_flip' : slopePerPoint > 0 ? 'rent_cheaper_above' : 'rent_cheaper_below'
  return {
    jeonse: now.jeonse,
    wolse: now.wolse,
    /** Either option leaves something out, so every figure built from the gap is partial too. */
    partial: now.jeonse.partial || now.wolse.partial,
    breakEvenRentKrw: p.rentKrw + gap,
    breakEvenReturnPct: slopePerPoint === 0 ? null : p.returnPct - gap / slopePerPoint,
    direction: direction as 'rent_cheaper_above' | 'rent_cheaper_below' | 'no_flip',
    sensitivity: [-SENSITIVITY_STEP_PCT, 0, SENSITIVITY_STEP_PCT].map((step) => ({ returnPct: p.returnPct + step, gapKrw: at(p.returnPct + step) })),
    legalRentKrw: p.conversionRatePct > 0 ? ((p.depositKrw - p.wolseDepositKrw) * (p.conversionRatePct / 100)) / 12 : null,
  }
}

/** The jeonse deposits and expected returns the table at a glance shows. */
export const GLANCE_DEPOSITS_KRW = [300_000_000, 500_000_000, 700_000_000, 1_000_000_000] as const
export const GLANCE_RETURNS_PCT = [3, 5, 7] as const

/** `overCeilingKrw` is the monthly cost less the rent the cash flow covers; null when it covers none or is unknown. */
export type GlanceCell = { returnPct: number; monthlyKrw: number; lines: CostLine[]; partial: boolean; overCeilingKrw: number | null }
/**
 * How a deposit is raised (the loan, cash, sales) and what it costs at each return. `unfundedKrw` is what
 * cash and sales cannot raise; the cells price it at the return, without a sale tax, and are partial.
 */
export type GlanceRow = { depositKrw: number; loanKrw: number; cashKrw: number; soldKrw: number; unfundedKrw: number; cells: GlanceCell[] }

/** Whether there is a rent to compare against: with none covered, nothing can be said about the rents covered. */
const coversRent = (ceilingKrw: number | null): ceilingKrw is number => ceilingKrw != null && ceilingKrw > 0

/** The saved loan for a deposit of the table: never more than the deposit itself. */
export function glanceLoanKrw(p: CompareParams, depositKrw: number): number {
  return Math.min(p.loanKrw, depositKrw)
}

/**
 * A jeonse priced as monthly rent: for each deposit and return, its monthly cost with no monthly-rent
 * deposit to compare against, which is the rent at which the two cost the same. `funding` holds the
 * funding of each deposit less its loan; a deposit missing from it is all unfunded. Money that cash and
 * sales cannot raise would still come out of some investment, so it is priced at the return like sold
 * holdings, with no sale tax known for it, and its cells are partial. The listing fields of `p` (deposit, rent, monthly-rent deposit, return) are not used.
 * Each cell carries how far it is from `ceilingKrw`, the rent the cash flow covers. The cost includes returns
 * given up, not only cash paid, so being over it says every rent covered costs less than the jeonse, not that
 * the jeonse is out of reach.
 */
export function jeonseAtAGlance(p: CompareParams, funding: ReadonlyMap<number, Funding>, ceilingKrw: number | null): GlanceRow[] {
  const none = fundingFrom(null, 0, 0)
  return GLANCE_DEPOSITS_KRW.map((depositKrw) => {
    const loanKrw = glanceLoanKrw(p, depositKrw)
    const targetKrw = depositKrw - loanKrw
    const jeonse = funding.get(depositKrw) ?? { ...none, targetKrw, unfundedKrw: targetKrw }
    const at: CompareParams = { ...p, depositKrw, loanKrw, wolseDepositKrw: 0, rentKrw: 0 }
    const priced: Funding = { ...jeonse, soldKrw: jeonse.soldKrw + jeonse.unfundedKrw, unfundedKrw: 0 }
    return {
      depositKrw,
      loanKrw,
      cashKrw: jeonse.cashKrw,
      soldKrw: jeonse.soldKrw,
      unfundedKrw: jeonse.unfundedKrw,
      cells: GLANCE_RETURNS_PCT.map((returnPct) => {
        const cost = costs(at, priced, none, returnPct).jeonse
        return { returnPct, monthlyKrw: cost.monthlyKrw, lines: cost.lines, partial: cost.partial || jeonse.unfundedKrw > 0, overCeilingKrw: coversRent(ceilingKrw) ? cost.monthlyKrw - ceilingKrw : null }
      }),
    }
  })
}

export type GlanceVerdict = { kind: 'all' } | { kind: 'none'; aboveKrw: number } | { kind: 'upTo'; coveredKrw: number; aboveKrw: number }

/**
 * What the deposits say at one return, against the rent the cash flow covers: every one is within it,
 * none is, or the deposits up to one are and the next is not. The run of covered deposits ends at the
 * first above the ceiling, so a larger, cheaper deposit never reads as covered past it. Null when the cash flow covers no rent or it is unknown.
 */
export function glanceVerdict(rows: GlanceRow[], returnPct: number, ceilingKrw: number | null): GlanceVerdict | null {
  if (!coversRent(ceilingKrw)) return null
  const above = rows.findIndex((r) => (r.cells.find((c) => c.returnPct === returnPct)?.monthlyKrw ?? 0) > ceilingKrw)
  if (above < 0) return { kind: 'all' }
  if (above === 0) return { kind: 'none', aboveKrw: rows[0].depositKrw }
  return { kind: 'upTo', coveredKrw: rows[above - 1].depositKrw, aboveKrw: rows[above].depositKrw }
}

/**
 * Why the table is partial, so the page can say so: a sale whose tax could not be computed, or the tax
 * on a loan benefit with no taxable base saved (loan tax on, a loan, a rate below the official one).
 */
export function glancePartial(p: CompareParams, funding: ReadonlyMap<number, Funding>): { saleTax: boolean; baseMissing: boolean } {
  return {
    saleTax: [...funding.values()].some((f) => f.incomplete || (f.soldKrw > 0 && f.saleTaxKrw == null)),
    baseMissing: p.loanTax && p.loanKrw > 0 && p.loanRatePct < p.officialRatePct && p.taxableBaseKrw == null,
  }
}

/**
 * An amount on the table at a glance, short because the table is for a rough sense: deposits read
 * in 억 and costs in whole 만 in Korean, ₩300M and ₩230K otherwise; under 10,000 won, the whole won.
 * The listing keeps whole won.
 */
export function glanceKrw(value: number, language: Language): string {
  // Below 1만 the short form is a bare number, so a small line keeps its won.
  if (Math.abs(value) < 10_000) return fmtKrw(value)
  return compactAmount(value, { kind: 'money', currency: 'KRW' }, language)
}
