/**
 * `pnpm sources:calendar` — which months does each account have statements for?
 *
 * The same month-by-month grid the `/data-ops` coverage calendar draws, built
 * from parser-declared statement periods and reviewed confirmations
 * (getCoveragePeriods) by the shared pure helper (buildCoverageCalendar). The
 * adapter opens the database read-only; nothing here writes.
 */
import { getCoveragePeriods } from '@/lib/adapters/portfolio-db'
import {
  buildCoverageCalendar,
  COVERAGE_GROUPS,
  COVERAGE_WINDOWS,
  DEFAULT_COVERAGE_WINDOW,
  type CoverageCalendar,
  type CoverageGroup,
  type CoverageMonthStatus,
  type CoverageWindow,
} from '@/lib/application/coverage-calendar'
import { buildProvenance, provenanceLines, table, todayLosAngeles, UsageError, type CliContext, type Command, type ParsedFlags, type Provenance } from '@/lib/cli/common'

const GLYPHS: Record<CoverageMonthStatus, string> = {
  covered: '#',
  partial: '+',
  missing: 'x',
  conflicting: '!',
  outside: '.',
  unavailable: '?',
}

function monthsFlag(flags: ParsedFlags): CoverageWindow {
  const value = flags.months
  if (value == null) return DEFAULT_COVERAGE_WINDOW
  const text = String(value)
  const match = COVERAGE_WINDOWS.find((window) => String(window) === text)
  if (match == null) throw new UsageError('--months must be 12, 24 or 36')
  return match
}

function groupFlag(flags: ParsedFlags): CoverageGroup | null {
  const value = flags.group
  if (value == null) return null
  const text = String(value)
  const match = COVERAGE_GROUPS.find((group) => group === text)
  if (match == null) throw new UsageError(`--group must be one of ${COVERAGE_GROUPS.join(', ')}`)
  return match
}

export function runSourcesCalendar(
  flags: ParsedFlags,
  ctx: CliContext
): {
  provenance: Provenance
  inputs: { months: CoverageWindow; group: CoverageGroup | null; today: string }
  calendar: CoverageCalendar
} {
  const months = monthsFlag(flags)
  const group = groupFlag(flags)
  const today = todayLosAngeles()
  const rows = getCoveragePeriods().filter((row) => group == null || row.group === group)
  return {
    provenance: buildProvenance({ conn: ctx.conn, policyState: ctx.policyState, dbPath: ctx.dbPath }),
    inputs: { months, group, today },
    calendar: buildCoverageCalendar({ rows }, { today, months }),
  }
}

function textSourcesCalendar(r: Record<string, any>) {
  const calendar = r.calendar as CoverageCalendar
  return [
    `sources:calendar — ${r.inputs.months} months through ${calendar.months.at(-1)}`,
    '# covered  + partial  x missing  ! conflicting  . outside  ? unavailable',
    '',
    table(
      ['group', 'account', ...calendar.months],
      calendar.rows.map((row) => [row.group, row.label, ...row.cells.map((cell) => GLYPHS[cell.status])])
    ),
    '',
    provenanceLines(r.provenance),
  ].join('\n')
}

export const sourcesCalendarCommand: Command = {
  name: 'sources:calendar',
  usage: 'pnpm sources:calendar [--months 12|24|36] [--group investments|bankCma|crypto] [--json]',
  flags: { months: 'string', group: 'string' },
  description: 'Month-by-month statement coverage per account from parser-declared periods and reviewed confirmations.',
  flagDocs: {
    months: { description: 'Window length in months: 12, 24 or 36; defaults to 24.' },
    group: { description: 'Restrict rows to one group: investments, bankCma or crypto.' },
  },
  run: runSourcesCalendar as Command['run'],
  text: textSourcesCalendar,
}
