import { Fragment } from 'react'

import { Signed, TextLink } from '@/components/ui'
import type { BriefingMarket } from '@/lib/adapters/briefing-archive'
import { fmtPct } from '@/lib/format'
import { positionHref } from '@/lib/position-url'

/**
 * Movers nobody wrote about: one run of name and change per list, no card each.
 * The line breaks between items; an item longer than the line wraps inside itself.
 */
export function QuietLine({ label, items, market }: { label: string; items: { ticker: string; name?: string | null; pct: number }[]; market: Pick<BriefingMarket, 'id'> }) {
  if (items.length === 0) return null
  return (
    <p className="leading-relaxed">
      <span className="font-medium text-ink-2">{label}</span>{' '}
      {items.map((it, i) => (
        <Fragment key={it.ticker}>
          <span className="inline-block max-w-full break-words">
            {/* Korean codes are opaque alone, so the company name stands in where the sheet has one. */}
            <TextLink variant="inline" href={positionHref(market.id, it.ticker)}>
              {it.name || it.ticker}
            </TextLink>{' '}
            <Signed value={it.pct} format={(v) => fmtPct(v)} className="tabular-nums" />
            {i < items.length - 1 ? ',' : ''}
          </span>
          {/* Outside the item: this space is where the line may break. */}
          {i < items.length - 1 ? ' ' : ''}
        </Fragment>
      ))}
    </p>
  )
}
