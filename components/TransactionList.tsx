import { DataTable, type DataTableColumn } from '@/components/DataTable'
import { AccountCell } from '@/components/PositionCell'
import { Badge, Button, SectionHeading } from '@/components/ui'
import { accountSortValue, displayAccount, maskAccountLabel } from '@/lib/account-label'
import { TRANSACTION_STEP, groupByDate, shortDate, tradedQuantity } from '@/lib/application/transaction-list'
import { formatMoneyIn } from '@/lib/currency'
import { fmtNumber } from '@/lib/format'
import type { Language } from '@/lib/i18n'
import type { TableSort } from '@/lib/table-sort'
import { TRANSACTION_TYPE_TONE, categoryTone } from '@/lib/tone'
import { getPageCopy, getUiCopy } from '@/lib/ui-copy'
import { labelFor } from '@/lib/ui-copy/label'

export type TransactionRow = {
  market: string
  currency: string
  brokerage: string | null
  account: string | null
  date: string
  type: string
  ticker: string | null
  name: string | null
  quantity: number | null
  native_amount: number | null
  amount_krw: number | null
}

type Props = {
  rows: TransactionRow[]
  /** How many of `rows` the list and the compact table show. */
  shown: number
  moreHref: string
  sort: TableSort
  sortHref: (sort: TableSort) => string
  language: Language
  /** The base amount as the full table writes it. */
  baseAmount: (krw: number) => string
}

/**
 * The ledger below the width the full table needs: a two-line row per transaction
 * on a phone, and a table of six stacked columns from `md` up to `xl`.
 */
export function TransactionList({ rows, shown, moreHref, sort, sortHref, language, baseAmount }: Props) {
  const copy = getPageCopy('transactions', language)
  const types = getUiCopy(language).transactionTypes
  const visible = rows.slice(0, shown)
  const year = rows.reduce((max, r) => (r.date.slice(0, 4) > max ? r.date.slice(0, 4) : max), '')
  // Date headings only make sense while the rows are in date order.
  const byDate = sort.key === 'date'
  const groups = byDate ? groupByDate(visible, language) : [{ date: '', label: '', rows: visible }]

  const typeBadge = (r: TransactionRow) => <Badge tone={categoryTone(TRANSACTION_TYPE_TONE, r.type, 'info')}>{labelFor(types, r.type)}</Badge>
  const quantity = (r: TransactionRow) => {
    const size = tradedQuantity(r.quantity)
    if (size == null) return null
    return r.market === 'CRYPTO' ? size : copy.units(size)
  }
  const amount = (r: TransactionRow) => formatMoneyIn(r.native_amount, r.currency)

  const columns: DataTableColumn<TransactionRow>[] = [
    { key: 'date', label: copy.columns.date, sortable: true, nowrap: true, render: (r) => shortDate(r.date, year) },
    {
      key: 'ticker',
      label: copy.columns.instrument,
      sortable: true,
      sortFirst: 'asc',
      render: (r) => (
        <>
          <div className="font-semibold text-ink">{r.ticker || r.name}</div>
          {r.ticker ? <div className="text-caption text-ink-3">{r.name}</div> : null}
        </>
      ),
    },
    { key: 'type', label: copy.columns.type, sortable: true, sortFirst: 'asc', render: typeBadge },
    { key: 'account', label: copy.columns.account, sortable: true, sortFirst: 'asc', sortValue: accountSortValue, render: (r) => <AccountCell brokerage={r.brokerage} account={r.account} /> },
    { key: 'quantity', label: copy.columns.quantity, align: 'right', sortable: true, nowrap: true, render: quantity },
    {
      key: 'native_amount',
      label: copy.columns.amount,
      align: 'right',
      sortable: true,
      nowrap: true,
      render: (r) => (
        <>
          <div>{amount(r)}</div>
          {r.currency !== 'KRW' && r.amount_krw != null ? <div className="text-caption text-ink-3">{baseAmount(r.amount_krw)}</div> : null}
        </>
      ),
    },
  ]

  return (
    <div className="space-y-3 xl:hidden">
      <div className="md:hidden">
        {groups.map((group) => (
          <section key={group.date}>
            {group.label ? (
              <div className="border-b border-line pb-1 pt-3">
                <SectionHeading level={3} size="caption" tone="ink-3">{group.label}</SectionHeading>
              </div>
            ) : null}
            <ul className="divide-y divide-[color:var(--border-subtle)]">
              {group.rows.map((r, i) => (
                <li key={i} className="space-y-1 py-2.5">
                  <div className="flex items-baseline justify-between gap-3">
                    <div className="flex min-w-0 items-baseline gap-1.5">
                      <span className="shrink-0 font-semibold text-ink">{r.ticker || r.name}</span>
                      {r.ticker ? <span className="truncate text-caption text-ink-2">{r.name}</span> : null}
                    </div>
                    <span className="shrink-0 font-semibold tabular-nums text-ink">{amount(r)}</span>
                  </div>
                  <div className="flex items-center justify-between gap-3 text-caption text-ink-2">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <span className="shrink-0">{typeBadge(r)}</span>
                      {byDate ? null : <span className="shrink-0 tabular-nums">{shortDate(r.date, year)}</span>}
                      <span className="truncate">{r.account ? displayAccount(r.brokerage, r.account) : maskAccountLabel(r.brokerage)}</span>
                    </div>
                    <span className="shrink-0 tabular-nums">{quantity(r)}</span>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
      <div className="hidden md:block">
        <DataTable caption={copy.card} rows={visible} sort={sort} sortHref={sortHref} columns={columns} minWidth="0" />
      </div>
      {rows.length > visible.length ? (
        <Button href={moreHref} scroll={false} size="md" className="w-full justify-center">
          {copy.more(fmtNumber(Math.min(TRANSACTION_STEP, rows.length - visible.length)))}
        </Button>
      ) : null}
    </div>
  )
}
