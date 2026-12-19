import type { PlanKind } from '@/lib/cash-raise/plan'

export const CASH_RAISE_PATH = '/tax-planning/cash-raise'
const PLAN_KINDS: readonly PlanKind[] = ['this_year', 'next_year', 'split', 'losses_first']
/** With no needed-by date, the planner assumes this many months from today. */
const DEFAULT_MONTHS_AHEAD = 6

export type CashRaiseParams = {
  targetKrw: number
  neededBy: string
  keepBackKrw: number
  includeIsa: boolean
  /** Position ids never sold. An id here is never also in `sellFirst`. */
  excluded: Set<string>
  sellFirst: Set<string>
  excludedCash: Set<string>
  /** Cash accounts off by default (housing-subscription savings, household transit) to count. */
  includedCash: Set<string>
  plan: PlanKind | null
  error: 'needed_by_past' | 'needed_by_invalid' | null
  /** Amounts entered that are not a plain number, as typed: each is read as no entry. */
  unreadable: ['target' | 'keep', string][]
}

type Raw = Record<string, string | string[] | undefined>

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value)
const all = (value: string | string[] | undefined) =>
  (Array.isArray(value) ? value : value == null ? [] : [value]).filter((item) => item !== '')

/**
 * A plain number, with commas or spaces between groups of three digits and an optional leading won
 * sign; `null` for anything else ("1.5e6", "5만", "-5"), which the page reports instead of guessing.
 * An empty entry is 0.
 */
export function parseWonAmount(value: string | undefined): number | null {
  const text = value?.trim().replace(/^₩\s*/, '') ?? ''
  if (!text) return 0
  if (!/^(\d{1,3}([, ]\d{3})+|\d+)(\.\d+)?$/.test(text)) return null
  const parsed = Number(text.replace(/[, ]/g, ''))
  return Number.isFinite(parsed) ? parsed : null
}

/** A real calendar date in YYYY-MM-DD, read in UTC so it never moves by a day. */
export function isDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const date = new Date(`${value}T00:00:00Z`)
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value
}

/** The same day `months` later, or the last day of that month when it is shorter. */
export function addMonths(day: string, months: number) {
  const [y, m, d] = day.split('-').map(Number)
  const target = new Date(Date.UTC(y, m - 1 + months, 1))
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate()
  target.setUTCDate(Math.min(d, lastDay))
  return target.toISOString().slice(0, 10)
}

/** The one place the cash raise page turns its query into planner inputs. `today` is YYYY-MM-DD. */
export function parseCashRaiseParams(raw: Raw, today: string): CashRaiseParams {
  const by = first(raw.by)?.trim()
  let neededBy = addMonths(today, DEFAULT_MONTHS_AHEAD)
  let error: CashRaiseParams['error'] = null
  if (by) {
    // Kept as typed, so the form shows what was entered beside the message.
    neededBy = by
    if (!isDate(by)) error = 'needed_by_invalid'
    else if (by < today) error = 'needed_by_past'
  }
  const excluded = new Set(all(raw.x))
  const plan = first(raw.plan)
  const unreadable: CashRaiseParams['unreadable'] = []
  const read = (name: 'target' | 'keep') => {
    const text = first(raw[name])
    const value = parseWonAmount(text)
    if (value == null) unreadable.push([name, text!.trim()])
    return value ?? 0
  }
  return {
    targetKrw: read('target'),
    neededBy,
    keepBackKrw: read('keep'),
    includeIsa: first(raw.isa) === '1',
    excluded,
    sellFirst: new Set(all(raw.first).filter((id) => !excluded.has(id))),
    excludedCash: new Set(all(raw.xc)),
    includedCash: new Set(all(raw.ic)),
    plan: PLAN_KINDS.find((kind) => kind === plan) ?? null,
    error,
    unreadable,
  }
}

/** A link to the page with `patch` applied to `params`. Neither is changed. */
export function cashRaiseHref(params: CashRaiseParams, patch: Partial<CashRaiseParams>): string {
  const next = { ...params, ...patch }
  const query = new URLSearchParams()
  if (next.targetKrw > 0) query.set('target', String(next.targetKrw))
  query.set('by', next.neededBy)
  if (next.keepBackKrw > 0) query.set('keep', String(next.keepBackKrw))
  if (next.includeIsa) query.set('isa', '1')
  for (const id of next.excluded) query.append('x', id)
  for (const id of next.sellFirst) if (!next.excluded.has(id)) query.append('first', id)
  for (const id of next.excludedCash) query.append('xc', id)
  for (const id of next.includedCash) query.append('ic', id)
  if (next.plan) query.set('plan', next.plan)
  return `${CASH_RAISE_PATH}?${query.toString()}`
}

const withId = (set: Set<string>, id: string) => new Set([...set, id])
const withoutId = (set: Set<string>, id: string) => new Set([...set].filter((item) => item !== id))

/** The patches behind the page's Exclude / Sell first / undo links. */
export const toggles = {
  exclude: (p: CashRaiseParams, id: string): Partial<CashRaiseParams> => ({ excluded: withId(p.excluded, id), sellFirst: withoutId(p.sellFirst, id) }),
  include: (p: CashRaiseParams, id: string): Partial<CashRaiseParams> => ({ excluded: withoutId(p.excluded, id) }),
  sellFirst: (p: CashRaiseParams, id: string): Partial<CashRaiseParams> => ({ sellFirst: withId(p.sellFirst, id) }),
  notFirst: (p: CashRaiseParams, id: string): Partial<CashRaiseParams> => ({ sellFirst: withoutId(p.sellFirst, id) }),
  excludeCash: (p: CashRaiseParams, id: string): Partial<CashRaiseParams> => ({ excludedCash: withId(p.excludedCash, id) }),
  includeCash: (p: CashRaiseParams, id: string): Partial<CashRaiseParams> => ({ excludedCash: withoutId(p.excludedCash, id) }),
  countOffCash: (p: CashRaiseParams, id: string): Partial<CashRaiseParams> => ({ includedCash: withId(p.includedCash, id) }),
  notCountOffCash: (p: CashRaiseParams, id: string): Partial<CashRaiseParams> => ({ includedCash: withoutId(p.includedCash, id) }),
  clear: (): Partial<CashRaiseParams> => ({ excluded: new Set(), sellFirst: new Set(), excludedCash: new Set(), includedCash: new Set() }),
}
