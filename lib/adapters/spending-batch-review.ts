import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'

const keyPattern = /^[a-f0-9]{64}$/

export const batchKinds = ['purchase', 'fee', 'refund', 'tax', 'card_payment', 'own_transfer', 'other'] as const
type BatchKind = typeof batchKinds[number]

type BatchRow = {
  row: number
  day?: string
  amount?: number
  description?: string
  reason: string
  /** Korean workbook rows name the file the row number points into. */
  workbook?: string
  kinds: BatchKind[]
}

type ReviewBatch = {
  key: string
  source: string
  account: string
  /** Older runners wrote only US batches and left this out. */
  currency?: 'USD' | 'KRW'
  awaitingSince: string
  inserted: number
  matched: number
  held: number
  issueCount: number
  conflict: boolean
  rows: BatchRow[]
  ready: { date: string; amount: number; description: string; kind: string }[]
  canApprove: boolean
}

export function readBatchQueue(directory: string) {
  try {
    const { checkedAt, batches, unreadable } = JSON.parse(fs.readFileSync(path.join(directory, 'batch-queue.json'), 'utf8'))
    const age = Date.now() - Date.parse(checkedAt)
    if (!Array.isArray(batches) || !Number.isFinite(age)) return
    return {
      batches: batches as ReviewBatch[],
      // Sources the runner could not turn into a batch; older runners did not write the list.
      unreadable: (Array.isArray(unreadable) ? unreadable : []) as { source: string; reason: string }[],
      checkedAt: checkedAt as string,
      fresh: age >= -300_000 && age <= 5_400_000,
    }
  } catch {
    return
  }
}

export function batchApprovalExists(directory: string, key: string) {
  return keyPattern.test(key) && fs.existsSync(path.join(directory, 'batch-' + key + '.json'))
}

/** A batch with rows to post or to judge that no approval covers yet. */
export function awaitsDecision(directory: string, batch: Pick<ReviewBatch, 'key' | 'inserted' | 'held' | 'conflict'>) {
  return (batch.inserted > 0 || batch.held > 0) && (batch.conflict || !batchApprovalExists(directory, batch.key))
}

export function saveBatchApproval(directory: string, fields: URLSearchParams) {
  const key = fields.get('key')
  const queue = readBatchQueue(directory)
  if (!key || !keyPattern.test(key) || !queue?.fresh) return false
  const batch = queue.batches.find(item => item.key === key)
  if (!batch || batch.issueCount) return false

  const choices: Record<string, BatchKind> = {}
  const supplied = new Set<string>()
  for (const [field, value] of fields) {
    if (field === 'key') continue
    if (!/^row-\d+$/.test(field) || supplied.has(field)) return false
    supplied.add(field)
    if (!value) continue
    const row = batch.rows.find(item => String(item.row) === field.slice(4))
    if (!row?.kinds.includes(value as BatchKind)) return false
    choices[String(row.row)] = value as BatchKind
  }
  if (!Object.keys(choices).length && !batch.canApprove) return false

  const temp = path.join(directory, '.' + randomUUID())
  try {
    fs.writeFileSync(temp, JSON.stringify({ key, choices, reviewedAt: new Date().toISOString() }),
      { flag: 'wx', mode: 0o600 })
    fs.renameSync(temp, path.join(directory, 'batch-' + key + '.json'))
    return true
  } finally {
    fs.rmSync(temp, { force: true })
  }
}
