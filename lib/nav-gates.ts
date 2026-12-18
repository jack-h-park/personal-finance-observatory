import { cache } from 'react'
import { hasSupplementaryAssets } from '@/lib/adapters/portfolio-db'
import { spendingPilotEnabled } from '@/lib/adapters/spending-view'
import type { NavOptions } from '@/lib/nav'

/**
 * The reader's nav gates, read on the server: whether the database holds
 * supplementary data (deposits, pensions, gold), and whether the local spending
 * pilot is published. The sidebar and every page's tab row read the same
 * gates, so a tab hides exactly when its sidebar twin would.
 *
 * Wrapped in React's `cache`, so one request opens the database once: a tabbed
 * page reads the gates twice (the root layout's sidebar and the page's
 * `PageTabs`), and both get the same answer.
 */
export const navGates = cache(function navGates(): NavOptions {
  // Never let a DB hiccup in this optional check take down every page.
  let supplementary = false
  try {
    supplementary = hasSupplementaryAssets()
  } catch {
    supplementary = false
  }
  return { supplementary, localPilot: spendingPilotEnabled() }
})
