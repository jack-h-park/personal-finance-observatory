import fs from 'node:fs'
import { config } from '@/config'
import { readUnmanagedAccounts, type UnmanagedAccounts } from '@/lib/domain/assets/unmanaged-accounts'

export type UnmanagedAccountsReview = UnmanagedAccounts & { unreadable: boolean }

/** Reads the private account map. No map is normal; a map that cannot be read is reported. */
export function getUnmanagedAccounts(options: { mapPath?: string; today: string; year?: number }): UnmanagedAccountsReview {
  const mapPath = options.mapPath ?? config.stockAccountMapPath
  try {
    const raw = JSON.parse(fs.readFileSync(mapPath, 'utf8')) as { unmanagedAccounts?: unknown } | null
    return { ...readUnmanagedAccounts(raw?.unmanagedAccounts, options.today, options.year), unreadable: false }
  } catch (error) {
    return { accounts: [], invalid: 0, unreadable: (error as NodeJS.ErrnoException).code !== 'ENOENT' }
  }
}
