/**
 * Each year's closed lots, totalled by bucket in each country's own measure.
 *
 * US figures are dollars from the ledger's dollar columns. Korea's figure is the proceeds less the
 * cost at the acquisition date, in won; the ledger's `realized_gl_krw` is a different measure (cost
 * at the sale-date rate) and is never read here.
 */
import type { RealizedLotView } from '@/lib/realized-lots'
import { classifySale, treatmentFor, type ClassifyRefs, type SaleBucket, type Treatment } from '@/lib/tax-years/classify'
import type { TaxPolicy } from '@/lib/tax-policy'
import { resolveWrapperTreatment } from '@/scripts/wrapper-treatment.mjs'

export type Sides = { shortUsd: number; longUsd: number; collectibleLongUsd: number; krGainKrw: number | null }

export type BucketTotals = Sides & {
  bucket: SaleBucket
  lots: number
  /** Lots with no dollar gain or no holding term: in no dollar sum. */
  missingUsd: number
  /** Lots Korea taxes that have no won proceeds or cost: in no won sum. */
  missingKrw: number
  /** Korea's measure over every lot in a taxable account, taxed or not. */
  krMeasuredKrw: number | null
  /** How Korea treats the lots, each value once. */
  krTreatments: Treatment['kr'][]
}

export type YearLedger = { year: number; buckets: BucketTotals[]; leftOut: { wrapper: string; lots: number }[] }

export const BUCKET_ORDER: SaleBucket[] = ['foreign_stock', 'kr_stock', 'kr_fund', 'crypto', 'gold', 'bond', 'unclassified']

/** Their withdrawals are taxed later and their US treatment is undecided: in no total. */
const NEVER_TOTALLED = new Set(['irp', 'pension_savings'])

export function krMeasuredGain(row: Pick<RealizedLotView, 'proceeds_krw' | 'acquisition_cost_krw' | 'cost_basis_krw'>): number | null {
  const cost = row.acquisition_cost_krw ?? row.cost_basis_krw
  return row.proceeds_krw == null || cost == null ? null : row.proceeds_krw - cost
}

const add = (sum: number | null, value: number) => (sum ?? 0) + value

function emptyBucket(bucket: SaleBucket): BucketTotals {
  return { bucket, shortUsd: 0, longUsd: 0, collectibleLongUsd: 0, krGainKrw: null, lots: 0, missingUsd: 0, missingKrw: 0, krMeasuredKrw: null, krTreatments: [] }
}

export function buildYearLedgers(rows: RealizedLotView[], refs: ClassifyRefs, policy: TaxPolicy | null): YearLedger[] {
  const years = new Map<number, { buckets: Map<SaleBucket, BucketTotals>; leftOut: Map<string, number> }>()
  for (const row of rows) {
    if (!row.sold_year) continue
    const year = Number(row.sold_year)
    const entry = years.get(year) ?? { buckets: new Map(), leftOut: new Map() }
    years.set(year, entry)

    const wrapper = row.account_wrapper || 'taxable'
    if (NEVER_TOTALLED.has(wrapper) || resolveWrapperTreatment(policy, 'US', wrapper) !== 'taxable') {
      entry.leftOut.set(wrapper, (entry.leftOut.get(wrapper) ?? 0) + 1)
      continue
    }

    const bucket = classifySale(row, refs)
    const totals = entry.buckets.get(bucket) ?? emptyBucket(bucket)
    entry.buckets.set(bucket, totals)
    totals.lots += 1

    if (row.gain_usd == null || (row.tax_term !== 'Short-term' && row.tax_term !== 'Long-term')) totals.missingUsd += 1
    else if (row.tax_term === 'Short-term') totals.shortUsd += row.gain_usd
    else if (bucket === 'gold') totals.collectibleLongUsd += row.gain_usd
    else totals.longUsd += row.gain_usd

    const measured = krMeasuredGain(row)
    if (measured != null) totals.krMeasuredKrw = add(totals.krMeasuredKrw, measured)

    // Only a plain brokerage account is on a Korean capital gains return.
    const treatment = treatmentFor(row, bucket, year, policy).kr
    const kr = wrapper === 'taxable' ? treatment : 'not_taxed'
    if (!totals.krTreatments.includes(kr)) totals.krTreatments.push(kr)
    if (kr !== 'taxed') continue
    if (measured == null) totals.missingKrw += 1
    else totals.krGainKrw = add(totals.krGainKrw, measured)
  }
  return [...years]
    .sort(([a], [b]) => a - b)
    .map(([year, { buckets, leftOut }]) => ({
      year,
      buckets: BUCKET_ORDER.flatMap((name) => buckets.get(name) ?? []),
      leftOut: [...leftOut].map(([wrapper, lots]) => ({ wrapper, lots })),
    }))
}
