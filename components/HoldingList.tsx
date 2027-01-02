import { Badge, EmptyState, Signed, TextLink, marketTone } from '@/components/ui'
import { displayAccount, maskAccountLabel } from '@/lib/account-label'
import { fmtNumber, fmtPct } from '@/lib/format'
import { holdingWeight, type GroupAccount } from '@/lib/holdings-view'
import type { Language } from '@/lib/i18n'
import { positionHref } from '@/lib/position-url'
import { COST_BASIS_STATUS_TONE } from '@/lib/tone'
import { getPageCopy, getUiCopy } from '@/lib/ui-copy'

export type HoldingListRow = {
  id: number | string
  market: string
  ticker: string
  name: string | null
  brokerage: string | null
  account: string | null
  accounts?: GroupAccount[]
  base_market_value: number | null
  native_unrealized_gl_pct: number | null
  cost_status: string
}

// Statuses under which a row's own cost or value is missing.
const INCOMPLETE = new Set(['missing_cost', 'unpriced'])

/**
 * The holdings below `md`: two lines a holding, so the value and the return are
 * read without scrolling sideways.
 */
export function HoldingList({
  rows,
  totalValue,
  language,
  amount,
  emptyMessage,
}: {
  rows: HoldingListRow[]
  /** The value the weights divide by: every row the filters leave. */
  totalValue: number
  language: Language
  /** A KRW amount in the display currency. */
  amount: (krw: number) => string
  emptyMessage: string
}) {
  const copy = getPageCopy('holdings', language)
  const none = getUiCopy(language).common.noValue
  if (rows.length === 0) return <div className="md:hidden"><EmptyState>{emptyMessage}</EmptyState></div>

  return (
    <ul className="divide-y divide-line-subtle px-4 md:hidden">
      {rows.map((r) => {
        // A Korean security is known by its name, not its six digits.
        const byName = r.market === 'KR' && r.name
        const weight = holdingWeight(r.base_market_value, totalValue)
        const where =
          r.accounts && r.accounts.length > 1
            ? copy.accountCount(fmtNumber(r.accounts.length))
            : [r.brokerage, r.account ? maskAccountLabel(displayAccount(r.brokerage, r.account)) : null].filter(Boolean).join(' · ')
        return (
          <li key={r.id}>
            <TextLink variant="quiet" layout="block" href={positionHref(r.market, r.ticker)} className="py-2.5">
              <span className="flex items-baseline justify-between gap-3">
                <span className="min-w-0 truncate">
                  <span className="font-semibold text-ink">{byName ? r.name : r.ticker}</span>{' '}
                  <span className="text-caption text-ink-2">{byName ? r.ticker : r.name}</span>
                </span>
                <span className="shrink-0 font-semibold tabular-nums text-ink">{r.base_market_value == null ? none : amount(r.base_market_value)}</span>
              </span>
              <span className="mt-1 flex items-center justify-between gap-3 text-caption">
                <span className="flex min-w-0 items-center gap-1.5">
                  <Badge tone={marketTone(r.market)}>{r.market}</Badge>
                  <span className="truncate text-ink-2">{[weight == null ? null : fmtPct(weight), where].filter(Boolean).join(' · ')}</span>
                </span>
                <span className="shrink-0">
                  {INCOMPLETE.has(r.cost_status) ? (
                    <Badge tone={COST_BASIS_STATUS_TONE[r.cost_status] ?? 'neutral'}>{copy.costStatus[r.cost_status] ?? r.cost_status}</Badge>
                  ) : (
                    <Signed value={r.native_unrealized_gl_pct} format={(m) => fmtPct(m)} />
                  )}
                </span>
              </span>
            </TextLink>
          </li>
        )
      })}
    </ul>
  )
}
