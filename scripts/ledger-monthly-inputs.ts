// ledger-monthly-inputs.ts — which spending files are owed for last month, and how many
// batches wait for approval on Data Ops.
//
// Printed by the finance-ops Hermes cron (deploy/hermes/ledger-monthly-inputs-cron.sh):
// standard output is the message and no output means nothing is owed. It keeps no
// "already reminded" state; the inputs say whether the work is done, so the same line
// comes back every week until it is.
//
// A BankSalad export with `everyDays` is also owed by age: it is asked for when no export
// mail arrived recently, as recorded by scripts/banksalad-mail.py in mail-intake.json.
//
// It only ever reads. Counts, dates and institution names go into the message; merchants,
// amounts, account ids, account labels and runner source names do not.
//
// usage: tsx scripts/ledger-monthly-inputs.ts [--state <dir>] [--today YYYY-MM-DD]
//
// Exit 0 when it could check, whether or not something is owed. Exit 1 when an input is
// missing, unreadable or stale: silence must never mean "could not check".

import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { readBatchQueue } from '../lib/adapters/spending-batch-review'
import { readAutomationSummary } from '../lib/adapters/spending-automation'
import { assessSpendingCoverage, GRACE_DAYS } from '../lib/domain/spending-coverage'
import type { SpendingSnapshot } from '../lib/domain/spending-view'

/** The previous month is asked for from this day on; issuers need a few days to post it. */
export const DUE_DAY = 3
const DATA_OPS_URL = 'https://finance.jackpark.me/data-ops#spending-batches'
const TIME_ZONE = 'America/Los_Angeles'
const DAY = 86_400_000
/** Refused mails are counted over today and the six days before it. */
const REFUSED_DAYS = 7

type WorkbookKind = 'banksalad' | 'samsung'
/** One file marker the inbox scanner keeps for every original it has archived. */
type Marker = { sha256: string; status: string; kind?: string; start?: string; end?: string }
type Pair = { bank: string; issuer: string; status: string }
/** An export is recognised either by the inbox workbook it arrives as or by the accounts it feeds. */
export type ExpectedExport =
  | { label: string; kind: 'banksalad'; everyDays?: number }
  | { label: string; kind: 'samsung' }
  | { label: string; accounts: string[] }

export type LedgerInputs = {
  today: string
  expected: ExpectedExport[]
  markers: Marker[]
  pairs: Pair[]
  snapshot: Pick<SpendingSnapshot, 'rows' | 'coverage'>
  queue: { batches: { awaitingSince: string; canApprove: boolean }[]; unreadable: unknown[] }
  /**
   * The BankSalad evidence sources the runner lists in automation-summary.json: each is fed
   * by hand with enqueue-workbook, so the inbox never sees it.
   */
  evidence: EvidenceSource[]
  /** The mail record, read only when an export has `everyDays`. */
  mail: MailSummary | null
}

/**
 * The Los Angeles days an export arrived by mail, how many mails of the last week were refused, and
 * whether the last read failed: an export may then be in the mailbox without being in `received`.
 */
export type MailSummary = { received: string[]; refused: number; unread: boolean }

/** A runner source fed by hand: its last tick status and when its latest file was enqueued. */
export type EvidenceSource = { status: string; receivedAt: string | null }

const EVIDENCE_LABEL = '뱅크샐러드 증빙 경로'

/** The two workbooks the inbox can import today. The host adds others in its own config file. */
export const DEFAULT_EXPORTS: ExpectedExport[] = [
  { label: '뱅크샐러드', kind: 'banksalad' },
  { label: '삼성카드', kind: 'samsung' },
]

const dayNumber = (iso: string) => Date.parse(iso + 'T00:00:00Z') / DAY
const isDay = (value: unknown): value is string => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(dayNumber(value))
const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value)

function previousMonthFirst(today: string) {
  const [year, month] = today.split('-').map(Number)
  return new Date(Date.UTC(year, month - 2, 1)).toISOString().slice(0, 10)
}

/** Whether a day falls on today or the `days - 1` days before it; a later day counts as today. */
const isWithin = (day: string, days: number, today: string) => dayNumber(today) - dayNumber(day) < days

/** The month that is due on this day, or null before DUE_DAY. */
export function dueMonth(today: string): { month: string; first: string; last: string } | null {
  const [year, month, day] = today.split('-').map(Number)
  if (day < DUE_DAY) return null
  const first = previousMonthFirst(today)
  const last = new Date(Date.UTC(year, month - 1, 0)).toISOString().slice(0, 10)
  return { month: first.slice(0, 7), first, last }
}

/** Whether the files together cover the whole month, allowing `slack` missing days at any edge. */
function coversMonth(files: Marker[], first: string, last: string, slack: number) {
  let reach = dayNumber(first) - 1
  for (const file of [...files].sort((a, b) => a.start!.localeCompare(b.start!))) {
    if (dayNumber(file.start!) > reach + 1 + slack) break
    reach = Math.max(reach, dayNumber(file.end!))
  }
  return reach + slack >= dayNumber(last)
}

type ExportState = { state: 'needed' | 'processing' | 'done'; through: string | null }
/** One line of the message; `weekly` marks a request made with the weekly line. */
type ExportLine = ExportState & { label: string; weekly: { refused: number; unread: boolean } | null }

/**
 * The days two files share on which no card of theirs has anything left to post. Unlike a published
 * pair, such a pair says nothing about the rest of either file.
 */
function quietOverlaps(inputs: LedgerInputs, isPublished: (pair: Pair) => boolean): Marker[] {
  const markers = new Map(inputs.markers.map(marker => [marker.sha256, marker]))
  const isQuiet = (pair: Pair) => pair.status === 'no_card_activity'
  return inputs.pairs.filter(isQuiet).flatMap(pair => {
    const bank = markers.get(pair.bank), issuer = markers.get(pair.issuer)
    const cards = inputs.pairs.filter(other => other.bank === pair.bank && other.issuer === pair.issuer)
    if (!isDay(bank?.start) || !isDay(bank.end) || !isDay(issuer?.start) || !isDay(issuer.end)
      || !cards.every(other => isQuiet(other) || isPublished(other))) return []
    return [{ ...bank, start: bank.start > issuer.start ? bank.start : issuer.start, end: bank.end < issuer.end ? bank.end : issuer.end }]
  })
}

function workbookState(kind: WorkbookKind, inputs: LedgerInputs, due: { first: string; last: string }): ExportState {
  const files = inputs.markers.filter(marker => marker.kind === kind && marker.status === 'archived' && isDay(marker.start) && isDay(marker.end))
  // A Samsung workbook states the period it was queried for. A BankSalad one does not, so its
  // range is its first and last transaction, and a quiet month-end would read as missing.
  const slack = kind === 'banksalad' ? GRACE_DAYS : 0
  const through = files.map(file => file.end!).sort().at(-1) ?? null
  if (!coversMonth(files, due.first, due.last, slack)) return { state: 'needed', through }
  const isPublished = (pair: Pair) => pair.status === 'already_published' || pair.status === 'published'
  const published = new Set(inputs.pairs.filter(isPublished).map(pair => kind === 'banksalad' ? pair.bank : pair.issuer))
  const inLedger = files.filter(file => published.has(file.sha256))
  // A month without any published file is not done, however many overlaps had nothing to post.
  const done = inLedger.some(file => file.start! <= due.last && file.end! >= due.first)
    && coversMonth([...inLedger, ...quietOverlaps(inputs, isPublished)], due.first, due.last, slack)
  return { state: done ? 'done' : 'processing', through }
}

/**
 * An export that is not an inbox workbook is judged by the published ledger alone, with the
 * same rule /spending uses: a dormant account, or one whose own rhythm says it is current,
 * is not owed.
 */
function accountState(ids: string[], inputs: LedgerInputs, due: { last: string }): ExportState {
  const accounts = assessSpendingCoverage(inputs.snapshot, { today: inputs.today }).accounts.filter(account => ids.includes(account.accountId))
  if (accounts.length === 0) return { state: 'needed', through: null }
  const owed = accounts.filter(account => account.through < due.last && (account.status === 'behind' || account.status === 'unknown'))
  return owed.length ? { state: 'needed', through: owed.map(account => account.through).sort()[0] } : { state: 'done', through: null }
}

/**
 * The evidence sources together. A file enqueued on or before the month's last day cannot
 * cover it, so a source is owed until one arrives later; one that arrived and still waits
 * for approval is processing.
 */
function evidenceState(sources: EvidenceSource[], due: { last: string }) {
  const received = (source: EvidenceSource) => source.receivedAt ? localDay(new Date(source.receivedAt)) : null
  const owed = sources.filter(source => { const day = received(source); return day === null || day <= due.last })
  const processing = sources.filter(source => !owed.includes(source) && source.status === 'awaiting_review')
  const days = sources.map(received).filter((day): day is string => day !== null).sort()
  return { owed: owed.length, processing: processing.length, total: sources.length, last: days.at(-1) ?? null }
}

/** The message, or null when nothing is owed. */
export function ledgerInputsMessage(inputs: LedgerInputs): string | null {
  const due = dueMonth(inputs.today)
  const states = inputs.expected.flatMap((item): ExportLine[] => {
    const monthly = due ? ('kind' in item ? workbookState(item.kind, inputs, due) : accountState(item.accounts, inputs, due)) : null
    const everyDays = 'everyDays' in item ? item.everyDays : undefined
    const { mail, today } = inputs
    // One entry per export: the weekly request also stands for what the month still needs.
    if (everyDays && mail && (monthly?.state === 'needed' || !mail.received.some(day => isWithin(day, everyDays, today)))) {
      return [{ label: item.label, state: 'needed', through: null, weekly: { refused: mail.refused, unread: mail.unread } }]
    }
    return monthly ? [{ label: item.label, weekly: null, ...monthly }] : []
  })
  const evidence = due && inputs.evidence.length ? evidenceState(inputs.evidence, due) : null
  const needed = states.filter(item => item.state === 'needed')
  const processing = states.filter(item => item.state === 'processing')
  const { batches, unreadable } = inputs.queue
  const neededCount = needed.length + (evidence?.owed ? 1 : 0)
  const processingCount = processing.length + (evidence?.processing ? 1 : 0)
  if (!neededCount && !processingCount && !batches.length && !unreadable.length) return null

  const lines = [`🧾 가계부 월간 자료${due ? ` — ${Number(due.month.slice(5))}월분` : ''}`]
  if (neededCount) {
    lines.push('', `내보내기 필요 ${neededCount}건`)
    for (const item of needed) {
      if (!item.weekly) {
        lines.push(`• ${item.label} — ${item.through ? `${item.through}까지 받음` : '받은 자료 없음'}`)
        continue
      }
      lines.push(`• ${item.label} — ${previousMonthFirst(inputs.today)}~${inputs.today} 기간으로 내보내기`)
      if (item.weekly.unread) lines.push('  (메일함을 읽지 못해 이미 보낸 자료가 빠졌을 수 있습니다)')
      if (item.weekly.refused) lines.push(`  (처리하지 않은 메일 ${item.weekly.refused}건)`)
    }
    if (evidence?.owed) {
      lines.push(`• ${EVIDENCE_LABEL} — ${evidence.total}개 중 ${evidence.owed}개 등록 필요 (enqueue-workbook)${evidence.last ? `, 마지막 등록 ${evidence.last}` : ''}`)
    }
  }
  if (processingCount) {
    lines.push('', `받음, 반영 대기 ${processingCount}건`)
    for (const item of processing) lines.push(`• ${item.label}`)
    if (evidence?.processing) lines.push(`• ${EVIDENCE_LABEL} ${evidence.processing}개`)
  }
  if (batches.length) {
    const ready = batches.filter(batch => batch.canApprove).length
    const oldest = batches.map(batch => Date.parse(batch.awaitingSince)).filter(Number.isFinite).sort((a, b) => a - b)[0]
    const days = oldest === undefined ? null : Math.max(0, dayNumber(inputs.today) - dayNumber(localDay(new Date(oldest))))
    const split = [ready ? `바로 승인 가능 ${ready}건` : '', batches.length > ready ? `행별 확인 필요 ${batches.length - ready}건` : ''].filter(Boolean).join(', ')
    lines.push('', `승인 대기 ${batches.length}건${days === null ? '' : ` (가장 오래된 것 ${days}일째)`}: ${split}`)
  }
  if (unreadable.length) lines.push('', `⚠️ 승인 목록을 만들지 못한 자료 ${unreadable.length}건은 위 숫자에 없습니다.`)
  if (batches.length || unreadable.length) lines.push(DATA_OPS_URL)
  return lines.join('\n')
}

function localDay(date: Date) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date)
}

function readJson(file: string): unknown {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch (error) {
    // Only the file name and the kind of failure: this text goes to a chat.
    throw new Error(`${path.basename(file)} ${(error as NodeJS.ErrnoException).code ?? 'invalid JSON'}`)
  }
}

function readMail(file: string, today: string): MailSummary {
  const doc = readJson(file)
  if (!isObject(doc) || !isObject(doc.mails)) throw new Error(`${path.basename(file)} has an unexpected shape`)
  const mails = Object.values(doc.mails).flatMap(mail => {
    if (!isObject(mail) || typeof mail.receivedAt !== 'string') return []
    const received = new Date(mail.receivedAt)
    return Number.isNaN(received.getTime()) ? [] : [{ outcome: mail.outcome, day: localDay(received) }]
  })
  return {
    received: mails.filter(mail => mail.outcome === 'received' || mail.outcome === 'duplicate').map(mail => mail.day),
    refused: mails.filter(mail => (mail.outcome === 'ignored' || mail.outcome === 'unverified') && isWithin(mail.day, REFUSED_DAYS, today)).length,
    unread: doc.error !== null && doc.error !== undefined,
  }
}

export function readExpectedExports(file: string): ExpectedExport[] {
  if (!fs.existsSync(file)) return DEFAULT_EXPORTS
  const doc = readJson(file)
  const items = isObject(doc) && doc.schemaVersion === 1 && Array.isArray(doc.exports) ? doc.exports : []
  const valid = items.filter((item): item is ExpectedExport => isObject(item) && typeof item.label === 'string' && !!item.label.trim() &&
    (item.kind === 'banksalad' || item.kind === 'samsung'
      ? item.accounts === undefined
      : item.kind === undefined && Array.isArray(item.accounts) && item.accounts.length > 0 && item.accounts.every(id => typeof id === 'string')) &&
    (item.everyDays === undefined || (item.kind === 'banksalad' && Number.isInteger(item.everyDays) && (item.everyDays as number) > 0)))
  if (!items.length || valid.length !== items.length) throw new Error(`${path.basename(file)} is not a valid export list`)
  return valid
}

export function readLedgerInputs(stateDir: string, today: string): LedgerInputs {
  const pipeline = path.join(stateDir, 'spending-pipeline', 'studio-v1')
  const published = path.join(stateDir, 'spending-readonly')

  const intake = readJson(path.join(pipeline, 'intake-status.json'))
  // A failed scan writes { status: 'failed' } in place of the lists, a failed pair the same beside them.
  if (!isObject(intake) || !Array.isArray(intake.pairs) || intake.status === 'failed') throw new Error('intake-status.json reports a failed inbox')

  // The scanner's own index, not the file list in intake-status.json: that list holds only
  // what is still in the drop folder, so a tidied folder would look like missing exports.
  const index = path.join(pipeline, 'intake', 'index')
  let names: string[]
  try {
    names = fs.readdirSync(index).filter(name => name.endsWith('.json'))
  } catch (error) {
    throw new Error(`intake index ${(error as NodeJS.ErrnoException).code}`)
  }
  const markers = names.map(name => ({ ...(readJson(path.join(index, name)) as Omit<Marker, 'sha256'>), sha256: path.basename(name, '.json') }))

  const snapshot = readJson(path.join(published, 'snapshot.json'))
  const view = isObject(snapshot) ? snapshot.snapshot : undefined
  if (!isObject(view) || !Array.isArray(view.rows) || !Array.isArray(view.coverage)) throw new Error('snapshot.json has an unexpected shape')

  const queue = readBatchQueue(path.join(published, 'owner-review'))
  if (!queue) throw new Error('batch-queue.json is missing or unreadable')
  if (!queue.fresh) throw new Error(`batch-queue.json is stale (checked ${queue.checkedAt})`)

  const automation = readAutomationSummary(path.join(published, 'owner-review', 'automation-summary.json'))
  if (automation.status !== 'available') throw new Error(`automation-summary.json is ${automation.status}`)
  if (!automation.fresh) throw new Error(`automation-summary.json is stale (checked ${automation.summary.checkedAt})`)

  const expected = readExpectedExports(path.join(stateDir, 'ledger-monthly-inputs.json'))
  const weekly = expected.some(item => 'everyDays' in item && item.everyDays !== undefined)

  return {
    today,
    expected,
    markers,
    pairs: intake.pairs as Pair[],
    snapshot: view as unknown as LedgerInputs['snapshot'],
    queue,
    // A BankSalad spending source is fed by the inbox export, which the BankSalad check above already asks for.
    evidence: automation.summary.sources.filter(source => source.kind === 'banksalad-evidence' && !source.spending)
      .map(source => ({ status: source.status, receivedAt: source.receivedAt })),
    mail: weekly ? readMail(path.join(pipeline, 'mail-intake.json'), today) : null,
  }
}

function arg(name: string) {
  const index = process.argv.indexOf(name)
  return index >= 0 ? process.argv[index + 1] : undefined
}

async function main() {
  const { loadLocalEnv } = await import('./env.mjs')
  const { resolveFinancePaths } = await import('./finance-paths.mjs')
  loadLocalEnv()
  const today = arg('--today') ?? localDay(new Date())
  if (!isDay(today)) throw new Error('--today must be YYYY-MM-DD')
  const message = ledgerInputsMessage(readLedgerInputs(arg('--state') ?? resolveFinancePaths().stateDir, today))
  if (message) process.stdout.write(message + '\n')
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error: Error) => {
    process.stdout.write(`⚠️ 가계부 월간 자료를 확인하지 못했습니다 — ${error.message}\n`)
    process.exitCode = 1
  })
}
