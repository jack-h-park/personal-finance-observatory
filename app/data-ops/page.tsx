import { SpendingBatchReview } from '@/components/SpendingBatchReview'
import { SpendingOwnerReview } from '@/components/SpendingOwnerReview'
import { SpendingAccountPanel } from '@/components/SpendingAccountPanel'
import { ActionFiles } from '@/components/ActionFiles'
import { PageHeader } from '@/components/PageHeader'
import { PageTabs } from '@/components/PageTabs'
import { Button } from '@/components/controls'
import { Badge, Card, EmptyState, TextLink } from '@/components/ui'
import { getAccountCoverage, getDataOpsReview, getSupplementaryCoverage, type DataOpsReview } from '@/lib/adapters/portfolio-db'
import { pendingFiles } from '@/lib/application/action-files'
import { pendingSpendingDecisions } from '@/lib/adapters/spending-decisions'
import { fmtNumber } from '@/lib/format'
import { getLanguage } from '@/lib/i18n-server'
import { getPageCopy, getUiCopy } from '@/lib/ui-copy'
import { priorityTone } from '@/lib/tone'
import { routeMetadata } from '@/lib/page-names'
import { dataOpsLinkedIssues, fmtCount, queueRowCapped } from '@/lib/header-status'

export const dynamic = 'force-dynamic'
export const generateMetadata = routeMetadata('/data-ops')

type QueueRow = DataOpsReview['actionQueue'][number]

export default async function DataOpsPage() {
  const language = await getLanguage()
  const copy = getPageCopy('dataOps', language)
  const priorityLabels = getUiCopy(language).priority
  const ops = getDataOpsReview()
  const files = pendingFiles(getAccountCoverage().rows, getSupplementaryCoverage().rows)
  const decisions = pendingSpendingDecisions()
  const priorityWork = dataOpsLinkedIssues(copy, ops.actionQueue, language)
  const issueCount = priorityWork.issues.count
  const jumps = [
    { href: '#account-coverage', value: fmtNumber(files.accounts), label: copy.files.title },
    ...(decisions === null ? [] : [{ href: '#decisions', value: fmtNumber(decisions), label: copy.decisionsTitle }]),
    { href: '#data-ops-priority-work', value: fmtCount(issueCount, priorityWork.issues.capped, language), label: copy.cleanupTitle },
  ]

  return (
    <>
      <PageHeader
        route="/data-ops" language={language}
        title={copy.title}
        emphasis={copy.emphasis}
        subtitle={copy.subtitle}
        status={priorityWork.status}
      />
      <PageTabs page="/data-ops" current="/data-ops" language={language} />

      <nav aria-label={copy.jumpLabel} className="mb-5 flex flex-wrap gap-3">
        {jumps.map((jump) => (
          <Button key={jump.href} href={jump.href} size="md">
            <span className="text-title tabular-nums">{jump.value}</span> {jump.label}
          </Button>
        ))}
      </nav>

      <ActionFiles files={files} language={language} />

      {decisions === null ? null : (
        <section id="decisions" aria-labelledby="decisions-title">
          <h2 id="decisions-title" className="mb-3 text-section font-semibold text-ink">{copy.decisionsTitle}</h2>
          <SpendingBatchReview language={language} />
          <SpendingOwnerReview language={language} />
          <SpendingAccountPanel mode="review" language={language} />
        </section>
      )}

      <Card id="data-ops-priority-work" title={copy.cleanupTitle} info={copy.priorityWorkInfo} spacing="below" issues={priorityWork.issues}>
        {ops.actionQueue.length === 0 ? (
          <EmptyState ok>{copy.noPriorityWork}</EmptyState>
        ) : (
          <ul className="divide-y divide-line-subtle">
            {ops.actionQueue.map((r: QueueRow) => (
              <li key={r.kind} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-3">
                <div className="md:w-36"><Badge tone={priorityTone(r.priority)}>{priorityLabels[r.priority] ?? r.priority}</Badge></div>
                <div className="min-w-0 basis-full md:basis-0 md:flex-1">
                  <div className="font-semibold text-ink">{copy.queue[r.kind]?.area ?? r.kind} · <span className="tabular-nums">{fmtCount(r.count, queueRowCapped(r), language)}</span></div>
                  <div className="text-caption text-ink-2">{copy.queue[r.kind]?.action ?? r.kind}</div>
                </div>
                <TextLink href={r.href}>{copy.view}</TextLink>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  )
}
