import type { CashRaiseInput, HeldBack } from '@/lib/adapters/cash-raise-input'
import { selectForYear, type Blocked, type SalePick } from '@/lib/cash-raise/select'
import { withDerivedYtd, type YtdRealized } from '@/lib/rebalance/ytd-realized'
import { KRW_EPS } from '@/lib/rebalance/sell-selection'
import { compactSaleSet, estimateSaleSet, usGainUsd } from '@/lib/tax-planning'
import { annualProfileForYear, assumptionNumber, scenarioFromTaxYearProfile, type FilingScenario, type TaxPolicy } from '@/lib/tax-policy'
import { netUsCapitalGains, type CapitalGainNetting } from '@/lib/us-tax-engine'

export type PlanKind = 'this_year' | 'next_year' | 'split'
/** A US capital loss left unused at the end of a year, by character, in dollars. */
export type Carry = { shortUsd: number; longUsd: number }
/**
 * One tax year of a plan. `proceedsKrw` is what the picks raise; a forced holding's value is not in it.
 * `taxKrw` is the tax with the picks less the tax without them, and may be zero or negative.
 * `carry` is the loss this year leaves for the next one.
 */
export type YearPlan = {
  year: number
  saleDate: string
  picks: SalePick[]
  forced: HeldBack[]
  proceedsKrw: number
  taxKrw: number
  netGainKrw: number
  netGainUsd: number
  carry: Carry
}
/**
 * `lossCarried` is the loss left unused after the plan's last year: for `this_year` the loss carried
 * into next year. `incomplete` means a tax in `taxKrw` could not be measured: a forced holding the
 * planner has no rules for, or no stored exchange rate.
 */
export type CashRaisePlan = {
  kind: PlanKind
  years: YearPlan[]
  taxKrw: number
  netGainKrw: number
  lossCarried: Carry
  unmetKrw: number
  incomplete: boolean
  blocked: Blocked[]
}
export type CashRaiseResult = { countedCashKrw: number; needKrw: number; plans: CashRaisePlan[]; best: PlanKind }

/** Held-back reasons that are not about the kind of instrument: such a holding is never sold. */
const NOT_FORCEABLE = new Set<HeldBack['reason']>(['managed', 'unpriced', 'lot_mismatch'])
/** Next year's sales are assumed on this day of January, or the needed-by date if earlier. */
const NEXT_YEAR_SALE_DAY = '01-15'
const SPLIT_STEP_PCT = 5
/** Plans within one won on a measure tie on it. */
const RANK_TOLERANCE_KRW = 1
const NO_CARRY: Carry = { shortUsd: 0, longUsd: 0 }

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

type Year = { year: number; saleDate: string; policy: TaxPolicy; scenario: FilingScenario; baseUsd: number }
type YearRun = { plan: YearPlan; unmetKrw: number; blocked: Blocked[] }

export function buildCashRaisePlans(args: {
  input: CashRaiseInput
  policy: TaxPolicy
  targetKrw: number
  keepBackKrw: number
  neededBy: string
  excluded: Set<string>
  sellFirst: Set<string>
  excludedCash: Set<string>
}): CashRaiseResult {
  const { input, excluded, sellFirst } = args
  const rate = input.usdKrwRate
  const hasRate = rate > 0

  const countedCashKrw = input.cash
    .filter((account) => !account.excludedByPolicy && !args.excludedCash.has(account.id))
    .reduce((n, account) => n + account.krw, 0)
  const needKrw = Math.max(args.targetKrw - Math.max(countedCashKrw - args.keepBackKrw, 0), 0)

  // A forced holding counts at its value, and its tax is not computed.
  const forced = needKrw > KRW_EPS
    ? input.heldBack.filter((h) => sellFirst.has(h.id) && !excluded.has(h.id) && !NOT_FORCEABLE.has(h.reason))
    : []
  const sellNeedKrw = Math.max(needKrw - forced.reduce((n, h) => n + (h.valueKrw ?? 0), 0), 0)

  const firstYear = Number(input.asOf.slice(0, 4))
  const makeYear = (year: number, saleDate: string, policy: TaxPolicy): Year => {
    const scenario = scenarioFromTaxYearProfile(annualProfileForYear(policy, year))
    const baseUsd = estimateSaleSet({ candidates: [], policy, scenario, year, usdKrwRate: rate }).totalUsd
    return { year, saleDate, policy, scenario, baseUsd }
  }

  // This year: realized gains to date, and the policy's carryovers only if they are this year's.
  const policyOne = withDerivedYtd(args.policy, input.ytd)
  if (assumptionNumber(args.policy, 'US', 'taxInputYear', Number.NaN) !== firstYear) {
    setUs(policyOne, { shortTermCapitalLossCarryoverUsd: 0, longTermCapitalLossCarryoverUsd: 0, foreignTaxCreditCarryoverUsd: 0 })
  }
  const yearOne = makeYear(firstYear, input.asOf, policyOne)

  // Next year: nothing realized yet, and this year's unused loss carried in by character.
  const nextSaleDate = [`${firstYear + 1}-${NEXT_YEAR_SALE_DAY}`, args.neededBy.slice(0, 10)].sort()[0]
  const yearTwo = (carry: Carry) =>
    makeYear(
      firstYear + 1,
      nextSaleDate,
      setUs(withDerivedYtd(args.policy, emptyYtd(firstYear + 1)), {
        shortTermCapitalLossCarryoverUsd: carry.shortUsd,
        longTermCapitalLossCarryoverUsd: carry.longUsd,
        foreignTaxCreditCarryoverUsd: 0,
      })
    )

  /** The policy's US netting for these sales in this year, as summarizeTaxCandidates nets them. */
  const carryOut = (year: Year, picks: SalePick[]): Carry => {
    if (year.scenario === 'KR_ONLY') return NO_CARRY
    const own = assumptionNumber(year.policy, 'US', 'taxInputYear', Number.NaN) === year.year
    const ownValue = (key: string) => (own ? assumptionNumber(year.policy, 'US', key, 0) : 0)
    // With no stored rate no dollar gain can be had from a won one (the plan is marked incomplete).
    const gain = (bucket: 'short' | 'long') =>
      hasRate
        ? picks.filter((p) => p.candidate.holdingBucket === bucket).reduce((n, p) => n + usGainUsd(p.candidate, rate), 0)
        : 0
    return carryoverByCharacter(
      netUsCapitalGains({
        shortGainUsd: gain('short'),
        longGainUsd: gain('long'),
        ytdShortGainUsd: ownValue('ytdRealizedShortGainLossUsd'),
        ytdLongGainUsd: ownValue('ytdRealizedLongGainLossUsd'),
        shortLossCarryoverUsd: ownValue('shortTermCapitalLossCarryoverUsd'),
        longLossCarryoverUsd: ownValue('longTermCapitalLossCarryoverUsd'),
        ordinaryLossDeductionLimitUsd: assumptionNumber(year.policy, 'US', 'lossDeductionLimitUsd', 3_000),
      })
    )
  }

  const allLots = new Map(input.positions.flatMap((p) => p.lots.map((lot) => [lot.id, lot.open_quantity] as [number, number])))

  const runYear = (year: Year, need: number, remaining: Map<number, number>, forcedHere: HeldBack[]): YearRun => {
    const addedUsd = (rows: SalePick['candidate'][]) =>
      estimateSaleSet({ candidates: rows, policy: year.policy, scenario: year.scenario, year: year.year, usdKrwRate: rate }).totalUsd -
      year.baseUsd
    const selection = selectForYear({
      positions: input.positions,
      remaining,
      needKrw: need,
      saleDate: year.saleDate,
      usdKrwRate: rate,
      recentBuys: input.recentBuys,
      sellFirst,
      excluded,
      // Only compared with itself: in dollars when there is no rate to convert with.
      taxKrw: (rows) => addedUsd(rows) * (hasRate ? rate : 1),
      compact: compactSaleSet,
    })
    const { picks } = selection
    const candidates = picks.map((p) => p.candidate)
    return {
      plan: {
        year: year.year,
        saleDate: year.saleDate,
        picks,
        forced: forcedHere,
        proceedsKrw: selection.proceedsKrw,
        taxKrw: picks.length ? addedUsd(candidates) * rate : 0,
        netGainKrw: candidates.reduce((n, c) => n + Number(c.gainKrw), 0),
        netGainUsd: hasRate ? candidates.reduce((n, c) => n + usGainUsd(c, rate), 0) : 0,
        carry: carryOut(year, picks),
      },
      unmetKrw: selection.unmetKrw,
      blocked: selection.blocked,
    }
  }

  const combine = (kind: PlanKind, runs: YearRun[]): CashRaisePlan => {
    const blocked: Blocked[] = []
    for (const b of runs.flatMap((r) => r.blocked)) {
      const seen = blocked.find((x) => x.positionId === b.positionId && x.reason === b.reason)
      if (!seen) blocked.push({ ...b })
      else if (b.date < seen.date) seen.date = b.date
    }
    const years = runs.map((r) => r.plan)
    const last = runs[runs.length - 1]
    return {
      kind,
      years,
      taxKrw: years.reduce((n, y) => n + y.taxKrw, 0),
      netGainKrw: years.reduce((n, y) => n + y.netGainKrw, 0),
      lossCarried: last.plan.carry,
      unmetKrw: last.unmetKrw,
      incomplete: forced.length > 0 || (!hasRate && years.some((y) => y.picks.length > 0)),
      blocked,
    }
  }

  const afterSales = (picks: SalePick[]) => {
    const left = new Map(allLots)
    for (const p of picks) left.set(p.lotId, (left.get(p.lotId) ?? 0) - p.quantity)
    return left
  }

  const thisYear = combine('this_year', [runYear(yearOne, sellNeedKrw, allLots, forced)])
  if (args.neededBy.slice(0, 4) <= input.asOf.slice(0, 4)) {
    return { countedCashKrw, needKrw, plans: [thisYear], best: 'this_year' }
  }

  // Nothing sold this year: what was realized to date still leaves its loss for next year.
  const nextYear = combine('next_year', [runYear(yearTwo(carryOut(yearOne, [])), sellNeedKrw, allLots, forced)])

  const compare = (a: CashRaisePlan, b: CashRaisePlan) => {
    const diff = (x: number, y: number) => (Math.abs(x - y) <= RANK_TOLERANCE_KRW ? 0 : x - y)
    return diff(a.unmetKrw, b.unmetKrw) || diff(a.taxKrw, b.taxKrw) || diff(a.netGainKrw, b.netGainKrw)
  }
  const lowest = (plans: CashRaisePlan[]) => plans.reduce((a, b) => (compare(b, a) < 0 ? b : a))

  // The single years come first, so the split is one of them whenever it ties.
  const splits: CashRaisePlan[] = [{ ...thisYear, kind: 'split' }, { ...nextYear, kind: 'split' }]
  if (sellNeedKrw > KRW_EPS) {
    for (let pct = SPLIT_STEP_PCT; pct < 100; pct += SPLIT_STEP_PCT) {
      const first = runYear(yearOne, (sellNeedKrw * pct) / 100, allLots, forced)
      const second = runYear(
        yearTwo(first.plan.carry),
        Math.max(sellNeedKrw - first.plan.proceedsKrw, 0),
        afterSales(first.plan.picks),
        []
      )
      splits.push(combine('split', [first, second]))
    }
  }
  const split = lowest(splits)
  const plans = [thisYear, nextYear, split]
  return { countedCashKrw, needKrw, plans, best: lowest(plans).kind }
}
