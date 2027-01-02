/**
 * What card-benefit detection reads: the published ledger, the credits waiting for review and how
 * far each account's data reaches. Shared by /spending/cards and the reminder job, so both call the
 * same credit used.
 */
import fs from 'node:fs'
import path from 'node:path'
import { automationSummaryPath, readAutomationSummary } from '@/lib/adapters/spending-automation'
import { readBatchQueue } from '@/lib/adapters/spending-batch-review'
import { loadSpendingPilot } from '@/lib/adapters/spending-view'
import type { QueuedCredit } from '@/lib/domain/card-use'
import { receivedByAccount } from '@/lib/domain/spending-automation'
import type { SpendingReceived } from '@/lib/domain/spending-coverage'
import type { SpendingSnapshot } from '@/lib/domain/spending-view'

export type CardInputs = {
  snapshot: SpendingSnapshot | null
  queued: QueuedCredit[]
  received: ReadonlyMap<string, SpendingReceived | null>
  /** The files that could not be read. */
  problems: string[]
  /** The review queue, or a source in it, could not be read: a waiting credit may be missing. */
  queueUnread: boolean
}

function publishedSnapshot(file: string): SpendingSnapshot | null {
  try {
    const packet = JSON.parse(fs.readFileSync(file, 'utf8'))
    const view = packet?.snapshot
    return Array.isArray(view?.rows) && Array.isArray(view.coverage) && Array.isArray(view.holds) ? view : null
  } catch {
    return null
  }
}

/**
 * Held and ready rows of the batches waiting for approval. Korean workbook batches name held rows
 * without their text, so only the rows that carry a description and an amount can be read.
 */
function queuedCredits(batches: NonNullable<ReturnType<typeof readBatchQueue>>['batches']): QueuedCredit[] {
  return batches.flatMap(batch => [
    ...(batch.rows ?? []).map(row => ({ date: row.day, amount: row.amount, description: row.description })),
    ...(batch.ready ?? []).map(row => ({ date: row.date, amount: row.amount, description: row.description })),
  ].flatMap(row => typeof row.amount === 'number' && typeof row.description === 'string'
    ? [{ accountId: batch.account, date: row.date?.slice(0, 10) ?? null, amountMinor: row.amount, description: row.description }]
    : []))
}

/** With `state`, reads the files under that state directory (the job); without it, the app's own paths. */
export function readCardInputs(state?: string): CardInputs {
  const published = state ? path.join(state, 'spending-readonly') : undefined
  const pilot = published ? undefined : loadSpendingPilot()
  const snapshot = published ? publishedSnapshot(path.join(published, 'snapshot.json'))
    : pilot?.status === 'available' ? pilot.snapshot : null
  const summaryFile = published ? path.join(published, 'owner-review', 'automation-summary.json') : automationSummaryPath()
  const queue = summaryFile ? readBatchQueue(path.dirname(summaryFile)) : undefined
  const automation = summaryFile ? readAutomationSummary(summaryFile) : undefined
  const summary = automation?.status === 'available' ? automation : undefined

  // A bank capture waiting for review has arrived, but only counts when its rows are in the queue
  // for this page to read.
  const listed = new Set(queue?.fresh ? queue.batches.map(batch => batch.source) : [])
  for (const item of queue?.unreadable ?? []) listed.delete(item.source)
  const arrived = summary && {
    ...summary.summary,
    sources: summary.summary.sources.map(source =>
      source.kind === 'simplefin' && source.status === 'awaiting_review' && listed.has(source.key)
        ? { ...source, status: 'published' } : source),
  }

  return {
    queueUnread: !queue || queue.unreadable.length > 0,
    snapshot,
    queued: queue ? queuedCredits(queue.batches) : [],
    received: receivedByAccount(arrived ?? null, !!summary?.fresh),
    problems: [
      ...(snapshot ? [] : ['snapshot.json']),
      ...(queue ? [] : ['batch-queue.json']),
      ...(summary ? [] : ['automation-summary.json']),
    ],
  }
}
