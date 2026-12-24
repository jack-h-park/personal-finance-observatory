import path from 'node:path'
import { DataTable } from '@/components/DataTable'
import { Columns, KpiBand } from '@/components/layout'
import { PageHeader } from '@/components/PageHeader'
import { PageTabs } from '@/components/PageTabs'
import { Badge, Callout, Card, Disclosure, MetricField, Note, TextLink } from '@/components/ui'
import { portfolioToday } from '@/lib/adapters/portfolio-db'
import { readBatchQueue } from '@/lib/adapters/spending-batch-review'
import { automationSummaryPath, readAutomationSummary } from '@/lib/adapters/spending-automation'
import { loadSpendingPilot } from '@/lib/adapters/spending-view'
import { assessSpendingCoverage } from '@/lib/domain/spending-coverage'
import { buildSpendingIntake, receivedByAccount, type AutomationSource, type IntakeDuty, type SpendingIntakeRow } from '@/lib/domain/spending-automation'
import { EMPTY_VALUE, fmtDateTime, localeFor } from '@/lib/format'
import { getLanguage } from '@/lib/i18n-server'
import { routeMetadata } from '@/lib/page-names'
import { SPENDING_INTAKE_COVERAGE_TONE, SPENDING_INTAKE_MODE_TONE, SPENDING_INTAKE_RUN_TONE, countTone, TO_REVIEW_SEVERITY } from '@/lib/tone'
import { getPageCopy } from '@/lib/ui-copy'

export const dynamic = 'force-dynamic'
export const generateMetadata = routeMetadata('/accounts/spending-intake')

type Copy = ReturnType<typeof getPageCopy<'spendingIntake'>>

function dutyText(duty: IntakeDuty, copy: Copy) {
  if (duty.kind !== 'dropInbox') return <>{copy.duty[duty.kind]}</>
  const received = duty.files.map(file => duty.through[file] ? copy.duty.dropInboxThrough(copy.files[file], duty.through[file]!) : null).filter(Boolean)
  return <>
    {copy.duty.dropInbox} ({duty.files.map(file => copy.files[file]).join(' · ')})
    {received.length ? <Note size="caption">{received.join(' · ')}</Note> : null}
  </>
}

function policyText(source: AutomationSource, copy: Copy, count: (value: number) => string) {
  const { card, bank, fallback } = source.policies
  const parts = [
    card ? (card.mode === 'allDebits' ? copy.policies.card : copy.policies.cardMerchants(count(card.merchants))) : null,
    bank ? [bank.moneyIn ? copy.policies.bank : null, bank.descriptions ? copy.policies.bankDescriptions(count(bank.descriptions)) : null].filter(Boolean).join(' · ') : null,
    fallback ? copy.policies.fallback : null,
  ].filter(Boolean)
  return parts.length ? parts.join(' · ') : copy.policies.none
}

function SourceDetail({ row, copy, count }: { row: SpendingIntakeRow; copy: Copy; count: (value: number) => string }) {
  const lines = row.sources.length + (row.inbox ? 1 : 0) + row.imports.length
  if (!lines) return null
  return (
    <Disclosure summary={copy.sourcesLabel} variant="link" size="caption" spacing="mt-1">
      <ul className="mt-1 space-y-1 text-caption text-ink-2">
        {row.sources.map(source => (
          <li key={source.key}>
            <span className="font-mono">{source.key}</span> · {source.spending ? copy.spendingKind(source.spending.since) : copy.kinds[source.kind] ?? source.kind}
            <Note size="caption">{policyText(source, copy, count)} · <span className="font-mono">{source.status}</span>{source.reason ? <> · <span className="font-mono">{source.reason}</span></> : null}</Note>
          </li>
        ))}
        {row.inbox ? <li>{copy.inboxSource}</li> : null}
        {row.imports.map(entry => (
          <li key={entry.source}><span className="font-mono">{entry.source}</span><Note size="caption">{copy.importLine(count(entry.count), entry.last)}</Note></li>
        ))}
      </ul>
    </Disclosure>
  )
}

export default async function SpendingIntakePage() {
  const language = await getLanguage()
  const accountsCopy = getPageCopy('accounts', language)
  const copy = getPageCopy('spendingIntake', language)
  const count = new Intl.NumberFormat(localeFor(language)).format
  const pilot = loadSpendingPilot()
  const summaryFile = automationSummaryPath()
  const read = readAutomationSummary(summaryFile)
  const queue = summaryFile ? readBatchQueue(path.dirname(summaryFile)) : undefined
  const summary = read.status === 'available' ? read.summary : null
  const fresh = read.status === 'available' && read.fresh
  const received = receivedByAccount(summary, fresh)
  const coverage = pilot.status === 'available' ? assessSpendingCoverage(pilot.snapshot, { today: portfolioToday(), received }).accounts : []
  // An old queue cannot say nothing waits: count its batches only while it is fresh.
  const report = buildSpendingIntake({ summary, fresh, coverage, batches: queue?.fresh ? queue.batches : [] })
  const labels = pilot.status === 'available' ? pilot.accounts[language] : undefined
  const checkedAt = summary ? fmtDateTime(summary.checkedAt, language) : null

  return (
    <>
      <PageHeader
        route="/accounts/spending-intake" language={language}
        title={accountsCopy.title}
        emphasis={accountsCopy.emphasis}
        subtitle={copy.subtitle}
      />
      <PageTabs page="/accounts" current="/accounts/spending-intake" language={language} />

      <Card spacing="below">
        {read.status === 'missing' ? <Callout tone="info" role="note" spacing="mb-3">{copy.missing}<Note size="caption">{copy.missingHint}</Note></Callout> : null}
        {read.status === 'unreadable' ? <Callout tone="warning" role="status" spacing="mb-3">{copy.unreadable}<Note size="caption">{copy.unreadableHint}</Note></Callout> : null}
        {summary && !fresh ? <Callout tone="warning" role="status" spacing="mb-3">{copy.stale(checkedAt!)}</Callout> : null}
        {summary && summary.ledger === null ? <Callout tone="warning" role="status" spacing="mb-3">{copy.ledgerUnknown}</Callout> : null}
        {pilot.status === 'unavailable' ? <Callout tone="danger" role="alert" spacing="mb-3">{copy.snapshotUnavailable}</Callout> : null}
        {summary && !queue ? <Callout tone="warning" role="status" spacing="mb-3">{copy.queueUnknown}</Callout> : null}
        {summary && queue && !queue.fresh ? <Callout tone="warning" role="status" spacing="mb-3">{copy.queueStale(fmtDateTime(queue.checkedAt, language))}</Callout> : null}
        {summary && fresh ? <Note size="caption" spacing="below-3">{copy.checked(checkedAt!)}</Note> : null}
        <KpiBand columns={4}>
          <MetricField label={copy.tiles.automatic} hint={copy.tiles.automaticHint}
            value={summary ? count(report.counts.autoApproval) : EMPTY_VALUE} />
          <MetricField label={copy.tiles.needsPerson} hint={copy.tiles.needsPersonHint}
            value={summary ? count(report.needsPerson) : EMPTY_VALUE} tone={summary ? countTone(TO_REVIEW_SEVERITY, report.needsPerson) : 'neutral'} />
          <MetricField label={copy.tiles.manual} hint={copy.tiles.manualHint}
            value={summary ? count(report.manualDuty) : EMPTY_VALUE} tone="neutral" />
          <MetricField label={copy.tiles.behind} hint={copy.tiles.behindHint}
            value={pilot.status === 'available' ? count(report.behind) : EMPTY_VALUE} tone={countTone(TO_REVIEW_SEVERITY, report.behind)} />
        </KpiBand>
      </Card>

      <Card id="spending-intake" title={copy.tableTitle} spacing="below"
        action={<TextLink href="/data-ops#spending-batches">{copy.approveLink}</TextLink>}>
        <Note size="caption" spacing="below-3">{copy.tableHint}</Note>
        <DataTable rows={report.rows} caption={copy.tableTitle} minWidth="58rem" pinFirstColumn
          getRowKey={row => row.accountId}
          emptyMessage={copy.empty}
          columns={[
            { key: 'account', label: copy.columns.account, render: row => (
              <>
                <span className="text-ink">{labels?.get(row.accountId)?.label ?? row.accountId}</span>
                {labels?.get(row.accountId) ? <Note size="caption"><span className="font-mono">{row.accountId}</span></Note> : null}
              </>
            ) },
            { key: 'now', label: copy.columns.now, render: row => (
              <div className="max-w-[14rem]">
                <Badge tone={SPENDING_INTAKE_RUN_TONE[row.run]}>{copy.runs[row.run]}</Badge>
                {row.waiting.length ? row.waiting.map((item, index) => (
                  <Note key={index} size="caption">
                    {item.kind === 'batches' ? <>{copy.waiting.batches(count(item.count))}{item.since ? ` · ${copy.waiting.since(fmtDateTime(item.since, language))}` : ''}</>
                      : item.kind === 'inboxPairs' ? copy.waiting.inboxPairs(count(item.count))
                        : <>{copy.waiting.failed(item.source)}{item.reason ? <> · <span className="font-mono">{item.reason}</span></> : null}</>}
                  </Note>
                )) : <Note size="caption">{copy.waiting.nothing}</Note>}
              </div>
            ) },
            { key: 'arrives', label: copy.columns.arrives, render: row => (
              <div className="max-w-[18rem]">
                <Badge tone={SPENDING_INTAKE_MODE_TONE[row.mode]}>{copy.modes[row.mode]}</Badge>
                <Note size="caption">{copy.modeDetail[row.mode]}</Note>
                <SourceDetail row={row} copy={copy} count={count} />
              </div>
            ) },
            { key: 'person', label: copy.columns.person, render: row => <div className="max-w-[16rem] text-caption text-ink-2">{dutyText(row.duty, copy)}</div> },
            { key: 'coverage', label: copy.columns.coverage, nowrap: true, render: row => (
              <>
                <Badge tone={SPENDING_INTAKE_COVERAGE_TONE[row.coverage]}>{copy.coverage[row.coverage]}</Badge>
                {row.through ? <Note size="caption"><span className="font-mono">{copy.through(row.through)}</span></Note> : null}
              </>
            ) },
          ]}
        />
      </Card>

      <Card title={copy.legendTitle} spacing="below">
        <Columns as="dl" columns="1-md-2" gap="x-8-y-3">
          {(Object.keys(copy.modeDetail) as (keyof Copy['modeDetail'])[]).map(mode => (
            <div key={mode}>
              <dt><Badge tone={SPENDING_INTAKE_MODE_TONE[mode]}>{copy.modes[mode]}</Badge></dt>
              <dd className="mt-1 text-caption text-ink-2">{copy.modeDetail[mode]}</dd>
            </div>
          ))}
        </Columns>
      </Card>
    </>
  )
}
