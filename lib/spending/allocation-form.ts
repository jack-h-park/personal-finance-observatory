import type { Currency } from '@/lib/domain/spending-import'
import {
  MAX_PARTS, validateParts, type AllocationCategory, type AllocationError, type AllocationPart,
} from '@/lib/domain/spending-allocation'

/** The category form on /spending/transactions: `id`, `revision`, and `category-N`, `amount-N`, `label-N`. */
export type AllocationForm = { transactionId: string; revision: number; parts: AllocationPart[] }

/** The change count the page was showing; anything else matches no revision, so the write is refused. */
export const formRevision = (value: string | null) => (value !== null && /^\d{1,9}$/.test(value) ? Number(value) : -1)

/** An amount as typed, without a sign: dollars with optional cents, or whole won; commas allowed. */
function readMagnitude(raw: string, currency: Currency): number | null {
  const text = raw.replace(/^[$₩]\s*/, '')
  const shape = currency === 'USD' ? /^(\d{1,3}(,\d{3})+|\d+)(\.\d{1,2})?$/ : /^(\d{1,3}(,\d{3})+|\d+)$/
  if (!shape.test(text)) return null
  return Math.round(Number(text.replace(/,/g, '')) * (currency === 'USD' ? 100 : 1))
}

/** One line as typed, before it is checked. */
export type DraftLine = { category: string; amount: string; label: string }

/** The cookie that holds what was typed across a refused save; amounts and notes stay out of the address. */
export const DRAFT_COOKIE = 'spending_draft'

/** The form's lines, as typed, up to the last one holding anything. */
function readLines(get: (name: string) => string | null): DraftLine[] {
  const lines = Array.from({ length: MAX_PARTS }, (_, index) => ({
    category: get(`category-${index}`)?.trim() ?? '',
    amount: get(`amount-${index}`)?.trim() ?? '',
    label: get(`label-${index}`)?.trim() ?? '',
  }))
  const filled = (line: DraftLine) => !!(line.category || line.amount || line.label)
  return lines.filter((line, index) => lines.slice(index).some(filled))
}

/** The lines of a refused save, and the revision of the page they were typed on. */
export type Draft = { revision: number; lines: DraftLine[] }

/** A draft larger than a browser keeps in a cookie is simply dropped by it, and the lines show what is stored. */
export function encodeDraft(id: string, revision: number, get: (name: string) => string | null): string {
  return JSON.stringify({ id, revision, lines: readLines(get) })
}

/** The draft for this purchase, or undefined: the cookie is the browser's, so its shape is checked. */
export function decodeDraft(raw: string | undefined, id: string): Draft | undefined {
  try {
    const value = JSON.parse(raw ?? '') as { id?: unknown; revision?: unknown; lines?: unknown }
    if (value.id !== id || !Number.isInteger(value.revision)) return undefined
    if (!Array.isArray(value.lines) || value.lines.length > MAX_PARTS) return undefined
    const valid = value.lines.every((line: Partial<DraftLine> | null) =>
      !!line && typeof line.category === 'string' && typeof line.amount === 'string' && typeof line.label === 'string')
    return valid ? { revision: value.revision as number, lines: value.lines as DraftLine[] } : undefined
  } catch {
    return undefined
  }
}

/**
 * The parts the form describes, signed like the transaction of `amountMinor`. A row without a
 * category is left out, and a single category without an amount takes the whole transaction.
 */
export function parseAllocationForm(
  get: (name: string) => string | null,
  amountMinor: number,
  currency: Currency,
): { form: AllocationForm } | { error: AllocationError | 'not_a_number'; differenceMinor?: number } {
  const rows = readLines(get).filter((row) => row.category)
  const parts: AllocationPart[] = []
  for (const row of rows) {
    let signed = 0
    if (row.amount) {
      const magnitude = readMagnitude(row.amount, currency)
      if (magnitude === null) return { error: 'not_a_number' }
      signed = Math.sign(amountMinor) * magnitude
    } else if (rows.length === 1) {
      signed = amountMinor
    }
    parts.push({ category: row.category as AllocationCategory, amountMinor: signed, ...(row.label ? { label: row.label } : {}) })
  }
  const error = validateParts(parts, amountMinor)
  if (error === 'sum') return { error, differenceMinor: amountMinor - parts.reduce((sum, part) => sum + part.amountMinor, 0) }
  if (error) return { error }
  return { form: { transactionId: get('id') ?? '', revision: formRevision(get('revision')), parts } }
}
