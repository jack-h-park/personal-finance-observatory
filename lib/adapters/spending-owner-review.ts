import fs from 'node:fs'
import path from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { spendingPublicationPath } from './spending-view'
import type { SpendingHold } from '../domain/spending-view'

export function ownerReviewKey(hold: SpendingHold) {
  return createHash('sha256').update(JSON.stringify([
    hold.accountId, hold.source, hold.row, hold.date, hold.currency, hold.amountMinor, hold.reason,
  ])).digest('hex')
}

// The gateway serves this app under both names. stock is the legacy one: its page
// loads redirect to finance, but a tab opened before that still posts from it.
const OWNER_ORIGINS = ['https://finance.jackpark.me', 'https://stock.jackpark.me']

export function ownerReviewOrigin(origin: string | null, fetchSite: string | null) {
  return origin !== null && OWNER_ORIGINS.includes(origin) && fetchSite === 'same-origin'
}

export function ownerReviewDirectory() {
  const snapshot = spendingPublicationPath()
  if (!snapshot) return
  const folder = path.join(path.dirname(snapshot), 'owner-review')
  if (fs.existsSync(path.join(folder, '.enabled'))) return folder
}

export const reviewOutcomes = ['personal_expense', 'exclude', 'needs_evidence'] as const
export type ReviewOutcome = typeof reviewOutcomes[number]

export function reviewNote(directory: string, key: string): { note: string; outcome: ReviewOutcome } | undefined {
  try {
    const packet = JSON.parse(fs.readFileSync(path.join(directory, key + '.json'), 'utf8'))
    return typeof packet.note === 'string' && reviewOutcomes.includes(packet.outcome) ? packet : undefined
  } catch {
    return undefined
  }
}

export function saveReviewNote(directory: string, hold: SpendingHold, note: string, outcome: ReviewOutcome) {
  const key = ownerReviewKey(hold)
  const staging = path.join(directory, '.' + randomUUID())
  try {
    fs.writeFileSync(staging, JSON.stringify({ key, hold, note, outcome, reviewedAt: new Date().toISOString() }),
      { flag: 'wx', mode: 0o600 })
    fs.renameSync(staging, path.join(directory, key + '.json'))
  } finally {
    fs.rmSync(staging, { force: true })
  }
}
