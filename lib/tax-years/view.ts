/**
 * What the /tax-years page draws: one view per calendar year, gaps included, with every figure it
 * has no source for marked as not recorded rather than zero.
 */
import type { SaleBucket } from '@/lib/tax-years/classify'
import type { BucketTotals, YearLedger } from '@/lib/tax-years/ledger'

export type Figure = {
  value: number | null
  status: 'filed' | 'paid' | 'filed_basis' | 'estimate' | 'not_taxed' | 'not_recorded' | 'check' | 'unavailable'
}

export type YearView = {
  ledger: YearLedger
  korea: { tax: Figure }
  us: { tax: Figure }
  saved: Figure
  carryOut: { shortUsd: number; longUsd: number; status: Figure['status'] } | null
}

const notRecorded = (): Figure => ({ value: null, status: 'not_recorded' })

/** Every year from the first with a sale to `nextYear`. */
export function buildYearViews(ledgers: YearLedger[], nextYear: number): YearView[] {
  const byYear = new Map(ledgers.map((item) => [item.year, item]))
  const first = Math.min(nextYear, ...byYear.keys())
  const last = Math.max(nextYear, ...byYear.keys())
  return Array.from({ length: last - first + 1 }, (_, i) => {
    const year = first + i
    return {
      ledger: byYear.get(year) ?? { year, buckets: [], leftOut: [] },
      korea: { tax: notRecorded() },
      us: { tax: notRecorded() },
      saved: notRecorded(),
      carryOut: null,
    }
  })
}

/** A fund is a PFIC and an unclassified lot is unknown: neither is a capital gain to total. */
const NOT_A_US_GAIN = new Set<SaleBucket>(['kr_fund', 'unclassified'])

/** A bucket's dollar gain, or null when none of its lots has one. */
export function usGain(bucket: BucketTotals): number | null {
  return bucket.lots === bucket.missingUsd ? null : bucket.shortUsd + bucket.longUsd + bucket.collectibleLongUsd
}

const sum = (values: (number | null)[]): number | null => {
  const present = values.filter((value): value is number => value != null)
  return present.length ? present.reduce((total, value) => total + value, 0) : null
}

export function usTotal(ledger: YearLedger): number | null {
  return sum(ledger.buckets.filter((bucket) => !NOT_A_US_GAIN.has(bucket.bucket)).map(usGain))
}

export function krTaxedTotal(ledger: YearLedger): number | null {
  return sum(ledger.buckets.map((bucket) => bucket.krGainKrw))
}

const count = (ledger: YearLedger, lots: (bucket: BucketTotals) => number) => ledger.buckets.reduce((total, bucket) => total + lots(bucket), 0)

/** Lots sold in the year that the dollar total does not hold. */
export function usLeftOut(ledger: YearLedger): number {
  return count(ledger, (bucket) => (NOT_A_US_GAIN.has(bucket.bucket) ? bucket.lots : bucket.missingUsd))
}

/** Lots the won total may lack: ones with no won figure, and ones whose Korea treatment is unknown. */
export function krLeftOut(ledger: YearLedger): number {
  return count(ledger, (bucket) => (bucket.bucket === 'unclassified' ? bucket.lots : bucket.missingKrw))
}

export type GainGroup = 'stock' | 'crypto' | 'gold'
export type GainRow = { year: string } & Record<GainGroup, number | null>

const GROUP_BUCKETS: Record<GainGroup, SaleBucket[]> = { stock: ['foreign_stock', 'kr_stock'], crypto: ['crypto'], gold: ['gold'] }

/** The two charts: dollars as the US measures them, won as the gain Korea taxes. */
export function gainRows(views: YearView[]): { usd: GainRow[]; krw: GainRow[] } {
  const rows = (measure: (bucket: BucketTotals) => number | null): GainRow[] =>
    views.map(({ ledger }) => {
      const group = (name: GainGroup) => sum(ledger.buckets.filter((bucket) => GROUP_BUCKETS[name].includes(bucket.bucket)).map(measure))
      return { year: String(ledger.year), stock: group('stock'), crypto: group('crypto'), gold: group('gold') }
    })
  return { usd: rows(usGain), krw: rows((bucket) => bucket.krGainKrw) }
}

export type CheckItem = { kind: 'missingUsd' | 'missingKrw' | 'funds' | 'goldKorea' | 'bondKorea' | 'unclassified'; lots: number }

/** What is counted on screen before a year's figures can be relied on, with the lots behind each. */
export function checkItems(ledger: YearLedger): CheckItem[] {
  const lots = (name: SaleBucket) => ledger.buckets.filter((bucket) => bucket.bucket === name).reduce((total, bucket) => total + bucket.lots, 0)
  const checkedLots = (name: SaleBucket) =>
    ledger.buckets.filter((bucket) => bucket.bucket === name && bucket.krTreatments.includes('check')).reduce((total, bucket) => total + bucket.lots, 0)
  const items: CheckItem[] = [
    { kind: 'missingUsd', lots: ledger.buckets.reduce((total, bucket) => total + bucket.missingUsd, 0) },
    { kind: 'missingKrw', lots: ledger.buckets.reduce((total, bucket) => total + bucket.missingKrw, 0) },
    { kind: 'funds', lots: lots('kr_fund') },
    { kind: 'goldKorea', lots: checkedLots('gold') },
    { kind: 'bondKorea', lots: checkedLots('bond') },
    { kind: 'unclassified', lots: lots('unclassified') },
  ]
  return items.filter((item) => item.lots > 0)
}
