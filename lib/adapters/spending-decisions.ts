import { batchApprovalExists, readBatchQueue } from '@/lib/adapters/spending-batch-review'
import { ownerReviewDirectory } from '@/lib/adapters/spending-owner-review'
import { loadSpendingPilot } from '@/lib/adapters/spending-view'

/**
 * How many spending items wait for a decision on the Action Center: batches
 * with rows to post or to judge, and held observations. Null when spending
 * review is not set up or cannot be read, so no count is shown for it.
 */
export function pendingSpendingDecisions(): number | null {
  const spending = loadSpendingPilot()
  if (spending.status !== 'available') return null
  const directory = ownerReviewDirectory()
  const queue = directory ? readBatchQueue(directory) : null
  const batches = queue && directory
    ? queue.batches.filter((batch) => (batch.inserted > 0 || batch.held > 0) && (batch.conflict || !batchApprovalExists(directory, batch.key))).length
    : 0
  return batches + spending.snapshot.holds.length
}
