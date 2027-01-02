import type { ReactNode } from 'react'
import { PageHeader } from '@/components/PageHeader'
import { DataTable, type DataTableColumn } from '@/components/DataTable'
import { FilterBar } from '@/components/FilterBar'
import { Badge, Callout, Card, Disclosure, EmptyState, Note, Panel, SectionHeading, Signed, TextLink } from '@/components/ui'
import { CardRow, Total, TotalsStrip } from '@/components/layout'
import { AccountCell } from '@/components/PositionCell'
import { getRealizedLots } from '@/lib/adapters/portfolio-db'
import { readCrossBorderTax } from '@/lib/adapters/realized-cross-border-store'
import { todayLosAngeles } from '@/lib/cli/common'
import { formatKrw, formatUsd } from '@/lib/currency'
import { getUsdKrwRate } from '@/lib/currency-server'
import { EMPTY_VALUE, fmtNumber, fmtPct, fmtQuantity } from '@/lib/format'
import { getLanguage } from '@/lib/i18n-server'
import { positionHref } from '@/lib/position-url'
import { getTaxPolicyState } from '@/lib/tax-policy'
import { readClassifyRefs } from '@/lib/tax-years/refs'
import { groupSales, saleScope, summarizeCrossBorder, type SaleGroup, type SaleScope } from '@/lib/realized-cross-border'
import { defaultSoldYear, sumRealized, type RealizedLotView } from '@/lib/realized-lots'
import { columnSortValue, formatSort, knownSort, parseSort, sortRows, sortableKeys, type TableSort } from '@/lib/table-sort'
import { withParam } from '@/lib/table-filter'
import { REFUND_CLAIM_TONE, SALE_SCOPE_TONE, TAX_FIGURE_SOURCE_TONE, bucketTone } from '@/lib/tone'
import { accountSortValue } from '@/lib/account-label'
import { getPageCopy } from '@/lib/ui-copy'

export const dynamic = 'force-dynamic'

export async function generateMetadata() {
  return { title: getPageCopy('realizedCrossBorder', await getLanguage()).title }
}

const BASE = '/realized/cross-border'
const DEFAULT_SORT: TableSort = { key: 'sold_date', direction: 'desc' }
// Largest gain first: the positions that drive the tax.
const GROUP_SORT: TableSort = { key: 'gain', direction: 'desc' }

type Row = RealizedLotView & { scope: SaleScope }

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value)

/** Won over dollars in one cell: the two currencies each country measures in. */
function Both({ krw, usd, signed }: { krw: number | null; usd: number | null; signed?: boolean }) {
  const won = signed ? <Signed value={krw} format={formatKrw} /> : krw == null ? EMPTY_VALUE : formatKrw(krw)
  const dollars = signed ? <Signed value={usd} format={formatUsd} /> : usd == null ? EMPTY_VALUE : formatUsd(usd)
  return (
    <span className="block whitespace-nowrap text-right tabular-nums">
      <span className="block">{won}</span>
      <span className="block text-caption text-ink-3">{dollars}</span>
    </span>
  )
}

/** A country's tax components as label/amount rows, with the total last. */
function Lines({ rows, total }: { rows: { label: string; value: string }[]; total: { label: string; value: ReactNode; sub?: ReactNode; tone?: 'warning' } }) {
  return (
    <dl className="divide-y divide-line-subtle rounded-md border border-line-subtle text-caption">
      {rows.map((row) => (
        <div key={row.label} className="flex items-baseline justify-between gap-3 px-3 py-2">
          <dt className="text-ink-2">{row.label}</dt>
          <dd className="tabular-nums text-ink">{row.value}</dd>
        </div>
      ))}
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 bg-sunken px-3 py-2.5">
        <dt className="font-medium text-ink">{total.label}</dt>
        <dd className="text-right">
          <span className={total.tone === 'warning' ? 'block text-body-lg font-medium tabular-nums text-warning' : 'block text-body-lg font-medium tabular-nums text-ink'}>{total.value}</span>
          {total.sub ? <span className="block text-label tabular-nums text-ink-3">{total.sub}</span> : null}
        </dd>
      </div>
    </dl>
  )
}

export default async function RealizedCrossBorderPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const params = await searchParams
  const language = await getLanguage()
  const copy = getPageCopy('realizedCrossBorder', language)
  const rows = getRealizedLots()
  const read = readCrossBorderTax()
  const record = read.kind === 'ok' ? read.record : null
  const rate = getUsdKrwRate()

  const years = Array.from(new Set(rows.map((row) => row.sold_year).filter(Boolean))).sort().reverse()
  const recordYears = (record?.years ?? []).map((y) => String(y.year)).filter((y) => years.includes(y)).sort().reverse()
  const defaultYear = recordYears[0] ?? defaultSoldYear(years, todayLosAngeles().slice(0, 4))
  const asked = first(params.year)
  const year = asked && years.includes(asked) ? asked : defaultYear
  const { refs, problem: refsProblem } = readClassifyRefs()
  const { policy } = getTaxPolicyState()
  const summary = summarizeCrossBorder(rows, Number(year), record, refs, policy)
  const entry = summary.record

  const scopeAsked = first(params.scope)
  const scope: 'all' | SaleScope = scopeAsked === 'both' || scopeAsked === 'us-only' ? scopeAsked : 'all'
  const termAsked = first(params.term)
  const term = termAsked === 'Short-term' || termAsked === 'Long-term' ? termAsked : 'all'
  const query = (first(params.q) ?? '').trim().toLowerCase()

  const inYear: Row[] = [...summary.both, ...summary.usOnly].map((row) => ({ ...row, scope: saleScope(row, entry, refs, policy) }))
  const filtered = inYear.filter(
    (row) =>
      (scope === 'all' || row.scope === scope) &&
      (term === 'all' || row.tax_term === term) &&
      (!query || [row.ticker, row.name, row.account, row.brokerage].some((v) => v?.toLowerCase().includes(query)))
  )

  const termLabel = (value: string | null) => (value ? copy.terms[value] ?? value : copy.unknownTerm)
  const instrument = (r: { market: string; ticker: string; name: string | null }) => (
    <TextLink variant="quiet" layout="block" href={positionHref(r.market, r.ticker)} className="min-w-[9rem]">
      <span className="font-mono text-caption text-info">{r.ticker}</span>
      <span className="mt-1 block max-w-[14rem] truncate text-caption font-medium text-ink">{r.name}</span>
    </TextLink>
  )
  const range = (from: string | null, to: string | null) => (from == null ? EMPTY_VALUE : from === to ? from : `${from} – ${to}`)
  const columns: DataTableColumn<Row>[] = [
    { key: 'scope', label: copy.columns.scope, sortable: true, sortFirst: 'asc', render: (r) => <Badge tone={SALE_SCOPE_TONE[r.scope]}>{copy.scopeBadge[r.scope]}</Badge> },
    { key: 'account', label: copy.columns.account, sortable: true, sortFirst: 'asc', sortValue: accountSortValue, priority: 'secondary', render: (r) => <AccountCell brokerage={r.brokerage} account={r.account} /> },
    {
      key: 'ticker',
      label: copy.columns.instrument,
      sortable: true,
      sortFirst: 'asc',
      sortValue: (r) => r.name ?? r.ticker,
      render: (r) => instrument(r),
    },
    { key: 'acquired_date', label: copy.columns.acquired, sortable: true, nowrap: true },
    { key: 'sold_date', label: copy.columns.sold, sortable: true, nowrap: true },
    { key: 'holding_days', label: copy.columns.days, align: 'right', sortable: true, priority: 'secondary' },
    { key: 'tax_term', label: copy.columns.term, sortable: true, sortFirst: 'asc', render: (r) => <Badge tone={bucketTone(r.tax_term)}>{termLabel(r.tax_term)}</Badge> },
    { key: 'quantity_sold', label: copy.columns.quantity, align: 'right', sortable: true, priority: 'tertiary', render: (r) => fmtQuantity(r.quantity_sold, 2) },
    { key: 'proceeds', label: copy.columns.proceeds, align: 'right', sortable: true, sortValue: (r) => r.proceeds_krw ?? 0, render: (r) => <Both krw={r.proceeds_krw} usd={r.proceeds_usd} /> },
    { key: 'cost', label: copy.columns.cost, align: 'right', sortable: true, sortValue: (r) => r.cost_basis_krw ?? 0, render: (r) => <Both krw={r.cost_basis_krw} usd={r.cost_usd} /> },
    { key: 'gain', label: copy.columns.gain, align: 'right', sortable: true, sortValue: (r) => r.realized_gl_krw ?? 0, render: (r) => <Both krw={r.realized_gl_krw} usd={r.gain_usd} signed /> },
  ]
  const groupColumns: DataTableColumn<SaleGroup>[] = [
    { key: 'scope', label: copy.columns.scope, sortable: true, sortFirst: 'asc', render: (g) => <Badge tone={SALE_SCOPE_TONE[g.scope]}>{copy.scopeBadge[g.scope]}</Badge> },
    { key: 'account', label: copy.columns.account, sortable: true, sortFirst: 'asc', sortValue: accountSortValue, priority: 'secondary', render: (g) => <AccountCell brokerage={g.brokerage} account={g.account} /> },
    { key: 'ticker', label: copy.columns.instrument, sortable: true, sortFirst: 'asc', sortValue: (g) => g.name ?? g.ticker, render: instrument },
    { key: 'tax_term', label: copy.columns.term, sortable: true, sortFirst: 'asc', render: (g) => <Badge tone={bucketTone(g.tax_term)}>{termLabel(g.tax_term)}</Badge> },
    { key: 'lots', label: copy.columns.lots, align: 'right', sortable: true, render: (g) => fmtNumber(g.lots) },
    { key: 'firstAcquired', label: copy.columns.acquired, sortable: true, priority: 'secondary', render: (g) => <span className="whitespace-nowrap">{range(g.firstAcquired, g.lastAcquired)}</span> },
    { key: 'lastSold', label: copy.columns.sold, sortable: true, render: (g) => <span className="whitespace-nowrap">{range(g.firstSold, g.lastSold)}</span> },
    { key: 'proceeds', label: copy.columns.proceeds, align: 'right', sortable: true, sortValue: (g) => g.proceeds_krw, render: (g) => <Both krw={g.proceeds_krw} usd={g.proceeds_usd} /> },
    { key: 'cost', label: copy.columns.cost, align: 'right', sortable: true, sortValue: (g) => g.cost_krw, render: (g) => <Both krw={g.cost_krw} usd={g.cost_usd} /> },
    { key: 'gain', label: copy.columns.gain, align: 'right', sortable: true, sortValue: (g) => g.gain_krw, render: (g) => <Both krw={g.gain_krw} usd={g.gain_usd} signed /> },
  ]
  const view: 'positions' | 'lots' = first(params.view) === 'lots' ? 'lots' : 'positions'
  const defaultSort = view === 'lots' ? DEFAULT_SORT : GROUP_SORT
  const sort = knownSort(parseSort(params.sort, defaultSort), sortableKeys(view === 'lots' ? columns : groupColumns), defaultSort)
  const sorted = view === 'lots' ? sortRows(filtered, sort, columnSortValue(columns)) : []
  const groups = view === 'positions' ? sortRows(groupSales(filtered), sort, columnSortValue(groupColumns)) : []
  const totals = sumRealized(filtered)

  const toKrw = (usd: number) => (rate ? copy.approxKrw(formatKrw(usd * rate)) : null)
  const toUsd = (krw: number) => (rate ? copy.approxUsd(formatUsd(krw / rate)) : null)
  const pct = (value: number) => fmtPct(value * 100, { digits: 1 })

  let summaryBody: ReactNode
  if (read.kind === 'missing') {
    summaryBody = <EmptyState hint={copy.missing.hint}>{copy.missing.title}</EmptyState>
  } else if (read.kind === 'invalid') {
    summaryBody = (
      <Callout tone="danger" role="alert">
        <p>{copy.invalid.title}</p>
        <Note size="caption">{copy.invalid.hint(read.reason)}</Note>
      </Callout>
    )
  } else {
    const korea = entry?.korea ?? null
    const us = entry?.us ?? null
    const usFigures = summary.us
    const claim = entry?.koreaRefundClaim ?? null
    summaryBody = (
      <div className="space-y-4">
        <CardRow columns={2} spacing="none">
          <section className="space-y-2" aria-label={copy.korea.label}>
            <div className="flex flex-wrap items-center gap-2">
              <SectionHeading level={3} size="sub">
                {copy.korea.label}
              </SectionHeading>
              {korea ? <Badge tone="success">{copy.korea.filed(korea.filedOn)}</Badge> : null}
            </div>
            {korea ? (
              <>
                <Lines
                  rows={[
                    { label: copy.korea.national, value: formatKrw(korea.nationalTaxKrw) },
                    { label: copy.korea.local, value: formatKrw(korea.localTaxKrw) },
                  ]}
                  total={{ label: copy.korea.total, value: formatKrw(summary.koreaTaxKrw), sub: toUsd(summary.koreaTaxKrw ?? 0) }}
                />
                <Note size="caption">{copy.korea.base(formatKrw(korea.reportedGainKrw), formatKrw(korea.basicDeductionKrw), formatKrw(korea.taxBaseKrw))}</Note>
              </>
            ) : (
              <Note size="caption">{copy.korea.none}</Note>
            )}
          </section>
          <section className="space-y-2" aria-label={copy.us.label}>
            <div className="flex flex-wrap items-center gap-2">
              <SectionHeading level={3} size="sub">
                {copy.us.label}
              </SectionHeading>
              {us && usFigures ? (
                <Badge tone={TAX_FIGURE_SOURCE_TONE[usFigures.source]}>
                  {usFigures.source === 'filed' && us.amended ? copy.us.filed(us.amended.filedOn) : copy.us.estimated}
                </Badge>
              ) : null}
            </div>
            {us && usFigures ? (
              <>
                <Lines
                  rows={[
                    { label: copy.us.federal, value: formatUsd(usFigures.federalUsd) },
                    { label: copy.us.niit, value: formatUsd(usFigures.niitUsd) },
                    { label: copy.us.state(us.stateCode), value: formatUsd(usFigures.stateUsd) },
                  ]}
                  total={{ label: copy.us.total, value: formatUsd(usFigures.totalUsd), sub: toKrw(usFigures.totalUsd), tone: usFigures.source === 'filed' ? undefined : 'warning' }}
                />
                {usFigures.netShortTermUsd != null && usFigures.netLongTermUsd != null ? (
                  <Note size="caption">
                    {copy.us.basis(formatUsd(usFigures.netShortTermUsd), formatUsd(usFigures.netLongTermUsd))}
                    {' · '}
                    {copy.us.rates(pct(us.rates.federalShortTerm), pct(us.rates.federalLongTerm), pct(us.rates.niit), pct(us.rates.state), us.stateCode)}
                  </Note>
                ) : null}
                {us.originalReturn?.foreignTaxCreditUsd != null ? (
                  <Note size="caption">{copy.us.original(us.originalReturn.filedOn, formatUsd(us.originalReturn.foreignTaxCreditUsd))}</Note>
                ) : null}
                {usFigures.source === 'estimated' && summary.gains.excluded > 0 ? (
                  <Callout tone="warning" emphasis="soft" size="caption">{copy.us.excluded(fmtNumber(summary.gains.excluded))}</Callout>
                ) : null}
              </>
            ) : (
              <Note size="caption">{copy.us.none}</Note>
            )}
          </section>
        </CardRow>
        <Panel as="section" label={copy.refund.label} fill="none" text="caption">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="font-medium text-ink">{copy.refund.label}</span>
            {claim ? (
              <>
                <Badge tone={REFUND_CLAIM_TONE[claim.status]}>{copy.refund[claim.status]}</Badge>
                <span className="tabular-nums text-ink">{claim.amountKrw == null ? EMPTY_VALUE : formatKrw(claim.amountKrw)}</span>
                <span className="text-ink-3">{claim.amountKrw == null ? copy.refund.unknown : toUsd(claim.amountKrw)}</span>
              </>
            ) : (
              <span className="text-ink-3">{copy.refund.none}</span>
            )}
          </div>
        </Panel>
        {korea && usFigures ? (
          <Callout tone="warning" emphasis="soft" size="caption">
            <p className="font-medium text-ink">{copy.doubleTaxed}</p>
            <p className="mt-1">{copy.doubleTaxedNote}</p>
          </Callout>
        ) : null}
        {korea && summary.koreaGainDifferenceKrw != null ? (
          <Note size="caption">
            {copy.reconcile.label}: {formatKrw(summary.bothGainKrw)}.{' '}
            {Math.abs(summary.koreaGainDifferenceKrw) < 1 ? copy.reconcile.matches : copy.reconcile.differs(formatKrw(summary.koreaGainDifferenceKrw))}
          </Note>
        ) : null}
        {usFigures?.source === 'estimated' ? <Note size="caption">{copy.estimateNote}</Note> : null}
        {korea && korea.evidence.length > 0 ? (
          <Disclosure text="caption-3" summary={copy.evidence}>
            <ul className="mt-1 list-disc space-y-1 pl-5">
              {[...korea.evidence, ...(us?.amended?.evidence ?? [])].map((item) => (
                <li key={`${item.label}-${item.sha256 ?? ''}`}>
                  {item.label}
                  {item.sha256 ? <span className="ml-2 font-mono text-ink-3">{item.sha256.slice(0, 12)}</span> : null}
                </li>
              ))}
            </ul>
          </Disclosure>
        ) : null}
      </div>
    )
  }

  return (
    <>
      <PageHeader
        parent="/realized"
        language={language}
        title={copy.title}
        emphasis={copy.emphasis}
        subtitle={copy.subtitle}
      />
      <div className="space-y-4">
        {refsProblem ? (
          <Callout tone="warning" role="status">
            {copy.refsUnreadable(refsProblem)}
          </Callout>
        ) : null}
        <Card title={copy.summaryCard(Number(year))}>{summaryBody}</Card>
        <Card title={copy.salesCard}>
          <div className="space-y-3">
            <FilterBar
              basePath={BASE}
              params={params}
              search={{ key: 'q', label: copy.search, placeholder: copy.searchPlaceholder, value: first(params.q) ?? '' }}
              groups={[
                { key: 'year', label: copy.year, options: years.map((value) => ({ value, label: value })), selected: year, defaultValue: defaultYear },
                {
                  key: 'scope',
                  label: copy.scope.label,
                  options: [
                    { value: 'all', label: copy.scope.all },
                    { value: 'both', label: copy.scope.both },
                    { value: 'us-only', label: copy.scope.usOnly },
                  ],
                  selected: scope,
                  defaultValue: 'all',
                },
                {
                  key: 'view',
                  label: copy.view.label,
                  options: [
                    { value: 'positions', label: copy.view.positions },
                    { value: 'lots', label: copy.view.lots },
                  ],
                  selected: view,
                  defaultValue: 'positions',
                },
                {
                  key: 'term',
                  label: copy.columns.term,
                  options: [
                    { value: 'all', label: copy.scope.all },
                    { value: 'Short-term', label: copy.terms['Short-term'] },
                    { value: 'Long-term', label: copy.terms['Long-term'] },
                  ],
                  selected: term,
                  defaultValue: 'all',
                },
              ]}
            />
            <TotalsStrip columns="sm-4">
              <Total label={copy.totals.count} value={<>{fmtNumber(filtered.length)} / {fmtNumber(inYear.length)}</>} />
              <Total label={copy.totals.proceeds} value={<Both krw={totals.proceeds_krw} usd={totals.proceeds_usd} />} />
              <Total label={copy.totals.cost} value={<Both krw={totals.cost_krw} usd={totals.cost_usd} />} />
              <Total label={copy.totals.gain} value={<Both krw={totals.gain_krw} usd={totals.gain_usd} signed />} />
            </TotalsStrip>
            {inYear.length === 0 ? (
              <EmptyState>{copy.empty(year)}</EmptyState>
            ) : filtered.length === 0 ? (
              <EmptyState>{copy.noMatch}</EmptyState>
            ) : (
              view === 'lots' ? (
                <DataTable caption={copy.salesCard} rows={sorted} sort={sort} sortHref={(next: TableSort) => withParam(BASE, params, 'sort', formatSort(next))} columns={columns} />
              ) : (
                <DataTable caption={copy.salesCard} rows={groups} getRowKey={(g) => g.key} sort={sort} sortHref={(next: TableSort) => withParam(BASE, params, 'sort', formatSort(next))} columns={groupColumns} />
              )
            )}
          </div>
        </Card>
      </div>
    </>
  )
}
