/**
 * One year's sales and the tax each country charged on them.
 *
 * A dual resident's foreign-stock gains can be taxed twice: once on the Korean
 * foreign-stock capital gains return, once on the US return. This module puts
 * the closed lots of a year beside a private record of what each country
 * charged (or, for a return not yet final, an estimate), so the page can show
 * the double-taxation state at a glance.
 *
 * The record is a reviewed private file, not something derived here. The only
 * figure computed here is the US estimate, and only while the US side of the
 * record says `estimated`: the year's net short- and long-term dollar gains on
 * the in-scope sales times the marginal rates the record supplies. When the
 * amended return is filed, its figures go into the record and replace the
 * estimate; nothing here changes.
 *
 * Nothing here is tax advice, and nothing here decides sourcing, treaty
 * position or credit eligibility. Those are inputs.
 */
import type { RealizedLotView } from '@/lib/realized-lots'
import { classifySale, treatmentFor, type ClassifyRefs } from '@/lib/tax-years/classify'
import type { TaxPolicy } from '@/lib/tax-policy'

export type KoreaFiling = {
  status: 'filed'
  filedOn: string
  /** Gain reported on the return (line 4), KRW. */
  reportedGainKrw: number
  basicDeductionKrw: number
  taxBaseKrw: number
  /** National capital gains tax as paid (the slip truncates below 10 won). */
  nationalTaxKrw: number
  /** Local income tax as paid. */
  localTaxKrw: number
  evidence: EvidenceRef[]
  /** Set only from a receipt or payment confirmation; without it the tax is filed, not paid. */
  paid: KoreaPayment | null
}

export type KoreaPayment = { nationalOn: string; localOn: string; evidence: EvidenceRef[] }

/** The filed return's Schedule D: signed nets, and the deduction and carryover as positive amounts. */
export type ScheduleD = {
  netShortUsd: number
  netLongUsd: number
  deductionUsd: number
  carryOutShortUsd: number
  carryOutLongUsd: number
}

/** A recorded decision beside a year's return, with its amount once known. */
export type TaxChoice = { id: string; label: string; status: 'planned' | 'filed' | 'decided'; amountKrw: number | null }

export type UsRates = {
  federalShortTerm: number
  federalLongTerm: number
  niit: number
  state: number
}

export type UsFiledFigures = {
  filedOn: string
  /** Regular federal tax attributable to the in-scope gains, USD. */
  federalUsd: number
  niitUsd: number
  stateUsd: number
  evidence: EvidenceRef[]
}

export type UsSide = {
  /** `estimated` until the amended return's figures are recorded under `amended`. */
  status: 'estimated' | 'filed'
  rates: UsRates
  stateCode: string
  /** Where the rates came from, in a sentence. */
  rateSource: string
  originalReturn: {
    filedOn: string
    /** Foreign tax credit claimed on the original return, all categories, USD. */
    foreignTaxCreditUsd: number | null
  } | null
  amended: UsFiledFigures | null
  scheduleD: ScheduleD | null
  ordinaryIncomeUsd: number | null
}

export type RefundClaim = {
  status: 'planned' | 'filed' | 'decided'
  /** Unknown until the authority answers. */
  amountKrw: number | null
}

export type EvidenceRef = { label: string; sha256: string | null }

export type CrossBorderYear = {
  year: number
  /** Brokerage values (as stored on realized lots) whose sales the Korean return covers. */
  koreaReturnBrokerages: string[]
  korea: KoreaFiling | null
  us: UsSide | null
  koreaRefundClaim: RefundClaim | null
  choices: TaxChoice[]
}

export type CrossBorderRecord = { version: 1; years: CrossBorderYear[] }

const DATE = /^\d{4}-\d{2}-\d{2}$/
const SHA = /^[0-9a-f]{64}$/

function fail(where: string): never {
  throw new Error(`Invalid cross-border tax record: ${where}`)
}

function money(value: unknown, where: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) fail(where)
  return value
}

function signed(value: unknown, where: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) fail(where)
  return value
}

function rate(value: unknown, where: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value >= 1) fail(where)
  return value
}

function date(value: unknown, where: string): string {
  if (typeof value !== 'string' || !DATE.test(value)) fail(where)
  return value
}

function evidence(value: unknown, where: string): EvidenceRef[] {
  if (value === undefined) return []
  if (!Array.isArray(value)) fail(where)
  return value.map((item, i) => {
    const row = item as { label?: unknown; sha256?: unknown } | null
    if (!row || typeof row.label !== 'string' || !row.label) fail(`${where}[${i}].label`)
    if (row.sha256 != null && (typeof row.sha256 !== 'string' || !SHA.test(row.sha256))) fail(`${where}[${i}].sha256`)
    return { label: row.label, sha256: (row.sha256 as string | undefined) ?? null }
  })
}

function readPayment(value: unknown, where: string): KoreaPayment | null {
  if (value == null) return null
  const p = value as Record<string, unknown>
  const proof = evidence(p.evidence, `${where}.evidence`)
  if (proof.length === 0) fail(`${where}.evidence (a payment needs a receipt)`)
  return { nationalOn: date(p.nationalOn, `${where}.nationalOn`), localOn: date(p.localOn, `${where}.localOn`), evidence: proof }
}

function readScheduleD(value: unknown, where: string): ScheduleD | null {
  if (value == null) return null
  const d = value as Record<string, unknown>
  return {
    netShortUsd: signed(d.netShortUsd, `${where}.netShortUsd`),
    netLongUsd: signed(d.netLongUsd, `${where}.netLongUsd`),
    deductionUsd: money(d.deductionUsd, `${where}.deductionUsd`),
    carryOutShortUsd: money(d.carryOutShortUsd, `${where}.carryOutShortUsd`),
    carryOutLongUsd: money(d.carryOutLongUsd, `${where}.carryOutLongUsd`),
  }
}

function readChoices(value: unknown, where: string): TaxChoice[] {
  if (value === undefined) return []
  if (!Array.isArray(value)) fail(where)
  return value.map((item, i) => {
    const c = item as Record<string, unknown> | null
    if (!c || typeof c.id !== 'string' || !c.id) fail(`${where}[${i}].id`)
    if (typeof c.label !== 'string' || !c.label) fail(`${where}[${i}].label`)
    if (c.status !== 'planned' && c.status !== 'filed' && c.status !== 'decided') fail(`${where}[${i}].status`)
    return { id: c.id, label: c.label, status: c.status, amountKrw: c.amountKrw == null ? null : money(c.amountKrw, `${where}[${i}].amountKrw`) }
  })
}

function readKorea(value: unknown, where: string): KoreaFiling | null {
  if (value == null) return null
  const k = value as Record<string, unknown>
  if (k.status !== 'filed') fail(`${where}.status`)
  return {
    status: 'filed',
    filedOn: date(k.filedOn, `${where}.filedOn`),
    reportedGainKrw: money(k.reportedGainKrw, `${where}.reportedGainKrw`),
    basicDeductionKrw: money(k.basicDeductionKrw, `${where}.basicDeductionKrw`),
    taxBaseKrw: money(k.taxBaseKrw, `${where}.taxBaseKrw`),
    nationalTaxKrw: money(k.nationalTaxKrw, `${where}.nationalTaxKrw`),
    localTaxKrw: money(k.localTaxKrw, `${where}.localTaxKrw`),
    evidence: evidence(k.evidence, `${where}.evidence`),
    paid: readPayment(k.paid, `${where}.paid`),
  }
}

function readUs(value: unknown, where: string): UsSide | null {
  if (value == null) return null
  const u = value as Record<string, unknown>
  if (u.status !== 'estimated' && u.status !== 'filed') fail(`${where}.status`)
  const r = (u.rates ?? {}) as Record<string, unknown>
  const original = u.originalReturn as Record<string, unknown> | null | undefined
  const amended = u.amended as Record<string, unknown> | null | undefined
  if (typeof u.stateCode !== 'string' || !/^[A-Z]{2}$/.test(u.stateCode)) fail(`${where}.stateCode`)
  if (typeof u.rateSource !== 'string') fail(`${where}.rateSource`)
  const side: UsSide = {
    status: u.status,
    rates: {
      federalShortTerm: rate(r.federalShortTerm, `${where}.rates.federalShortTerm`),
      federalLongTerm: rate(r.federalLongTerm, `${where}.rates.federalLongTerm`),
      niit: rate(r.niit, `${where}.rates.niit`),
      state: rate(r.state, `${where}.rates.state`),
    },
    stateCode: u.stateCode,
    rateSource: u.rateSource,
    originalReturn: original
      ? {
          filedOn: date(original.filedOn, `${where}.originalReturn.filedOn`),
          foreignTaxCreditUsd: original.foreignTaxCreditUsd == null ? null : money(original.foreignTaxCreditUsd, `${where}.originalReturn.foreignTaxCreditUsd`),
        }
      : null,
    amended: amended
      ? {
          filedOn: date(amended.filedOn, `${where}.amended.filedOn`),
          federalUsd: money(amended.federalUsd, `${where}.amended.federalUsd`),
          niitUsd: money(amended.niitUsd, `${where}.amended.niitUsd`),
          stateUsd: money(amended.stateUsd, `${where}.amended.stateUsd`),
          evidence: evidence(amended.evidence, `${where}.amended.evidence`),
        }
      : null,
    scheduleD: readScheduleD(u.scheduleD, `${where}.scheduleD`),
    ordinaryIncomeUsd: u.ordinaryIncomeUsd == null ? null : money(u.ordinaryIncomeUsd, `${where}.ordinaryIncomeUsd`),
  }
  // A filed status with nothing filed would show an estimate labelled as final.
  if (side.status === 'filed' && !side.amended) fail(`${where}.amended (required when status is filed)`)
  return side
}

function readRefund(value: unknown, where: string): RefundClaim | null {
  if (value == null) return null
  const c = value as Record<string, unknown>
  if (c.status !== 'planned' && c.status !== 'filed' && c.status !== 'decided') fail(`${where}.status`)
  return { status: c.status, amountKrw: c.amountKrw == null ? null : money(c.amountKrw, `${where}.amountKrw`) }
}

export function readCrossBorderRecord(data: unknown): CrossBorderRecord {
  const store = data as { version?: unknown; years?: unknown } | null
  if (store?.version !== 1 || !Array.isArray(store.years)) fail('version or years')
  const years = store.years.map((value, i) => {
    const y = value as Record<string, unknown> | null
    const where = `years[${i}]`
    if (!y || typeof y.year !== 'number' || !Number.isSafeInteger(y.year) || y.year < 1900 || y.year > 2200) fail(`${where}.year`)
    const brokerages = y.koreaReturnBrokerages
    if (!Array.isArray(brokerages) || brokerages.some((b) => typeof b !== 'string' || !b)) fail(`${where}.koreaReturnBrokerages`)
    return {
      year: y.year,
      koreaReturnBrokerages: brokerages as string[],
      korea: readKorea(y.korea, `${where}.korea`),
      us: readUs(y.us, `${where}.us`),
      koreaRefundClaim: readRefund(y.koreaRefundClaim, `${where}.koreaRefundClaim`),
      choices: readChoices(y.choices, `${where}.choices`),
    }
  })
  const seen = new Set<number>()
  for (const y of years) {
    if (seen.has(y.year)) fail(`duplicate year ${y.year}`)
    seen.add(y.year)
  }
  return { version: 1, years }
}

/** Which country's return a sale is on: both, or the US alone. */
export type SaleScope = 'both' | 'us-only'

/**
 * A brokerage listed in `koreaReturnBrokerages` puts a sale on the Korean return only when Korea
 * taxes what was sold: its foreign stock, and its domestic shares where the policy says so. A
 * Korea-listed share of a minor shareholder, crypto, physical gold and bonds stay US-only.
 */
export function saleScope(
  row: Pick<RealizedLotView, 'brokerage' | 'market' | 'currency' | 'ticker' | 'asset_class'>,
  year: CrossBorderYear | null,
  refs: ClassifyRefs,
  policy: TaxPolicy | null = null
): SaleScope {
  if (!year || row.brokerage == null || !year.koreaReturnBrokerages.includes(row.brokerage)) return 'us-only'
  return treatmentFor(row, classifySale(row, refs), year.year, policy).kr === 'taxed' ? 'both' : 'us-only'
}

export type TermGains = {
  shortTermUsd: number
  longTermUsd: number
  /** Rows with no dollar gain or no term: left out of the estimate, and counted. */
  excluded: number
}

export function termGains(rows: RealizedLotView[]): TermGains {
  const out: TermGains = { shortTermUsd: 0, longTermUsd: 0, excluded: 0 }
  for (const row of rows) {
    if (row.gain_usd == null) {
      out.excluded += 1
    } else if (row.tax_term === 'Short-term') {
      out.shortTermUsd += row.gain_usd
    } else if (row.tax_term === 'Long-term') {
      out.longTermUsd += row.gain_usd
    } else {
      out.excluded += 1
    }
  }
  return out
}

export type UsTaxFigures = {
  source: 'estimated' | 'filed'
  federalUsd: number
  niitUsd: number
  stateUsd: number
  totalUsd: number
  /** Net gains after short/long netting, the estimate's base (null when filed). */
  netShortTermUsd: number | null
  netLongTermUsd: number | null
}

const cents = (value: number) => Math.round(value * 100) / 100

/**
 * Nets short against long the way Schedule D does (a net loss in one term
 * reduces a net gain in the other), then applies the marginal rates. A net loss
 * overall yields zero tax: the loss limitation and carryover are out of scope.
 */
export function estimateUsTax(gains: Pick<TermGains, 'shortTermUsd' | 'longTermUsd'>, rates: UsRates): UsTaxFigures {
  let st = gains.shortTermUsd
  let lt = gains.longTermUsd
  if (st < 0 && lt > 0) {
    lt = Math.max(0, lt + st)
    st = 0
  } else if (lt < 0 && st > 0) {
    st = Math.max(0, st + lt)
    lt = 0
  }
  st = Math.max(0, st)
  lt = Math.max(0, lt)
  const federalUsd = cents(st * rates.federalShortTerm + lt * rates.federalLongTerm)
  const niitUsd = cents((st + lt) * rates.niit)
  const stateUsd = cents((st + lt) * rates.state)
  return {
    source: 'estimated',
    federalUsd,
    niitUsd,
    stateUsd,
    totalUsd: cents(federalUsd + niitUsd + stateUsd),
    netShortTermUsd: cents(st),
    netLongTermUsd: cents(lt),
  }
}

/** The figures the page shows for the US: the amended return's once filed, else the estimate. */
export function usTaxFigures(us: UsSide, gains: TermGains): UsTaxFigures {
  if (us.status === 'filed' && us.amended) {
    const { federalUsd, niitUsd, stateUsd } = us.amended
    return { source: 'filed', federalUsd, niitUsd, stateUsd, totalUsd: cents(federalUsd + niitUsd + stateUsd), netShortTermUsd: null, netLongTermUsd: null }
  }
  return estimateUsTax(gains, us.rates)
}

export type CrossBorderSummary = {
  year: number
  record: CrossBorderYear | null
  both: RealizedLotView[]
  usOnly: RealizedLotView[]
  /** Sum of the won gains on the sales the Korean return covers, from the database. */
  bothGainKrw: number
  /** Database won gain minus the return's reported gain; null without a Korean filing. */
  koreaGainDifferenceKrw: number | null
  koreaTaxKrw: number | null
  gains: TermGains
  us: UsTaxFigures | null
}

export function summarizeCrossBorder(
  rows: RealizedLotView[],
  year: number,
  record: CrossBorderRecord | null,
  refs: ClassifyRefs,
  policy: TaxPolicy | null = null
): CrossBorderSummary {
  const entry = record?.years.find((y) => y.year === year) ?? null
  const inYear = rows.filter((row) => row.sold_year === String(year))
  const both = inYear.filter((row) => saleScope(row, entry, refs, policy) === 'both')
  const usOnly = inYear.filter((row) => saleScope(row, entry, refs, policy) === 'us-only')
  const bothGainKrw = both.reduce((sum, row) => sum + (row.realized_gl_krw ?? 0), 0)
  const gains = termGains(both)
  return {
    year,
    record: entry,
    both,
    usOnly,
    bothGainKrw,
    koreaGainDifferenceKrw: entry?.korea ? Math.round(bothGainKrw - entry.korea.reportedGainKrw) : null,
    koreaTaxKrw: entry?.korea ? entry.korea.nationalTaxKrw + entry.korea.localTaxKrw : null,
    gains,
    us: entry?.us ? usTaxFigures(entry.us, gains) : null,
  }
}

/** One position's sales in the year, for one term and one tax scope. */
export type SaleGroup = {
  key: string
  scope: SaleScope
  market: string
  brokerage: string | null
  account: string
  ticker: string
  name: string | null
  tax_term: string | null
  lots: number
  firstAcquired: string | null
  lastAcquired: string | null
  firstSold: string | null
  lastSold: string | null
  proceeds_krw: number
  cost_krw: number
  gain_krw: number
  /** Null when any lot in the group lacks the dollar figure: a partial sum would read as complete. */
  proceeds_usd: number | null
  cost_usd: number | null
  gain_usd: number | null
}

const minDate = (a: string | null, b: string | null) => (a == null ? b : b == null ? a : a < b ? a : b)
const maxDate = (a: string | null, b: string | null) => (a == null ? b : b == null ? a : a > b ? a : b)
const addOrNull = (sum: number | null, value: number | null) => (sum == null || value == null ? null : sum + value)

export function groupSales(rows: (RealizedLotView & { scope: SaleScope })[]): SaleGroup[] {
  const groups = new Map<string, SaleGroup>()
  for (const row of rows) {
    const key = [row.scope, row.brokerage ?? '', row.account, row.market, row.ticker, row.tax_term ?? ''].join('|')
    const g = groups.get(key) ?? {
      key,
      scope: row.scope,
      market: row.market,
      brokerage: row.brokerage,
      account: row.account,
      ticker: row.ticker,
      name: row.name,
      tax_term: row.tax_term,
      lots: 0,
      firstAcquired: null,
      lastAcquired: null,
      firstSold: null,
      lastSold: null,
      proceeds_krw: 0,
      cost_krw: 0,
      gain_krw: 0,
      proceeds_usd: 0,
      cost_usd: 0,
      gain_usd: 0,
    }
    g.lots += 1
    g.firstAcquired = minDate(g.firstAcquired, row.acquired_date)
    g.lastAcquired = maxDate(g.lastAcquired, row.acquired_date)
    g.firstSold = minDate(g.firstSold, row.sold_date)
    g.lastSold = maxDate(g.lastSold, row.sold_date)
    g.proceeds_krw += row.proceeds_krw ?? 0
    g.cost_krw += row.cost_basis_krw ?? 0
    g.gain_krw += row.realized_gl_krw ?? 0
    g.proceeds_usd = addOrNull(g.proceeds_usd, row.proceeds_usd)
    g.cost_usd = addOrNull(g.cost_usd, row.cost_usd)
    g.gain_usd = addOrNull(g.gain_usd, row.gain_usd)
    groups.set(key, g)
  }
  return [...groups.values()]
}
