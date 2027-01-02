import { DataTable, type DataTableColumn } from '@/components/DataTable'
import { ChipGroup, LinkChips } from '@/components/LinkChips'
import { Card, MetricField, Note, Signed, TextLink } from '@/components/ui'
import { Columns } from '@/components/layout'
import { EMPTY_VALUE, fmtDate, fmtPct } from '@/lib/format'
import type { Language } from '@/lib/i18n'
import type { Period, ReturnsRow, ReturnsTable, RowKey } from '@/lib/investment-returns'
import { signTone } from '@/lib/tone'
import { getPageCopy } from '@/lib/ui-copy'

type Row = ReturnsRow | ReturnsTable['total']

const PERIODS: Period[] = ['ytd', '1y', '3y', 'all']
const HREFS: Record<RowKey, string> = {
  KR: '/holdings',
  US: '/holdings',
  CRYPTO: '/holdings',
  GOLD: '/?scope=GOLD#snapshot-trend',
  PENSION_SAVINGS: '/net-worth/pension',
  IRP: '/net-worth/pension',
}
const isPension = (key: Row['key']) => key === 'PENSION_SAVINGS' || key === 'IRP'

/** The Returns tab's body: period chips, the headline split and the table by asset class. */
export function InvestmentReturns({
  table,
  period,
  earliest,
  language,
  money,
}: {
  table: ReturnsTable
  period: Period
  earliest: Partial<Record<RowKey, string>>
  language: Language
  /** Formats a won amount's magnitude in the display currency. */
  money: (krw: number) => string
}) {
  const copy = getPageCopy('investmentReturns', language)
  const allTime = period === 'all'
  const amount = (value: number | null) => (value == null ? EMPTY_VALUE : money(value))
  const signed = (value: number | null) => <Signed value={value} format={money} />
  const { headline, total } = table
  const hasPensionTotal = table.rows.some((row) => isPension(row.key) && row.total != null)
  const names = (keys: RowKey[]) => keys.map((key) => copy.rows[key]).join(', ')

  const columns: DataTableColumn<Row>[] = [
    {
      key: 'asset',
      label: copy.columns.asset,
      render: (row: Row) => (
        <>
          {row.key === 'TOTAL' ? <span className="font-medium text-ink">{copy.rows.TOTAL}</span> : <TextLink href={HREFS[row.key]}>{copy.rows[row.key]}</TextLink>}
          {'since' in row && row.since ? <span className="mt-1 block text-micro text-ink-3">{copy.fromDate(fmtDate(row.since, language))}</span> : null}
          {row.gaps.length ? <span className="mt-1 block text-micro text-warning">{`${copy.partial}: ${row.gaps.map((gap) => copy.gaps[gap]).join(', ')}`}</span> : null}
        </>
      ),
    },
    {
      key: 'total',
      label: copy.columns.total,
      align: 'right',
      render: (row: Row) =>
        row.total == null ? (
          <span className="text-ink-3">
            {row.reason === 'no_data' || row.reason == null ? null : <span className="block">{copy.unavailable}</span>}
            <span className="block text-micro">{row.reason ? copy.reasons[row.reason] : EMPTY_VALUE}</span>
          </span>
        ) : signed(row.total),
    },
    ...(allTime ? [{ key: 'returnPct', label: copy.columns.returnPct, align: 'right' as const, nowrap: true, render: (row: Row) => <Signed value={row.returnPct} format={(pct) => fmtPct(pct)} /> }] : []),
    ...(allTime ? [{ key: 'principal', label: copy.columns.principal, align: 'right' as const, priority: 'secondary' as const, nowrap: true, render: (row: Row) => amount(row.principal) }] : []),
    { key: 'value', label: copy.columns.value, align: 'right', priority: 'secondary', nowrap: true, render: (row: Row) => amount(row.value) },
    {
      key: 'realized',
      label: copy.columns.realized,
      align: 'right',
      nowrap: true,
      // A pension account's realized gains and dividends are one figure; it sits here, labelled.
      render: (row: Row) =>
        isPension(row.key) ? (
          <>
            {signed(row.insideAccount)}
            {row.insideAccount == null ? null : <span className="block text-micro text-ink-3">{copy.insideAccount}</span>}
          </>
        ) : signed(row.realized),
    },
    { key: 'unrealized', label: copy.columns.unrealized, align: 'right', nowrap: true, render: (row: Row) => signed(row.unrealized) },
    { key: 'income', label: copy.columns.income, align: 'right', nowrap: true, render: (row: Row) => signed(row.income) },
  ]

  const since = (Object.keys(copy.rows) as (RowKey | 'TOTAL')[])
    .flatMap((key) => (key !== 'TOTAL' && earliest[key] ? [`${copy.rows[key]} ${fmtDate(earliest[key], language)}`] : []))
    .join(' · ')

  return (
    <>
      <ChipGroup label={copy.periodLabel} className="mb-4">
        <LinkChips current={period} items={PERIODS.map((key) => ({ key, href: `/net-worth/returns?period=${key}`, label: copy.periods[key] }))} />
      </ChipGroup>

      <Card spacing="below">
        <MetricField
          label={copy.headline}
          size="metric"
          value={total.total == null ? EMPTY_VALUE : <Signed value={total.total} format={money} />}
          tone={signTone(total.total)}
          hint={total.returnPct == null ? undefined : copy.returnOnPrincipal(fmtPct(total.returnPct, { signed: true }))}
        />
        <Columns columns="sm-2" gap={4}>
          {(['realized', 'unrealized', 'income', 'insideAccounts'] as const).map((part) => (
            <MetricField key={part} label={copy.parts[part]} value={total.total == null || (part === 'insideAccounts' && !hasPensionTotal) ? EMPTY_VALUE : signed(headline[part])} />
          ))}
        </Columns>
        {total.omitted.length ? <Note tone="warning">{copy.omitted(names(total.omitted))}</Note> : null}
      </Card>

      <Card spacing="below" title={copy.tableTitle} info={copy.info}>
        <DataTable caption={copy.tableTitle} rows={[...table.rows, total] as Row[]} getRowKey={(row: Row) => row.key} columns={columns} />
        {since ? <Note>{copy.since(since)}</Note> : null}
      </Card>
    </>
  )
}
