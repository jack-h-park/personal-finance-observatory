/**
 * The pension accounts whose money-in records the owner has confirmed as
 * complete: only for those can a total gain be worked out. Owned by the host
 * that serves the app, like the net worth settings it sits beside.
 */
import fs from 'node:fs'
import path from 'node:path'
import { config } from '@/config'

const defaultPath = () => path.join(path.dirname(config.stockNetWorthSettingsPath), 'pension-confirmations.json')

/** An absent or unreadable file confirms nothing. */
export function getPensionConfirmations(filePath = defaultPath()): Set<string> {
  try {
    const raw = JSON.parse(fs.readFileSync(filePath, 'utf8'))
    return new Set(Array.isArray(raw?.accounts) ? raw.accounts.filter((a: unknown): a is string => typeof a === 'string') : [])
  } catch {
    return new Set()
  }
}

export function savePensionConfirmations(accounts: string[], filePath = defaultPath()): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  const temporaryPath = `${filePath}.${process.pid}.tmp`
  fs.writeFileSync(temporaryPath, `${JSON.stringify({ accounts: [...new Set(accounts)].sort() }, null, 2)}\n`)
  fs.renameSync(temporaryPath, filePath)
}
