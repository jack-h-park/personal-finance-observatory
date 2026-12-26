import { squareClass } from '@/components/CoverageCalendar'
import { DataTable } from '@/components/DataTable'
import { Badge, Callout, Card, Note, TextLink } from '@/components/ui'
import { portfolioToday } from '@/lib/adapters/portfolio-db'
import { readSpendingReceived } from '@/lib/adapters/spending-automation'
import { loadSpendingPilot } from '@/lib/adapters/spending-view'
import type { CoverageMonthStatus } from '@/lib/application/coverage-calendar'
import { assessSpendingCoverage, SPENDING_COVERAGE_CELLS, type SpendingAccountCoverage, type SpendingCoverageCellStatus } from '@/lib/domain/spending-coverage'
import { summarizeSpendingAccounts } from '@/lib/domain/spending-view'
import { fmtMonth, localeFor } from '@/lib/format'
import type { Language } from '@/lib/i18n'
import { SPENDING_COVERAGE_TONE } from '@/lib/tone'
import { getPageCopy } from '@/lib/ui-copy'

type Copy = ReturnType<typeof getPageCopy<'spending'>>

/** The coverage calendar's squares, so a month reads the same on both grids: behind is the partial (warning) square. */
const CELL_SQUARE: Record<SpendingCoverageCellStatus, CoverageMonthStatus> = {
  covered: 'covered', behind: 'partial', unknown: 'unavailable', outside: 'outside',
}

function MonthStrip({ account, copy, language, count }: {
  account: SpendingAccountCoverage; copy: Copy; language: Language; count: (value: number) => string
}) {
  return (
    <span className="flex gap-0.5">
      {account.cells.map(cell => {
        const label = copy.coverageCell(copy.coverageCells[cell.status], fmtMonth(cell.month, language, { year: true }), count(cell.count))
        return <span key={cell.month} role="img" title={label} aria-label={label} className={squareClass(CELL_SQUARE[cell.status])} />
      })}
    </span>
  )
}

function coverageDetail(account: SpendingAccountCoverage, copy: Copy, count: (value: number) => string) {
  const detail = copy.coverageDetail
  const received = account.received
  if (received) {
    const reach = detail.received[received.basis](received.through)
    const parts = [reach]
    if (received.failedAt) parts.push(detail.collectionFailed)
    // A feed that is current while the card goes unused: say so, so a quiet month is not read as missing.
    if (account.status === 'current' && account.idleDays > 7) parts.push(detail.quiet(account.through))
    if (account.status === 'behind' && received.basis === 'file') parts.push(detail.fileDue)
    return parts.join(' · ')
  }
  if (account.status === 'behind') return detail.behind(count(account.idleDays), count(account.expectedDays!))
  if (account.status === 'current') return detail.current(count(account.expectedDays!))
  if (account.status === 'dormant') return detail.dormant(count(account.idleDays))
  // Unknown despite a known rhythm: the account's newest export no longer lists it.
  if (account.expectedDays !== null) return [detail.current(count(account.expectedDays)), detail.collectionFailed].join(' · ')
  return detail.unknown
}

export function SpendingAccountPanel({ language, mode }: { language: Language; mode: 'coverage' | 'review' }) {
  const pilot = loadSpendingPilot()
  if (pilot.status === 'disabled') return null
  const copy = getPageCopy('spending', language)
  const reviewMode = mode === 'review'
  const title = reviewMode ? copy.spendingReview : copy.spendingCoverage
  const id = reviewMode ? 'spending-review' : 'spending-coverage'
  if (pilot.status === 'unavailable') {
    return <Card title={title} id={id} spacing="below">
      <Callout tone="danger" role="alert">{copy.unavailable} {copy.unavailableHint}</Callout>
    </Card>
  }
  const { snapshot } = pilot
  const accounts = pilot.accounts[language]
  const coverage = summarizeSpendingAccounts(snapshot)
  const rows = coverage.filter(row => row.heldCount > 0)
  const count = new Intl.NumberFormat(localeFor(language)).format
  const viewAccount = (accountId: string, anchor: string) =>
    (anchor === 'spending-holds' ? '/spending/review?' : '/spending/transactions?') +
    new URLSearchParams({ account: accountId }).toString() + '#' + anchor
  const accountCell = (accountId: string, anchor: string) => (
    <>
      <TextLink href={viewAccount(accountId, anchor)}>{accounts.get(accountId)?.label ?? accountId}</TextLink>
      {accounts.get(accountId)?.note ? <Note size="caption">{accounts.get(accountId)?.note}</Note> : null}
    </>
  )
  const heldCell = (accountId: string, held: number) => held > 0 ? (
    <TextLink href={viewAccount(accountId, 'spending-holds')}>{copy.heldCount(count(held))}</TextLink>
  ) : snapshot.reviewIncomplete ? copy.unknownHolds : copy.noHolds
  const incomplete = snapshot.reviewIncomplete ? (
    <Callout tone="warning" role="status" spacing="mb-3">{copy.incomplete}</Callout>
  ) : null

  if (!reviewMode) {
    const held = new Map(coverage.map(row => [row.accountId, row.heldCount]))
    const report = assessSpendingCoverage(snapshot, { today: portfolioToday(), received: readSpendingReceived() })
    return (
      <Card title={title} id={id} spacing="below" action={<TextLink href="/data-ops#spending-review">{copy.spendingReview}</TextLink>}>
        <Note size="caption" spacing="below-3">{copy.coverageHint} <TextLink href="/accounts/spending-intake">{copy.viewIntake}</TextLink></Note>
        {incomplete}
        <ul aria-label={copy.coverageLegend} className="mb-3 flex flex-wrap gap-x-4 gap-y-1 text-label text-ink-2">
          {SPENDING_COVERAGE_CELLS.map(status => <li key={status} className="inline-flex items-center gap-1.5">
            <span aria-hidden="true" className={squareClass(CELL_SQUARE[status])} />{copy.coverageCells[status]}
          </li>)}
        </ul>
        <DataTable rows={report.accounts} caption={title} minWidth="56rem"
          getRowKey={row => row.accountId}
          emptyMessage={copy.noAccountRows}
          columns={[
            { key: 'account', label: copy.account, render: row => accountCell(row.accountId, 'spending-transactions') },
            { key: 'status', label: copy.coverageStatus, render: row => (
              <>
                <Badge tone={SPENDING_COVERAGE_TONE[row.status]}>{copy.coverageStatuses[row.status]}</Badge>
                <Note size="caption">{coverageDetail(row, copy, count)}</Note>
              </>
            ) },
            { key: 'months', label: copy.coverageMonths, nowrap: true, render: row => <MonthStrip account={row} copy={copy} language={language} count={count} /> },
            { key: 'last', label: copy.last, nowrap: true, render: row => <span className="font-mono">{row.through}</span> },
            { key: 'first', label: copy.first, nowrap: true, render: row => <span className="font-mono">{row.first}</span> },
            { key: 'count', label: copy.count, align: 'right', render: row => <span className="font-mono">{count(row.count)}</span> },
            { key: 'heldCount', label: copy.reviewStatus, nowrap: true, render: row => heldCell(row.accountId, held.get(row.accountId) ?? 0) },
          ]}
        />
      </Card>
    )
  }

  return (
    <Card title={title} id={id} spacing="below" action={<TextLink href="/accounts#spending-coverage">{copy.viewCoverage}</TextLink>}>
      <Note size="caption" spacing="below-3">{copy.holdsHint}</Note>
      {incomplete}
      <DataTable rows={rows} caption={title} minWidth="39rem"
        getRowKey={row => `${row.accountId}:${row.currency}`}
        emptyMessage={snapshot.reviewIncomplete ? copy.unknownHolds : copy.allClear}
        columns={[
          { key: 'account', label: copy.account, render: row => accountCell(row.accountId, 'spending-holds') },
          { key: 'first', label: copy.first, nowrap: true, render: row => <span className="font-mono">{row.first}</span> },
          { key: 'last', label: copy.last, nowrap: true, render: row => <span className="font-mono">{row.last}</span> },
          { key: 'count', label: copy.count, align: 'right', render: row => <span className="font-mono">{count(row.count)}</span> },
          { key: 'heldCount', label: copy.reviewStatus, nowrap: true, render: row => heldCell(row.accountId, row.heldCount) },
        ]}
      />
    </Card>
  )
}
