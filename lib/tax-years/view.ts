/**
 * What the /tax-years page draws: one view per calendar year, gaps included, with every figure it
 * has no source for marked as not recorded rather than zero.
 *
 * Filed and paid figures come from the reviewed private record. Its figures cover the sales both
 * countries tax, as on /realized/cross-border, not every sale of the year.
 */
import { summarizeCrossBorder, type CrossBorderRecord, type CrossBorderYear } from '@/lib/realized-cross-border'
import type { RealizedLotView } from '@/lib/realized-lots'
import type { TaxPolicy } from '@/lib/tax-policy'
import type { ClassifyRefs, SaleBucket } from '@/lib/tax-years/classify'
import type { BucketTotals, YearLedger } from '@/lib/tax-years/ledger'

export type Figure = {
  value: number | null
  status: 'filed' | 'paid' | 'filed_basis' | 'estimate' | 'not_taxed' | 'not_recorded' | 'check' | 'unavailable'
}

export type YearView = {
  ledger: YearLedger
  /** `filedGainKrw` is the gain on the Korean return, beside the ledger's own. */
  korea: { tax: Figure; filedGainKrw: number | null }
  /** `amendmentPending`: a return is on file and its amended figures are not recorded yet. */
  us: { tax: Figure; amendmentPending: boolean; excludedLots: number }
  saved: Figure
  carryOut: { shortUsd: number; longUsd: number; status: Figure['status'] } | null
}

export type UsEstimate = { totalUsd: number; excluded: number }

const notRecorded = (): Figure => ({ value: null, status: 'not_recorded' })

/**
 * The record's US estimate for each year still marked `estimated`, computed as on
 * /realized/cross-border. A year with no sale to estimate from has none, not a zero.
 */
export function usEstimates(rows: RealizedLotView[], record: CrossBorderRecord | null, refs: ClassifyRefs, policy: TaxPolicy | null): Map<number, UsEstimate> {
  const estimates = new Map<number, UsEstimate>()
  for (const { year, us } of record?.years ?? []) {
    if (us?.status !== 'estimated') continue
    const summary = summarizeCrossBorder(rows, year, record, refs, policy)
    if (summary.us && summary.both.length > summary.gains.excluded) {
      estimates.set(year, { totalUsd: summary.us.totalUsd, excluded: summary.gains.excluded })
    }
  }
  return estimates
}

function koreaSide(entry: CrossBorderYear | undefined): YearView['korea'] {
  const korea = entry?.korea
  if (!korea) return { tax: notRecorded(), filedGainKrw: null }
  return {
    tax: { value: korea.nationalTaxKrw + korea.localTaxKrw, status: korea.paid ? 'paid' : 'filed' },
    filedGainKrw: korea.reportedGainKrw,
  }
}

function usSide(entry: CrossBorderYear | undefined, estimate: UsEstimate | undefined): YearView['us'] {
  const us = entry?.us
  if (us?.status === 'filed' && us.amended) {
    const { federalUsd, niitUsd, stateUsd } = us.amended
    const value = Math.round((federalUsd + niitUsd + stateUsd) * 100) / 100
    return { tax: { value, status: 'filed_basis' }, amendmentPending: false, excludedLots: 0 }
  }
  return {
    tax: estimate ? { value: estimate.totalUsd, status: 'estimate' } : notRecorded(),
    amendmentPending: us?.originalReturn != null,
    excludedLots: estimate?.excluded ?? 0,
  }
}

/** Every year from the first with a sale or a record to `nextYear`. */
export function buildYearViews(
  ledgers: YearLedger[],
  nextYear: number,
  record: CrossBorderRecord | null = null,
  estimates: Map<number, UsEstimate> = new Map()
): YearView[] {
  const byYear = new Map(ledgers.map((item) => [item.year, item]))
  const entries = new Map((record?.years ?? []).map((item) => [item.year, item]))
  const known = [nextYear, ...byYear.keys(), ...entries.keys()]
  const first = Math.min(...known)
  return Array.from({ length: Math.max(...known) - first + 1 }, (_, i) => {
    const year = first + i
    const entry = entries.get(year)
    const filed = entry?.us?.scheduleD
    return {
      ledger: byYear.get(year) ?? { year, buckets: [], leftOut: [] },
      korea: koreaSide(entry),
      us: usSide(entry, estimates.get(year)),
      saved: notRecorded(),
      carryOut: filed ? { shortUsd: filed.carryOutShortUsd, longUsd: filed.carryOutLongUsd, status: 'filed' } : null,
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

export type RecordCheck = { kind: 'usAmendment' } | { kind: 'koreaGain'; filedKrw: number; ledgerKrw: number }

/** What the record itself leaves open for a year. */
export function recordChecks(view: YearView): RecordCheck[] {
  const checks: RecordCheck[] = []
  if (view.us.amendmentPending) checks.push({ kind: 'usAmendment' })
  const ledgerKrw = krTaxedTotal(view.ledger)
  const filedKrw = view.korea.filedGainKrw
  if (filedKrw != null && ledgerKrw != null && Math.abs(ledgerKrw - filedKrw) >= 1) checks.push({ kind: 'koreaGain', filedKrw, ledgerKrw: Math.round(ledgerKrw) })
  return checks
}
