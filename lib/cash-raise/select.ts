import type { SellablePosition } from '@/lib/adapters/cash-raise-input'
import { KRW_EPS, scaleLot } from '@/lib/rebalance/sell-selection'
import { longTermEligibleOn, repriceForSaleDate, usGainUsd, type TaxPlanCandidate, type TaxPlanningLot } from '@/lib/tax-planning'

export type SalePick = { positionId: string; lotId: number; quantity: number; candidate: TaxPlanCandidate }
/** `date`: the latest buy that washes the loss, or the first day a held lot sells as long-term. */
export type Blocked = { positionId: string; reason: 'wash_sale' | 'near_long_term'; date: string }
export type YearSelection = { picks: SalePick[]; proceedsKrw: number; unmetKrw: number; blocked: Blocked[] }

const HOLD_WINDOW_DAYS = 30
const WASH_WINDOW_DAYS = 30
const FRACTION_DECIMALS = 6
const SCORE_TOLERANCE = 1e-9
const QUANTITY_EPS = 1e-9
/** Below this a negative gain is floating-point noise on a break-even lot. */
const LOSS_EPS = 1e-6
/** A fifo queue with more open lots than this is not scored at every lot. */
const MAX_PREFIX_STRIDES = 48

const addDays = (date: string, days: number) =>
  new Date(Date.parse(`${date.slice(0, 10)}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)

/** What is left of one lot, valued for the sale date. */
type OpenLot = { lot: TaxPlanningLot; quantity: number; candidate: TaxPlanCandidate; blocked: boolean }
type Chunk = { position: SellablePosition; parts: SalePick[]; proceedsKrw: number }

/**
 * The sales that raise `needKrw` on `saleDate` for the least tax, chosen greedily: at each step the
 * chunk with the lowest added tax per won, then the lowest gain per won. A chunk is only what the
 * account's lot method can sell, and is cut to the quantity still needed.
 *
 * A fifo queue of up to MAX_PREFIX_STRIDES open lots offers every prefix. A longer one offers every
 * n-th prefix (n = open lots / MAX_PREFIX_STRIDES, rounded up), each one where the term or gain/loss
 * changes, and the one that ends the queue or covers the need. A step may then take several lots where
 * lot-by-lot steps would have turned to another position partway.
 * Nothing here assumes a shape of `taxKrw`.
 *
 * In an average-cost account every lot gives its pro-rata share, so the gain is the one at average
 * cost: a lot's `quantity` may be a fraction of a share while the position's total is tradable.
 */
export function selectForYear(args: {
  positions: SellablePosition[]
  remaining: Map<number, number> // lot id → quantity left; not mutated
  needKrw: number
  saleDate: string
  usdKrwRate: number
  recentBuys: { ticker: string; date: string }[]
  sellFirst: Set<string>
  excluded: Set<string>
  taxKrw: (candidates: TaxPlanCandidate[]) => number
}): YearSelection {
  const { needKrw, saleDate, usdKrwRate, sellFirst, taxKrw } = args
  const picks: SalePick[] = []
  const blocked: Blocked[] = []
  let raised = 0
  if (!(needKrw > KRW_EPS)) return { picks, proceedsKrw: 0, unmetKrw: 0, blocked }

  const holdUntil = addDays(saleDate, HOLD_WINDOW_DAYS)
  const washFrom = addDays(saleDate, -WASH_WINDOW_DAYS)
  const lastBuy = new Map<string, string>()
  for (const buy of args.recentBuys) {
    if (buy.date < washFrom || buy.date > saleDate) continue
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

  const block = (positionId: string, reason: Blocked['reason'], date: string) => {
    const seen = blocked.find((b) => b.positionId === positionId && b.reason === reason)
    if (!seen) blocked.push({ positionId, reason, date })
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
        if (bought && mayBeLoss(candidate)) {
          block(position.id, 'wash_sale', bought)
          isBlocked = true
        }
        const eligible = longTermEligibleOn(lot.acquired_date)
        if (!sellFirst.has(position.id) && eligible > saleDate && eligible <= holdUntil) {
          block(position.id, 'near_long_term', eligible)
          isBlocked = true
        }
      }
      lots.push({ lot, quantity, candidate, blocked: isBlocked })
    }
    open.set(position.id, lots)
  }

  const part = (positionId: string, from: OpenLot, quantity: number): SalePick => ({
    positionId,
    lotId: from.lot.id,
    quantity,
    candidate: quantity === from.quantity ? from.candidate : value(from.lot, quantity),
  })

  /** `lots` sold in full, or cut to the smallest tradable quantity that raises `stillNeeded`. */
  const chunk = (position: SellablePosition, lots: OpenLot[], stillNeeded: number): Chunk => {
    const total = lots.reduce((n, l) => n + l.quantity, 0)
    const proceeds = lots.reduce((n, l) => n + Number(l.candidate.proceedsKrw), 0)
    let parts: SalePick[]
    if (proceeds <= stillNeeded + KRW_EPS) {
      parts = lots.map((l) => part(position.id, l, l.quantity))
    } else {
      const average = position.rule.lotMethod === 'average'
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
      const scale = position.rule.fractional ? 10 ** FRACTION_DECIMALS : 1
      const quantity = Math.min(Math.ceil(exact * scale - 1e-6) / scale, total)
      let left = quantity
      parts = []
      for (const l of lots) {
        const q = average ? (l.quantity * quantity) / total : Math.min(l.quantity, left)
        left -= q
        if (q > QUANTITY_EPS) parts.push(part(position.id, l, q))
      }
    }
    return { position, parts, proceedsKrw: parts.reduce((n, p) => n + Number(p.candidate.proceedsKrw), 0) }
  }

  /** Term, and whether each measure shows a loss. */
  const kind = ({ candidate: c }: OpenLot) =>
    `${c.holdingBucket}|${Number(c.gainKrw) < -LOSS_EPS}|${(usGain(c) ?? 0) < -LOSS_EPS}`

  const chunksOf = (position: SellablePosition, stillNeeded: number): Chunk[] => {
    const lots = open.get(position.id)!
    if (!lots.length) return []
    if (position.rule.lotMethod === 'average') {
      return lots.some((l) => l.blocked) ? [] : [chunk(position, lots, stillNeeded)]
    }
    if (position.rule.lotMethod === 'specific') {
      return lots.filter((l) => !l.blocked).map((l) => chunk(position, [l], stillNeeded))
    }
    const prefixes: Chunk[] = []
    const stride = Math.ceil(lots.length / MAX_PREFIX_STRIDES)
    let proceeds = 0
    for (const [index, l] of lots.entries()) {
      if (l.blocked) break
      proceeds += Number(l.candidate.proceedsKrw)
      const next = lots[index + 1]
      // A longer prefix would be cut back to this same sale.
      const covers = proceeds >= stillNeeded - KRW_EPS
      if (covers || !next || next.blocked || (index + 1) % stride === 0 || kind(next) !== kind(l)) {
        prefixes.push(chunk(position, lots.slice(0, index + 1), stillNeeded))
      }
      if (covers) break
    }
    return prefixes
  }

  const compare = (a: number, b: number) => (Math.abs(a - b) <= SCORE_TOLERANCE ? 0 : a - b)

  while (needKrw - raised > KRW_EPS) {
    let options = positions.flatMap((p) => chunksOf(p, needKrw - raised)).filter((c) => c.proceedsKrw > 0)
    const first = options.filter((c) => sellFirst.has(c.position.id))
    if (first.length) options = first
    if (!options.length) break

    const sold = picks.map((p) => p.candidate)
    const taxSoFar = taxKrw(sold)
    const scored = options.map((c) => {
      const candidates = c.parts.map((p) => p.candidate)
      return {
        chunk: c,
        tax: (taxKrw(sold.concat(candidates)) - taxSoFar) / c.proceedsKrw,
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

    picks.push(...best.parts)
    raised += best.proceedsKrw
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
