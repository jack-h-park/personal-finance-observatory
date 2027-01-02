import { DataTable, type DataTableColumn } from '@/components/DataTable'
import { LinkChips } from '@/components/LinkChips'
import { KpiBand } from '@/components/layout'
import { PageHeader } from '@/components/PageHeader'
import { PageTabs } from '@/components/PageTabs'
import { MetricField } from '@/components/metric'
import { Card, EmptyState, Note } from '@/components/ui'
import { readTaxExtra } from '@/lib/adapters/tax-extra'
import { formatUsd } from '@/lib/currency'
import { fmtDate } from '@/lib/format'
import { getLanguage } from '@/lib/i18n-server'
import { routeMetadata } from '@/lib/page-names'
import { EXTRA_TAX_GROUPS, itemTotal, summarizeTaxExtra, taxExtraYears, type TaxExtraItem } from '@/lib/tax-extra'
import { getPageCopy } from '@/lib/ui-copy'

export const dynamic = 'force-dynamic'
export const generateMetadata = routeMetadata('/taxes/extra')

export default async function ExtraTaxPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams
  const language = await getLanguage()
  const copy = getPageCopy('taxExtra', language)
  const page = getPageCopy('taxHistory', language)
  const read = readTaxExtra()
  const value = (key: string) => (typeof params[key] === 'string' ? (params[key] as string) : undefined)

  const header = (
    <>
      <PageHeader route="/taxes/extra" language={language} title={page.title} emphasis={page.emphasis} subtitle={copy.subtitle} autoRefresh={false} />
      <PageTabs page="/taxes" current="/taxes/extra" language={language} />
    </>
  )
  const years = read.state === 'ok' ? taxExtraYears(read.data) : []
  if (read.state !== 'ok' || years.length === 0) {
    return (
      <>
        {header}
        <Card>
          {read.state === 'error' ? (
            <p role="alert" className="p-4 text-body text-ink">{copy.error(read.message)}</p>
          ) : (
            <EmptyState hint={copy.emptyHint}>{copy.empty}</EmptyState>
          )}
        </Card>
      </>
    )
  }

  const asked = Number(value('year'))
  const year = years.includes(asked) ? asked : years[years.length - 1]
  const group = EXTRA_TAX_GROUPS.find((item) => item === value('group'))
  const summary = summarizeTaxExtra(read.data, year)
  const rows = group ? summary.items.filter((row) => row.group === group) : summary.items
  const money = (amount: number | null) => (amount === null ? copy.unknown : formatUsd(amount))
  const columns: DataTableColumn<TaxExtraItem>[] = [
    {
      key: 'item',
      label: copy.columns.item,
      render: (row) => (
        <span>
          <span className="font-medium text-ink">{row.label[language]}</span>
          <span className="block text-label text-ink-3">{copy.groups[row.group]}</span>
        </span>
      ),
    },
    { key: 'federal', label: copy.columns.federal, align: 'right', render: (row) => money(row.federalUsd) },
    { key: 'state', label: copy.columns.state, align: 'right', render: (row) => money(row.stateUsd) },
    { key: 'total', label: copy.columns.total, align: 'right', render: (row) => money(itemTotal(row)) },
    { key: 'status', label: copy.columns.status, render: (row) => copy.statuses[row.status] },
    { key: 'source', label: copy.columns.source, render: (row) => <span className="text-label text-ink-2">{row.source}</span> },
  ]
  const table = (caption: string, items: TaxExtraItem[]) => (
    <DataTable caption={caption} minWidth="44rem" rows={items} getRowKey={(row) => row.id} columns={columns} emptyMessage={copy.noItems} />
  )

  return (
    <>
      {header}
      <div className="mb-3 flex flex-wrap gap-x-6 gap-y-3">
        <LinkChips
          as="nav"
          label={copy.yearLabel}
          ariaCurrent="page"
          items={years.map((item) => ({ key: String(item), href: `/taxes/extra?year=${item}${group ? `&group=${group}` : ''}`, label: item }))}
          current={String(year)}
        />
        <LinkChips
          as="nav"
          label={copy.groupLabel}
          items={[
            { key: 'all', href: `/taxes/extra?year=${year}`, label: copy.all },
            ...EXTRA_TAX_GROUPS.map((item) => ({ key: item, href: `/taxes/extra?year=${year}&group=${item}`, label: copy.groups[item] })),
          ]}
          current={group ?? 'all'}
        />
      </div>
      <Note spacing="below-5" relaxed>
        {copy.asOf(fmtDate(read.data.asOf, language))}
        {summary.incomplete ? ` ${copy.incomplete}` : ''}
      </Note>
      <Card spacing="below">
        <div className="space-y-4 p-4">
          <MetricField size="metric" label={copy.total} value={money(summary.totalUsd)} />
          <KpiBand>
            <MetricField label={copy.groups.pfic} value={money(summary.byGroup.pfic)} />
            <MetricField label={copy.owner} value={money(summary.ownerUsd)} />
            <MetricField label={copy.later} value={money(summary.laterReductionUsd)} />
          </KpiBand>
        </div>
      </Card>
      <Card title={copy.itemsTitle} spacing="below">
        {table(copy.itemsTitle, rows)}
      </Card>
      {!group && summary.corrections.length > 0 && (
        <Card title={copy.correctionsTitle}>
          <p className="p-4 text-body text-ink-2">{copy.correctionsNote(money(summary.correctionUsd))}</p>
          {table(copy.correctionsTitle, summary.corrections)}
        </Card>
      )}
    </>
  )
}
