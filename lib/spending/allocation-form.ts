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

/**
 * The parts the form describes, signed like the transaction of `amountMinor`. A row without a
 * category is left out, and a single category without an amount takes the whole transaction.
 */
export function parseAllocationForm(
  get: (name: string) => string | null,
  amountMinor: number,
  currency: Currency,
): { form: AllocationForm } | { error: AllocationError | 'not_a_number'; differenceMinor?: number } {
  const rows = Array.from({ length: MAX_PARTS }, (_, index) => ({
    category: get(`category-${index}`)?.trim() ?? '',
    amount: get(`amount-${index}`)?.trim() ?? '',
    label: get(`label-${index}`)?.trim() ?? '',
  })).filter((row) => row.category)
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
