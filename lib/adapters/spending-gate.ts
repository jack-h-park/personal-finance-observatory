import fs from 'node:fs'
import path from 'node:path'
import { resolveFinancePaths } from '../../scripts/finance-paths.mjs'

// Kept apart from spending-view so middleware.ts can import the gate without
// pulling the SQLite reader and the spending domain into its bundle.

export function spendingPublicationPath(env = process.env) {
  if (env.NODE_ENV !== 'production') return undefined
  const roots = resolveFinancePaths(env)
  if (roots.mode === 'private') return path.join(roots.stateDir, 'spending-readonly', 'snapshot.json')
}

/** Where the people's category edits live; undefined where there can be no store, so nothing reads one. */
export function spendingOwnerStorePath(env = process.env): string | undefined {
  if (env.SPENDING_OWNER_DB) return env.SPENDING_OWNER_DB
  if (env.NODE_ENV === 'production') {
    const roots = resolveFinancePaths(env)
    return roots.mode === 'private' ? path.join(roots.stateDir, 'spending-owner.sqlite') : undefined
  }
  if (env.NODE_ENV === 'development' && env.SPENDING_PILOT_DB) {
    return path.join(path.dirname(env.SPENDING_PILOT_DB), 'spending-owner.sqlite')
  }
}

export function spendingPilotEnabled(env = process.env) {
  if (env.NODE_ENV === 'development') return !!env.SPENDING_PILOT_DB
  const published = spendingPublicationPath(env)
  return !!published && fs.existsSync(published)
}
