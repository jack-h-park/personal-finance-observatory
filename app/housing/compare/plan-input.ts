import { getCashRaiseInput, type CashRaiseInput } from '@/lib/adapters/cash-raise-input'
import { ExclusionListError } from '@/lib/cash-raise/classify'
import { pauseForOthers } from '@/lib/housing/funding'

/** What the planner reads, or why it cannot: an exclusions list that is there and cannot be read. */
export type PlanInput = { input: CashRaiseInput; exclusionsError: null } | { input: null; exclusionsError: string }

/** One read for the whole page, started without waiting for it. Any other failure reaches the section that awaits it. */
export function readPlanInput(today: string, read: typeof getCashRaiseInput = getCashRaiseInput): Promise<PlanInput> {
  const reading = (async (): Promise<PlanInput> => {
    await pauseForOthers()
    try {
      return { input: read({ today, includeIsa: false }), exclusionsError: null }
    } catch (error) {
      if (!(error instanceof ExclusionListError)) throw error
      return { input: null, exclusionsError: error.message }
    }
  })()
  // Both sections may start after it fails; without a handler by then Node reports an unhandled rejection.
  reading.catch(() => {})
  return reading
}
