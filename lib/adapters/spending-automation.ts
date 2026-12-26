import fs from 'node:fs'
import path from 'node:path'
import { ownerReviewDirectory } from './spending-owner-review'
import { AUTOMATION_SOURCE_KINDS, receivedByAccount, type AutomationInbox, type AutomationLedgerSource, type AutomationSource, type AutomationSummary } from '../domain/spending-automation'

/** The runner writes the summary every 30 minutes; past this the page shows it as stale. */
export const AUTOMATION_SUMMARY_WINDOW_MS = 5_400_000

const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value)
const isText = (value: unknown): value is string => typeof value === 'string' && value.length > 0
const textOrNull = (value: unknown) => (typeof value === 'string' ? value : null)
const isDay = (value: unknown): value is string => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)

/** Where the summary is read from: beside batch-queue.json in production, a fixture path in development. */
export function automationSummaryPath(env = process.env) {
  if (env.NODE_ENV === 'development') return env.SPENDING_PILOT_AUTOMATION_SUMMARY || undefined
  const directory = ownerReviewDirectory()
  return directory ? path.join(directory, 'automation-summary.json') : undefined
}

function parseSource(value: unknown): AutomationSource | null {
  if (!isObject(value) || !isText(value.key) || !Array.isArray(value.accounts) || !isText(value.status)) return null
  const policies = isObject(value.policies) ? value.policies : {}
  const card = isObject(policies.card) ? policies.card : undefined
  const bank = isObject(policies.bank) ? policies.bank : undefined
  const fallback = isObject(policies.fallback) ? policies.fallback : undefined
  const kind = AUTOMATION_SOURCE_KINDS.includes(value.kind as never) ? value.kind as AutomationSource['kind'] : 'unknown'
  const collection = value.collection === 'automatic' || value.collection === 'inbox' || value.collection === 'manual' ? value.collection : 'unknown'
  const spending = isObject(value.spending) ? { since: textOrNull(value.spending.since) } : undefined
  const tried = isObject(value.lastAttempt) ? value.lastAttempt : undefined
  const attempt = tried && (tried.status === 'success' || tried.status === 'failed') && isText(tried.at) && Number.isFinite(Date.parse(tried.at))
    ? { status: tried.status as 'success' | 'failed', at: tried.at, ...(isText(tried.code) ? { code: tried.code } : {}) } : undefined
  return {
    key: value.key,
    kind,
    accounts: value.accounts.filter(isText),
    collection,
    policies: {
      ...(card ? { card: { mode: card.mode === 'allDebits' ? 'allDebits' : 'merchants', merchants: Number(card.merchants) || 0, since: textOrNull(card.since) } } : {}),
      ...(bank ? { bank: { moneyIn: bank.moneyIn === true, descriptions: Number(bank.descriptions) || 0, since: textOrNull(bank.since) } } : {}),
      ...(fallback ? { fallback: { primary: textOrNull(fallback.primary) } } : {}),
    },
    ...(spending ? { spending } : {}),
    status: value.status,
    ...(isText(value.reason) ? { reason: value.reason } : {}),
    ...(isText(value.awaitingSince) ? { awaitingSince: value.awaitingSince } : {}),
    receivedAt: isText(value.receivedAt) && Number.isFinite(Date.parse(value.receivedAt)) ? value.receivedAt : null,
    ...(isDay(value.dataFrom) ? { dataFrom: value.dataFrom } : {}),
    ...(isDay(value.dataThrough) ? { dataThrough: value.dataThrough } : {}),
    ...(attempt ? { lastAttempt: attempt } : {}),
  }
}

function parseLedger(value: unknown): AutomationLedgerSource[] | null {
  if (!Array.isArray(value)) return null
  return value.filter((row): row is AutomationLedgerSource => isObject(row) && isText(row.account) && isText(row.source)
    && Number.isSafeInteger(row.count) && isDay(row.last) && typeof row.oneTime === 'boolean')
}

function parseInbox(value: unknown): AutomationInbox | null {
  if (!isObject(value) || !Array.isArray(value.accounts)) return null
  const through = isObject(value.through) ? value.through : {}
  return {
    accounts: value.accounts.filter(isText),
    documentAccounts: Array.isArray(value.documentAccounts) ? value.documentAccounts.filter(isText) : [],
    status: value.status === 'failed' ? 'failed' : value.status === 'checked' ? 'checked' : 'unknown',
    reason: textOrNull(value.reason),
    waiting: Number.isSafeInteger(value.waiting) ? value.waiting as number : 0,
    through: {
      ...(isDay(through.banksalad) ? { banksalad: through.banksalad } : {}),
      ...(isDay(through.samsung) ? { samsung: through.samsung } : {}),
    },
    ...(Array.isArray(value.samsungPeriods) ? {
      samsungPeriods: value.samsungPeriods.flatMap(period => isObject(period) && isDay(period.start) && isDay(period.end) ? [{ start: period.start, end: period.end }] : []),
    } : {}),
  }
}

/** Validates the packet; a source it cannot read is dropped rather than failing the page. */
export function parseAutomationSummary(value: unknown): AutomationSummary | null {
  if (!isObject(value) || value.schemaVersion !== 1 || !isText(value.checkedAt) || !Number.isFinite(Date.parse(value.checkedAt))
    || !Array.isArray(value.sources)) return null
  return {
    schemaVersion: 1,
    checkedAt: value.checkedAt,
    status: isText(value.status) ? value.status : 'unknown',
    sources: value.sources.map(parseSource).filter((source): source is AutomationSource => source !== null),
    ledger: parseLedger(value.ledger),
    inbox: parseInbox(value.inbox),
  }
}

export type AutomationSummaryRead =
  | { status: 'missing' }
  | { status: 'unreadable' }
  | { status: 'available'; summary: AutomationSummary; fresh: boolean }

export function readAutomationSummary(file = automationSummaryPath(), now = Date.now()): AutomationSummaryRead {
  if (!file) return { status: 'missing' }
  let text: string
  try {
    text = fs.readFileSync(file, 'utf8')
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENOENT' ? { status: 'missing' } : { status: 'unreadable' }
  }
  let summary: AutomationSummary | null
  try {
    summary = parseAutomationSummary(JSON.parse(text))
  } catch {
    summary = null
  }
  if (!summary) return { status: 'unreadable' }
  const age = now - Date.parse(summary.checkedAt)
  return { status: 'available', summary, fresh: age >= -300_000 && age <= AUTOMATION_SUMMARY_WINDOW_MS }
}

/** How far each account's data reaches, for the coverage judgment; empty without a fresh summary. */
export function readSpendingReceived(file = automationSummaryPath(), now = Date.now()) {
  const read = readAutomationSummary(file, now)
  return read.status === 'available' ? receivedByAccount(read.summary, read.fresh) : new Map()
}
