// Reads what the /spending pages read, by the same functions, so the figures agree. Nothing
// here writes.
import path from 'node:path'
import { portfolioToday } from '../adapters/portfolio-db'
import { readSpendingReceived } from '../adapters/spending-automation'
import { readBatchQueue } from '../adapters/spending-batch-review'
import { readSpendingFxRates } from '../adapters/spending-fx'
import { loadSpendingPilot, spendingPublicationPath } from '../adapters/spending-view'
import { withCanonicalCategories } from '../spending-categories'
import { getBudgetSettings } from '../spending/budget-settings'
import type { LedgerData } from './figures'

/** Batches waiting for approval; null when the list is missing, stale or incomplete. */
function waiting() {
  const published = spendingPublicationPath()
  const queue = published ? readBatchQueue(path.join(path.dirname(published), 'owner-review')) : undefined
  return queue?.fresh && !queue.unreadable.length ? queue.batches.length : null
}

export function loadLedger(): LedgerData {
  const pilot = loadSpendingPilot()
  if (pilot.status !== 'available') throw new Error('ledger_unavailable')
  return {
    today: portfolioToday(),
    snapshot: { ...pilot.snapshot, rows: withCanonicalCategories(pilot.snapshot.rows) },
    rates: readSpendingFxRates(),
    budget: getBudgetSettings(),
    received: readSpendingReceived(),
    accountNames: new Map([...pilot.accounts.en].map(([id, account]) => [id, account.label])),
    waiting: waiting(),
  }
}
