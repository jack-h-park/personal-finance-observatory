import type { SellablePosition } from '@/lib/adapters/cash-raise-input'
import { KRW_EPS, scaleLot } from '@/lib/rebalance/sell-selection'
import { longTermEligibleOn, repriceForSaleDate, usGainUsd, type TaxPlanCandidate, type TaxPlanningLot } from '@/lib/tax-planning'

/**
 * `earliest`: the first day of the window on which the lot sells with the tax shown. `longTermOn`: set
 * when it is sold short-term at a US gain within 30 days of turning long-term on that date.
 * `waitsFor`: what sets `earliest` when it is after the window's start. When both do on one day it is
 * the recent buy, since selling before it loses the loss and not only its term. `washClear`: the first
 * day a recent buy no longer washes the pick's loss, when that is after the window's start; it can be
 * earlier than `earliest`.
 */
export type SaleWait = 'long_term' | 'wash_sale'
export type SalePick = {
  positionId: string
  lotId: number
  quantity: number
  candidate: TaxPlanCandidate
  earliest: string
  waitsFor?: SaleWait
  washClear?: string
  longTermOn?: string
}
/**
 * `date`: the latest buy that washes the loss.
 * `quantity`: what the account's lot method cannot sell because of the position's blocked lots: those
 * lots, any held for long-term status, and the ones behind them (fifo) or the whole position (average).
 */
export type Blocked = { positionId: string; reason: 'wash_sale'; date: string; quantity: number }
export type YearSelection = { picks: SalePick[]; proceedsKrw: number; unmetKrw: number; blocked: Blocked[] }

const HOLD_WINDOW_DAYS = 30
const WASH_WINDOW_DAYS = 30
const FRACTION_DECIMALS = 6
const SCORE_TOLERANCE = 1e-9
const QUANTITY_EPS = 1e-9
/** Below this a negative gain is floating-point noise on a break-even lot. */
const LOSS_EPS = 1e-6
/** About this many options are scored in one step, shared among the positions with lots left... */
const MAX_OPTIONS = 192
/** ...within these bounds on the fifo prefixes of one position. */
const MAX_PREFIXES = 48
const MIN_PREFIXES = 4
/**
 * With more open lots than MAX_OPTIONS, a fifo prefix that raises less than this share of the need is
 * not offered by itself (unless it is all the queue can sell), which bounds the number of steps.
 */
const MAX_STEPS = 192

const addDays = (date: string, days: number) =>
  new Date(Date.parse(`${date.slice(0, 10)}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)

/**
 * What is left of one lot, valued for the sale date. `blocked`: it may not be sold (no price, a wash
 * sale, held for long-term status). `skipped`: `onlyLosses` leaves it unsold; unlike a block it is
 * never reported, since nothing outside the plan keeps it.
 */
type OpenLot = { lot: TaxPlanningLot; quantity: number; candidate: TaxPlanCandidate; blocked: boolean; skipped: boolean }
/** A pick still being scored: when it can be sold is worked out only for the ones taken. */
type Part = Omit<SalePick, 'earliest' | 'waitsFor' | 'washClear' | 'longTermOn'>
type Chunk = { position: SellablePosition; parts: Part[]; proceedsKrw: number }

/**
 * The sales that raise `needKrw` for the least tax between `windowStart` (default: `saleDate`) and
 * `saleDate`, the day they are valued for, chosen greedily: at each step the
 * chunk with the lowest added tax per won, then the lowest gain per won. A chunk is only what the
 * account's lot method can sell, and is cut to the quantity still needed.
 *
 * For fifo and average accounts the work is bounded, whatever the number of positions and lots
 * (a specific-lot account offers every unblocked lot, so its work grows with its lots). Each position may offer
 * `budget` fifo prefixes (MAX_OPTIONS shared among the positions with lots left, within
 * MIN_PREFIXES..MAX_PREFIXES). A queue no longer than that offers every prefix. A longer one offers
 * every n-th prefix (n = open lots / budget, rounded up), each one where the term or gain/loss changes,
 * and the one that ends what can be sold or covers the need; if that is still more than `budget`, an
 * evenly spaced `budget` of them, always keeping the last. With more open lots in all than
 * MAX_OPTIONS, a prefix raising less than need / MAX_STEPS is not offered unless it is the last.
 * A step may then take several lots where lot-by-lot steps would have turned to another position
 * partway: a coarser greedy, never an unreachable or oversold sale.
 * With `waitUntil` (the last day of a later sale of the same plan), a lot at a US gain that turns
 * long-term within 30 days after `saleDate`, and no later than `waitUntil`, is not sold: that sale can
 * take it as long-term. Without it nothing is held, and `taxKrw` weighs the short-term rate. A loss is
 * never held: waiting gains nothing on it.
 * Nothing here assumes a shape of `taxKrw`. `compact`, when given, must return rows that `taxKrw`
 * prices the same as the rows given (compactSaleSet for estimateSaleSet); it keeps the cost of a
 * score from growing with what is already sold.
 *
 * In an average-cost account every lot gives its pro-rata share, so the gain is the one at average
 * cost: a lot's `quantity` may be a fraction of a share while the position's total is tradable.
 *
 * With `onlyLosses` only lots at a US loss (a won loss with no rate) are offered, as far as the lot
 * method reaches them without selling a gain: a fifo queue up to its first gain, every loss lot of a
 * specific-lot account, and an average-cost position only when its lots are at a loss in all.
 *
 * In an account without fractional shares every chunk is a whole number of shares, while lots may
 * hold fractions. A fifo queue is then walked until the whole shares of the prefix raise the need, not
 * merely its value; a specific-lot account also offers each fractional lot topped up with the next
 * unblocked lots to a whole share, so half-share lots can be sold together.
 */
export function selectForYear(args: {
  positions: SellablePosition[]
  remaining: Map<number, number> // lot id → quantity left; not mutated
  needKrw: number
  saleDate: string
  windowStart?: string
  waitUntil?: string
  usdKrwRate: number
  recentBuys: { ticker: string; date: string }[]
  sellFirst: Set<string>
  excluded: Set<string>
  taxKrw: (candidates: TaxPlanCandidate[]) => number
  compact?: (candidates: TaxPlanCandidate[]) => TaxPlanCandidate[]
  onlyLosses?: boolean
}): YearSelection {
  const { needKrw, saleDate, usdKrwRate, sellFirst, taxKrw } = args
  const compact = args.compact ?? ((rows: TaxPlanCandidate[]) => rows)
  const picks: SalePick[] = []
  const blocked: Blocked[] = []
  let raised = 0
  if (!(needKrw > KRW_EPS)) return { picks, proceedsKrw: 0, unmetKrw: 0, blocked }

  const nearUntil = addDays(saleDate, HOLD_WINDOW_DAYS)
  const holdUntil = args.waitUntil ? [nearUntil, args.waitUntil].sort()[0] : ''
  const washFrom = addDays(saleDate, -WASH_WINDOW_DAYS)
  const windowStart = args.windowStart ?? saleDate
  const lastBuy = new Map<string, string>()
  for (const buy of args.recentBuys) {
    if (buy.date > saleDate) continue
    if ((lastBuy.get(buy.ticker) ?? '') < buy.date) lastBuy.set(buy.ticker, buy.date)
  }

  const value = (lot: TaxPlanningLot, quantity: number) =>
    repriceForSaleDate([scaleLot(lot, quantity)], { saleDate, usdKrwRate })[0]
  // With no stored rate (0) a dollar figure cannot be had from a won one.
  const usGain = (c: TaxPlanCandidate) => (usdKrwRate > 0 ? usGainUsd(c, usdKrwRate) : null)
  /** The larger of the gain on the Korean and the US measure, in won. */
  const worstGainKrw = (c: TaxPlanCandidate) => {
    const us = usGain(c)
    return us == null ? Number(c.gainKrw) : Math.max(Number(c.gainKrw), us * usdKrwRate)
  }
  const mayBeLoss = (c: TaxPlanCandidate) => {
    const us = usGain(c)
    // A lot with a dollar cost and no rate may be a loss on the US return: treated as one.
    if (us == null && c.acquisition_cost_usd != null) return true
    return Number(c.gainKrw) < -LOSS_EPS || (us ?? 0) < -LOSS_EPS
  }

  // Only the US rate depends on the holding period; with no stored rate the won gain stands in.
  const atUsGain = (c: TaxPlanCandidate) => (usGain(c) ?? Number(c.gainKrw)) > LOSS_EPS
  const atLoss = (c: TaxPlanCandidate) => (usGain(c) ?? Number(c.gainKrw)) < -LOSS_EPS

  const block = (positionId: string, reason: Blocked['reason'], date: string) => {
    const seen = blocked.find((b) => b.positionId === positionId && b.reason === reason)
    if (!seen) blocked.push({ positionId, reason, date, quantity: 0 })
    else if (date < seen.date) seen.date = date
  }

  const open = new Map<string, OpenLot[]>()
  const positions = args.positions.filter((p) => !args.excluded.has(p.id))
  for (const position of positions) {
    const lots: OpenLot[] = []
    for (const lot of position.lots) {
      const quantity = args.remaining.get(lot.id) ?? 0
      if (!(quantity > QUANTITY_EPS)) continue
      const candidate = value(lot, quantity)
      // No price (or no rate for a dollar lot): it cannot raise anything, and fifo cannot pass it.
      let isBlocked = !(Number(candidate.proceedsKrw) > 0)
      if (!isBlocked) {
        const bought = lastBuy.get(position.ticker)
        if (bought && bought >= washFrom && mayBeLoss(candidate)) {
          block(position.id, 'wash_sale', bought)
          isBlocked = true
        }
        const eligible = longTermEligibleOn(lot.acquired_date)
        if (!sellFirst.has(position.id) && eligible > saleDate && eligible <= holdUntil && atUsGain(candidate)) {
          isBlocked = true
        }
      }
      lots.push({ lot, quantity, candidate, blocked: isBlocked, skipped: false })
    }
    if (args.onlyLosses) {
      // An average-cost sale takes every lot pro rata, so only the position's net counts.
      const average = position.rule.lotMethod === 'average'
      const net = lots.reduce((n, l) => n + (usGain(l.candidate) ?? Number(l.candidate.gainKrw)), 0)
      for (const l of lots) l.skipped = average ? !(net < -LOSS_EPS) : !atLoss(l.candidate)
    }
    open.set(position.id, lots)

    const first = lots.findIndex((l) => l.blocked)
    if (first < 0) continue
    const { lotMethod } = position.rule
    const kept = lotMethod === 'average' ? lots : lotMethod === 'specific' ? lots.filter((l) => l.blocked) : lots.slice(first)
    const quantity = kept.reduce((n, l) => n + l.quantity, 0)
    for (const b of blocked) if (b.positionId === position.id) b.quantity = quantity
  }

  const part = (positionId: string, from: OpenLot, quantity: number): Part => ({
    positionId,
    lotId: from.lot.id,
    quantity,
    candidate: quantity === from.quantity ? from.candidate : value(from.lot, quantity),
  })

  /**
   * When a pick may be sold with the tax shown. A lot that turns long-term inside the window waits for
   * that day whether it is a gain or a loss, because the term of a loss can change the tax: with net
   * short-term and net long-term gains both left in the year, a short-term loss comes off the
   * short-term gains first and a long-term one off the long-term gains. The earlier, short-term sale is
   * then usually the cheaper one, but not always: under Korea's credit for US tax, the credit can fall by
   * more than the US tax does. With no net short-term gain left the two terms cost the same
   * (tests/cash-raise-select.test.ts). Only the whole year shows which case holds, so the plan drops a
   * loss lot's wait where it does not lower the tax (`dropIdleWaits` in plan.ts).
   */
  const timed = (taken: Part): SalePick => {
    const { candidate } = taken
    const eligible = longTermEligibleOn(candidate.acquired_date)
    const long = candidate.holdingBucket === 'long'
    const bought = lastBuy.get(candidate.ticker)
    const washClear = bought && mayBeLoss(candidate) ? addDays(bought, WASH_WINDOW_DAYS + 1) : windowStart
    const longFrom = long ? eligible : windowStart
    const earliest = [windowStart, longFrom, washClear].sort()[2]
    const waitsFor: SaleWait | null = earliest === windowStart ? null : washClear === earliest ? 'wash_sale' : 'long_term'
    return { ...taken, earliest, ...(waitsFor ? { waitsFor } : {}), ...(washClear > windowStart ? { washClear } : {}), ...(!long && eligible <= nearUntil && atUsGain(candidate) ? { longTermOn: eligible } : {}) }
  }

  /**
   * `lots` sold in full, or cut to the smallest tradable quantity that raises `stillNeeded`. In an
   * account without fractions the quantity is a whole number of shares, so a remainder below one
   * share is left, and a chunk of less than one share is no option at all.
   */
  const chunk = (position: SellablePosition, lots: OpenLot[], stillNeeded: number): Chunk | null => {
    const total = lots.reduce((n, l) => n + l.quantity, 0)
    const proceeds = lots.reduce((n, l) => n + Number(l.candidate.proceedsKrw), 0)
    const average = position.rule.lotMethod === 'average'
    const scale = position.rule.fractional ? 10 ** FRACTION_DECIMALS : 1
    let quantity = total
    if (proceeds > stillNeeded + KRW_EPS) {
      let exact = 0
      if (average) exact = (total * stillNeeded) / proceeds
      else {
        let rest = stillNeeded
        for (const l of lots) {
          const worth = Number(l.candidate.proceedsKrw)
          exact += l.quantity * Math.min(rest / worth, 1)
          rest -= worth
          if (rest <= 0) break
        }
      }
      quantity = Math.min(Math.ceil(exact * scale - 1e-6) / scale, total)
    }
    if (!position.rule.fractional) quantity = Math.min(quantity, Math.floor(total + QUANTITY_EPS))
    if (!(quantity > QUANTITY_EPS)) return null
    let left = quantity
    const parts: Part[] = []
    for (const l of lots) {
      const q = average ? (l.quantity * quantity) / total : Math.min(l.quantity, left)
      left -= q
      if (q > QUANTITY_EPS) parts.push(part(position.id, l, Math.abs(q - l.quantity) <= QUANTITY_EPS ? l.quantity : q))
    }
    return { position, parts, proceedsKrw: parts.reduce((n, p) => n + Number(p.candidate.proceedsKrw), 0) }
  }

  /** The value of the last `fraction` of a share in `lots[0..end]`, counted back from `end`. */
  const tailValue = (lots: OpenLot[], end: number, fraction: number) => {
    let left = fraction
    let worth = 0
    for (let i = end; i >= 0 && left > QUANTITY_EPS; i--) {
      const take = Math.min(lots[i].quantity, left)
      worth += (Number(lots[i].candidate.proceedsKrw) * take) / lots[i].quantity
      left -= take
    }
    return worth
  }

  /** `from` with only `quantity` of it, valued for that quantity. */
  const trimmed = (from: OpenLot, quantity: number): OpenLot =>
    Math.abs(quantity - from.quantity) <= QUANTITY_EPS ? from : { ...from, quantity, candidate: value(from.lot, quantity) }

  /**
   * In a whole-share specific-lot account, each fractional lot followed by as much of the next unblocked
   * lots (in queue order, wrapping round) as makes the next whole share.
   */
  const toppedUp = (lots: OpenLot[]): OpenLot[][] =>
    lots.flatMap((l, i) => {
      const target = Math.ceil(l.quantity - QUANTITY_EPS)
      if (Math.abs(l.quantity - Math.round(l.quantity)) <= QUANTITY_EPS) return []
      const group = [l]
      let quantity = l.quantity
      for (let k = 1; k < lots.length && quantity < target - QUANTITY_EPS; k++) {
        const next = lots[(i + k) % lots.length]
        const take = Math.min(next.quantity, target - quantity)
        group.push(trimmed(next, take))
        quantity += take
      }
      return quantity >= target - QUANTITY_EPS ? [group] : []
    })

  /** Term, and whether each measure shows a loss. */
  const kind = ({ candidate: c }: OpenLot) =>
    `${c.holdingBucket}|${Number(c.gainKrw) < -LOSS_EPS}|${(usGain(c) ?? 0) < -LOSS_EPS}`

  /** `count` evenly spaced items of `list`, the first and the last among them. */
  const spread = (list: number[], count: number) =>
    count >= list.length
      ? list
      : count <= 1
        ? list.slice(-1)
        : [...new Set(Array.from({ length: count }, (_, i) => list[Math.round((i * (list.length - 1)) / (count - 1))]))]

  const chunksOf = (position: SellablePosition, stillNeeded: number, budget: number, minChunk: number): Chunk[] => {
    const lots = open.get(position.id)!
    if (!lots.length) return []
    const options = (() => {
      if (position.rule.lotMethod === 'average') return lots.some((l) => l.blocked || l.skipped) ? [] : [chunk(position, lots, stillNeeded)]
      if (position.rule.lotMethod === 'specific') {
        const free = lots.filter((l) => !l.blocked && !l.skipped)
        return [...free.map((l) => [l]), ...(position.rule.fractional ? [] : toppedUp(free))].map((group) => chunk(position, group, stillNeeded))
      }
      // The prefixes that can be sold, up to the one whose tradable part covers the need: a longer one
      // would be cut back to it. Without fractions only the prefix's whole shares are tradable.
      const reach: number[] = []
      let proceeds = 0
      let quantity = 0
      for (const [i, l] of lots.entries()) {
        if (l.blocked || l.skipped) break
        proceeds += Number(l.candidate.proceedsKrw)
        quantity += l.quantity
        reach.push(proceeds)
        const fraction = quantity - Math.floor(quantity + QUANTITY_EPS)
        const tradable = position.rule.fractional || fraction <= QUANTITY_EPS ? proceeds : proceeds - tailValue(lots, i, fraction)
        if (tradable >= stillNeeded - KRW_EPS) break
      }
      if (!reach.length) return []
      const last = reach.length - 1
      const stride = Math.ceil(lots.length / budget)
      let ends = reach.flatMap((sum, i) =>
        i === last || (sum >= minChunk && (lots.length <= budget || (i + 1) % stride === 0 || kind(lots[i + 1]) !== kind(lots[i])))
          ? [i]
          : []
      )
      if (ends.length > budget) ends = spread(ends, budget)
      return ends.map((i) => chunk(position, lots.slice(0, i + 1), stillNeeded))
    })()
    return options.filter((c): c is Chunk => c != null)
  }

  const compare = (a: number, b: number) => (Math.abs(a - b) <= SCORE_TOLERANCE ? 0 : a - b)

  let sold: TaxPlanCandidate[] = [] // the picks so far, compacted
  let taxSoFar = taxKrw(sold)
  while (needKrw - raised > KRW_EPS) {
    const live = positions.filter((p) => open.get(p.id)!.length)
    const budget = Math.max(MIN_PREFIXES, Math.min(MAX_PREFIXES, Math.floor(MAX_OPTIONS / Math.max(live.length, 1))))
    const openLots = live.reduce((n, p) => n + open.get(p.id)!.length, 0)
    const minChunk = openLots > MAX_OPTIONS ? needKrw / MAX_STEPS : 0
    let options = live.flatMap((p) => chunksOf(p, needKrw - raised, budget, minChunk)).filter((c) => c.proceedsKrw > 0)
    const first = options.filter((c) => sellFirst.has(c.position.id))
    if (first.length) options = first
    if (!options.length) break

    const scored = options.map((c) => {
      const candidates = c.parts.map((p) => p.candidate)
      return {
        chunk: c,
        tax: (taxKrw(sold.concat(compact(candidates))) - taxSoFar) / c.proceedsKrw,
        gain: candidates.reduce((n, x) => n + worstGainKrw(x), 0) / c.proceedsKrw,
      }
    })
    // On a full tie within a position the larger chunk wins, which saves steps.
    const best = scored.reduce((a, b) =>
      (compare(b.tax, a.tax) ||
        compare(b.gain, a.gain) ||
        b.chunk.position.ticker.localeCompare(a.chunk.position.ticker) ||
        b.chunk.position.id.localeCompare(a.chunk.position.id) ||
        a.chunk.proceedsKrw - b.chunk.proceedsKrw) < 0
        ? b
        : a
    ).chunk

    picks.push(...best.parts.map(timed))
    raised += best.proceedsKrw
    sold = compact(sold.concat(best.parts.map((p) => p.candidate)))
    taxSoFar = taxKrw(sold)
    const taken = new Map(best.parts.map((p) => [p.lotId, p.quantity]))
    open.set(
      best.position.id,
      open.get(best.position.id)!.flatMap((l) => {
        const q = taken.get(l.lot.id)
        if (q == null) return [l]
        const quantity = l.quantity - q
        return quantity > QUANTITY_EPS ? [{ ...l, quantity, candidate: value(l.lot, quantity) }] : []
      })
    )
  }

  const unmet = needKrw - raised
  return { picks, proceedsKrw: raised, unmetKrw: unmet > KRW_EPS ? unmet : 0, blocked }
}
