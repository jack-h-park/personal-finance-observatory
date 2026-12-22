import { maskAccountLabel } from '@/lib/account-label'
import type { CashRaiseInput, CashRaisePosition, HeldBack, OutOfScope } from '@/lib/adapters/cash-raise-input'
import { POSITION_QUANTITY_TOLERANCE } from '@/lib/adapters/portfolio-db'
import type { CashRaiseParams } from '@/lib/cash-raise/params'
import { lastTradingDay, weekdayFrom, type CashRaisePlan, type Move, type PlanKind } from '@/lib/cash-raise/plan'
import type { Blocked, SaleWait } from '@/lib/cash-raise/select'
import { KRW_EPS } from '@/lib/rebalance/sell-selection'
import { usGainUsd } from '@/lib/tax-planning'

/** Held-back reasons that are about the kind of instrument: such a holding has its own card. */
export const NOT_COMPUTED = new Set<HeldBack['reason']>(['fund_or_unknown', 'listed_fund_list', 'gold', 'crypto'])

/**
 * One lot, or the part of one, that a row sells. `gainUsd` is the gain the US taxes, null with no
 * stored rate. `term` is the US holding period on the sale date the year values its sales for.
 */
export type LotLine = { lotId: number; acquired: string; quantity: number; term: 'short' | 'long'; proceedsKrw: number; gainKrw: number; gainUsd: number | null }
/**
 * How the account's lot method reaches the lots a row sells: the oldest lots first (`fifo`), a pro-rata
 * share of every lot at average cost (`average`), or the lots picked one by one (`specific`).
 */
export type LotReach = 'fifo' | 'average' | 'specific'

/**
 * One position's sales in one year. Picks are per lot, and an average-cost account sells a fractional
 * share of every lot, so the page shows their sum. A forced holding is sold whole: its tax is not
 * computed (`gainKrw` null) and its value may be unknown (`proceedsKrw` null).
 */
export type SaleRow = {
  positionId: string
  position: CashRaisePosition
  quantity: number
  /** Held in the account before this sale: what an earlier year of the plan sells is already off. */
  held: number
  /** Still held after it; 0 when the sale is the whole holding. */
  left: number
  proceedsKrw: number | null
  gainKrw: number | null
  forced: boolean
  /** Whether a lot is sold at a loss on the US return, which a buy near the sale would wash; null when no gain is computed. */
  usLoss: boolean | null
  /** The first day of the window on which the whole row can be sold; `waits` when that is not its start. */
  earliest: string
  waits: boolean
  /** Why it waits: a lot turns long-term on `earliest`, or a recent buy would wash a loss before it. Null when it does not wait or no reason is known. */
  waitsFor: SaleWait | null
  /** The day before which a recent buy cancels a loss in the row, whatever else sets `earliest`; null when none does. */
  washClear: string | null
  /** Set when some of it is sold short-term shortly before turning long-term on this date. */
  longTermOn?: string
  /** The lots sold, oldest first; empty for a forced holding, whose lots are not computed. */
  lots: LotLine[]
  reach: LotReach
}
export type SaleYear = {
  year: number
  windowStart: string
  saleDate: string
  rows: SaleRow[]
  /** What the computed sales and the forced holdings of known value raise. */
  proceedsKrw: number
  taxKrw: number
  forcedValueUnknown: boolean
}

/** Below this a negative gain is floating-point noise on a break-even lot, as in select.ts. */
const LOSS_EPS = 1e-6
const addDays = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)

/** The plan's sales by year, summed per position. Years with nothing to sell are left out. Reads only. */
export function saleYears(plan: CashRaisePlan, input: CashRaiseInput): SaleYear[] {
  const positions = new Map<string, CashRaisePosition>()
  for (const p of [...input.positions, ...input.heldBack]) positions.set(p.id, p)
  const soldBefore = new Map<string, number>()
  return plan.years.flatMap((year) => {
    const rows = new Map<string, SaleRow>()
    for (const pick of year.picks) {
      const position = positions.get(pick.positionId)
      if (!position) continue
      const row: SaleRow = rows.get(pick.positionId) ?? { positionId: pick.positionId, position, quantity: 0, held: 0, left: 0, proceedsKrw: 0, gainKrw: 0, forced: false, usLoss: false, earliest: pick.earliest, waits: false, waitsFor: null, washClear: null, lots: [], reach: position.rule.lotMethod }
      // The latest pick decides the day and its reason; on one day, the recent buy (select.ts).
      if (pick.earliest > row.earliest || (pick.earliest === row.earliest && row.waitsFor !== 'wash_sale')) {
        row.waitsFor = pick.waitsFor ?? (pick.earliest === row.earliest ? row.waitsFor : null)
      }
      if (pick.earliest > row.earliest) row.earliest = pick.earliest
      if (pick.washClear && pick.washClear > (row.washClear ?? '')) row.washClear = pick.washClear
      if (pick.longTermOn && !(row.longTermOn && row.longTermOn > pick.longTermOn)) row.longTermOn = pick.longTermOn
      row.quantity += pick.quantity
      row.proceedsKrw = (row.proceedsKrw ?? 0) + Number(pick.candidate.proceedsKrw ?? 0)
      row.gainKrw = (row.gainKrw ?? 0) + Number(pick.candidate.gainKrw ?? 0)
      const line: LotLine = {
        lotId: pick.lotId,
        acquired: pick.candidate.acquired_date,
        quantity: pick.quantity,
        term: pick.candidate.holdingBucket,
        proceedsKrw: Number(pick.candidate.proceedsKrw ?? 0),
        gainKrw: Number(pick.candidate.gainKrw ?? 0),
        gainUsd: input.usdKrwRate > 0 ? usGainUsd(pick.candidate, input.usdKrwRate) : null,
      }
      // The search may take one lot in several steps; it is still one lot, on one line.
      const same = row.lots.find((lot) => lot.lotId === line.lotId)
      if (!same) row.lots.push(line)
      else {
        same.quantity += line.quantity
        same.proceedsKrw += line.proceedsKrw
        same.gainKrw += line.gainKrw
        same.gainUsd = same.gainUsd == null || line.gainUsd == null ? null : same.gainUsd + line.gainUsd
      }
      rows.set(pick.positionId, row)
    }
    for (const held of year.forced) {
      // Not known to be at a gain, so it waits out the 30 days after the latest buy.
      const bought = held.atGain ? undefined : input.recentBuys.filter((buy) => buy.ticker === held.ticker).map((buy) => buy.date).sort().at(-1)
      const earliest = [year.windowStart, bought ? addDays(bought, 31) : year.windowStart].sort()[1]
      rows.set(held.id, { positionId: held.id, position: held, quantity: held.quantity, held: 0, left: 0, proceedsKrw: held.valueKrw, gainKrw: null, forced: true, usLoss: held.atGain ? false : null, earliest, waits: false, waitsFor: 'wash_sale', washClear: earliest > year.windowStart ? earliest : null, lots: [], reach: held.rule.lotMethod })
    }
    if (!rows.size) return []
    const list = [...rows.values()].map((row) => {
      const before = soldBefore.get(row.positionId) ?? 0
      soldBefore.set(row.positionId, before + row.quantity)
      const held = Math.max(row.position.quantity - before, row.quantity)
      const left = held - row.quantity
      const waits = row.earliest > year.windowStart
      return {
        ...row,
        held,
        left: left > POSITION_QUANTITY_TOLERANCE ? left : 0,
        waits,
        waitsFor: waits ? row.waitsFor : null,
        usLoss: row.forced ? row.usLoss : row.lots.some((lot) => (lot.gainUsd ?? lot.gainKrw) < -LOSS_EPS),
        lots: [...row.lots].sort((a, b) => (a.acquired ?? '').localeCompare(b.acquired ?? '') || a.lotId - b.lotId),
      }
    })
    return [{
      year: year.year,
      windowStart: year.windowStart,
      saleDate: year.saleDate,
      rows: list,
      proceedsKrw: list.reduce((n, row) => n + (row.proceedsKrw ?? 0), 0),
      taxKrw: year.taxKrw,
      forcedValueUnknown: list.some((row) => row.forced && row.proceedsKrw == null),
    }]
  })
}

export type BlockedRow = { positionId: string; quantity: number; reasons: Pick<Blocked, 'reason' | 'date'>[] }

/**
 * One row per position that a block keeps partly or wholly unsold, with every reason. The quantity is
 * what is held back, never more than the plan leaves unsold across its years.
 */
export function blockedToShow(plan: CashRaisePlan, input: CashRaiseInput): BlockedRow[] {
  const held = new Map([...input.positions, ...input.heldBack].map((p) => [p.id, p.quantity]))
  const sold = new Map<string, number>()
  const add = (id: string, quantity: number) => sold.set(id, (sold.get(id) ?? 0) + quantity)
  for (const year of plan.years) {
    for (const pick of year.picks) add(pick.positionId, pick.quantity)
    for (const forced of year.forced) add(forced.id, forced.quantity)
  }
  const rows = new Map<string, BlockedRow>()
  for (const { positionId, reason, date, quantity } of plan.blocked) {
    const unsold = (held.get(positionId) ?? quantity) - (sold.get(positionId) ?? 0)
    const row = rows.get(positionId) ?? { positionId, quantity: Math.min(quantity, unsold), reasons: [] }
    row.reasons.push({ reason, date })
    rows.set(positionId, row)
  }
  return [...rows.values()].filter((row) => row.quantity > POSITION_QUANTITY_TOLERANCE)
}

/** How far the forced holdings of known value overshoot the amount to raise; 0 when they do not. */
export function forcedOvershootKrw(plan: CashRaisePlan, needKrw: number): number {
  const value = plan.years.flatMap((year) => year.forced).reduce((n, held) => n + (held.valueKrw ?? 0), 0)
  return Math.max(value - needKrw, 0)
}

/**
 * What the sales card shows: `covered` when the cash counted meets the target, `sales` when the plan
 * sells something, and `none_sellable` when an amount is still needed but nothing can be sold.
 */
export function salesState(plan: CashRaisePlan, needKrw: number): 'covered' | 'sales' | 'none_sellable' {
  if (!(needKrw > KRW_EPS)) return 'covered'
  return plan.years.some((year) => year.picks.length > 0 || year.forced.length > 0) ? 'sales' : 'none_sellable'
}

/**
 * Whether the comparison may mark the best plan as the lowest tax, and if not, why. With no stored rate
 * no plan's tax is measured; when only holdings put first are sold, none is computed.
 */
export function bestMark(plans: CashRaisePlan[], hasRate: boolean): { mark: boolean; reason: 'no_rate' | 'not_computed' | null } {
  const picks = plans.some((plan) => plan.years.some((year) => year.picks.length > 0))
  const forced = plans.some((plan) => plan.years.some((year) => year.forced.length > 0))
  if (!hasRate && picks) return { mark: false, reason: 'no_rate' }
  if (forced && !picks) return { mark: false, reason: 'not_computed' }
  return { mark: true, reason: null }
}

/**
 * The positions the plan sells (in any year) whose won cost at the acquisition-date rate is missing,
 * so Korea's gain on them is measured with the cost at today's rate. In the order first sold.
 */
export function missingWonCost(plan: CashRaisePlan): string[] {
  const ids = plan.years.flatMap((year) =>
    year.picks.filter((pick) => pick.candidate.warnings?.some((w) => w.code === 'NO_ACQUISITION_DATE_KRW_COST')).map((pick) => pick.positionId)
  )
  return [...new Set(ids)]
}

export type ChoiceToUndo = { position: CashRaisePosition; choice: 'excluded' | 'sell_first' }

/**
 * Exclude and Sell first choices whose undo no other part of the page shows: not a holding the plan
 * sells (its row in the sales table has the undo), not a not-computed holding (its own card has it),
 * and not one with a blocked row shown (that row carries it). An id that matches no holding is left
 * to the clear-choices link.
 */
export function choicesToUndo(
  params: { excluded: Set<string>; sellFirst: Set<string> },
  input: CashRaiseInput,
  plan: CashRaisePlan
): ChoiceToUndo[] {
  const positions = new Map<string, CashRaisePosition>([...input.positions, ...input.heldBack].map((p) => [p.id, p]))
  const ownCard = new Set(input.heldBack.filter((h) => NOT_COMPUTED.has(h.reason)).map((h) => h.id))
  const sold = new Set(plan.years.flatMap((year) => [...year.picks.map((pick) => pick.positionId), ...year.forced.map((h) => h.id)]))
  const blocked = new Set(blockedToShow(plan, input).map((row) => row.positionId))
  const rows: ChoiceToUndo[] = []
  for (const [ids, choice] of [[params.excluded, 'excluded'], [params.sellFirst, 'sell_first']] as const) {
    for (const id of ids) {
      const position = positions.get(id)
      if (!position || ownCard.has(id) || sold.has(id) || blocked.has(id)) continue
      rows.push({ position, choice })
    }
  }
  return rows
}

/** A gain or loss in percent of what the shares sold cost, in won like the amount beside it. Null with no known cost. */
export function gainPct(proceedsKrw: number | null, gainKrw: number | null): number | null {
  if (proceedsKrw == null || gainKrw == null) return null
  const cost = proceedsKrw - gainKrw
  return cost > 0 ? (gainKrw / cost) * 100 : null
}

/**
 * The rows sold at a loss and the rows sold at a gain, each summed, so the total loss is the sum of the
 * losses the order rows show and no gain is netted into it. Holdings with no computed gain are in neither.
 */
export function gainTotals(years: SaleYear[]): { lossKrw: number; lossPct: number | null; gainKrw: number } {
  const rows = years.flatMap((year) => year.rows)
  const losses = rows.filter((row) => (row.gainKrw ?? 0) < -LOSS_EPS)
  const sum = (list: SaleRow[], key: 'gainKrw' | 'proceedsKrw') => list.reduce((n, row) => n + (row[key] ?? 0), 0)
  const lossKrw = sum(losses, 'gainKrw')
  return { lossKrw, lossPct: gainPct(sum(losses, 'proceedsKrw'), lossKrw), gainKrw: sum(rows.filter((row) => (row.gainKrw ?? 0) > LOSS_EPS), 'gainKrw') }
}

/** What a plan's tax figure means to the reader: the sales add tax, reduce it, or change nothing. */
export function taxEffect(taxKrw: number): { kind: 'more' | 'less' | 'none'; krw: number } {
  if (Math.abs(taxKrw) <= KRW_EPS) return { kind: 'none', krw: 0 }
  return { kind: taxKrw > 0 ? 'more' : 'less', krw: Math.abs(taxKrw) }
}

/** How the amount needed is put together under a plan. `cashKrw` is the cash used, not all that is counted. */
export function raiseParts(plan: CashRaisePlan, input: CashRaiseInput, amounts: { targetKrw: number; needKrw: number }) {
  return {
    cashKrw: Math.max(amounts.targetKrw - amounts.needKrw, 0),
    years: saleYears(plan, input).map((year) => ({ year: year.year, krw: year.proceedsKrw })),
    unmetKrw: plan.unmetKrw,
  }
}

/** Broker and account for display: masked, and said once when both are the same word. */
export function accountName(brokerage: string | null, account: string): string {
  return [...new Set([brokerage, account].map(maskAccountLabel).filter(Boolean))].join(' · ')
}

/** `wrapper` is the account's: `taxable`, `isa`, or another stored value. */
export type AccountSales = { key: string; name: string; wrapper: string; rows: SaleRow[]; proceedsKrw: number }

/** One year's sales by the account they are placed in, in the order first sold. */
export function byAccount(rows: SaleRow[]): AccountSales[] {
  const groups = new Map<string, AccountSales>()
  for (const row of rows) {
    const { brokerage, account } = row.position
    // The stored values, not the masked name: two accounts are one only when their full values match.
    const key = `${brokerage ?? ''}::${account}`
    const group = groups.get(key) ?? { key, name: accountName(brokerage, account), wrapper: row.position.wrapper ?? 'taxable', rows: [], proceedsKrw: 0 }
    group.rows.push(row)
    group.proceedsKrw += row.proceedsKrw ?? 0
    groups.set(key, group)
  }
  return [...groups.values()]
}

/**
 * What makes the best plan best. Plans are ranked by what is left unraised and then by tax
 * (lib/cash-raise/plan.ts), so it may carry more tax than a plan that raises less.
 */
export function whyBest(plans: CashRaisePlan[], best: PlanKind): 'tax' | 'raises_most' {
  const tax = plans.find((plan) => plan.kind === best)!.taxKrw
  return plans.some((plan) => plan.taxKrw < tax - KRW_EPS) ? 'raises_most' : 'tax'
}

/** The lots page filtered to one holding in one account. */
export function lotsHref(position: Pick<CashRaisePosition, 'ticker' | 'brokerage' | 'account'>): string {
  const query = new URLSearchParams({ ticker: position.ticker })
  if (position.brokerage) query.set('brokerage', position.brokerage)
  query.set('account', position.account)
  return `/lots?${query.toString()}`
}

/**
 * The plan's tax change with what the ordinary-income deduction of a net US loss saves taken off: the
 * figure to compare when a plan leaves a net loss. Not the ranking measure (that is `taxKrw`).
 */
export function taxAfterDeductionKrw(plan: Pick<CashRaisePlan, 'taxKrw' | 'deductionSavingKrw'>): number {
  return plan.taxKrw - plan.deductionSavingKrw
}

/** What moving this holding's sales of `year` to the plan's other year does, if the plan offers it. */
export function moveFor(plan: CashRaisePlan, positionId: string, year: number): Move | null {
  return plan.moves.find((move) => move.positionId === positionId && move.fromYear === year) ?? null
}

/**
 * Why a row is sold in its year, in terms the computation supports. With the plan's other year to
 * compare (a move), it says what that year would cost and why: a loss that offsets this year's gains,
 * a gain that keeps the year's US tax high enough for Korea's credit on US-market gains, or plainly
 * cheaper here or there. Without one, only whether it is a loss.
 */
export type RowReason =
  | { kind: 'put_first' }
  | { kind: 'loss' }
  | { kind: 'least_tax' }
  | { kind: 'other_year_washed'; year: number }
  | { kind: 'same_either_year'; year: number }
  | { kind: 'loss_offsets' | 'keeps_credit' | 'cheaper_here' | 'cheaper_other'; year: number; krw: number; afterDeductionKrw: number }

export function rowReason(plan: CashRaisePlan, row: SaleRow, year: number, sellFirst: Set<string>): RowReason {
  if (row.forced || sellFirst.has(row.positionId)) return { kind: 'put_first' }
  // One currency for the whole row: dollars when every lot has them, else won.
  const gain = row.lots.every((lot) => lot.gainUsd != null)
    ? row.lots.reduce((n, lot) => n + lot.gainUsd!, 0)
    : row.lots.reduce((n, lot) => n + lot.gainKrw, 0)
  const loss = gain < 0
  const move = moveFor(plan, row.positionId, year)
  if (!move) return { kind: loss ? 'loss' : 'least_tax' }
  if (move.blocked) return { kind: 'other_year_washed', year: move.toYear }
  if (Math.abs(move.taxKrw) < 1) return { kind: 'same_either_year', year: move.toYear }
  const base = { year: move.toYear, krw: Math.abs(move.taxKrw), afterDeductionKrw: move.taxKrw - move.deductionSavingKrw }
  if (move.taxKrw < 0) return { kind: 'cheaper_other', ...base }
  // Korea's credit falling by at least half the rise is what makes the other year dearer.
  if (-move.parts.krCreditForUsTaxKrw >= move.taxKrw / 2) return { kind: 'keeps_credit', ...base }
  return { kind: loss ? 'loss_offsets' : 'cheaper_here', ...base }
}

/** Rows sold for one reason in one year. `reason` is the first row's: its amounts are that row's own. */
export type ReasonGroup = { kind: RowReason['kind']; reason: RowReason; rows: { row: SaleRow; reason: RowReason }[] }

/** A year's rows by why they are sold there, so a reason many rows share is said once. The most rows first. */
export function reasonGroups(plan: CashRaisePlan, year: SaleYear, sellFirst: Set<string>): ReasonGroup[] {
  const groups = new Map<RowReason['kind'], ReasonGroup>()
  for (const row of year.rows) {
    const reason = rowReason(plan, row, year.year, sellFirst)
    const group = groups.get(reason.kind) ?? { kind: reason.kind, reason, rows: [] }
    group.rows.push({ row, reason })
    groups.set(reason.kind, group)
  }
  return [...groups.values()].sort((a, b) => b.rows.length - a.rows.length)
}

/**
 * The orders to place in one account in one span of days. `from` and `to` are weekdays (holidays are not
 * known); `waits` when `from` is later than the year's window opens, for the reasons in `waitsFor`.
 */
export type OrderGroup = {
  key: string
  from: string
  to: string
  waits: boolean
  waitsFor: SaleWait[]
  account: string
  wrapper: string
  /** The largest amount first; a holding of unknown value last. */
  rows: SaleRow[]
  proceedsKrw: number
}

/**
 * One year's sales as an order sheet: by the days they can be placed on, the earliest first, then by
 * account in the order first sold.
 */
export function orderGroups(year: SaleYear): OrderGroup[] {
  const open = (date: string) => [weekdayFrom(date, 1), year.saleDate].sort()[0]
  const start = open(year.windowStart)
  const groups = byAccount(year.rows).flatMap((account) => {
    const dates = new Map<string, SaleRow[]>()
    for (const row of account.rows) {
      const from = open(row.earliest)
      dates.set(from, [...(dates.get(from) ?? []), row])
    }
    return [...dates.entries()].map(([from, rows]): OrderGroup => ({
      key: `${from}|${account.key}`,
      from,
      to: year.saleDate,
      waits: from > start,
      waitsFor: from > start ? [...new Set(rows.flatMap((row) => row.waitsFor ?? []))].sort() : [],
      account: account.name,
      wrapper: account.wrapper,
      rows: [...rows].sort((a, b) => (b.proceedsKrw ?? -1) - (a.proceedsKrw ?? -1)),
      proceedsKrw: rows.reduce((n, row) => n + (row.proceedsKrw ?? 0), 0),
    }))
  })
  return groups.sort((a, b) => a.from.localeCompare(b.from))
}

/**
 * What a year's orders depend on. `yearEnd`: the last sale day is the year's last trading day, rather
 * than the last one that settles before the needed-by date. `overseas`: a US-listed holding is sold,
 * which Korea dates by settlement. `noBuyUntil`: the last day a buy would wash a loss sold on the last
 * sale day; null when nothing is sold at a loss. A holding whose gain is not computed counts as one.
 */
export type OrderConditions = { lastDay: string; yearEnd: boolean; overseas: boolean; lossCount: number; noBuyUntil: string | null }

export function orderConditions(year: SaleYear): OrderConditions {
  const lossCount = new Set(year.rows.filter((row) => row.usLoss !== false).map((row) => row.position.ticker)).size
  return {
    lastDay: year.saleDate,
    yearEnd: year.saleDate === lastTradingDay(year.year),
    overseas: year.rows.some((row) => row.position.market === 'US'),
    lossCount,
    noBuyUntil: lossCount ? addDays(year.saleDate, 30) : null,
  }
}

/**
 * Where money the plan does not reach sits, when it falls short. Each source is something the plan
 * leaves out on purpose: holdings it cannot compute or may not sell, holdings and cash the reader
 * left out, accounts outside its scope, and the cash kept back. `valueKrw` is null when some of a
 * source has no value. A source is not a promise: a pension account is listed so the reader sees it,
 * not because it can be sold here.
 */
export type ShortfallSource =
  | { kind: 'not_computed' | 'held_other' | 'excluded' | 'wash_sale'; count: number; valueKrw: number | null }
  | { kind: 'out_of_scope'; scope: OutOfScope['kind']; count: number; valueKrw: number | null }
  | { kind: 'cash_off'; count: number; valueKrw: number }
  | { kind: 'keep_back'; valueKrw: number }

const sumOrNull = (values: (number | null)[]) => (values.some((v) => v == null) ? null : values.reduce<number>((n, v) => n + (v ?? 0), 0))

export function shortfallSources(
  plan: CashRaisePlan,
  input: CashRaiseInput,
  params: Pick<CashRaiseParams, 'excluded' | 'sellFirst' | 'excludedCash' | 'includedCash' | 'keepBackKrw'>,
  countedCashKrw: number
): ShortfallSource[] {
  const positions = new Map<string, CashRaisePosition>([...input.positions, ...input.heldBack].map((p) => [p.id, p]))
  const sold = new Set(plan.years.flatMap((year) => [...year.picks.map((pick) => pick.positionId), ...year.forced.map((h) => h.id)]))
  const sources: ShortfallSource[] = []
  const add = (kind: 'not_computed' | 'held_other' | 'excluded' | 'wash_sale', values: (number | null)[]) => {
    if (values.length) sources.push({ kind, count: values.length, valueKrw: sumOrNull(values) })
  }
  const heldBack = input.heldBack.filter((row) => !params.excluded.has(row.id) && !sold.has(row.id))
  add('not_computed', heldBack.filter((row) => NOT_COMPUTED.has(row.reason)).map((row) => row.valueKrw))
  add('held_other', heldBack.filter((row) => !NOT_COMPUTED.has(row.reason)).map((row) => row.valueKrw))
  add('excluded', [...params.excluded].flatMap((id) => (positions.has(id) ? [positions.get(id)!.valueKrw] : [])))
  add(
    'wash_sale',
    blockedToShow(plan, input).flatMap((row) => {
      const position = positions.get(row.positionId)
      if (!position || params.excluded.has(row.positionId)) return []
      return [position.valueKrw == null || !(position.quantity > 0) ? null : (position.valueKrw * row.quantity) / position.quantity]
    })
  )
  for (const row of input.outOfScope) sources.push({ kind: 'out_of_scope', scope: row.kind, count: row.accounts, valueKrw: row.valueKrw })
  const cashOff = input.cash.filter(
    (row) => row.excludedByPolicy || params.excludedCash.has(row.id) || (row.offByDefault != null && !params.includedCash.has(row.id))
  )
  if (cashOff.length) sources.push({ kind: 'cash_off', count: cashOff.length, valueKrw: cashOff.reduce((n, row) => n + row.krw, 0) })
  const keptBack = Math.min(params.keepBackKrw, countedCashKrw)
  if (keptBack > KRW_EPS) sources.push({ kind: 'keep_back', valueKrw: keptBack })
  // Largest first; a source of unknown value last.
  return sources.sort((a, b) => (b.valueKrw ?? -1) - (a.valueKrw ?? -1))
}
