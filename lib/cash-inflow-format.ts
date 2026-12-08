import type { CashInflowCategory, CashInflowCountry, CashInflowFilter, CashInflowPeriod } from '@/lib/adapters/portfolio-db'

export type CashInflowSummaryKey = 'earned' | 'financial' | 'salary' | 'bonus' | 'expense' | 'dividend' | 'interest' | 'other'

/** The parts the lead card shows under a filter; a single category has none. */
export function cashInflowSummaryKeys(filter: CashInflowFilter): CashInflowSummaryKey[] {
  if (filter === 'All') return ['earned', 'financial', 'other']
  if (filter === 'nonEarned') return ['financial', 'dividend', 'interest', 'other']
  if (filter === 'investment') return ['dividend', 'interest']
  if (filter === 'earned') return ['salary', 'bonus', 'expense']
  return []
}

/** Where the chart splits dividends and interest by account country. Elsewhere the earned parts already fill the bar. */
export function cashInflowSplitsByCountry(filter: CashInflowFilter, country: CashInflowCountry): boolean {
  return country === 'All' && (filter === 'investment' || filter === 'dividend' || filter === 'interest' || filter === 'nonEarned')
}

export type CashInflowSegment = {
  key: string
  category: CashInflowCategory
  /** Set on a split segment; null for a whole category, or its part with no known country. */
  country: 'KR' | 'US' | null
  value: (period: CashInflowPeriod) => number
}

/**
 * The chart's stacked segments. When split, dividends and interest come first,
 * stacked country by country, each segment only if the range has money in it;
 * what has no known country keeps a segment, so the bar still adds up.
 */
export function cashInflowChartSegments(categories: CashInflowCategory[], periods: CashInflowPeriod[], split: boolean): CashInflowSegment[] {
  const whole = (category: CashInflowCategory): CashInflowSegment => ({ key: category, category, country: null, value: (p) => p[category] })
  if (!split) return categories.map(whole)
  const financial = (['dividend', 'interest'] as const).filter((category) => categories.includes(category))
  const parts: CashInflowSegment[] = (['KR', 'US'] as const).flatMap((country) =>
    financial.map((category) => ({ key: `${category}${country}`, category, country, value: (p: CashInflowPeriod) => p[`${category}${country}`] })))
  const unplaced: CashInflowSegment[] = financial.map((category) => ({
    ...whole(category),
    // Sums of floating amounts leave dust; half a cent is not money without a country.
    value: (p) => {
      const left = p[category] - p[`${category}KR`] - p[`${category}US`]
      return Math.abs(left) < 0.005 ? 0 : left
    },
  }))
  const present = [...parts, ...unplaced].filter((segment) => periods.some((p) => segment.value(p) !== 0))
  return [...present, ...categories.filter((category) => category !== 'dividend' && category !== 'interest').map(whole)]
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
