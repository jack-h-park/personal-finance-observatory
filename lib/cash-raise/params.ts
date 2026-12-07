import type { PlanKind } from '@/lib/cash-raise/plan'

export const CASH_RAISE_PATH = '/tax-planning/cash-raise'
const PLAN_KINDS: readonly PlanKind[] = ['this_year', 'next_year', 'split']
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
  plan: PlanKind | null
  error: 'needed_by_past' | 'needed_by_invalid' | null
}

type Raw = Record<string, string | string[] | undefined>

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value)
const all = (value: string | string[] | undefined) =>
  (Array.isArray(value) ? value : value == null ? [] : [value]).filter((item) => item !== '')

/** As `amount()` in lib/tax-planning-params.ts: digits only, and anything not positive is 0. */
function amount(value: string | undefined) {
  if (!value) return 0
  const parsed = Number(value.replace(/[^\d.-]/g, ''))
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0
}

/** A real calendar date in YYYY-MM-DD, read in UTC so it never moves by a day. */
function isDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const date = new Date(`${value}T00:00:00Z`)
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value
}

/** The same day `months` later, or the last day of that month when it is shorter. */
function addMonths(day: string, months: number) {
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
  return {
    targetKrw: amount(first(raw.target)),
    neededBy,
    keepBackKrw: amount(first(raw.keep)),
    includeIsa: first(raw.isa) === '1',
    excluded,
    sellFirst: new Set(all(raw.first).filter((id) => !excluded.has(id))),
    excludedCash: new Set(all(raw.xc)),
    plan: PLAN_KINDS.find((kind) => kind === plan) ?? null,
    error,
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
}
