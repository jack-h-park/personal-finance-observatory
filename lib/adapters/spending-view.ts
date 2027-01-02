import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import Database from 'better-sqlite3'
import { spendingOwnerStorePath, spendingPilotEnabled, spendingPublicationPath } from './spending-gate'
import { readAllocations } from './spending-owner-store'
import { applyAllocations } from '../domain/spending-allocation'
import { strictIsoDate } from '../domain/assets/query-coverage'
import { object } from '../domain/assets/account-inventory/validation'
import { SPENDING_KINDS } from '../domain/spending-import'
import { spendingMerchantKey, type SpendingCoverage, type SpendingHold, type SpendingSnapshot, type SpendingViewRow } from '../domain/spending-view'

export { spendingOwnerStorePath, spendingPilotEnabled, spendingPublicationPath }

const sha = (input: Buffer) => createHash('sha256').update(input).digest('hex')

export function loadSpendingPilot() {
  if (!spendingPilotEnabled()) return { status: 'disabled' } as const
  try {
    const published = spendingPublicationPath()
    if (published) {
      const packet: unknown = JSON.parse(fs.readFileSync(published, 'utf8'))
      if (!object(packet) || packet.version !== 1 || !object(packet.snapshot)
          || !Array.isArray(packet.snapshot.rows) || !Array.isArray(packet.snapshot.coverage)
          || !Array.isArray(packet.snapshot.holds) || typeof packet.snapshot.reviewIncomplete !== 'boolean'
          || !strictIsoDate(packet.asOf)) throw new Error('invalid_spending_publication')
      // Corrections apply when the page reads the publication, never inside it: the runner
      // requires each published row's kind to equal its ledger event's.
      applyKindCorrections(packet.snapshot.rows as SpendingViewRow[], path.join(path.dirname(published), 'kind-corrections.json'))
      const snapshot = packet.snapshot as SpendingSnapshot
      applyOwnerEdits(snapshot)
      return { status: 'available', snapshot,
        accounts: accountLabels(packet.accounts), publicationDate: packet.asOf as string } as const
    }
    const ledger = process.env.SPENDING_PILOT_DB!
    const snapshot = readSpendingSnapshot(ledger, process.env.SPENDING_PILOT_BANKSALAD_OBSERVATIONS)
    applyKindCorrections(snapshot.rows, path.join(path.dirname(path.dirname(ledger)), 'kind-corrections.json'))
    applyOwnerEdits(snapshot)
    const accounts = readAccountLabels(path.join(path.dirname(path.dirname(ledger)), 'account-labels.json'))
    return { status: 'available', snapshot, accounts, publicationDate: undefined } as const
  } catch {
    return { status: 'unavailable' } as const
  }
}

/**
 * The people's category edits, laid over the corrected rows at read time; neither the ledger nor the
 * publication holds them. A store that cannot be read throws, so no page shows totals without the edits.
 */
function applyOwnerEdits(snapshot: SpendingSnapshot) {
  const store = spendingOwnerStorePath()
  if (!store) return
  const { orphaned } = applyAllocations(snapshot.rows, readAllocations(store))
  if (orphaned.length) snapshot.orphanedEdits = orphaned
}

function accountLabels(value: unknown) {
  const accounts = { en: new Map<string, { label: string; note?: string }>(), ko: new Map<string, { label: string; note?: string }>() }
  if (!object(value)) return accounts
  for (const language of ['en', 'ko'] as const) {
    const labels = value[language]
    if (!object(labels)) continue
    for (const [id, entry] of Object.entries(labels)) {
      if (object(entry) && typeof entry.label === 'string' && entry.label.trim()) {
        accounts[language].set(id, { label: entry.label, note: typeof entry.note === 'string' ? entry.note : undefined })
      }
    }
  }
  return accounts
}

function readAccountLabels(file: string) {
  try {
    return accountLabels(JSON.parse(fs.readFileSync(file, 'utf8')))
  } catch {
    return accountLabels(null)
  }
}

export function prepareSpendingPublication(ledger: string, asOf: string, bankSaladObservation?: string) {
  if (!strictIsoDate(asOf)) throw new Error('invalid_spending_publication_date')
  const snapshot = readSpendingSnapshot(ledger, bankSaladObservation)
  if (!snapshot.rows.length || snapshot.reviewIncomplete) throw new Error('spending_publication_evidence_incomplete')
  const labels = readAccountLabels(path.join(path.dirname(path.dirname(ledger)), 'account-labels.json'))
  const accountIds = new Set(snapshot.coverage.map(row => row.accountId))
  const published = (entries: typeof labels.en) => Object.fromEntries([...entries].filter(([id]) => accountIds.has(id)))
  return { version: 1, asOf, snapshot, accounts: { en: published(labels.en), ko: published(labels.ko) } }
}

function readReview(file: string, checksum: string): Record<string, unknown> {
  const bytes = fs.readFileSync(file)
  if (sha(bytes) !== checksum) throw new Error('invalid_review_hash')
  const value: unknown = JSON.parse(bytes.toString('utf8'))
  if (!object(value)) throw new Error('invalid_review')
  return value
}

function emptyHold(accountId: string, source: SpendingHold['source'], row: number, reason: string): SpendingHold {
  return { accountId, source, row, reason, date: null, currency: null, amountMinor: null }
}

function categoryLabel(value: unknown) {
  if (typeof value !== 'string') return undefined
  const label = value.trim()
  return label && label.length <= 100 && !/^(uncategorized|미분류)$/i.test(label) ? label : undefined
}

function applySpendingLabels(rows: SpendingViewRow[], file: string) {
  let hints: unknown
  try {
    hints = JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    return
  }
  if (!object(hints) || hints.version !== 1) return
  const issuer = object(hints.usdIssuer) ? hints.usdIssuer : {}
  const notion = object(hints.usdNotion) ? hints.usdNotion : {}
  const merchantAliases = object(hints.merchantAliases) ? hints.merchantAliases : {}
  for (const row of rows) {
    if (row.kind !== 'purchase') continue
    const key = spendingMerchantKey(row.description)
    row.merchantLabel = categoryLabel(merchantAliases[key])
    if (row.currency !== 'USD') continue
    const direct = categoryLabel(issuer[row.id])
    const reference = categoryLabel(notion[key])
    if (direct || reference) {
      row.category = direct ?? reference
      row.categorySource = direct ? 'issuer' : 'notion'
    }
  }
}

const correctable = new Set<string>(SPENDING_KINDS)

/**
 * Owner corrections to the kind of rows already in the ledger, which is append-only:
 * `kind-corrections.json` beside the published `snapshot.json` (in development, beside `category-hints.json`),
 * `{ version: 1, rows: { <row id>: { kind, note? } } }`. Applied when the page reads the snapshot, so the
 * publication keeps the ledger's kinds. A missing file corrects nothing. Any entry that names no row, an
 * unknown kind, or a kind the amount's sign does not allow makes the spending view unavailable, so a typo
 * never shows half a correction.
 */
export function applyKindCorrections(rows: SpendingViewRow[], file: string) {
  let bytes: string
  try {
    bytes = fs.readFileSync(file, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return 0
    throw error
  }
  const value: unknown = JSON.parse(bytes)
  if (!object(value) || value.version !== 1 || !object(value.rows)) throw new Error('invalid_kind_corrections')
  const byId = new Map(rows.map(row => [row.id, row]))
  let applied = 0
  for (const [id, entry] of Object.entries(value.rows)) {
    const row = byId.get(id)
    if (!row || !object(entry) || typeof entry.kind !== 'string' || !correctable.has(entry.kind) ||
        (entry.note !== undefined && typeof entry.note !== 'string') ||
        Object.keys(entry).some(key => key !== 'kind' && key !== 'note')) throw new Error('invalid_kind_corrections')
    const kind = entry.kind as SpendingViewRow['kind']
    if ((kind === 'purchase' || kind === 'fee') && row.amountMinor > 0 || kind === 'refund' && row.amountMinor < 0) {
      throw new Error('invalid_kind_corrections')
    }
    row.kind = kind
    applied++
  }
  return applied
}

export function readSpendingSnapshot(ledger: string, bankSaladObservation?: string): SpendingSnapshot {
  if (!path.isAbsolute(ledger)) throw new Error('invalid_pilot_path')
  const db = new Database(ledger, { readonly: true, fileMustExist: true })
  try {
    const rows = db.prepare(`
      SELECT id, account_id AS accountId, posted_date AS postedDate,
        CASE WHEN json_extract(payload,'$.kind') = 'purchase'
          THEN coalesce(json_extract(payload,'$.transactionDate'),posted_date)
          ELSE posted_date END AS activityDate,
        currency, amount_minor AS amountMinor, json_extract(payload,'$.kind') AS kind,
        json_extract(payload,'$.description') AS description
      FROM spending_transaction
    `).all() as SpendingViewRow[]
    const coverage = db.prepare(`
      SELECT account_id AS accountId,currency,min(posted_date) AS first,max(posted_date) AS last,count(*) AS count
      FROM spending_transaction GROUP BY account_id,currency ORDER BY currency DESC,account_id
    `).all() as SpendingCoverage[]
    const holds: SpendingHold[] = []
    let reviewIncomplete = false
    const hasTable = (name: string) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name)
    const workspace = path.dirname(path.dirname(ledger))
    const records = path.join(workspace, 'records')
    applySpendingLabels(rows, path.join(workspace, 'category-hints.json'))
    const readArchive = (file: string, checksum: string) => {
      if (!/^[a-f0-9]{64}\.json$/.test(file)) throw new Error('invalid_archive_name')
      return readReview(path.join(records, file), checksum)
    }

    if (hasTable('spending_workbook_review')) {
      const pending = db.prepare(`
        SELECT r.row_number AS row, r.workbook AS source, r.reason, w.record_sha256 AS workbookSha,
          (SELECT min(t.account_id) FROM spending_observation o JOIN spending_transaction t ON t.id=o.transaction_id
            WHERE o.batch_id=w.batch_id HAVING count(DISTINCT t.account_id)=1) AS accountId
        FROM spending_workbook_review r JOIN spending_workbook w ON w.batch_id=r.batch_id
        WHERE r.reason IS NOT NULL AND NOT EXISTS (
          SELECT 1 FROM spending_workbook outer_window WHERE outer_window.scope=w.scope
            AND outer_window.period_start<=w.period_start AND outer_window.period_end>=w.period_end
            AND (outer_window.period_start<w.period_start OR outer_window.period_end>w.period_end)
        )
        ORDER BY r.row_number
      `).all() as { row: number; source: 'issuer' | 'banksalad'; reason: string; workbookSha: string; accountId: string | null }[]
      const bankRows = new Map<number, { date: string; amountMinor: number; category?: string }>()
      let workbookSha: unknown
      if (bankSaladObservation) {
        try {
          if (!path.isAbsolute(bankSaladObservation) || path.basename(bankSaladObservation) !== 'observation.json') {
            throw new Error('invalid_observation_path')
          }
          const manifest: unknown = JSON.parse(fs.readFileSync(path.join(path.dirname(bankSaladObservation), 'manifest.json'), 'utf8'))
          if (!object(manifest) || !object(manifest.files) || typeof manifest.files['observation.json'] !== 'string') {
            throw new Error('invalid_observation_manifest')
          }
          const observed = readReview(bankSaladObservation, manifest.files['observation.json'])
          if (typeof observed.sourceSha256 !== 'string' || observed.sourceSha256 !== manifest.files['source.xlsx'] ||
              !Array.isArray(observed.transactions)) {
            throw new Error('invalid_observation_source')
          }
          workbookSha = observed.sourceSha256
          for (const entry of observed.transactions) {
            if (!object(entry) || typeof entry.sourceRow !== 'number' || typeof entry.date !== 'string' ||
                entry.currency !== 'KRW' || !Number.isSafeInteger(Number(entry.amount))) continue
            const date = strictIsoDate(entry.date.replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3'))
            if (date) bankRows.set(entry.sourceRow, { date, amountMinor: Number(entry.amount),
              category: entry.kind === 'expense' || entry.kind === '지출' ? categoryLabel(entry.category) : undefined })
          }
        } catch {
          reviewIncomplete = true
        }
      }
      if (typeof workbookSha === 'string') {
        const categories = new Map<string, Set<string>>()
        const byId = new Map(rows.map(row => [row.id, row]))
        const links = db.prepare(`
          SELECT r.row_number AS row, r.transaction_id AS id
          FROM spending_workbook_review r JOIN spending_workbook w ON w.batch_id=r.batch_id
          WHERE r.workbook='banksalad' AND r.transaction_id IS NOT NULL AND w.record_sha256=?
        `).all(workbookSha) as { row: number; id: string }[]
        for (const link of links) {
          const entry = bankRows.get(link.row)
          const transaction = byId.get(link.id)
          if (!entry?.category || transaction?.currency !== 'KRW' || transaction.kind !== 'purchase' ||
              entry.date !== transaction.activityDate || entry.amountMinor !== transaction.amountMinor) continue
          const options = categories.get(link.id) ?? new Set<string>()
          options.add(entry.category)
          categories.set(link.id, options)
        }
        for (const [id, options] of categories) {
          if (options.size !== 1) continue
          const row = byId.get(id)!
          row.category = [...options][0]
          row.categorySource = 'banksalad'
        }
      }
      for (const row of pending) {
        if (!row.accountId) {
          reviewIncomplete = true
          continue
        }
        const source = row.source === 'issuer' ? 'samsung' : 'banksalad'
        const data = source === 'banksalad' && workbookSha === row.workbookSha ? bankRows.get(row.row) : undefined
        holds.push({ ...emptyHold(row.accountId, source, row.row, row.reason),
          ...(data ? { date: data.date, amountMinor: data.amountMinor, currency: 'KRW' as const } : {}) })
      }
    }

    const robinhood = db.prepare(`
      SELECT b.record_path AS file,b.record_sha256 AS hash,
        (SELECT min(t.account_id) FROM spending_observation o JOIN spending_transaction t ON t.id=o.transaction_id
          WHERE o.batch_id=b.id AND json_extract(t.payload,'$.kind') IN ('purchase','refund')
          HAVING count(DISTINCT t.account_id)=1) AS accountId
      FROM spending_batch b WHERE b.source='reviewed-simplefin-robinhood-card'
    `).all() as { file: string; hash: string; accountId: string | null }[]
    for (const entry of robinhood) {
      try {
        const receipt = readArchive(entry.file, entry.hash)
        if (!entry.accountId || !Array.isArray(receipt.held)) throw new Error('invalid_held_rows')
        for (const row of receipt.held) {
          if (!object(row) || !Number.isSafeInteger(row.row) || typeof row.row !== 'number' || typeof row.reason !== 'string') {
            throw new Error('invalid_held_row')
          }
          holds.push({
            ...emptyHold(entry.accountId, 'simplefin', row.row, row.reason),
            date: strictIsoDate(row.postedDate), currency: 'USD',
            amountMinor: typeof row.amountMinor === 'number' && Number.isSafeInteger(row.amountMinor) ? row.amountMinor : null,
          })
        }
      } catch {
        reviewIncomplete = true
      }
    }

    if (hasTable('spending_snaptrade')) {
      const batches = db.prepare(`
        SELECT s.batch_id AS id,s.account_id AS accountId,s.held,b.record_path AS file,b.record_sha256 AS hash
        FROM spending_snaptrade s JOIN spending_batch b ON b.id=s.batch_id ORDER BY b.applied_at,b.id
      `).all() as { id: string; accountId: string; held: string; file: string; hash: string }[]
      const resolutions = new Set<string>()
      for (const batch of batches) {
        try {
          const archive = readArchive(batch.file, batch.hash)
          if (typeof archive.supersedesHoldInBatch !== 'string' || !object(archive.heldPair) || !object(archive.review)) continue
          if (db.prepare('SELECT 1 FROM spending_transaction WHERE account_id=? AND source_id=?')
            .get(batch.accountId, archive.review.sourceId)) {
            const prior = archive.supersedesHoldInBatch
            if (batches.some(other => other.id === prior && other.accountId === batch.accountId)) {
              resolutions.add(`${prior}:chase:${archive.heldPair.chaseRow}`)
              resolutions.add(`${prior}:snaptrade:${archive.heldPair.snaptradeRow}`)
            }
          }
        } catch {
          reviewIncomplete = true
        }
      }
      for (const batch of batches) {
        for (const row of JSON.parse(batch.held) as { source: 'chase' | 'snaptrade'; row: number; reason: string }[]) {
          if (!resolutions.has(`${batch.id}:${row.source}:${row.row}`)) {
            holds.push(emptyHold(batch.accountId, row.source, row.row, row.reason))
          }
        }
      }
    }

    return { rows, coverage, holds, reviewIncomplete }
  } finally {
    db.close()
  }
}
