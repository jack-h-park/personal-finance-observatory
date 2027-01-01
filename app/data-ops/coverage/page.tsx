import { summarizeSupplementaryFreshness } from '@/lib/application/coverage-freshness-summary'
import { AccountCoverageSummary } from '@/components/AccountCoverageSummary'
import { summarizeAccountCoverage } from '@/lib/application/account-coverage-summary'
import { InvestmentUpdateAction, coverageDetailLabel, type CoverageCopy } from '@/components/AccountUpdateAction'
import { SupplementaryCoverageTable } from '@/components/SupplementaryCoverageTable'
import { CoverageCalendarGrid, CoverageWindowChips } from '@/components/CoverageCalendar'
import { buildCoverageCalendar, coverageDetailAnchor, resolveCoverageWindow } from '@/lib/application/coverage-calendar'
import { DataTable } from '@/components/DataTable'
import { FreshnessRows } from '@/components/Freshness'
import { PageHeader } from '@/components/PageHeader'
import { PageTabs } from '@/components/PageTabs'
import { Badge, Card, EmptyState, MetricField, Note, TextLink } from '@/components/ui'
import {
  getAccountCoverage,
  getCoveragePeriods,
  getDataOpsReview,
  getSupplementaryCoverage,
  portfolioToday,
  type AccountCoverage,
} from '@/lib/adapters/portfolio-db'
import { EMPTY_VALUE, fmtDate, fmtNumber } from '@/lib/format'
import { getLanguage } from '@/lib/i18n-server'
import type { Language } from '@/lib/i18n'
import { getPageCopy } from '@/lib/ui-copy'
import { CHECK_RESULT_SEVERITY, COVERAGE_SEVERITY, FAULT_SEVERITY, TO_REVIEW_SEVERITY, countTone, statusTone } from '@/lib/tone'
import { routeMetadata } from '@/lib/page-names'
import { Columns } from '@/components/layout'
import { maskAccountLabel } from '@/lib/account-label'

export const dynamic = 'force-dynamic'
export const generateMetadata = routeMetadata('/data-ops/coverage')

function coverageDateLabel(row: AccountCoverage, c: CoverageCopy, language: Language): string {
  const date = (value: string | null) => value ? fmtDate(value, language) : EMPTY_VALUE
  if (row.sources.length > 1) return row.sources.map((source) => `${source.label} ${date(source.coveredThrough)}`).join(' · ')
  if (row.method === 'mixed') return c.mixed(date(row.apiCoveredThrough), date(row.statementCoveredThrough))
  return date(row.coveredThrough)
}

function coverageLagLabel(row: AccountCoverage, c: CoverageCopy): string {
  const days = (value: number | null) => value == null ? c.noCutoff : c.daysAgo(fmtNumber(value))
  if (row.sources.length > 1) return row.sources.map((source) => `${source.label} ${days(source.lagDays)}`).join(' · ')
  if (row.method === 'mixed') return c.mixed(days(row.apiLagDays), days(row.statementLagDays))
  return days(row.lagDays)
}

export default async function DataCoveragePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams
  const language = await getLanguage()
  const copy = getPageCopy('dataOps', language)
  const updatesCopy = getPageCopy('accountUpdates', language)
  const calendarCopy = getPageCopy('coverageCalendar', language)
  const ops = getDataOpsReview()
  const coverage = getAccountCoverage()
  const supplementary = getSupplementaryCoverage()
  const coverageCopy = copy.coverage
  const months = resolveCoverageWindow(params.months)
  const calendar = buildCoverageCalendar({ rows: getCoveragePeriods() }, { today: portfolioToday(), months })

  return (
    <>
      <PageHeader
        route="/data-ops/coverage" language={language}
        title={copy.title}
        emphasis={copy.emphasis}
        subtitle={copy.coverageSubtitle}
      />
      <PageTabs page="/data-ops" current="/data-ops/coverage" language={language} />

      <AccountCoverageSummary freshness={summarizeSupplementaryFreshness(supplementary.rows)} language={language} summary={summarizeAccountCoverage({ investmentRows: coverage.rows, supplementaryRows: supplementary.rows })} />

      <Card id="coverage-calendar" title={calendarCopy.title} info={calendarCopy.info} spacing="below"
        action={<CoverageWindowChips months={months} language={language} hrefFor={(m) => `/data-ops/coverage?months=${m}#coverage-calendar`} />}>
        <CoverageCalendarGrid calendar={calendar} language={language} groups={['investments', 'bankCma', 'crypto']}
          actionHref={coverageDetailAnchor} />
      </Card>

      <Card title={coverageCopy.title} info={coverageCopy.info} issues={{ count: coverage.actionNeeded, severity: 'problem' }} spacing="below" action={<TextLink href="#account-coverage">{coverageCopy.viewAll}</TextLink>}>
        <Columns columns="3" gap={3} className="mb-4">
          <MetricField label={coverageCopy.actionNeeded} value={fmtNumber(coverage.actionNeeded)} tone={countTone(FAULT_SEVERITY, coverage.actionNeeded)} />
          <MetricField label={coverageCopy.dueSoon} value={fmtNumber(coverage.dueSoon)} tone={countTone(TO_REVIEW_SEVERITY, coverage.dueSoon)} />
          <MetricField label={coverageCopy.current} value={fmtNumber(coverage.current)} tone="success" />
        </Columns>
        <div id="account-coverage">
          <DataTable
            caption={coverageCopy.title}
            rows={coverage.rows}
            getRowKey={(row: AccountCoverage) => row.id}
            emptyMessage={<span className="text-success">{coverageCopy.none} ✓</span>}
            columns={[
              {
                key: 'account',
                label: coverageCopy.columns.account,
                render: (row: AccountCoverage) => (
                  <>
                    <div className="flex items-center gap-2">
                      <Badge tone={statusTone(COVERAGE_SEVERITY, row.status)}>{coverageCopy.status[row.status]}</Badge>
                      <span className="font-medium text-ink">{row.brokerage}</span>
                    </div>
                    <div className="mt-1 text-label text-ink-3">{maskAccountLabel(row.account)}</div>
                  </>
                ),
              },
              { key: 'coverage', label: coverageCopy.columns.coverage, nowrap: true, render: (row: AccountCoverage) => <span className="tabular-nums">{coverageDateLabel(row, coverageCopy, language)}</span> },
              {
                key: 'lag',
                label: coverageCopy.columns.lag,
                nowrap: true,
                render: (row: AccountCoverage) => (
                  <span className="tabular-nums">
                    {coverageLagLabel(row, coverageCopy)}
                    {row.method !== 'mixed' && row.sources.length <= 1 && row.overdueDays ? <span className="ml-1 text-danger">(+{row.overdueDays})</span> : null}
                  </span>
                ),
              },
              {
                key: 'artifact',
                label: updatesCopy.next,
                render: (row: AccountCoverage) => (
                  <div className="max-w-[24rem]"><InvestmentUpdateAction row={row} language={language} /></div>
                ),
              },
              { key: 'method', label: coverageCopy.columns.method, nowrap: true, priority: 'secondary', render: (row: AccountCoverage) => ['current','due_soon','unconfirmed'].includes(row.status) ? updatesCopy.none : coverageCopy.methodLabel[row.method] },
              {
                key: 'destination',
                label: coverageCopy.columns.destination,
                priority: 'tertiary',
                render: (row: AccountCoverage) => ['current','due_soon','unconfirmed'].includes(row.status) ? updatesCopy.none : (
                  <>
                    <code className="text-label text-ink-3">{row.sources.length > 1 ? row.sources.filter(source => ['action_needed','missing'].includes(source.status)).map(source => source.destination).join(' · ') : row.destination}</code>
                    {row.sources.length <= 1 ? (
                      <div className="max-w-[15rem]">
                        <Note spacing="above-1" relaxed title={'checkDetail' in row.detail ? row.detail.checkDetail : undefined}>
                          {coverageDetailLabel(row.detail, coverageCopy, language)}
                        </Note>
                      </div>
                    ) : null}
                  </>
                ),
              },
            ]}
          />
        </div>
      </Card>

      <div id="supplementary-coverage" className="mb-5">
        <Card title={updatesCopy.title}
          info={updatesCopy.info}>
          <SupplementaryCoverageTable language={language} rows={supplementary.rows} />
        </Card>
      </div>

      <Card title={copy.sourceValidationIssues} issues={{ count: ops.sourceIssues.length + ops.validationIssues.length, severity: 'problem' }}>
          {ops.sourceIssues.length === 0 && ops.validationIssues.length === 0 ? (
            <EmptyState ok>{copy.noSourceValidationIssues}</EmptyState>
          ) : (
            <div className="space-y-4">
              {ops.sourceIssues.length > 0 && <FreshnessRows items={ops.sourceIssues} language={language} />}
              {ops.validationIssues.length > 0 && (
                <ul className="divide-y divide-line-subtle">
                  {ops.validationIssues.map((issue) => (
                    <li key={issue.id} className="flex flex-col gap-1 py-2.5 lg:flex-row lg:items-center lg:gap-3">
                      <Badge tone={statusTone(CHECK_RESULT_SEVERITY, issue.severity)}>{copy.sourceIssueStatuses[issue.status] ?? issue.status}</Badge>
                      <span className="min-w-0 flex-1 text-body font-medium text-ink">{issue.name}</span>
                      <span className="text-caption text-ink-3">{issue.detail}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </Card>
    </>
  )
}
