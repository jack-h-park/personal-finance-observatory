import { InvestmentUpdateAction, coverageArtifactLabel, coverageDetailLabel } from '@/components/AccountUpdateAction'
import { SupplementaryNextAction } from '@/components/SupplementaryCoverageTable'
import { Badge, Card, Disclosure, EmptyState, TextLink } from '@/components/ui'
import { maskAccountLabel } from '@/lib/account-label'
import type { AccountCoverage } from '@/lib/adapters/portfolio-db'
import type { InvestmentFiles, PendingFiles } from '@/lib/application/action-files'
import { fmtDate, fmtNumber } from '@/lib/format'
import type { Language } from '@/lib/i18n'
import { COVERAGE_SEVERITY, statusTone } from '@/lib/tone'
import { getPageCopy } from '@/lib/ui-copy'

const LINE = 'flex flex-col gap-x-3 gap-y-1 py-3 md:flex-row md:items-start'

function Line({ badge, title, detail, period, howTo, children }: {
  badge: React.ReactNode
  title: string
  detail: string
  period: string
  howTo: string
  children: React.ReactNode
}) {
  return (
    <li className={LINE}>
      <div className="md:w-36 md:shrink-0">{badge}</div>
      <div className="min-w-0 md:flex-1">
        <div className="font-semibold text-ink">{title}</div>
        <div className="text-caption text-ink-2">{detail}</div>
        <Disclosure variant="link" size="caption" summary={howTo}>
          <div className="mt-1 space-y-3 rounded-md bg-sunken p-3 text-caption text-ink-2">{children}</div>
        </Disclosure>
      </div>
      <div className="text-label tabular-nums text-ink-2 md:w-48 md:shrink-0 md:text-right">{period}</div>
    </li>
  )
}

/** Where one account's file goes and which date it is judged by. */
function Destination({ row, language }: { row: AccountCoverage; language: Language }) {
  const coverage = getPageCopy('dataOps', language).coverage
  if (row.sources.length > 1) {
    return <code className="text-label text-ink-3">{row.sources.filter((source) => source.status !== 'current').map((source) => source.destination).join(' · ')}</code>
  }
  return <div className="text-label text-ink-3"><code>{row.destination}</code> {coverageDetailLabel(row.detail, coverage, language)}</div>
}

export function ActionFiles({ files, language }: { files: PendingFiles; language: Language }) {
  const copy = getPageCopy('dataOps', language)
  const coverage = copy.coverage
  const updates = getPageCopy('accountUpdates', language)
  const age = (days: number | null) => days == null ? coverage.noCutoff : copy.files.daysAgo(fmtNumber(days))
  const since = (from: string | null) => from ? `${fmtDate(from, language)} ~ ${copy.files.today}` : ''
  const artifacts = (group: InvestmentFiles) => {
    const names = group.rows.flatMap((row) => row.sources.length > 1
      ? row.sources.filter((source) => !['current', 'due_soon'].includes(source.status)).map((source) => coverageArtifactLabel(source.artifact, coverage))
      : row.artifacts.map((artifact) => coverageArtifactLabel(artifact, coverage)))
    const unique = [...new Set(names)].join(' + ')
    return group.rows.length > 1 ? `${unique} · ${group.rows.map((row) => maskAccountLabel(row.account)).join(', ')}` : unique
  }

  return (
    <Card id="account-coverage" title={copy.files.title} spacing="below" action={<TextLink href="/data-ops/coverage">{copy.files.fullCoverage}</TextLink>}>
      {files.accounts === 0 ? <EmptyState ok>{copy.files.none}</EmptyState> : null}
      <ul className="divide-y divide-line-subtle">
        {files.investments.map((group) => (
          <Line key={group.brokerage}
            badge={<Badge tone={statusTone(COVERAGE_SEVERITY, group.status)}>{group.status === 'unconfirmed' ? coverage.status.unconfirmed : age(group.lagDays)}</Badge>}
            title={group.brokerage}
            detail={artifacts(group)}
            period={since(group.from)}
            howTo={copy.files.howTo}
          >
            {group.rows.map((row) => (
              <div key={row.id} className="space-y-1">
                {group.rows.length > 1 ? <div className="font-semibold text-ink">{maskAccountLabel(row.account)}</div> : null}
                <InvestmentUpdateAction row={row} language={language} />
                <Destination row={row} language={language} />
              </div>
            ))}
          </Line>
        ))}
      </ul>
      {files.others.length ? (
        <div id="supplementary-coverage" className="border-t border-line-subtle pt-2">
          <Disclosure summary={copy.files.other(fmtNumber(files.others.length))} weight="medium" defaultOpen={files.investments.length === 0}>
            <ul className="divide-y divide-line-subtle">
              {files.others.map((row) => (
                <Line key={row.label}
                  badge={<Badge tone={statusTone(COVERAGE_SEVERITY, row.status)}>{row.status === 'action_needed' ? age(row.lagDays) : updates.statuses[row.status]}</Badge>}
                  title={maskAccountLabel(row.label)}
                  detail={updates.kinds[row.kind]}
                  period={row.historyGap ? `${fmtDate(row.historyGap.from, language)} ~ ${fmtDate(row.historyGap.to, language)}` : since(row.latestDate)}
                  howTo={copy.files.howTo}
                >
                  <SupplementaryNextAction coverage={row} language={language} />
                </Line>
              ))}
            </ul>
          </Disclosure>
        </div>
      ) : null}
    </Card>
  )
}
