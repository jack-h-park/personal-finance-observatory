import { clsx } from 'clsx'
import { Badge, EmptyState, TextLink } from '@/components/ui'
import { ChipGroup, LinkChip } from '@/components/LinkChips'
import { DataTable } from '@/components/DataTable'
import { maskAccountLabel } from '@/lib/account-label'
import { fmtDate, fmtMonth, fmtNumber } from '@/lib/format'
import type { Language } from '@/lib/i18n'
import { COVERAGE_CALENDAR_TONE, toneBgClass } from '@/lib/tone'
import { getPageCopy } from '@/lib/ui-copy'
import {
  COVERAGE_MONTH_STATUSES,
  COVERAGE_WINDOWS,
  coveredRuns,
  type CoverageCalendar,
  type CoverageCalendarRow,
  type CoverageCell,
  type CoverageGroup,
  type CoverageMonthStatus,
  type CoverageWindow,
} from '@/lib/application/coverage-calendar'

type Copy = ReturnType<typeof getPageCopy<'coverageCalendar'>>

/**
 * One month square. Unavailable drops the fill so the dashed outline reads as "nothing known"; outside is a grey
 * square with a solid edge, "nothing owed". Both edges take the control border (3:1), never an opacity fade.
 */
export function squareClass(status: CoverageMonthStatus) {
  return clsx(
    'inline-block h-3.5 w-3.5 shrink-0 rounded-[3px]',
    status === 'unavailable'
      ? 'border border-dashed border-line-control bg-transparent'
      : status === 'outside'
        ? 'border border-line-control bg-line'
        : toneBgClass(COVERAGE_CALENDAR_TONE[status]),
  )
}

/** A cell's accessible text: status and month, then the count and each source with its period and basis. */
function cellLabel(cell: CoverageCell, copy: Copy, language: Language) {
  const parts = [copy.cellLabel(copy.statuses[cell.status], fmtMonth(cell.month, language, { year: true }))]
  if (cell.sources.length) {
    parts.push(copy.sourceCount(cell.sources.length, fmtNumber(cell.sources.length)))
    for (const source of cell.sources) {
      const name = source.sha256Prefix ? `${source.source} ${source.sha256Prefix}` : source.source
      const period = copy.period(source.start && fmtDate(source.start, language), fmtDate(source.end, language))
      parts.push(`${name}: ${period} (${copy.basis[source.basis]})`)
    }
  }
  return parts.join(' · ')
}

function Cell({ cell, href, copy, language }: { cell: CoverageCell; href?: string; copy: Copy; language: Language }) {
  const label = cellLabel(cell, copy, language)
  const actionable = cell.status === 'missing' || cell.status === 'conflicting'
  if (actionable && href) {
    // The tooltip keeps the plain label; the action suffix is for assistive tech, which hears the link's name.
    // A plain anchor: the target is a section anchor, often on the same page.
    return <a href={href} title={label} aria-label={`${label} · ${copy.openAction}`} className={squareClass(cell.status)} />
  }
  // Every other square is a labelled image, not a tab stop: only the cells that lead somewhere take focus.
  return <span role="img" title={label} aria-label={label} className={squareClass(cell.status)} />
}

function runsText(row: CoverageCalendarRow, copy: Copy, language: Language) {
  const runs = coveredRuns(row)
  if (!runs.length) return copy.noRuns
  return runs.map(run => run.start === run.end
    ? fmtMonth(run.start, language, { year: true })
    : copy.columns.months(fmtMonth(run.start, language, { year: true }), fmtMonth(run.end, language, { year: true }))).join(', ')
}

export function CoverageCalendarGrid({ calendar, language, groups, actionHref, fullCalendarHref }: {
  calendar: CoverageCalendar
  language: Language
  /** Which groups to draw, in this order; a group with no rows is skipped. */
  groups: readonly CoverageGroup[]
  /** Where a missing or conflicting cell links: one anchor per group, or per row when a group spans sections. */
  actionHref: Partial<Record<CoverageGroup, string>> | ((row: CoverageCalendarRow) => string | undefined)
  /** When set (the /accounts grid), a `TextLink` with `copy.fullCalendar` is drawn under the tables. */
  fullCalendarHref?: string
}) {
  const copy = getPageCopy('coverageCalendar', language)
  const sections = groups
    .map(group => ({ group, rows: calendar.rows.filter(row => row.group === group) }))
    .filter(section => section.rows.length > 0)
  const first = calendar.months[0]
  const last = calendar.months[calendar.months.length - 1]
  const monthsLabel = first && last
    ? copy.columns.months(fmtMonth(first, language, { year: true }), fmtMonth(last, language, { year: true }))
    : copy.columns.runs

  return <div>
    <ul aria-label={copy.legend} className="mb-3 flex flex-wrap gap-x-4 gap-y-1 text-label text-ink-2">
      {COVERAGE_MONTH_STATUSES.map(status => <li key={status} className="inline-flex items-center gap-1.5">
        <span aria-hidden="true" className={squareClass(status)} />
        {copy.statuses[status]}
      </li>)}
    </ul>
    {sections.length ? sections.map(({ group, rows }) => <div key={group} className="mt-4">
      <h3 className="mb-2 font-medium">{copy.groups[group]}</h3>
      {/* No minimum width: the month strip is hidden below md, so the account and covered-runs columns must fit a
          phone's card without sideways scroll. From md the strip's own width keeps the table as wide as it needs. */}
      <DataTable caption={copy.groups[group]} rows={rows} getRowKey={row => row.id} pinFirstColumn size="caption" minWidth="0" columns={[
        { key: 'account', label: copy.columns.account, render: row => <div>
          <div>{maskAccountLabel(row.label)}</div>
          {row.receiptState === 'conflicting' ? <>
            <div className="mt-1"><Badge tone={COVERAGE_CALENDAR_TONE.conflicting}>{copy.statuses.conflicting}</Badge></div>
            <div className="mt-1 text-label text-ink-3">{copy.disputed(row.disputedSources.join(', '))}</div>
          </> : null}
          {row.receiptState === 'unavailable' ? <div className="mt-1 text-label text-ink-3">{copy.unavailableNote}</div> : null}
          {!row.expectationRecorded && row.receiptState === 'declared' ? <div className="mt-1 text-label text-ink-3">{copy.noExpectation}</div> : null}
        </div> },
        { key: 'months', label: monthsLabel, priority: 'secondary', render: row => <div className="flex gap-0.5">
          {row.cells.map(cell => <Cell key={cell.month} cell={cell} href={typeof actionHref === 'function' ? actionHref(row) : actionHref[group]} copy={copy} language={language} />)}
        </div> },
        { key: 'runs', label: copy.columns.runs, render: row => runsText(row, copy, language) },
      ]} />
    </div>) : <EmptyState>{copy.empty}</EmptyState>}
    {fullCalendarHref ? <div className="mt-3 text-label"><TextLink href={fullCalendarHref}>{copy.fullCalendar}</TextLink></div> : null}
  </div>
}

export function CoverageWindowChips({ months, language, hrefFor }: {
  months: CoverageWindow
  language: Language
  hrefFor: (months: CoverageWindow) => string
}) {
  const copy = getPageCopy('coverageCalendar', language)
  return <ChipGroup label={copy.window}>
    {COVERAGE_WINDOWS.map(m => <LinkChip key={m} href={hrefFor(m)} active={m === months}>{copy.months(fmtNumber(m))}</LinkChip>)}
  </ChipGroup>
}
