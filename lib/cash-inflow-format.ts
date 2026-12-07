import type { CashInflowFilter } from '@/lib/adapters/portfolio-db'

export type CashInflowSummaryKey = 'earned' | 'financial' | 'salary' | 'bonus' | 'expense' | 'dividend' | 'interest' | 'other'

/** The parts the lead card shows under a filter; a single category has none. */
export function cashInflowSummaryKeys(filter: CashInflowFilter): CashInflowSummaryKey[] {
  if (filter === 'All') return ['earned', 'financial', 'other']
  if (filter === 'nonEarned') return ['financial', 'dividend', 'interest', 'other']
  if (filter === 'investment') return ['dividend', 'interest']
  if (filter === 'earned') return ['salary', 'bonus', 'expense']
  return []
}

/** A share or a change held as a fraction (0.25); `fmtPct` takes a percent number (25). Null stays null. */
export function fractionPct(share: number | null | undefined): number | null {
  return share == null ? null : share * 100
}

/**
 * A bankInflowRules entry to paste into the laptop's manual-mappings.json for one
 * group of unclassified credits. It matches the group's institution and
 * description (its account when the description is blank), which is what the
 * ingest's validation requires, and names `other` for the reader to change.
 */
export function ruleSnippet(group: { institution: string; account: string; description: string }): string {
  const description = group.description.trim()
  const match = description
    ? { institution: group.institution, descriptionIncludes: description }
    : { institution: group.institution, accountIncludes: group.account }
  const text = description || group.account
  // A short hash of the whole text keeps two long descriptions with a shared start apart.
  let hash = 0
  for (const ch of text) hash = (hash * 31 + ch.codePointAt(0)!) >>> 0
  const slug = text.replace(/\s+/g, '-').slice(0, 32).replace(/-+$/, '')
  return JSON.stringify({ id: `other-${group.institution}-${slug}-${hash.toString(36).slice(0, 5)}`, match, category: 'other', note: '' })
}

/**
 * A dividend whose source prints no security: neither a name nor a code. Newer
 * Toss statements leave that cell empty. Interest is left
 * out because deposit interest has no security to name.
 */
export const isSecurityNotNamed = (row: { source: string; category: string; label: string; ticker: string | null }) =>
  row.source === 'dividend' && row.category === 'dividend' && !row.label && !row.ticker
