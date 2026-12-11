import fs from 'node:fs'
import path from 'node:path'
import { config } from '@/config'
import { readCrossBorderRecord, type CrossBorderRecord } from '@/lib/realized-cross-border'

export const CROSS_BORDER_FILE = 'realized-cross-border-tax.json'

export type CrossBorderRead =
  | { kind: 'ok'; record: CrossBorderRecord }
  | { kind: 'missing'; path: string }
  | { kind: 'invalid'; path: string; reason: string }

/** The reviewed per-country figures live with private Observatory state, outside the checkout. */
export function readCrossBorderTax(filePath = path.join(config.finance.stateDir, CROSS_BORDER_FILE)): CrossBorderRead {
  try {
    const stat = fs.lstatSync(filePath)
    if (!stat.isFile() || stat.size > 65536) return { kind: 'invalid', path: filePath, reason: 'not a regular file under 64 KiB' }
    return { kind: 'ok', record: readCrossBorderRecord(JSON.parse(fs.readFileSync(filePath, 'utf8'))) }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { kind: 'missing', path: filePath }
    return { kind: 'invalid', path: filePath, reason: (error as Error).message }
  }
}
