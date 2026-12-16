import type { ReactNode } from 'react'
import { ShareBar } from '@/components/bars'
import { HelpPopover } from '@/components/HelpPopover'
import { Note, Table, Tbody, Td, Th, Thead, Tr } from '@/components/ui'
import type { AllocationShare } from '@/lib/asset-allocation'
import { fmtPct } from '@/lib/format'

/**
 * One way of splitting the net worth: a single bar with a segment per share,
 * then the same shares as rows with their value and percent. The bar carries no
 * text of its own, so the rows are the accessible reading of it.
 */
export function AllocationShares<K extends string>({
  title,
  shares,
  labels,
  colors,
  money,
  columns,
  note,
  details,
  detailLabel,
  extra,
}: {
  title: string
  shares: AllocationShare<K>[]
  labels: Record<K, string>
  colors: Record<K, string>
  money: (krw: number) => string
  columns: { name: string; value: string; pct: string }
  note?: string
  /** Shown in a popover beside a row's label, for the rows that have one. */
  details?: Partial<Record<K, ReactNode>>
  detailLabel?: (label: string) => string
  /** One more column after the share, such as a change; a row without a value shows nothing. */
  extra?: { label: string; values: Partial<Record<K, ReactNode>> }
}) {
  return (
    <section className="flex flex-col gap-3 p-4">
      <h3 className="text-label font-semibold text-ink-2">{title}</h3>
      <ShareBar
        ariaHidden
        segments={shares.map((share) => ({ key: share.key, pct: Math.max(share.pct, 0), style: { background: colors[share.key] } }))}
      />
      <Table>
        <caption className="sr-only">{title}</caption>
        <Thead>
          <Th scope="col">{columns.name}</Th>
          <Th scope="col" align="right">{columns.value}</Th>
          <Th scope="col" align="right">{columns.pct}</Th>
          {extra ? <Th scope="col" align="right">{extra.label}</Th> : null}
        </Thead>
        <Tbody>
          {shares.map((share) => (
            <Tr key={share.key} hover={false}>
              <Th scope="row" className="text-ink">
                <span className="mr-2 inline-block h-2.5 w-2.5 rounded-full align-middle" style={{ background: colors[share.key] }} aria-hidden="true" />
                {labels[share.key]}
                {details?.[share.key] ? (
                  <HelpPopover label={detailLabel?.(labels[share.key])} align="left">
                    {details[share.key]}
                  </HelpPopover>
                ) : null}
              </Th>
              <Td align="right" className="tabular-nums">{money(share.valueKrw)}</Td>
              <Td align="right" className="font-medium tabular-nums text-ink">{fmtPct(share.pct, { digits: 1 })}</Td>
              {extra ? <Td align="right" className="tabular-nums">{extra.values[share.key] ?? null}</Td> : null}
            </Tr>
          ))}
        </Tbody>
      </Table>
      {note ? <Note relaxed>{note}</Note> : null}
    </section>
  )
}
