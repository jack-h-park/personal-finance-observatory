import { isSpendingCategoryKey, type SpendingAnyCategoryKey } from '@/lib/spending-categories'
import { countsAsSpending } from './spending-import'
import type { SpendingViewRow } from './spending-view'

/** `excluded` is not household spending: a reimbursed expense, a top-up recorded as a purchase. */
export type AllocationCategory = SpendingAnyCategoryKey | 'excluded'
export type AllocationPart = { category: AllocationCategory; amountMinor: number; label?: string }
export type AllocationActor = 'owner' | 'spouse' | 'rule' | 'ai'
/** `ledgerAmountMinor` is the amount the parts were decided against, signed as the ledger has it. */
export type Allocation = { transactionId: string; ledgerAmountMinor: number; actor: AllocationActor; parts: AllocationPart[] }
export type AllocationError = 'empty' | 'too_many' | 'unknown_category' | 'zero_part' | 'sign' | 'sum' | 'label'
export const MAX_PARTS = 12
export const MAX_LABEL_LENGTH = 120

/** Why these parts cannot stand for a transaction of `amountMinor`, or null when they can. */
export function validateParts(parts: readonly AllocationPart[], amountMinor: number): AllocationError | null {
  if (!parts.length) return 'empty'
  if (parts.length > MAX_PARTS) return 'too_many'
  let sum = 0
  for (const part of parts) {
    if (part.category !== 'excluded' && !isSpendingCategoryKey(part.category)) return 'unknown_category'
    if (!Number.isSafeInteger(part.amountMinor) || part.amountMinor === 0) return 'zero_part'
    if (Math.sign(part.amountMinor) !== Math.sign(amountMinor)) return 'sign'
    if (part.label !== undefined && part.label.length > MAX_LABEL_LENGTH) return 'label'
    sum += part.amountMinor
  }
  return sum === amountMinor ? null : 'sum'
}

/** `total` divided by the weights, in integers that add up to it; a leftover unit goes to the largest remainder. */
export function splitProportionally(total: number, weights: readonly number[]): number[] {
  const sizes = weights.map((weight) => BigInt(Math.abs(weight)))
  const whole = sizes.reduce((sum, size) => sum + size, BigInt(0))
  const magnitude = BigInt(Math.abs(total))
  const shares = sizes.map((size, index) => ({ index, base: (magnitude * size) / whole, rest: (magnitude * size) % whole }))
  let left = magnitude - shares.reduce((sum, share) => sum + share.base, BigInt(0))
  for (const share of [...shares].sort((a, b) => (a.rest === b.rest ? a.index - b.index : a.rest < b.rest ? 1 : -1))) {
    if (left === BigInt(0)) break
    share.base += BigInt(1)
    left -= BigInt(1)
  }
  return shares.map((share) => Math.sign(total) * Number(share.base))
}

/**
 * Writes the edits onto the rows it is given. An edit whose purchase is gone,
 * has another amount or no longer counts as spending changes nothing and is
 * returned in `orphaned`, for someone to look at.
 */
export function applyAllocations(rows: SpendingViewRow[], allocations: readonly Allocation[]): { orphaned: string[] } {
  const byId = new Map(rows.map((row) => [row.id, row]))
  const orphaned: string[] = []
  for (const allocation of allocations) {
    const row = byId.get(allocation.transactionId)
    if (!row || row.amountMinor !== allocation.ledgerAmountMinor || !countsAsSpending(row.kind)) {
      orphaned.push(allocation.transactionId)
      continue
    }
    const kept = allocation.parts.filter((part) => part.category !== 'excluded')
    if (!kept.length) {
      row.excludedKind = row.kind
      row.kind = 'other'
      row.excluded = true
      continue
    }
    if (kept.length < allocation.parts.length) {
      row.ledgerAmountMinor = row.amountMinor
      row.amountMinor = kept.reduce((sum, part) => sum + part.amountMinor, 0)
    }
    row.categorySource = allocation.actor
    if (kept.length === 1) {
      row.category = kept[0].category
    } else {
      delete row.category
      row.parts = kept
    }
  }
  return { orphaned }
}

/** The categories a row's amount belongs to: its parts, or the one category it has. */
export function rowCategoryParts(row: SpendingViewRow): { category: string | undefined; amountMinor: number }[] {
  return row.parts
    ? row.parts.map(({ category, amountMinor }) => ({ category, amountMinor }))
    : [{ category: row.category, amountMinor: row.amountMinor }]
}
