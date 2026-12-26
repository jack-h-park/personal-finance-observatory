import type { SpendingAccountCoverage, SpendingCoverageStatus, SpendingReceived } from './spending-coverage'

/**
 * How each spending account's data reaches the ledger, and what a person still has to do for it.
 *
 * The runner publishes a summary of its sources next to the batch queue (automation-summary.json,
 * written by scripts/spending-daily.py); the app never reads the runner's own config. This module
 * joins that summary with the ledger's coverage and the batch queue, one row per account.
 *
 * An account no configured source feeds is never shown as automated: when every ledger row it has
 * came from a one-time import (a `reviewed-` or `owner-reviewed-` source), it is manual only.
 */

export const AUTOMATION_SOURCE_KINDS = ['simplefin', 'snaptrade-fallback', 'snaptrade-card', 'us-evidence', 'workbook', 'banksalad-evidence', 'unknown'] as const
export type AutomationSourceKind = (typeof AUTOMATION_SOURCE_KINDS)[number]

export type AutomationPolicies = {
  card?: { mode: 'allDebits' | 'merchants'; merchants: number; since: string | null }
  bank?: { moneyIn: boolean; descriptions: number; since: string | null }
  fallback?: { primary: string | null }
}

export type AutomationSource = {
  key: string
  kind: AutomationSourceKind
  accounts: string[]
  /** inbox: a BankSalad spending source, fed by the BankSalad export dropped in the inbox. */
  collection: 'automatic' | 'inbox' | 'manual' | 'unknown'
  policies: AutomationPolicies
  /** Set when the source turns the account's BankSalad rows into spending, from `since` on. */
  spending?: { since: string | null }
  /** The runner's last result for the source: already_published, awaiting_review, nothing_new, account_missing, failed, … */
  status: string
  reason?: string
  awaitingSince?: string
  /** When the source's latest capture or file reached the runner. */
  receivedAt: string | null
  /** The first and last day the source's latest data covers: the bank's as-of day, or an export's period. */
  dataFrom?: string
  dataThrough?: string
  /** The collector's latest attempt for a bank feed. A failed one leaves the last good capture in place. */
  lastAttempt?: { status: 'success' | 'failed'; at: string; code?: string }
}

export type AutomationLedgerSource = { account: string; source: string; count: number; last: string; oneTime: boolean }

export type AutomationInbox = {
  accounts: string[]
  /** Accounts whose statements the inbox reconciles against the ledger without importing them. */
  documentAccounts: string[]
  /** unknown: the inbox did not run on the runner's last tick. */
  status: 'checked' | 'failed' | 'unknown'
  reason?: string | null
  /** Workbook pairs the inbox could not approve on its own. */
  waiting: number
  /** The last day each kind of workbook it archived reaches. */
  through: { banksalad?: string; samsung?: string }
  /** The query periods of the Samsung workbooks it archived; missing in a summary written before the runner listed them. */
  samsungPeriods?: { start: string; end: string }[]
}

export type AutomationSummary = {
  schemaVersion: 1
  checkedAt: string
  status: string
  sources: AutomationSource[]
  /** Null when the runner could not read the ledger's source names. */
  ledger: AutomationLedgerSource[] | null
  inbox: AutomationInbox | null
}

/** From the most automated to the least. */
export const INTAKE_MODES = ['autoApproval', 'autoCollection', 'inbox', 'manualEnqueue', 'importOnly', 'none', 'unknown'] as const
export type IntakeMode = (typeof INTAKE_MODES)[number]

/** The standing part a person plays for an account, by its best path. */
export type IntakeDuty =
  | { kind: 'reviewLeftovers' }
  | { kind: 'approveBatches' }
  | { kind: 'dropInbox'; files: ('banksalad' | 'samsung')[]; through: { banksalad?: string; samsung?: string } }
  | { kind: 'enqueueWorkbook' }
  | { kind: 'enqueueStatement' }
  | { kind: 'importByHand' }
  | { kind: 'setUpSource' }
  | { kind: 'unknown' }

/** Something waiting for a person now. */
export type IntakeWaiting =
  | { kind: 'batches'; count: number; since: string | null }
  | { kind: 'inboxPairs'; count: number }
  | { kind: 'failed'; source: string; reason: string | null }

export const INTAKE_RUN_STATES = ['failed', 'waiting', 'stale', 'unknown', 'idle', 'ran'] as const
/**
 * failed: a source's last run failed, or its newest export has no row of the account. waiting: a
 * batch waits for approval. stale: the summary is older than its window. unknown: no summary, or a status this page does not know. idle: the
 * source has nothing to run on yet (no capture, no file). ran: the last run finished.
 */
export type IntakeRunState = (typeof INTAKE_RUN_STATES)[number]

export type IntakeCoverage = SpendingCoverageStatus | 'noData'

export type SpendingIntakeRow = {
  accountId: string
  mode: IntakeMode
  sources: AutomationSource[]
  inbox: boolean
  /** One-time import sources that wrote rows for this account, newest first. */
  imports: AutomationLedgerSource[]
  duty: IntakeDuty
  waiting: IntakeWaiting[]
  run: IntakeRunState
  coverage: IntakeCoverage
  through: string | null
  idleDays: number | null
}

export type SpendingIntakeReport = {
  rows: SpendingIntakeRow[]
  counts: Record<IntakeMode, number>
  /** Accounts with something waiting for a person now. */
  needsPerson: number
  /** Accounts whose standing duty is a file or an import by hand. */
  manualDuty: number
  behind: number
}

/** Runner statuses that end a run normally. Anything else is unknown, never success. */
const RAN = new Set(['already_published', 'published', 'already_applied', 'no_posted_activity', 'covered_by_primary', 'nothing_new', 'checked', 'applied'])
const IDLE = new Set(['awaiting_source'])
/** The newest BankSalad export has no row of an account that the ledger has rows of on those days. */
const ACCOUNT_MISSING = 'account_missing'

export function sourceMode(source: AutomationSource): IntakeMode {
  if (source.collection === 'manual') return 'manualEnqueue'
  if (source.collection === 'inbox') return 'inbox'
  if (source.collection !== 'automatic') return 'unknown'
  // The fallback rule only drops captures the primary already delivered; it approves nothing.
  return source.policies.card || source.policies.bank ? 'autoApproval' : 'autoCollection'
}

function sourceRun(source: AutomationSource): IntakeRunState {
  if (source.status === 'failed' || source.status === ACCOUNT_MISSING || source.lastAttempt?.status === 'failed') return 'failed'
  if (source.status === 'awaiting_review') return 'waiting'
  if (IDLE.has(source.status)) return 'idle'
  return RAN.has(source.status) ? 'ran' : 'unknown'
}

const rank = <T extends string>(order: readonly T[], value: T) => order.indexOf(value)

function duty(mode: IntakeMode, sources: AutomationSource[], inbox: AutomationInbox | null, paired: boolean): IntakeDuty {
  // Every rule leaves something: credits under all-debits, unlisted merchants, unlisted descriptions.
  if (mode === 'autoApproval') return { kind: 'reviewLeftovers' }
  if (mode === 'autoCollection') return { kind: 'approveBatches' }
  // A BankSalad spending account needs only the BankSalad export; a paired card needs both files.
  if (mode === 'inbox') return { kind: 'dropInbox', files: paired ? ['banksalad', 'samsung'] : ['banksalad'], through: inbox?.through ?? {} }
  if (mode === 'manualEnqueue') {
    const workbook = sources.some(source => source.kind === 'workbook' || source.kind === 'banksalad-evidence')
    return workbook ? { kind: 'enqueueWorkbook' } : { kind: 'enqueueStatement' }
  }
  if (mode === 'importOnly') return { kind: 'importByHand' }
  if (mode === 'none') return { kind: 'setUpSource' }
  return { kind: 'unknown' }
}

export function buildSpendingIntake(input: {
  summary: AutomationSummary | null
  /** Whether the summary is inside its freshness window. */
  fresh: boolean
  coverage: SpendingAccountCoverage[]
  /** The batch queue's waiting batches, when it could be read. */
  batches: { account: string; awaitingSince: string }[]
}): SpendingIntakeReport {
  const { summary, fresh } = input
  const coverage = new Map(input.coverage.map(row => [row.accountId, row]))
  const ids = new Set(coverage.keys())
  for (const source of summary?.sources ?? []) for (const account of source.accounts) ids.add(account)
  for (const account of summary?.inbox?.accounts ?? []) ids.add(account)

  const rows = [...ids].map((accountId): SpendingIntakeRow => {
    const sources = (summary?.sources ?? []).filter(source => source.accounts.includes(accountId))
    const inbox = !!summary?.inbox?.accounts.includes(accountId)
    const ledger = summary?.ledger?.filter(row => row.account === accountId) ?? null
    const imports = (ledger ?? []).filter(row => row.oneTime).sort((a, b) => b.last.localeCompare(a.last))
    const modes: IntakeMode[] = [...sources.map(sourceMode), ...(inbox ? ['inbox' as const] : [])]
    let mode: IntakeMode
    if (!summary) mode = 'unknown'
    else if (modes.length) mode = modes.sort((a, b) => rank(INTAKE_MODES, a) - rank(INTAKE_MODES, b))[0]
    // No source feeds it. Without the ledger's source names the page cannot tell an import from a lost path.
    else if (ledger === null) mode = 'unknown'
    else if (ledger.length > 0 && ledger.every(row => row.oneTime)) mode = 'importOnly'
    else mode = 'none'

    const waiting: IntakeWaiting[] = []
    const batches = input.batches.filter(batch => batch.account === accountId)
    if (batches.length) {
      const since = batches.map(batch => batch.awaitingSince).filter(Boolean).sort()[0] ?? null
      waiting.push({ kind: 'batches', count: batches.length, since })
    }
    if (inbox && summary?.inbox?.waiting) waiting.push({ kind: 'inboxPairs', count: summary.inbox.waiting })
    for (const source of sources) {
      if (source.status === 'failed') waiting.push({ kind: 'failed', source: source.key, reason: source.reason ?? null })
      else if (source.status === ACCOUNT_MISSING) waiting.push({ kind: 'failed', source: source.key, reason: ACCOUNT_MISSING })
      // The pointer keeps the last good capture, so a failed collection reads as published unless said here.
      else if (source.lastAttempt?.status === 'failed') waiting.push({ kind: 'failed', source: source.key, reason: source.lastAttempt.code ?? 'collection_failed' })
    }
    if (inbox && summary?.inbox?.status === 'failed') waiting.push({ kind: 'failed', source: 'inbox', reason: summary.inbox.reason ?? null })

    const inboxState = summary?.inbox?.status === 'failed' ? 'failed' as const : summary?.inbox?.waiting ? 'waiting' as const
      : summary?.inbox?.status === 'checked' ? 'ran' as const : 'unknown' as const
    const states = [...sources.map(sourceRun), ...(inbox ? [inboxState] : [])]
    let run: IntakeRunState = !summary ? 'unknown'
      : states.length ? states.sort((a, b) => rank(INTAKE_RUN_STATES, a) - rank(INTAKE_RUN_STATES, b))[0] : 'idle'
    // An old summary cannot say a run went well; a failure it saw is still worth showing.
    if (summary && !fresh && run !== 'failed') run = 'stale'
    // No source runs for this account: there is no run to report.
    if (summary && !sources.length && !inbox) run = fresh ? 'idle' : 'stale'

    const account = coverage.get(accountId)
    return {
      accountId, mode, sources, inbox, imports, waiting, run,
      duty: duty(mode, sources, summary?.inbox ?? null, inbox),
      coverage: account?.status ?? 'noData',
      through: account?.through ?? null,
      idleDays: account?.idleDays ?? null,
    }
  })

  const coverageOrder: IntakeCoverage[] = ['behind', 'noData', 'unknown', 'current', 'dormant']
  rows.sort((a, b) => Number(b.waiting.length > 0) - Number(a.waiting.length > 0)
    || rank(INTAKE_MODES, b.mode) - rank(INTAKE_MODES, a.mode)
    || rank(coverageOrder, a.coverage) - rank(coverageOrder, b.coverage)
    || a.accountId.localeCompare(b.accountId))
  const counts = Object.fromEntries(INTAKE_MODES.map(mode => [mode, rows.filter(row => row.mode === mode).length])) as Record<IntakeMode, number>
  const manual = new Set<IntakeDuty['kind']>(['dropInbox', 'enqueueWorkbook', 'enqueueStatement', 'importByHand', 'setUpSource'])
  return {
    rows,
    counts,
    needsPerson: rows.filter(row => row.waiting.length > 0).length,
    manualDuty: rows.filter(row => manual.has(row.duty.kind)).length,
    behind: rows.filter(row => row.coverage === 'behind').length,
  }
}


/** Runner statuses after which the source's latest data is in the ledger. */
const IN_LEDGER = new Set(['already_published', 'published', 'already_applied', 'applied', 'no_posted_activity', 'covered_by_primary', 'nothing_new'])

/**
 * The last day the Samsung periods reach from the account's last ledger row on, without a day between
 * them that none covers. What lies before that row is in the ledger, so a gap among old one-time files
 * does not matter; an account without a row starts at the first file. Null when the summary does not say.
 */
function samsungReach(summary: AutomationSummary, account: string): string | null {
  const periods = summary.inbox?.samsungPeriods
  if (!periods?.length || !summary.ledger) return null
  const ordered = [...periods].sort((a, b) => a.start.localeCompare(b.start))
  const dayAfter = (day: string) => new Date(Date.parse(day + 'T00:00:00Z') + 86_400_000).toISOString().slice(0, 10)
  let reach = summary.ledger.filter(row => row.account === account).map(row => row.last).sort().at(-1) ?? ordered[0].end
  for (const period of ordered) {
    if (period.start > dayAfter(reach)) break
    if (period.end > reach) reach = period.end
  }
  return reach
}

/**
 * How far each account's data reaches, from a fresh summary; empty when the summary is missing or old,
 * so coverage falls back to the transaction rhythm rather than trusting stale dates.
 *
 * A bank feed counts once its capture is in the ledger. A BankSalad spending source counts only when
 * its export reaches back to the source's start date: a later start leaves a gap no file covers, and
 * the account is then judged by its transactions. An inbox-paired card counts through the last day
 * both of its files reach without a gap between the Samsung periods, once no pair waits for approval.
 *
 * An account its newest export no longer lists is null, unless another source reached it: the
 * transaction rhythm must not call it current.
 */
export function receivedByAccount(summary: AutomationSummary | null, fresh: boolean): Map<string, SpendingReceived | null> {
  const received = new Map<string, SpendingReceived | null>()
  if (!summary || !fresh) return received
  const add = (account: string, item: SpendingReceived) => {
    const known = received.get(account)
    received.set(account, !known ? item : {
      through: item.through > known.through ? item.through : known.through,
      basis: known.basis === 'provider' || item.basis === 'provider' ? 'provider' : 'file',
      failedAt: known.failedAt ?? item.failedAt,
    })
  }
  for (const source of summary.sources) {
    if (source.status === ACCOUNT_MISSING) {
      for (const account of source.accounts) if (!received.has(account)) received.set(account, null)
    }
    if (!source.dataThrough || !IN_LEDGER.has(source.status)) continue
    const failedAt = source.lastAttempt?.status === 'failed' ? source.lastAttempt.at : null
    if (source.kind === 'simplefin') {
      for (const account of source.accounts) add(account, { through: source.dataThrough, basis: 'provider', failedAt })
    } else if (source.spending?.since && source.dataFrom && source.dataFrom <= source.spending.since) {
      for (const account of source.accounts) add(account, { through: source.dataThrough, basis: 'file', failedAt: null })
    }
  }
  const inbox = summary.inbox
  const { banksalad, samsung } = inbox?.through ?? {}
  if (inbox && inbox.status === 'checked' && !inbox.waiting && banksalad && samsung) {
    for (const account of inbox.accounts) {
      const reach = samsungReach(summary, account)
      // The ledger may already hold a later row from another source, which no file here vouches for.
      if (reach) add(account, { through: [banksalad, samsung, reach].sort()[0], basis: 'file', failedAt: null })
    }
  }
  return received
}
