import { readKrInstrumentTypes, readKrSoldTypes, readListedFundTickers } from '@/lib/cash-raise/classify'
import type { ClassifyRefs } from '@/lib/tax-years/classify'

/** Yahoo's type for every Korea code the price snapshot knows, held or sold. */
export function readKrTypes(filePath?: string): Map<string, string> {
  const held = readKrInstrumentTypes(filePath)
  return new Map([...readKrSoldTypes(filePath), ...held])
}

/**
 * The files that tell a Korea-listed share from a fund. One that cannot be read leaves its codes
 * unclassified; `problem` names it so the page says so instead of showing a quieter total.
 */
export function readClassifyRefs(): { refs: ClassifyRefs; problem: string | null } {
  const problems: string[] = []
  const read = <T,>(load: () => T, empty: T): T => {
    try {
      return load()
    } catch (error) {
      problems.push((error as Error).message)
      return empty
    }
  }
  const refs = {
    krTypes: read(() => readKrTypes(), new Map<string, string>()),
    listedFunds: read(() => readListedFundTickers(), new Set<string>()),
  }
  return { refs, problem: problems.length ? problems.join('; ') : null }
}
