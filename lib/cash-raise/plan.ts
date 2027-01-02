import type { CashRaiseInput, HeldBack } from '@/lib/adapters/cash-raise-input'
import { afterSellingCosts, sellingCostKrw } from '@/lib/cash-raise/costs'
import { selectForYear, type Blocked, type SalePick } from '@/lib/cash-raise/select'
import { withDerivedYtd, type YtdRealized } from '@/lib/rebalance/ytd-realized'
import { KRW_EPS, scaleLot } from '@/lib/rebalance/sell-selection'
import { compactSaleSet, estimateSaleSet, longTermEligibleOn, repriceForSaleDate, usGainUsd, type SaleSetEstimate, type TaxPlanningLot } from '@/lib/tax-planning'
import { annualProfileForYear, assumptionNumber, assumptionString, projectedWagesUsd, scenarioFromTaxYearProfile, type FilingScenario, type TaxPolicy } from '@/lib/tax-policy'
import { lossDeductionSavingUsd, netUsCapitalGains, type CapitalGainNetting } from '@/lib/us-tax-engine'

/**
 * `losses_first`: every lot at a US loss that the lot method reaches is sold this year (as far as the
 * need goes), and the rest of the need next year, so this year's gains are not realized at all.
 */
export type PlanKind = 'this_year' | 'next_year' | 'split' | 'losses_first'
/**
 * A year's tax by part, in won at the plan's rate. `krCreditForUsTaxKrw` is Korea's credit for the US
 * tax on US-market gains: at most Korea's tax, the US federal tax on those gains and the year's whole
 * US tax, so a Korean-stock loss that lowers the US tax can lower it. `usCreditForKrTaxKrw` is the US
 * credit for Korea's tax (another credit mode). `totalKrw` is the parts net of both credits, never
 * below zero. Holdings put first are not in it.
 */
export type TaxParts = {
  usFederalKrw: number
  niitKrw: number
  stateKrw: number
  krTaxKrw: number
  krCreditForUsTaxKrw: number
  usCreditForKrTaxKrw: number
  totalKrw: number
}
export const NO_TAX: TaxParts = { usFederalKrw: 0, niitKrw: 0, stateKrw: 0, krTaxKrw: 0, krCreditForUsTaxKrw: 0, usCreditForKrTaxKrw: 0, totalKrw: 0 }
const PART_KEYS = ['usFederalKrw', 'niitKrw', 'stateKrw', 'krTaxKrw', 'krCreditForUsTaxKrw', 'usCreditForKrTaxKrw', 'totalKrw'] as const
const combineParts = (a: TaxParts, b: TaxParts, sign: 1 | -1): TaxParts =>
  Object.fromEntries(PART_KEYS.map((key) => [key, a[key] + sign * b[key]])) as TaxParts
/** A US capital loss left unused at the end of a year, by character, in dollars. */
export type Carry = { shortUsd: number; longUsd: number }
/**
 * One tax year of a plan. `proceedsKrw` is what the picks raise; a forced holding's value is not in it.
 * `taxKrw` is the tax with the picks less the tax without them, and may be zero or negative.
 * `carry` is the loss this year leaves for the next one.
 */
export type YearPlan = {
  year: number
  /** Sales are placed from `windowStart` to `saleDate`, and valued for `saleDate`. */
  windowStart: string
  saleDate: string
  picks: SalePick[]
  forced: HeldBack[]
  proceedsKrw: number
  taxKrw: number
  netGainKrw: number
  netGainUsd: number
  /** What selling the picks costs in transaction tax and commission; not in `proceedsKrw` or `taxKrw`. */
  costsKrw: number
  /** What the tax change falls by if those costs come off the gain; not in `taxKrw`. */
  costsTaxEffectKrw: number
  carry: Carry
  /** The year's whole tax by part without the plan's sales and with them; `taxKrw` is their totals' difference. */
  breakdown: { without: TaxParts; with: TaxParts }
}
/**
 * `lossCarried` is the US loss left unused at the end of the year before `lossCarriedInto`. When more
 * than one plan is offered, every plan is measured at the end of next year (the `this_year` plan with
 * nothing sold next year), so the figures compare; with only `this_year` offered, at the end of this
 * year. `blocked` includes holdings put first that a recent buy washes. `incomplete` means a tax in `taxKrw` could not be measured: a forced holding the
 * planner has no rules for, or no stored exchange rate. `deductionSavingKrw` is what the deduction of
 * a net loss against ordinary income saves with the plan's sales over what it saves with none, through
 * the same year-end as `lossCarried`; negative when the sales use up a loss that would have been
 * deducted. It is not part of `taxKrw`.
 * `costsKrw` and `costsTaxEffectKrw` are the years' sums; neither is in `taxKrw`, `unmetKrw` or the ranking.
 */
/**
 * What moving one holding's sales of one year to the other year of the plan does: `taxKrw` is the
 * change in the plan's tax, `deductionSavingKrw` the change in its deduction saving (both in won,
 * measured as the plan's own figures are), and `parts` the change in each part of the tax, both years
 * together. `blocked` says why the move is not offered: a loss there
 * would be washed by a recent buy.
 */
export type Move = { positionId: string; fromYear: number; toYear: number } & (
  | { blocked: null; taxKrw: number; deductionSavingKrw: number; parts: TaxParts }
  | { blocked: 'wash_sale' }
)
export type CashRaisePlan = {
  kind: PlanKind
  years: YearPlan[]
  taxKrw: number
  netGainKrw: number
  lossCarried: Carry
  lossCarriedInto: number
  deductionSavingKrw: number
  costsKrw: number
  costsTaxEffectKrw: number
  unmetKrw: number
  incomplete: boolean
  blocked: Blocked[]
  /** One per holding and year sold, when both years are offered and the tax can be measured. */
  moves: Move[]
}
export type CashRaiseResult = { countedCashKrw: number; needKrw: number; plans: CashRaisePlan[]; best: PlanKind }

/** Held-back reasons that are not about the kind of instrument: such a holding is never sold. */
const NOT_FORCEABLE = new Set<HeldBack['reason']>(['managed', 'unpriced', 'lot_mismatch'])
const WASH_WINDOW_DAYS = 30
/** Weekdays a sale is placed before the needed-by date: two to settle and one spare. Holidays are not known. */
const SETTLE_WEEKDAYS = 3
const SPLIT_STEP_PCT = 5
/** Plans within one won on a measure tie on it. */
const RANK_TOLERANCE_KRW = 1
/** Below this a negative gain is floating-point noise on a break-even lot, as in select.ts. */
const LOSS_EPS = 1e-6
const NO_CARRY: Carry = { shortUsd: 0, longUsd: 0 }

const addDays = (date: string, days: number) =>
  new Date(Date.parse(`${date.slice(0, 10)}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)
const isWeekend = (date: string) => [0, 6].includes(new Date(`${date}T00:00:00Z`).getUTCDay())
/** `date` itself if a weekday, else the next one in the direction of `step`. */
export const weekdayFrom = (date: string, step: 1 | -1): string => (isWeekend(date) ? weekdayFrom(addDays(date, step), step) : date)
const weekdaysBefore = (date: string, count: number): string =>
  count === 0 ? date.slice(0, 10) : weekdaysBefore(weekdayFrom(addDays(date, -1), -1), count - 1)
/** The last day a year's trades are counted on: Korea's market is closed on December 31. */
export const lastTradingDay = (year: number) => weekdayFrom(`${year}-12-30`, -1)

/**
 * The net capital loss left after the year, by character. The ordinary-income deduction is taken
 * from the short-term loss first, as Schedule D's carryover worksheet does.
 */
export function carryoverByCharacter(netting: CapitalGainNetting): Carry {
  const deduction = netting.ordinaryLossDeductionUsd
  const shortLoss = netting.netShortGainUsd < 0 ? Math.min(-netting.netShortGainUsd, netting.netCapitalLossUsd) : 0
  const shortUsd = Math.max(shortLoss - deduction, 0)
  return { shortUsd, longUsd: netting.projectedLossCarryforwardUsd - shortUsd }
}

const setUs = (policy: TaxPolicy, values: Record<string, number>) => {
  const us = policy.jurisdictions.find((item) => item.code === 'US')!
  Object.assign(us.manualAssumptions, values)
  return policy
}

const emptyYtd = (year: number): YtdRealized => ({
  year,
  krTaxableGainKrw: 0,
  usShortUsd: 0,
  usLongUsd: 0,
  usSourceShortUsd: 0,
  usSourceLongUsd: 0,
  lotCount: 0,
})

type Year = { year: number; windowStart: string; saleDate: string; policy: TaxPolicy; scenario: FilingScenario; base: SaleSetEstimate; baseUsd: number }
type YearRun = { plan: YearPlan; unmetKrw: number; blocked: Blocked[] }
/** The holdings put first that may be sold on a day, and those a recent buy washes. */
type Forced = { allowed: HeldBack[]; blocked: Blocked[] }

export function buildCashRaisePlans(args: {
  input: CashRaiseInput
  policy: TaxPolicy
  targetKrw: number
  keepBackKrw: number
  neededBy: string
  excluded: Set<string>
  sellFirst: Set<string>
  excludedCash: Set<string>
  /** Cash accounts off by default (housing-subscription savings, household transit) that are counted. */
  includedCash: Set<string>
}): CashRaiseResult {
  const { input, excluded, sellFirst } = args
  const rate = input.usdKrwRate
  const hasRate = rate > 0

  const countedCashKrw = input.cash
    .filter(
      (account) =>
        !account.excludedByPolicy &&
        !args.excludedCash.has(account.id) &&
        (account.offByDefault == null || args.includedCash.has(account.id))
    )
    .reduce((n, account) => n + account.krw, 0)
  const needKrw = Math.max(args.targetKrw - Math.max(countedCashKrw - args.keepBackKrw, 0), 0)

  // A forced holding counts at its value, and its tax is not computed.
  const forceable = needKrw > KRW_EPS
    ? input.heldBack.filter((h) => sellFirst.has(h.id) && !excluded.has(h.id) && !NOT_FORCEABLE.has(h.reason))
    : []
  /**
   * Its gain is not computed, so a buy of the same ticker in the 30 days before the sale may wash a loss
   * on it: it is held back then, as a computed lot is, unless every lot is known to be at a gain.
   */
  const forcedOn = (saleDate: string): Forced => {
    const from = addDays(saleDate, -WASH_WINDOW_DAYS)
    const allowed: HeldBack[] = []
    const blocked: Blocked[] = []
    for (const held of forceable) {
      const bought = input.recentBuys
        .filter((buy) => buy.ticker === held.ticker && buy.date >= from && buy.date <= saleDate)
        .map((buy) => buy.date)
        .sort()
        .at(-1)
      if (bought && !held.atGain) blocked.push({ positionId: held.id, reason: 'wash_sale', date: bought, quantity: held.quantity })
      else allowed.push(held)
    }
    return { allowed, blocked }
  }
  const valueOf = (held: HeldBack[]) => held.reduce((n, h) => n + (h.valueKrw ?? 0), 0)

  const firstYear = Number(input.asOf.slice(0, 4))
  const makeYear = (year: number, windowStart: string, saleDate: string, policy: TaxPolicy): Year => {
    const scenario = scenarioFromTaxYearProfile(annualProfileForYear(policy, year))
    const base = estimateSaleSet({ candidates: [], policy, scenario, year, usdKrwRate: rate })
    return { year, windowStart, saleDate, policy, scenario, base, baseUsd: base.totalUsd }
  }

  // This year: realized gains to date, and the policy's carryovers only if they are this year's.
  const policyOne = withDerivedYtd(args.policy, input.ytd)
  if (assumptionNumber(args.policy, 'US', 'taxInputYear', Number.NaN) !== firstYear) {
    setUs(policyOne, { shortTermCapitalLossCarryoverUsd: 0, longTermCapitalLossCarryoverUsd: 0, foreignTaxCreditCarryoverUsd: 0 })
  }
  const lastSettling = weekdaysBefore(args.neededBy, SETTLE_WEEKDAYS)
  // A needed-by date too close for settlement still sells today.
  const yearOneEnd = [input.asOf, [lastSettling, lastTradingDay(firstYear)].sort()[0]].sort()[1]
  const yearOne = makeYear(firstYear, input.asOf, yearOneEnd, policyOne)

  // Next year: nothing realized yet, and this year's unused loss carried in by character.
  const nextStart = weekdayFrom(`${firstYear + 1}-01-02`, 1)
  const nextSaleDate = [lastSettling, lastTradingDay(firstYear + 1)].sort()[0]
  const yearTwo = (carry: Carry) =>
    makeYear(
      firstYear + 1,
      nextStart,
      nextSaleDate,
      setUs(withDerivedYtd(args.policy, emptyYtd(firstYear + 1)), {
        shortTermCapitalLossCarryoverUsd: carry.shortUsd,
        longTermCapitalLossCarryoverUsd: carry.longUsd,
        foreignTaxCreditCarryoverUsd: 0,
      })
    )

  /** The policy's US netting for these sales in this year, as summarizeTaxCandidates nets them. */
  const nettingOf = (year: Year, picks: SalePick[]): CapitalGainNetting => {
    const own = assumptionNumber(year.policy, 'US', 'taxInputYear', Number.NaN) === year.year
    const ownValue = (key: string) => (own ? assumptionNumber(year.policy, 'US', key, 0) : 0)
    // With no stored rate no dollar gain can be had from a won one (the plan is marked incomplete).
    const gain = (bucket: 'short' | 'long') =>
      hasRate
        ? picks.filter((p) => p.candidate.holdingBucket === bucket).reduce((n, p) => n + usGainUsd(p.candidate, rate), 0)
        : 0
    return netUsCapitalGains({
      shortGainUsd: gain('short'),
      longGainUsd: gain('long'),
      ytdShortGainUsd: ownValue('ytdRealizedShortGainLossUsd'),
      ytdLongGainUsd: ownValue('ytdRealizedLongGainLossUsd'),
      shortLossCarryoverUsd: ownValue('shortTermCapitalLossCarryoverUsd'),
      longLossCarryoverUsd: ownValue('longTermCapitalLossCarryoverUsd'),
      ordinaryLossDeductionLimitUsd: assumptionNumber(year.policy, 'US', 'lossDeductionLimitUsd', 3_000),
    })
  }
  const carryOut = (year: Year, picks: SalePick[]): Carry =>
    year.scenario === 'KR_ONLY' ? NO_CARRY : carryoverByCharacter(nettingOf(year, picks))

  const deductionSaving = (year: Year, picks: SalePick[]) =>
    year.scenario === 'KR_ONLY'
      ? 0
      : lossDeductionSavingUsd({
          year: year.year,
          filingStatus: assumptionString(year.policy, 'US', 'filingStatus', 'MFJ'),
          stateCode: assumptionString(year.policy, 'US', 'stateCode', 'CA'),
          ordinaryIncomeUsd: projectedWagesUsd(year.policy, year.year),
          deductionUsd: nettingOf(year, picks).ordinaryLossDeductionUsd,
          federalBracketInflationPct: assumptionNumber(year.policy, 'US', 'federalBracketInflationPct', 2.5),
          californiaBracketInflationPct: assumptionNumber(year.policy, 'US', 'californiaBracketInflationPct', 2.5),
          fallbackFederalShortRatePct: assumptionNumber(year.policy, 'US', 'federalShortTermRatePct', 24),
          fallbackStateRatePct: assumptionNumber(year.policy, 'US', 'stateRatePct', 9.3),
        })
  /** Both measured years with these sales, or the first alone when a sale next year cannot settle. */
  const savingOver = (first: SalePick[], second: SalePick[]) =>
    deductionSaving(yearOne, first) +
    (lastSettling < nextStart ? 0 : deductionSaving(yearTwo(carryOut(yearOne, first)), second))

  const allLots = new Map(input.positions.flatMap((p) => p.lots.map((lot) => [lot.id, lot.open_quantity] as [number, number])))

  /** The costs of selling these, and the tax they would lower: measured apart, never added to the tax change. */
  const sellingCosts = (year: Year, candidates: SalePick['candidate'][], addedUsd: (rows: SalePick['candidate'][]) => number) => {
    const costs = candidates.map((c) => sellingCostKrw(c, year.policy))
    const costsKrw = costs.reduce((n, c) => n + c, 0)
    if (!(costsKrw > 0) || !hasRate) return { costsKrw, costsTaxEffectKrw: 0 }
    const net = candidates.map((c, i) => afterSellingCosts(c, costs[i], rate))
    return { costsKrw, costsTaxEffectKrw: (addedUsd(candidates) - addedUsd(net)) * rate }
  }

  const partsOf = (e: SaleSetEstimate): TaxParts => ({
    usFederalKrw: e.federalUsd * rate,
    niitKrw: e.niitUsd * rate,
    stateKrw: e.stateUsd * rate,
    krTaxKrw: e.krTaxKrw,
    krCreditForUsTaxKrw: e.krCreditForUsTaxKrw,
    usCreditForKrTaxKrw: e.usCreditForKrTaxUsd * rate,
    totalKrw: e.totalUsd * rate,
  })
  const estimateFor = (year: Year, picks: SalePick[]) =>
    picks.length
      ? estimateSaleSet({ candidates: picks.map((p) => p.candidate), policy: year.policy, scenario: year.scenario, year: year.year, usdKrwRate: rate })
      : year.base
  const breakdownOf = (year: Year, picks: SalePick[]) => ({ without: partsOf(year.base), with: partsOf(estimateFor(year, picks)) })

  const lotsById = new Map<number, TaxPlanningLot>(input.positions.flatMap((p) => p.lots.map((lot) => [lot.id, lot] as [number, TaxPlanningLot])))

  /**
   * A loss lot that turns long-term inside the window keeps that date only where waiting lowers the
   * year's tax. Otherwise it is sold short-term from the first day open to it, which costs the same or
   * less (see `timed` in select.ts). With no stored rate no tax can be compared, and the date stays.
   */
  const dropIdleWaits = (year: Year, picks: SalePick[]): SalePick[] => {
    if (!hasRate) return picks
    const early = new Map<number, SalePick>()
    picks.forEach((pick, i) => {
      const { candidate } = pick
      if (candidate.holdingBucket !== 'long' || !(usGainUsd(candidate, rate) < -LOSS_EPS)) return
      const from = pick.washClear ?? year.windowStart
      if (!(weekdayFrom(from, 1) < longTermEligibleOn(candidate.acquired_date))) return
      const short = repriceForSaleDate([scaleLot(lotsById.get(pick.lotId)!, pick.quantity)], { saleDate: from, usdKrwRate: rate })[0]
      early.set(i, {
        positionId: pick.positionId,
        lotId: pick.lotId,
        quantity: pick.quantity,
        candidate: short,
        earliest: from,
        ...(pick.washClear ? { washClear: pick.washClear, waitsFor: 'wash_sale' as const } : {}),
      })
    })
    if (!early.size) return picks
    const taxKrw = (rows: SalePick[]) => estimateFor(year, rows).totalUsd * rate
    let best = picks.map((pick, i) => early.get(i) ?? pick)
    let tax = taxKrw(best)
    for (const i of early.keys()) {
      const waited = best.with(i, picks[i])
      const waitedTax = taxKrw(waited)
      if (waitedTax < tax - RANK_TOLERANCE_KRW) [best, tax] = [waited, waitedTax]
    }
    // Lots may only pay off together, which one at a time does not show.
    return taxKrw(picks) < tax - RANK_TOLERANCE_KRW ? picks : best
  }

  const runYear = (year: Year, need: number, remaining: Map<number, number>, forcedHere: Forced, waitUntil?: string, onlyLosses = false): YearRun => {
    const addedUsd = (rows: SalePick['candidate'][]) =>
      estimateSaleSet({ candidates: rows, policy: year.policy, scenario: year.scenario, year: year.year, usdKrwRate: rate }).totalUsd -
      year.baseUsd
    const selection = selectForYear({
      positions: input.positions,
      remaining,
      needKrw: need,
      saleDate: year.saleDate,
      windowStart: year.windowStart,
      waitUntil,
      usdKrwRate: rate,
      recentBuys: input.recentBuys,
      sellFirst,
      excluded,
      // Only compared with itself: in dollars when there is no rate to convert with.
      taxKrw: (rows) => addedUsd(rows) * (hasRate ? rate : 1),
      compact: compactSaleSet,
      onlyLosses,
    })
    const picks = dropIdleWaits(year, selection.picks)
    const candidates = picks.map((p) => p.candidate)
    return {
      plan: {
        year: year.year,
        windowStart: year.windowStart,
        saleDate: year.saleDate,
        picks,
        forced: forcedHere.allowed,
        proceedsKrw: selection.proceedsKrw,
        taxKrw: picks.length ? addedUsd(candidates) * rate : 0,
        netGainKrw: candidates.reduce((n, c) => n + Number(c.gainKrw), 0),
        netGainUsd: hasRate ? candidates.reduce((n, c) => n + usGainUsd(c, rate), 0) : 0,
        ...sellingCosts(year, candidates, addedUsd),
        carry: carryOut(year, picks),
        breakdown: breakdownOf(year, picks),
      },
      unmetKrw: selection.unmetKrw,
      blocked: [...selection.blocked, ...forcedHere.blocked],
    }
  }

  const combine = (kind: PlanKind, runs: YearRun[]): CashRaisePlan => {
    // A later year's rows replace an earlier year's for the same position: they say what is still held.
    const latest = new Map<string, Blocked[]>()
    for (const run of runs) {
      for (const id of new Set(run.blocked.map((b) => b.positionId))) latest.set(id, run.blocked.filter((b) => b.positionId === id))
    }
    const blocked = [...latest.values()].flat()
    const years = runs.map((r) => r.plan)
    const last = runs[runs.length - 1]
    const picksIn = (year: number) => years.find((y) => y.year === year)?.picks ?? []
    return {
      kind,
      years,
      taxKrw: years.reduce((n, y) => n + y.taxKrw, 0),
      netGainKrw: years.reduce((n, y) => n + y.netGainKrw, 0),
      lossCarried: last.plan.carry,
      lossCarriedInto: last.plan.year + 1,
      costsKrw: years.reduce((n, y) => n + y.costsKrw, 0),
      costsTaxEffectKrw: years.reduce((n, y) => n + y.costsTaxEffectKrw, 0),
      deductionSavingKrw: (savingOver(picksIn(firstYear), picksIn(firstYear + 1)) - savingOver([], [])) * rate,
      unmetKrw: last.unmetKrw,
      incomplete: years.some((y) => y.forced.length > 0) || (!hasRate && years.some((y) => y.picks.length > 0)),
      blocked,
      moves: [],
    }
  }

  const tickerOf = new Map(input.positions.map((p) => [p.id, p.ticker]))
  /** What these sales add to each part of the two years' tax, in won, as runYear measures it. */
  const added = (year: Year, picks: SalePick[]) => {
    const { without, with: withSales } = breakdownOf(year, picks)
    return combineParts(withSales, without, -1)
  }
  const pairParts = (one: SalePick[], two: SalePick[]) => combineParts(added(yearOne, one), added(yearTwo(carryOut(yearOne, one)), two), 1)
  /** The pick valued for the other year's sale date instead. */
  type Window = Pick<Year, 'saleDate' | 'windowStart'>
  const movedTo = (pick: SalePick, year: Window): SalePick => {
    const lot = lotsById.get(pick.lotId)!
    const candidate = repriceForSaleDate([scaleLot(lot, pick.quantity)], { saleDate: year.saleDate, usdKrwRate: rate })[0]
    return { positionId: pick.positionId, lotId: pick.lotId, quantity: pick.quantity, candidate, earliest: year.windowStart }
  }
  /** A buy of the ticker in the 30 days up to the sale date would wash a loss on these picks there. */
  const washed = (picks: SalePick[], year: Window) => {
    const from = addDays(year.saleDate, -WASH_WINDOW_DAYS)
    const ticker = tickerOf.get(picks[0].positionId)
    const loss = picks.some((p) => Number(p.candidate.gainKrw) < -LOSS_EPS || (hasRate && usGainUsd(p.candidate, rate) < -LOSS_EPS))
    return loss && input.recentBuys.some((buy) => buy.ticker === ticker && buy.date >= from && buy.date <= year.saleDate)
  }
  /** Every holding's sales of one year moved, one at a time, to the plan's other year. */
  const movesOf = (plan: CashRaisePlan): Move[] => {
    if (!hasRate) return []
    const one = plan.years.find((y) => y.year === firstYear)?.picks ?? []
    const two = plan.years.find((y) => y.year === firstYear + 1)?.picks ?? []
    const parts = pairParts(one, two)
    const saving = savingOver(one, two)
    const moves: Move[] = []
    for (const [from, to, fromYear, toYear] of [[one, two, firstYear, firstYear + 1], [two, one, firstYear + 1, firstYear]] as const) {
      for (const positionId of new Set(from.map((p) => p.positionId))) {
        const mine = from.filter((p) => p.positionId === positionId)
        const target: Window = toYear === firstYear ? yearOne : { saleDate: nextSaleDate, windowStart: nextStart }
        const moved = mine.map((p) => movedTo(p, target))
        if (washed(moved, target)) {
          moves.push({ positionId, fromYear, toYear, blocked: 'wash_sale' })
          continue
        }
        const kept = from.filter((p) => p.positionId !== positionId)
        const [one2, two2] = fromYear === firstYear ? [kept, [...to, ...moved]] : [[...to, ...moved], kept]
        const newOne = dropIdleWaits(yearOne, one2)
        const newTwo = dropIdleWaits(yearTwo(carryOut(yearOne, newOne)), two2)
        const change = combineParts(pairParts(newOne, newTwo), parts, -1)
        moves.push({
          positionId,
          fromYear,
          toYear,
          blocked: null,
          taxKrw: change.totalKrw,
          parts: change,
          deductionSavingKrw: (savingOver(newOne, newTwo) - saving) * rate,
        })
      }
    }
    return moves
  }

  const sellNeed = (forcedHere: HeldBack[]) => Math.max(needKrw - valueOf(forcedHere), 0)

  const afterSales = (picks: SalePick[]) => {
    const left = new Map(allLots)
    for (const p of picks) left.set(p.lotId, (left.get(p.lotId) ?? 0) - p.quantity)
    return left
  }

  const noneForced: Forced = { allowed: [], blocked: [] }
  const forcedOne = forcedOn(yearOne.saleDate)
  const thisYear = combine('this_year', [runYear(yearOne, Math.max(sellNeed(forcedOne.allowed), 0), allLots, forcedOne)])
  if (lastSettling < nextStart) {
    return { countedCashKrw, needKrw, plans: [thisYear], best: 'this_year' }
  }
  // Measured at the end of next year, as the other plans are: with nothing sold then, next year's
  // deduction still uses up part of the loss.
  thisYear.lossCarried = carryOut(yearTwo(thisYear.years[0].carry), [])
  thisYear.lossCarriedInto = firstYear + 2

  // Nothing sold this year: what was realized to date still leaves its loss for next year.
  const forcedNext = forcedOn(nextSaleDate)
  const nextYear = combine('next_year', [
    runYear(yearTwo(carryOut(yearOne, [])), sellNeed(forcedNext.allowed), allLots, forcedNext),
  ])

  const diff = (x: number, y: number) => (Math.abs(x - y) <= RANK_TOLERANCE_KRW ? 0 : x - y)
  const byNeedAndTax = (a: CashRaisePlan, b: CashRaisePlan) => diff(a.unmetKrw, b.unmetKrw) || diff(a.taxKrw, b.taxKrw)
  const compare = (a: CashRaisePlan, b: CashRaisePlan) => byNeedAndTax(a, b) || diff(a.netGainKrw, b.netGainKrw)
  const lowest = (plans: CashRaisePlan[]) => plans.reduce((a, b) => (compare(b, a) < 0 ? b : a))
  const single = lowest([thisYear, nextYear])

  // A holding put first goes in this year where it may be sold then, else next year.
  const splitTwo: Forced = {
    allowed: forcedNext.allowed.filter((h) => !forcedOne.allowed.includes(h)),
    blocked: forcedNext.blocked.filter((b) => forcedOne.blocked.some((x) => x.positionId === b.positionId)),
  }
  const splitOne: Forced = { allowed: forcedOne.allowed, blocked: [] }
  const splitNeed = sellNeed([...splitOne.allowed, ...splitTwo.allowed])
  const splits: CashRaisePlan[] = []
  if (splitNeed > KRW_EPS) {
    for (let pct = SPLIT_STEP_PCT; pct < 100; pct += SPLIT_STEP_PCT) {
      // The second year is still to come, so the first leaves it what turns long-term in time for it.
      const first = runYear(yearOne, (splitNeed * pct) / 100, allLots, splitOne, nextSaleDate)
      const second = runYear(
        yearTwo(first.plan.carry),
        Math.max(splitNeed - first.plan.proceedsKrw, 0),
        afterSales(first.plan.picks),
        splitTwo.allowed.length || splitTwo.blocked.length ? splitTwo : noneForced
      )
      splits.push(combine('split', [first, second]))
    }
  }
  // The split must do strictly better on the amount raised or the tax; on a tie the single year stands.
  const bestSplit = splits.length ? lowest(splits) : null
  const splitWins = bestSplit != null && byNeedAndTax(bestSplit, single) < 0
  const split = splitWins ? bestSplit : { ...single, kind: 'split' as const }

  // Losses this year, the rest next year: offered when this year has a loss to sell at all.
  const lossesFirst = (() => {
    if (!(splitNeed > KRW_EPS)) return null
    const first = runYear(yearOne, splitNeed, allLots, splitOne, nextSaleDate, true)
    if (!first.plan.picks.length) return null
    const second = runYear(
      yearTwo(first.plan.carry),
      Math.max(splitNeed - first.plan.proceedsKrw, 0),
      afterSales(first.plan.picks),
      splitTwo.allowed.length || splitTwo.blocked.length ? splitTwo : noneForced
    )
    return combine('losses_first', [first, second])
  })()
  // Like the split, it must do strictly better than the plan marked so far.
  const leader = splitWins ? bestSplit : single
  const lossesWin = lossesFirst != null && byNeedAndTax(lossesFirst, leader) < 0
  const plans = [thisYear, nextYear, split, ...(lossesFirst ? [lossesFirst] : [])]
  for (const p of plans) p.moves = movesOf(p)
  return { countedCashKrw, needKrw, plans, best: lossesWin ? 'losses_first' : splitWins ? 'split' : single.kind }
}
