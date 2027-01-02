import { readRevision, saveAllocation, undoAllocation, type StoreResult } from '@/lib/adapters/spending-owner-store'
import type { AllocationActor } from '@/lib/domain/spending-allocation'
import { countsAsSpending } from '@/lib/domain/spending-import'
import type { SpendingViewRow } from '@/lib/domain/spending-view'
import { formRevision, parseAllocationForm } from '@/lib/spending/allocation-form'

/**
 * What the two category actions do once the viewer is known. Each returns the address to send the
 * browser to. `rows` are the loaded spending rows: the amount a change is checked against comes
 * from them, never from the form.
 */
type Submission = {
  rows: readonly SpendingViewRow[]
  store: string | undefined
  get: (name: string) => string | null
  actor: AllocationActor
}

const PATH = '/spending/transactions'

function back(row: SpendingViewRow, query: Record<string, string>) {
  const params = new URLSearchParams({ month: row.activityDate.slice(0, 7), transaction: row.id, ...query })
  return `${PATH}?${params.toString()}#spending-allocation`
}

function attempt(write: () => StoreResult): Record<string, string> {
  try {
    const result = write()
    return result.ok ? { saved: '1' } : { error: result.error }
  } catch (error) {
    console.error('[spending-category] write failed:', error)
    return { error: 'write_failed' }
  }
}

function submit({ rows, store, get }: Submission, write: (row: SpendingViewRow, store: string) => Record<string, string>) {
  const row = rows.find((item) => item.id === get('id'))
  if (!row) return `${PATH}?error=not_found`
  // An excluded purchase reads as `other`, and must stay editable so it can be put back.
  if (!countsAsSpending(row.kind) && !row.excluded) return back(row, { error: 'not_spending' })
  if (!store) return back(row, { error: 'not_enabled' })
  return back(row, write(row, store))
}

export function submitAllocation(submission: Submission): string {
  return submit(submission, (row, store) => {
    const amountMinor = row.ledgerAmountMinor ?? row.amountMinor
    const parsed = parseAllocationForm(submission.get, amountMinor, row.currency)
    if ('error' in parsed) {
      // Someone may have saved since the page was read. Answering with the typing mistake alone
      // would redraw the form on the new revision, and the next save would replace theirs unseen.
      const current = attempt(() => {
        const revision = readRevision(store, row.id)
        return revision === formRevision(submission.get('revision')) ? { ok: true, revision } : { ok: false, error: 'stale' }
      })
      if (current.error) return current
      return { error: parsed.error, ...(parsed.differenceMinor === undefined ? {} : { difference: String(parsed.differenceMinor) }) }
    }
    return attempt(() => saveAllocation(store, {
      transactionId: row.id, ledgerAmountMinor: amountMinor, actor: submission.actor,
      parts: parsed.form.parts, expectedRevision: parsed.form.revision,
    }))
  })
}

export function submitAllocationUndo(submission: Submission): string {
  return submit(submission, (row, store) => attempt(() => undoAllocation(store, {
    transactionId: row.id, actor: submission.actor, expectedRevision: formRevision(submission.get('revision')),
  })))
}
