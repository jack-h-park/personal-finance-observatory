// Reads what the /spending pages read, by the same functions, so the figures agree. Nothing
// here writes.
import path from 'node:path'
import { portfolioToday } from '../adapters/portfolio-db'
import { readSpendingReceived } from '../adapters/spending-automation'
import { awaitsDecision, readBatchQueue } from '../adapters/spending-batch-review'
import { readSpendingFxRates } from '../adapters/spending-fx'
import { loadSpendingPilot, spendingPublicationPath } from '../adapters/spending-view'
import { withCanonicalCategories } from '../spending-categories'
import { getBudgetSettings } from '../spending/budget-settings'
import type { LedgerData } from './figures'

/** Batches waiting for approval, as the app counts them; null when the list is missing or stale. */
export function batchesWaiting(directory: string): LedgerData['waiting'] {
  const queue = readBatchQueue(directory)
  if (!queue?.fresh) return null
  return { count: queue.batches.filter(batch => awaitsDecision(directory, batch)).length, partial: queue.unreadable.length > 0 }
}

function waiting() {
  const published = spendingPublicationPath()
  return published ? batchesWaiting(path.join(path.dirname(published), 'owner-review')) : null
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
