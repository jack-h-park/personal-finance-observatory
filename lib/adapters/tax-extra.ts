import { readFileSync } from 'node:fs'
import { config } from '@/config'
import { parseTaxExtra, type TaxExtra } from '@/lib/tax-extra'

export type TaxExtraRead = { state: 'ok'; data: TaxExtra } | { state: 'missing' } | { state: 'error'; message: string }

/** Read-only. A missing file and a bad one stay distinct, so neither reads as zero tax. */
export function readTaxExtra(file: string = config.taxExtraPath): TaxExtraRead {
  let raw: string
  try {
    raw = readFileSync(file, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { state: 'missing' }
    return { state: 'error', message: (error as NodeJS.ErrnoException).code ?? 'unreadable' }
  }
  try {
    return { state: 'ok', data: parseTaxExtra(JSON.parse(raw)) }
  } catch (error) {
    // A JSON syntax message can quote the file, which is private.
    return { state: 'error', message: error instanceof SyntaxError ? 'not valid JSON' : (error as Error).message }
  }
}
