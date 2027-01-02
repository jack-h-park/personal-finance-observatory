import { DataTable, type DataTableColumn } from '@/components/DataTable'
import { LinkSegmentedControl } from '@/components/LinkChips'
import { PageHeader } from '@/components/PageHeader'
import { Badge, Callout, Card, Disclosure, EmptyState, Note, Signed, TextLink } from '@/components/ui'
import { CardRow, Stat, StatStrip } from '@/components/layout'
import { GainByYearChart } from '@/components/tax-years/GainByYearChart'
import { TaxFigure } from '@/components/tax-years/TaxFigure'
import { YearMatrix } from '@/components/tax-years/YearMatrix'
import { getRealizedLots } from '@/lib/adapters/portfolio-db'
import { readCrossBorderTax } from '@/lib/adapters/realized-cross-border-store'
import { todayLosAngeles } from '@/lib/cli/common'
import { formatKrw, formatUsd } from '@/lib/currency'
import { fmtNumber } from '@/lib/format'
import { getLanguage } from '@/lib/i18n-server'
import { routeMetadata } from '@/lib/page-names'
import { getTaxPolicyState } from '@/lib/tax-policy'
import { buildYearLedgers } from '@/lib/tax-years/ledger'
import { readClassifyRefs } from '@/lib/tax-years/refs'
import { TAX_RULES } from '@/lib/tax-years/rules'
import { buildYearViews, checkItems, gainRows, krLeftOut, krTaxedTotal, recordChecks, usEstimates, usLeftOut, usTotal, type YearView } from '@/lib/tax-years/view'
import { TAX_FIGURE_STATUS_TONE, TAX_RULE_TONE, checkTone } from '@/lib/tone'
import { getPageCopy } from '@/lib/ui-copy'

export const dynamic = 'force-dynamic'
export const generateMetadata = routeMetadata('/tax-years')

const BASE = '/tax-years'

export default async function TaxYearsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams
  const language = await getLanguage()
  const copy = getPageCopy('taxYears', language)
  const rows = getRealizedLots({ includeGold: true, includeRetirement: true })
  const { refs, problem: refsProblem } = readClassifyRefs()
  const { policy } = getTaxPolicyState()
  const currentYear = Number(todayLosAngeles().slice(0, 4))
  const ledgers = buildYearLedgers(rows, refs, policy)
  // The year after the last one with a sale, where its loss would carry, and never before this year.
  const read = readCrossBorderTax()
  const record = read.kind === 'ok' ? read.record : null
  // The record's estimate is built on the same rows as /realized/cross-border, so the two agree.
  const estimates = usEstimates(getRealizedLots(), record, refs, policy)
  const views = buildYearViews(ledgers, Math.max(currentYear, (ledgers.at(-1)?.year ?? currentYear - 1) + 1), record, estimates)

  const withSales = views.filter((view) => view.ledger.buckets.length > 0).map((view) => view.ledger.year)
  const asked = Number(Array.isArray(params.year) ? params.year[0] : params.year)
  const fallback = withSales.includes(currentYear) ? currentYear : (withSales.at(-1) ?? currentYear)
  const selected = views.find((view) => view.ledger.year === asked) ?? views.find((view) => view.ledger.year === fallback) ?? views[0]
  const year = selected.ledger.year
  const items = [
    ...checkItems(selected.ledger).map((item) => ({ key: item.kind, text: copy.items[item.kind](item.lots) })),
    ...recordChecks(selected).map((item) => ({
      key: item.kind,
      text: item.kind === 'koreaGain' ? copy.items.koreaGain(formatKrw(item.filedKrw), formatKrw(item.ledgerKrw)) : copy.items.usAmendment,
    })),
  ]
  const { carryOut } = selected
  const latestSale = rows.reduce((latest, row) => (row.sold_date && row.sold_date > latest ? row.sold_date : latest), '')
  const charts = gainRows(views)
  const notRecorded = <span className="text-ink-3">{copy.notRecorded}</span>
  const incomplete = (lots: (ledger: YearView['ledger']) => number) =>
    views.flatMap((view) => (lots(view.ledger) > 0 ? [{ year: view.ledger.year, lots: lots(view.ledger) }] : []))
  const total = (value: number | null, format: (amount: number) => string, missing: number) => (
    <>
      <Signed value={value} format={format} />
      {missing > 0 ? <span className="block text-label text-ink-3">{copy.matrix.notCounted(missing)}</span> : null}
    </>
  )
  const yearHref = (value: number) => `${BASE}?year=${value}`

  const columns: DataTableColumn<YearView>[] = [
    {
      key: 'year',
      label: copy.table.columns.year,
      render: (view) => (
        <TextLink variant="cell" href={yearHref(view.ledger.year)}>
          {view.ledger.year}
        </TextLink>
      ),
    },
    {
      key: 'status',
      label: copy.table.columns.status,
      nowrap: true,
      render: (view) => {
        const recorded = [view.korea.tax, view.us.tax].filter((figure) => figure.value != null)
        if (recorded.length === 0) {
          return view.ledger.buckets.length === 0 ? <span className="text-ink-3">{copy.noSales}</span> : <Badge tone="neutral">{copy.notRecorded}</Badge>
        }
        return (
          <span className="inline-flex gap-1">
            {[...new Set(recorded.map((figure) => figure.status))].map((status) => (
              <Badge key={status} tone={TAX_FIGURE_STATUS_TONE[status]}>
                {copy.figure.status[status]}
              </Badge>
            ))}
          </span>
        )
      },
    },
    { key: 'usGain', label: copy.table.columns.usGain, align: 'right', nowrap: true, render: (view) => total(usTotal(view.ledger), formatUsd, usLeftOut(view.ledger)) },
    { key: 'krGain', label: copy.table.columns.krGain, align: 'right', nowrap: true, render: (view) => total(krTaxedTotal(view.ledger), formatKrw, krLeftOut(view.ledger)) },
    { key: 'krTax', label: copy.table.columns.krTax, align: 'right', nowrap: true, render: (view) => <TaxFigure figure={view.korea.tax} format={formatKrw} copy={copy} /> },
    { key: 'usTax', label: copy.table.columns.usTax, align: 'right', nowrap: true, render: (view) => <TaxFigure figure={view.us.tax} format={formatUsd} copy={copy} /> },
    { key: 'saved', label: copy.table.columns.saved, align: 'right', nowrap: true, render: () => notRecorded },
    {
      key: 'carried',
      label: copy.table.columns.carried,
      align: 'right',
      nowrap: true,
      render: (view) =>
        view.carryOut ? (
          <TaxFigure figure={{ value: view.carryOut.shortUsd + view.carryOut.longUsd, status: view.carryOut.status }} format={formatUsd} copy={copy} />
        ) : (
          notRecorded
        ),
    },
  ]

  return (
    <>
      <PageHeader
        route="/tax-years"
        language={language}
        title={copy.title}
        emphasis={copy.emphasis}
        subtitle={copy.subtitle}
      />
      <div className="space-y-4">
        {refsProblem ? (
          <Callout tone="warning" role="status">
            {copy.items.refs(refsProblem)}
          </Callout>
        ) : null}
        {read.kind === 'invalid' ? (
          <Callout tone="danger" role="alert">
            {copy.record.invalid(read.reason)}
          </Callout>
        ) : null}
        {read.kind === 'missing' ? <Note size="caption">{copy.record.missing}</Note> : null}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <LinkSegmentedControl
            label={copy.yearLabel}
            current={String(year)}
            items={views.map((view) => ({ key: String(view.ledger.year), href: yearHref(view.ledger.year), label: view.ledger.year }))}
          />
          {latestSale ? <Note size="caption">{copy.latestSale(latestSale)}</Note> : null}
        </div>
        <StatStrip columns="md-4">
          <Stat
            label={copy.tiles.tax(year)}
            value={
              selected.korea.tax.value == null && selected.us.tax.value == null ? (
                notRecorded
              ) : (
                <span className="block space-y-1">
                  <span className="block">
                    <span className="text-label text-ink-3">{copy.figure.korea} </span>
                    <TaxFigure figure={selected.korea.tax} format={formatKrw} copy={copy} />
                  </span>
                  <span className="block">
                    <span className="text-label text-ink-3">{copy.figure.us} </span>
                    <TaxFigure figure={selected.us.tax} format={formatUsd} copy={copy} />
                  </span>
                </span>
              )
            }
            sub={selected.us.tax.value != null ? copy.figure.bothOnly : undefined}
            size="body-lg"
          />
          <Stat label={copy.tiles.saved} value={notRecorded} size="body-lg" />
          <Stat
            label={copy.tiles.carried(year + 1)}
            value={carryOut ? <TaxFigure figure={{ value: carryOut.shortUsd + carryOut.longUsd, status: carryOut.status }} format={formatUsd} copy={copy} /> : notRecorded}
            sub={carryOut ? copy.figure.terms(formatUsd(carryOut.shortUsd), formatUsd(carryOut.longUsd)) : undefined}
            size="body-lg"
          />
          <Stat
            label={copy.tiles.check}
            value={fmtNumber(items.length)}
            sub={items.length === 0 ? copy.tiles.nothingFlagged : copy.tiles.listedBelow}
            tone={checkTone(items.length)}
          />
        </StatStrip>
        <Card title={copy.matrix.card(year)}>
          {selected.ledger.buckets.length === 0 ? (
            <EmptyState>{copy.matrix.empty(year)}</EmptyState>
          ) : (
            <YearMatrix view={selected} copy={copy} caption={copy.matrix.card(year)} />
          )}
          {items.length > 0 ? (
            <Callout tone="warning" emphasis="soft" size="caption">
              <p className="font-medium text-ink">{copy.items.title}</p>
              <ul className="mt-1 list-disc space-y-1 pl-5">
                {items.map((item) => (
                  <li key={item.key}>{item.text}</li>
                ))}
              </ul>
            </Callout>
          ) : null}
        </Card>
        <CardRow columns={2} spacing="none">
          <Card title={copy.charts.usd}>
            <GainByYearChart rows={charts.usd} currency="USD" copy={copy.charts} language={language} leftOut={incomplete(usLeftOut)} />
          </Card>
          <Card title={copy.charts.krw}>
            <GainByYearChart rows={charts.krw} currency="KRW" copy={copy.charts} language={language} leftOut={incomplete(krLeftOut)} />
          </Card>
        </CardRow>
        <Card title={copy.table.card}>
          <DataTable caption={copy.table.card} rows={[...views].reverse()} getRowKey={(view) => view.ledger.year} columns={columns} />
        </Card>
        <Disclosure summary={copy.rules.summary} variant="card">
          <ul className="space-y-2 text-caption text-ink-2">
            {TAX_RULES.map((rule) => (
              <li key={rule.id} className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                <Badge tone={TAX_RULE_TONE[rule.status]}>{copy.rules.status[rule.status]}</Badge>
                <span>{copy.rules.items[rule.id]}</span>
                {rule.url ? (
                  <TextLink variant="inline" href={rule.url}>
                    {copy.rules.source}
                  </TextLink>
                ) : null}
                <span className="text-ink-3">{copy.rules.checked(rule.checkedOn)}</span>
              </li>
            ))}
          </ul>
          <ul className="mt-3 list-disc space-y-1 pl-5 text-caption text-ink-2">
            {selected.ledger.leftOut.length === 0 ? <li>{copy.rules.noneLeftOut}</li> : null}
            {selected.ledger.leftOut.map((entry) => (
              <li key={entry.wrapper}>{copy.rules.leftOutWrapper(copy.rules.wrappers[entry.wrapper] ?? entry.wrapper, entry.lots)}</li>
            ))}
          </ul>
        </Disclosure>
      </div>
    </>
  )
}
