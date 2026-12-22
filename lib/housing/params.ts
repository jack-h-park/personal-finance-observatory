import { addMonths, isDate, parseWonAmount } from '@/lib/cash-raise/params'
import type { HousingSettings } from '@/lib/housing/settings'
import { GLANCE_RETURNS_PCT } from '@/lib/housing/compare'

export const HOUSING_PATH = '/housing'
export const HOUSING_COMPARE_PATH = '/housing/compare'
export const HOUSING_SETTINGS_PATH = '/housing/settings'

/** With no move-in date, the comparison assumes this many months from today, as the cash-raise planner does. */
const DEFAULT_MONTHS_AHEAD = 6
const DEFAULT_YEARS = 2
/** The expected return after tax when none is entered: the middle of the table at a glance. */
export const DEFAULT_RETURN_PCT = 5
const MAX_YEARS = 10

export type IncomeBasis = 'recent' | '2023'

type Raw = Record<string, string | string[] | undefined>
const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value)

/** A plain decimal from 0 to 100; `null` for anything else. */
function parsePercent(text: string): number | null {
  if (!/^\d+(\.\d+)?$/.test(text)) return null
  const value = Number(text)
  return value <= 100 ? value : null
}

/** Reads query fields, falling back to a default for an absent or unreadable one, and records what it could not read. */
function reader(raw: Raw) {
  const unreadable: [string, string][] = []
  const read = <T>(key: string, parse: (text: string) => T | null, fallback: T): T => {
    const text = first(raw[key])?.trim()
    if (text == null || text === '') return fallback
    const value = parse(text)
    if (value == null) {
      unreadable.push([key, text])
      return fallback
    }
    return value
  }
  return { read, unreadable }
}

export type AffordableParams = {
  basis: IncomeBasis
  ratioPct: number
  /** Expected monthly non-housing spending after the move; null when not entered. */
  expectedSpendKrw: number | null
  unreadable: [string, string][]
}

export function parseAffordableParams(raw: Raw, settings: HousingSettings): AffordableParams {
  const { read, unreadable } = reader(raw)
  const ratio = read('ratio', (t) => {
    const v = parsePercent(t)
    return v != null && v > 0 ? v : null
  }, settings.ratioPct)
  const spend = read('spend', parseWonAmount, settings.expectedSpendKrw)
  return {
    basis: first(raw.basis) === 'recent' ? 'recent' : '2023',
    ratioPct: ratio,
    expectedSpendKrw: spend > 0 ? spend : null,
    unreadable,
  }
}

export function affordableHref(params: AffordableParams, patch: Partial<AffordableParams>): string {
  const next = { ...params, ...patch }
  const query = new URLSearchParams({ basis: next.basis, ratio: String(next.ratioPct), spend: String(next.expectedSpendKrw ?? 0) })
  return `${HOUSING_PATH}?${query.toString()}`
}

export type CompareParams = {
  depositKrw: number
  wolseDepositKrw: number
  rentKrw: number
  loanKrw: number
  loanRatePct: number
  loanTax: boolean
  officialRatePct: number
  /** The taxable base before the loan; null when not entered. */
  taxableBaseKrw: number | null
  /** Expected return on investments, after tax, as one blended rate. */
  returnPct: number
  cashRatePct: number
  years: number
  insuranceRatePct: number
  lossAllowancePct: number
  conversionRatePct: number
  neededBy: string
  keepBackKrw: number
  error: 'needed_by_past' | 'needed_by_invalid' | null
  unreadable: [string, string][]
}

/** The one place the compare tab turns its query into inputs. `today` is YYYY-MM-DD. */
export function parseCompareParams(raw: Raw, settings: HousingSettings, today: string): CompareParams {
  const { read, unreadable } = reader(raw)
  const depositKrw = read('D', parseWonAmount, 0)
  const wolseDepositKrw = read('d', parseWonAmount, 0)
  const rentKrw = read('R', parseWonAmount, 0)
  const loanEntered = read('L', parseWonAmount, settings.loanKrw)
  const loanRatePct = read('rl', parsePercent, settings.loanRatePct)
  const officialRatePct = read('off', parsePercent, settings.officialRatePct)
  const base = read('B', parseWonAmount, settings.taxableBaseKrw)
  const years = read('T', (t) => (/^\d+$/.test(t) && Number(t) >= 1 && Number(t) <= MAX_YEARS ? Number(t) : null), DEFAULT_YEARS)
  const returnPct = read('e', parsePercent, DEFAULT_RETURN_PCT)
  const cashRatePct = read('c', parsePercent, settings.cashRatePct)
  const insuranceRatePct = read('ins', parsePercent, settings.insuranceRatePct)
  const lossAllowancePct = read('loss', parsePercent, 0)
  const conversionRatePct = read('conv', parsePercent, settings.conversionRatePct)
  const keepBackKrw = read('keep', parseWonAmount, 0)

  const by = first(raw.by)?.trim()
  let neededBy = addMonths(today, DEFAULT_MONTHS_AHEAD)
  let error: CompareParams['error'] = null
  if (by) {
    neededBy = by
    if (!isDate(by)) error = 'needed_by_invalid'
    else if (by < today) error = 'needed_by_past'
  }
  return {
    depositKrw,
    wolseDepositKrw,
    rentKrw,
    loanKrw: depositKrw > 0 ? Math.min(loanEntered, depositKrw) : loanEntered,
    loanRatePct,
    loanTax: first(raw.tax) !== '0',
    officialRatePct,
    taxableBaseKrw: base > 0 ? base : null,
    returnPct,
    cashRatePct,
    years,
    insuranceRatePct,
    lossAllowancePct,
    conversionRatePct,
    neededBy,
    keepBackKrw,
    error,
    unreadable,
  }
}

/** The listing's own query keys: its deposits, rent and return. Every other key is a detailed condition. */
const LISTING_KEYS = new Set(['D', 'd', 'R', 'e'])

/** The return the deposit cards read at: one of the three the table computes, the tab's default otherwise. */
export function parseGlanceReturn(raw: Raw): number {
  const value = Array.isArray(raw.g) ? raw.g[0] : raw.g
  const pct = Number(value)
  return value && (GLANCE_RETURNS_PCT as readonly number[]).includes(pct) ? pct : DEFAULT_RETURN_PCT
}

/** The compare tab at another return for the cards, keeping every other key the page was opened with. */
export function glanceReturnHref(raw: Raw, returnPct: number): string {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(raw)) {
    if (key === 'g' || value == null) continue
    for (const v of Array.isArray(value) ? value : [value]) query.append(key, v)
  }
  query.set('g', String(returnPct))
  return `${HOUSING_COMPARE_PATH}?${query.toString()}`
}

/** The conditions the table at a glance uses: settings and defaults only, whatever the listing form holds. */
export function glanceParams(settings: HousingSettings, today: string): CompareParams {
  return parseCompareParams({}, settings, today)
}

/**
 * Whether any detailed condition (everything but the listing's deposits, rent and return) differs
 * from what the tab uses with nothing entered, so the form can open them. A submitted form sends every
 * field, so a key being present is not a change; the loan is compared after its cap at the deposit.
 * A detail that could not be read counts too, so its error does not name a field that is folded away.
 */
export function detailsChanged(params: CompareParams, settings: HousingSettings, today: string): boolean {
  if (params.unreadable.some(([key]) => !LISTING_KEYS.has(key))) return true
  const d = parseCompareParams({}, settings, today)
  const loan = params.depositKrw > 0 ? Math.min(d.loanKrw, params.depositKrw) : d.loanKrw
  return params.loanKrw !== loan
    || params.loanRatePct !== d.loanRatePct
    || params.officialRatePct !== d.officialRatePct
    || params.taxableBaseKrw !== d.taxableBaseKrw
    || params.loanTax !== d.loanTax
    || params.conversionRatePct !== d.conversionRatePct
    || params.cashRatePct !== d.cashRatePct
    || params.years !== d.years
    || params.insuranceRatePct !== d.insuranceRatePct
    || params.lossAllowancePct !== d.lossAllowancePct
    || params.keepBackKrw !== d.keepBackKrw
    || params.neededBy !== d.neededBy
}

/** A link to the compare tab with `patch` applied; every field is written, so the link does not depend on settings. */
export function compareHref(params: CompareParams, patch: Partial<CompareParams>): string {
  const p = { ...params, ...patch }
  const query = new URLSearchParams({
    D: String(p.depositKrw),
    d: String(p.wolseDepositKrw),
    R: String(p.rentKrw),
    L: String(p.loanKrw),
    rl: String(p.loanRatePct),
    off: String(p.officialRatePct),
    B: String(p.taxableBaseKrw ?? 0),
    T: String(p.years),
    e: String(p.returnPct),
    c: String(p.cashRatePct),
    ins: String(p.insuranceRatePct),
    loss: String(p.lossAllowancePct),
    conv: String(p.conversionRatePct),
    keep: String(p.keepBackKrw),
    by: p.neededBy,
  })
  if (!p.loanTax) query.set('tax', '0')
  return `${HOUSING_COMPARE_PATH}?${query.toString()}`
}
