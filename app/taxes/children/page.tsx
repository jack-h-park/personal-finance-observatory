import { DataTable } from '@/components/DataTable'
import { LinkChips } from '@/components/LinkChips'
import { PageHeader } from '@/components/PageHeader'
import { PageTabs } from '@/components/PageTabs'
import { Badge, Card, EmptyCell, EmptyState, Note, SectionHeading } from '@/components/ui'
import { getChildTax } from '@/lib/adapters/child-tax'
import { dbAvailable, portfolioToday } from '@/lib/adapters/portfolio-db'
import type { ChildTaxCheck, FilingVerdict, PficFund } from '@/lib/child-tax'
import { CHILD_TAX_FILES } from '@/lib/child-tax-export'
import { formatKrw, formatUsd } from '@/lib/currency'
import { lastCompleteYear } from '@/lib/fbar'
import { fmtDate, fmtNumber } from '@/lib/format'
import { getLanguage } from '@/lib/i18n-server'
import { routeMetadata } from '@/lib/page-names'
import type { Tone } from '@/lib/tone'
import { getPageCopy } from '@/lib/ui-copy'

export const dynamic = 'force-dynamic'
export const generateMetadata = routeMetadata('/taxes/children')

const VERDICT_TONE: Record<FilingVerdict, Tone> = { over: 'warning', under: 'neutral', so_far: 'neutral', unknown: 'warning' }

// The download chips of /realized.
const downloadLinkClass =
  'inline-flex min-h-8 items-center rounded-sm border border-line-control bg-card px-2.5 text-label font-medium text-ink hover:border-line-strong hover:bg-hover'

export default async function ChildTaxPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams
  const language = await getLanguage()
  const copy = getPageCopy('childTax', language)
  const page = getPageCopy('taxHistory', language)
  const asked = Number(Array.isArray(params.year) ? params.year[0] : params.year)
  const lastYear = lastCompleteYear(portfolioToday())
  const wanted = Number.isInteger(asked) && asked > 0 ? asked : lastYear
  const none = { children: [], years: [] }
  let data = dbAvailable() ? getChildTax(wanted) : none
  // A year with no data falls back to the last complete one, or the newest there is.
  const year = data.years.includes(wanted) ? wanted : data.years.includes(lastYear) ? lastYear : (data.years.at(-1) ?? wanted)
  if (year !== wanted) data = getChildTax(year)

  return (
    <>
      <PageHeader route="/taxes/children" language={language} title={page.title} emphasis={page.emphasis} subtitle={copy.subtitle} autoRefresh={false} />
      <PageTabs page="/taxes" current="/taxes/children" language={language} />
      {data.children.length === 0 ? (
        <Card>
          <EmptyState>{copy.empty}</EmptyState>
        </Card>
      ) : (
        <>
          <div className="mb-3">
            <LinkChips
              as="nav"
              label={copy.yearLabel}
              ariaCurrent="page"
              items={data.years.map((item) => ({ key: String(item), href: `/taxes/children?year=${item}`, label: item }))}
              current={String(year)}
            />
          </div>
          <Note spacing="below-5" relaxed>{copy.assumptions}</Note>
          {data.children.map((child, index) => (
            <section key={child.owner} aria-label={child.label} className="mb-8">
              <SectionHeading size="page" spacing="mb-1">{child.label}</SectionHeading>
              <Note spacing="below-3" relaxed>
                {child.dataThrough ? `${copy.through(fmtDate(child.dataThrough, language))} ` : ''}
                {child.complete ? '' : `${copy.incomplete} `}
                {child.rate
                  ? (child.rate.treasury ? copy.rate : copy.marketRate)(fmtNumber(child.rate.krwPerUsd, 2), fmtDate(child.rate.date, language))
                  : copy.noRate}
              </Note>
              <Card title={copy.checksTitle} spacing="below">
                <DataTable
                  caption={copy.checksTitle}
                  minWidth="18rem"
                  rows={child.checks}
                  getRowKey={(row: ChildTaxCheck) => row.key}
                  columns={[
                    {
                      key: 'filing',
                      label: copy.columns.filing,
                      render: (row: ChildTaxCheck) => (
                        <span>
                          <span className="font-medium text-ink">{copy.checks[row.key].name}</span>
                          <span className="block text-label text-ink-3">{copy.checks[row.key].basis}</span>
                        </span>
                      ),
                    },
                    {
                      key: 'result',
                      label: copy.columns.result,
                      render: (row: ChildTaxCheck) => (
                        <span>
                          <Badge tone={VERDICT_TONE[row.verdict]}>{copy.verdicts[row.verdict]}</Badge>
                          {row.reason ? <span className="block text-label text-ink-3">{copy.reasons[row.reason]}</span> : null}
                        </span>
                      ),
                    },
                    {
                      key: 'value',
                      label: copy.columns.value,
                      align: 'right',
                      render: (row: ChildTaxCheck) => (
                        <span className="tabular-nums">
                          {row.valueUsd == null ? <EmptyCell>{copy.none}</EmptyCell> : formatUsd(row.valueUsd)}
                          <span className="block text-label text-ink-3">{row.thresholdUsd == null ? copy.noThreshold : copy.threshold(formatUsd(row.thresholdUsd))}</span>
                        </span>
                      ),
                    },
                  ]}
                />
                <Note spacing="above-3" relaxed>{copy.pficNote}</Note>
              </Card>
              <Card title={copy.fundsTitle} spacing="below">
                <DataTable
                  caption={copy.fundsTitle}
                  minWidth="32rem"
                  rows={child.funds}
                  emptyMessage={copy.noFunds}
                  getRowKey={(row: PficFund) => `${row.account}|${row.ticker}`}
                  columns={[
                    { key: 'name', label: copy.fundColumns.name, render: (row: PficFund) => <span className="text-ink">{row.name}</span> },
                    { key: 'quantity', label: copy.fundColumns.quantity, align: 'right', nowrap: true, priority: 'secondary', render: (row: PficFund) => (row.quantity == null ? <EmptyCell>{copy.unknown}</EmptyCell> : <span className="tabular-nums">{fmtNumber(row.quantity)}</span>) },
                    { key: 'value', label: copy.fundColumns.value, align: 'right', nowrap: true, render: (row: PficFund) => (row.valueKrw == null ? <EmptyCell>{copy.unknown}</EmptyCell> : <span className="tabular-nums">{formatKrw(row.valueKrw)}</span>) },
                    { key: 'distributions', label: copy.fundColumns.distributions, align: 'right', nowrap: true, render: (row: PficFund) => <span className="tabular-nums">{formatKrw(row.distributionsKrw)}</span> },
                    { key: 'excess', label: copy.fundColumns.excess, description: copy.excessInfo, align: 'right', nowrap: true, render: (row: PficFund) => (row.excessKrw == null ? <EmptyCell>{copy.unknown}</EmptyCell> : <span className="tabular-nums">{formatKrw(row.excessKrw)}</span>) },
                  ]}
                />
              </Card>
              <Card title={copy.filesTitle}>
                <div className="flex flex-wrap gap-2">
                  {CHILD_TAX_FILES.map((file) => (
                    <a
                      key={file}
                      href={`/taxes/children/export?child=${index + 1}&year=${year}&file=${file}`}
                      download
                      className={downloadLinkClass}
                    >
                      {copy.files[file]}
                    </a>
                  ))}
                </div>
                <Note spacing="above-3" relaxed>{copy.filesNote}</Note>
              </Card>
            </section>
          ))}
        </>
      )}
    </>
  )
}
