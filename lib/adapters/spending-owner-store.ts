import fs from 'node:fs'
import Database from 'better-sqlite3'
import { validateParts, type Allocation, type AllocationActor, type AllocationError, type AllocationPart } from '../domain/spending-allocation'

/**
 * The category edits people make, beside the ledger and never in it. The file
 * cannot be rebuilt from any source, so only `initOwnerStore` creates it: a
 * missing file means editing is off, and one that does not open throws rather
 * than reading as "no edits".
 */
const VERSION = 1

export type StoreResult = { ok: true; revision: number } | { ok: false; error: 'not_enabled' | 'stale' | 'nothing_to_undo' | AllocationError }
export type AllocationChange = { at: string; actor: AllocationActor; before: AllocationPart[] | null; after: AllocationPart[] | null }

export function initOwnerStore(file: string): void {
  fs.closeSync(fs.openSync(file, 'wx', 0o600))
  const db = new Database(file)
  try {
    db.exec(`BEGIN;
      CREATE TABLE allocation (transaction_id TEXT PRIMARY KEY, ledger_amount_minor INTEGER NOT NULL, actor TEXT NOT NULL, parts TEXT NOT NULL);
      CREATE TABLE change_log (id INTEGER PRIMARY KEY AUTOINCREMENT, transaction_id TEXT NOT NULL, at TEXT NOT NULL, actor TEXT NOT NULL, before TEXT, after TEXT);
      PRAGMA user_version = ${VERSION};
      COMMIT;`)
  } finally {
    db.close()
  }
}

function withStore<T>(file: string, readonly: boolean, work: (db: Database.Database) => T): T {
  const db = new Database(file, { readonly, fileMustExist: true })
  try {
    const version = db.pragma('user_version', { simple: true })
    if (version !== VERSION) throw new Error(`Spending edit store version ${version} is not ${VERSION}`)
    return work(db)
  } finally {
    db.close()
  }
}

const parse = (text: string | null): AllocationPart[] | null => (text === null ? null : JSON.parse(text) as AllocationPart[])

export function readAllocations(file: string): Allocation[] {
  if (!fs.existsSync(file)) return []
  return withStore(file, true, (db) => (db.prepare(
    'SELECT transaction_id AS transactionId, ledger_amount_minor AS ledgerAmountMinor, actor, parts FROM allocation ORDER BY transaction_id',
  ).all() as (Omit<Allocation, 'parts'> & { parts: string })[]).map((row) => ({ ...row, parts: parse(row.parts)! })))
}

const revisionOf = (db: Database.Database, transactionId: string) =>
  (db.prepare('SELECT COUNT(*) AS count FROM change_log WHERE transaction_id = ?').get(transactionId) as { count: number }).count

/** How many changes the transaction has had; a write names the one it was made from. */
export function readRevision(file: string, transactionId: string): number {
  return fs.existsSync(file) ? withStore(file, true, (db) => revisionOf(db, transactionId)) : 0
}

/** Oldest first. */
export function readHistory(file: string, transactionId: string): AllocationChange[] {
  if (!fs.existsSync(file)) return []
  return withStore(file, true, (db) => (db.prepare(
    'SELECT at, actor, before, after FROM change_log WHERE transaction_id = ? ORDER BY id',
  ).all(transactionId) as { at: string; actor: AllocationActor; before: string | null; after: string | null }[])
    .map((row) => ({ at: row.at, actor: row.actor, before: parse(row.before), after: parse(row.after) })))
}

/** Replaces or removes one allocation and logs it, under the write lock, if nothing changed since `expectedRevision`. */
function write(
  file: string,
  change: { transactionId: string; actor: AllocationActor; expectedRevision: number },
  now: Date,
  next: (db: Database.Database, before: string | null) => string | null | undefined,
): StoreResult {
  if (!fs.existsSync(file)) return { ok: false, error: 'not_enabled' }
  return withStore(file, false, (db) => db.transaction((): StoreResult => {
    const revision = revisionOf(db, change.transactionId)
    if (revision !== change.expectedRevision) return { ok: false, error: 'stale' }
    const current = db.prepare('SELECT parts FROM allocation WHERE transaction_id = ?').get(change.transactionId) as { parts: string } | undefined
    const before = current?.parts ?? null
    const after = next(db, before)
    if (after === undefined) return { ok: false, error: 'nothing_to_undo' }
    if (after === null) {
      db.prepare('DELETE FROM allocation WHERE transaction_id = ?').run(change.transactionId)
    } else {
      // Parts always add up to the amount they were decided against, so the sum is that amount.
      const ledgerAmountMinor = parse(after)!.reduce((sum, part) => sum + part.amountMinor, 0)
      db.prepare('INSERT OR REPLACE INTO allocation (transaction_id, ledger_amount_minor, actor, parts) VALUES (?, ?, ?, ?)')
        .run(change.transactionId, ledgerAmountMinor, change.actor, after)
    }
    db.prepare('INSERT INTO change_log (transaction_id, at, actor, before, after) VALUES (?, ?, ?, ?, ?)')
      .run(change.transactionId, now.toISOString(), change.actor, before, after)
    return { ok: true, revision: revision + 1 }
  }).immediate())
}

export function saveAllocation(file: string, change: Allocation & { expectedRevision: number }, now = new Date()): StoreResult {
  const invalid = validateParts(change.parts, change.ledgerAmountMinor)
  if (invalid && fs.existsSync(file)) return { ok: false, error: invalid }
  return write(file, change, now, () => JSON.stringify(change.parts))
}

/** Puts back what was there before the last change, as a change of its own: a second undo redoes. */
export function undoAllocation(
  file: string,
  change: { transactionId: string; actor: AllocationActor; expectedRevision: number },
  now = new Date(),
): StoreResult {
  return write(file, change, now, (db) => {
    const last = db.prepare('SELECT before FROM change_log WHERE transaction_id = ? ORDER BY id DESC LIMIT 1')
      .get(change.transactionId) as { before: string | null } | undefined
    return last ? last.before : undefined
  })
}
