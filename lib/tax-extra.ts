/**
 * The extra tax a fuller filing costs, as amounts the owner entered from their
 * returns. Nothing here computes a tax, and no estimate reads these figures.
 */
export const EXTRA_TAX_GROUPS = ['pfic', 'isa', 'children'] as const
export type ExtraTaxGroup = (typeof EXTRA_TAX_GROUPS)[number]
/** A `correction` is an error found in review: shown, never added to the total. */
export type TaxExtraGroup = ExtraTaxGroup | 'correction'
export const TAX_EXTRA_STATUSES = ['filed', 'pending', 'estimate'] as const
export type TaxExtraStatus = (typeof TAX_EXTRA_STATUSES)[number]

export type TaxExtraItem = {
  id: string
  year: number
  group: TaxExtraGroup
  label: { en: string; ko: string }
  federalUsd: number
  /** null: not worked out. */
  stateUsd: number | null
  status: TaxExtraStatus
  /** The document the amount comes from. */
  source: string
  /** Tax a later sale may save because this amount raised the basis. An estimate. */
  laterReductionUsd?: number
  /** Overrides the year's share, for tax no employer settles (a child's own return). */
  ownerShare?: number
}

export type TaxExtra = {
  version: 1
  asOf: string
  items: TaxExtraItem[]
  /** Year -> the part of the total the owner pays after an employer settlement, 0 to 1. */
  ownerShare: Record<string, number>
}

const GROUPS: readonly string[] = [...EXTRA_TAX_GROUPS, 'correction']

function record(value: unknown, path: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error(`${path}: expected an object`)
  return value as Record<string, unknown>
}
function text(value: unknown, path: string): string {
  if (typeof value !== 'string' || value.trim() === '') throw new Error(`${path}: expected text`)
  return value
}
function amount(value: unknown, path: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(`${path}: expected a number`)
  return value
}
function fraction(value: unknown, path: string): number {
  const share = amount(value, path)
  if (share < 0 || share > 1) throw new Error(`${path}: expected 0 to 1`)
  return share
}

export function parseTaxExtra(raw: unknown): TaxExtra {
  const root = record(raw, 'file')
  if (root.version !== 1) throw new Error('version: expected 1')
  const asOf = text(root.asOf, 'asOf')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(asOf)) throw new Error('asOf: expected YYYY-MM-DD')
  if (!Array.isArray(root.items)) throw new Error('items: expected a list')
  const ids = new Set<string>()
  const items = root.items.map((entry, index): TaxExtraItem => {
    const at = `items[${index}]`
    const row = record(entry, at)
    const id = text(row.id, `${at}.id`)
    if (ids.has(id)) throw new Error(`${at}.id: duplicate id ${id}`)
    ids.add(id)
    if (!Number.isInteger(row.year)) throw new Error(`${at}.year: expected a year`)
    if (!GROUPS.includes(row.group as string)) throw new Error(`${at}.group: expected one of ${GROUPS.join(', ')}`)
    if (!(TAX_EXTRA_STATUSES as readonly unknown[]).includes(row.status)) {
      throw new Error(`${at}.status: expected one of ${TAX_EXTRA_STATUSES.join(', ')}`)
    }
    const label = record(row.label, `${at}.label`)
    return {
      id,
      year: row.year as number,
      group: row.group as TaxExtraGroup,
      label: { en: text(label.en, `${at}.label.en`), ko: text(label.ko, `${at}.label.ko`) },
      federalUsd: amount(row.federalUsd, `${at}.federalUsd`),
      stateUsd: row.stateUsd === null ? null : amount(row.stateUsd, `${at}.stateUsd`),
      status: row.status as TaxExtraStatus,
      source: text(row.source, `${at}.source`),
      ...(row.laterReductionUsd === undefined
        ? {}
        : { laterReductionUsd: amount(row.laterReductionUsd, `${at}.laterReductionUsd`) }),
      ...(row.ownerShare === undefined ? {} : { ownerShare: fraction(row.ownerShare, `${at}.ownerShare`) }),
    }
  })
  const ownerShare: Record<string, number> = {}
  for (const [year, value] of Object.entries(record(root.ownerShare ?? {}, 'ownerShare'))) {
    ownerShare[year] = fraction(value, `ownerShare.${year}`)
  }
  return { version: 1, asOf, items, ownerShare }
}

const cents = (value: number) => Math.round(value * 100) / 100
export const itemTotal = (row: TaxExtraItem) => cents(row.federalUsd + (row.stateUsd ?? 0))
const sum = (rows: TaxExtraItem[]) => cents(rows.reduce((total, row) => total + itemTotal(row), 0))

export function taxExtraYears(data: TaxExtra): number[] {
  return [...new Set(data.items.map((row) => row.year))].sort((a, b) => a - b)
}

export function summarizeTaxExtra(data: TaxExtra, year: number) {
  const rows = data.items.filter((row) => row.year === year)
  const items = rows.filter((row) => row.group !== 'correction')
  const corrections = rows.filter((row) => row.group === 'correction')
  const totalUsd = sum(items)
  const yearShare = data.ownerShare[String(year)]
  // One row without a share makes the whole figure unknown, never a partial one.
  const owned = items.map((row) => {
    const share = row.ownerShare ?? yearShare
    return share === undefined ? null : itemTotal(row) * share
  })
  const later = items.flatMap((row) => (row.laterReductionUsd === undefined ? [] : [row.laterReductionUsd]))
  return {
    items,
    corrections,
    byGroup: Object.fromEntries(
      EXTRA_TAX_GROUPS.map((group) => [group, sum(items.filter((row) => row.group === group))])
    ) as Record<ExtraTaxGroup, number>,
    totalUsd,
    ownerUsd: owned.includes(null) ? null : cents(owned.reduce<number>((total, value) => total + (value ?? 0), 0)),
    laterReductionUsd: later.length ? cents(later.reduce((a, b) => a + b, 0)) : null,
    correctionUsd: sum(corrections),
    /** A state amount is missing, so a total is a lower figure than the full one. */
    incomplete: items.some((row) => row.stateUsd === null),
  }
}
