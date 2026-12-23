import { createHash } from 'node:crypto'
import type { CashRaiseInput } from '@/lib/adapters/cash-raise-input'
import { buildCashRaisePlans } from '@/lib/cash-raise/plan'
import { fundingFrom, type Funding } from '@/lib/housing/compare'
import type { TaxPolicy } from '@/lib/tax-policy'

export type FundingArgs = { input: CashRaiseInput; policy: TaxPolicy; targetKrw: number; keepBackKrw: number; neededBy: string }
export type FundingSource = (args: FundingArgs) => Promise<Readonly<Funding>>

/**
 * About 50 ms: long enough for a browser to receive the first part of the page and ask for its styles
 * and scripts. At 5 ms those requests waited behind the first calculation, so the page was sent at
 * once and still seen late. Taken in steps because a single timer also runs while the server is
 * blocked: the rest of the page held it longer than that, and the calculation started before the page
 * was sent. A block uses up one step at most.
 */
const pauseForOthers = async () => {
  for (let step = 0; step < 5; step += 1) await new Promise<void>((resolve) => setTimeout(resolve, 10))
}

export type TakeTurn = <T>(work: () => T) => Promise<T>

/**
 * Runs long blocking work one piece at a time with a pause before each, so other requests get in
 * between. One line for every caller: with a pause each, the timers of two callers would run out during
 * each other's work and the pieces would run back to back.
 */
export function createTurns(pause: () => Promise<void> = pauseForOthers): TakeTurn {
  let last: Promise<unknown> = Promise.resolve()
  return (work) => {
    const mine = last.then(pause).then(work)
    last = mine.catch(() => {})
    return mine
  }
}

/** The app's one line, shared by the planner input and every deposit. */
export const takeTurn = createTurns()

/**
 * How a deposit is raised, computed once per distinct set of inputs. The key is the content of
 * everything the planner reads, so a result can only be reused for the question it answered: callers
 * read the database and settings afresh, and any change in them computes again. The calendar year is
 * part of it because the tax estimate falls back to the clock when the policy names no input year.
 * Kept in memory only, since these are personal figures.
 */
export function createFundingSource({
  plan = buildCashRaisePlans,
  limit = 64,
  turn = takeTurn,
  year = () => new Date().getFullYear(),
}: { plan?: typeof buildCashRaisePlans; limit?: number; turn?: TakeTurn; year?: () => number } = {}): FundingSource {
  const known = new Map<string, Promise<Readonly<Funding>>>()
  return async (args) => {
    const { targetKrw, keepBackKrw } = args
    if (!(targetKrw > 0)) return fundingFrom(null, 0, 0)
    const { input, policy, neededBy } = args
    const key = createHash('sha256').update(JSON.stringify([year(), input, policy, targetKrw, keepBackKrw, neededBy])).digest('hex')
    const seen = known.get(key)
    if (seen) {
      // Re-inserted, so the first key is always the least recently used.
      known.delete(key)
      known.set(key, seen)
      return seen
    }
    const computed = turn(() => {
      const result = plan({
        input, policy, targetKrw, keepBackKrw, neededBy,
        excluded: new Set(), sellFirst: new Set(), excludedCash: new Set(), includedCash: new Set(),
      })
      return Object.freeze(fundingFrom(result, targetKrw, keepBackKrw))
    })
    known.set(key, computed)
    if (known.size > limit) known.delete(known.keys().next().value!)
    computed.catch(() => {
      if (known.get(key) === computed) known.delete(key)
    })
    return computed
  }
}

export const housingFunding = createFundingSource()
