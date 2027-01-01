import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { config } from '@/config'
import type { CardFile } from '@/lib/domain/card-benefits'
import type { CardStatus } from '@/lib/domain/card-use'
import { strictIsoDate } from '@/lib/domain/assets/query-coverage'

/**
 * The two files behind /spending/cards, both owned by the host that serves the app and never pushed.
 * The benefit file is written by hand and checked with `pnpm cards:check`; the status file is written
 * by the page. They are separate so that a save can never damage a reviewed term.
 */
export const MAX_MARKS = 2000
/** The command that lists what is wrong in the benefit file. */
export const CARD_CHECK_COMMAND = 'pnpm cards:check'
export const MAX_NOTE_LENGTH = 200
const MAX_DETECT_TEXTS = 10
const MAX_DETECT_LENGTH = 64

const ID = /^[a-z0-9-]{1,40}$/
const PERIOD_KEY = /^(once|\d{4}(-(0[1-9]|1[0-2])(-(0[1-9]|[12]\d|3[01]))?)?)$/
const MARK_KINDS = ['used', 'enrolled', 'received']
const PERIODS = ['month', 'calendar-year', 'card-year', 'once', 'four-years']

type Json = Record<string, unknown>
type Report = (where: string, reason: string) => void

/** A mistyped field would otherwise pass and quietly do nothing, such as turn a reminder off. */
const known = (value: Json, where: string, fields: string, report: Report) => {
  const names = fields.split(' ')
  for (const key of Object.keys(value)) if (!names.includes(key)) report(`${where}.${key}`, 'unknown field')
}
const BENEFIT_FIELDS = 'id name type period startsOn endsOn enrolment source'
const TYPE_FIELDS: Record<string, string> = { credit: ' amountMinor detect', award: ' count arrivesAfterFeeDays validMonths', status: '' }

const object = (value: unknown): value is Json => !!value && typeof value === 'object' && !Array.isArray(value)
const text = (value: unknown, max: number): value is string => typeof value === 'string' && !!value.trim() && value.length <= max
const date = (value: unknown) => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && !!strictIsoDate(value)
const money = (value: unknown) => Number.isSafeInteger(value) && (value as number) >= 0
const positive = (value: unknown) => Number.isSafeInteger(value) && (value as number) > 0

function localized(value: unknown, where: string, report: Report) {
  if (!object(value)) return report(where, 'not an object with "en" and "ko"')
  known(value, where, 'en ko', report)
  for (const language of ['en', 'ko']) {
    if (!text(value[language], 120)) report(`${where}.${language}`, 'empty or over 120 characters')
  }
}

function source(value: unknown, where: string, report: Report) {
  if (!object(value)) return report(where, 'missing')
  known(value, where, 'url checkedOn state', report)
  if (typeof value.url !== 'string' || !value.url.startsWith('https://')) report(`${where}.url`, 'not an https address')
  if (!date(value.checkedOn)) report(`${where}.checkedOn`, 'not a date')
  if (value.state !== 'confirmed' && value.state !== 'unconfirmed') report(`${where}.state`, 'not "confirmed" or "unconfirmed"')
}

function fee(value: unknown, where: string, report: Report) {
  if (!object(value)) return report(where, 'missing')
  known(value, where, 'amountMinor nextOn basis', report)
  if (!money(value.amountMinor)) report(`${where}.amountMinor`, 'not a non-negative integer')
  if (value.nextOn !== undefined && !date(value.nextOn)) report(`${where}.nextOn`, 'not a date')
  if (value.basis !== undefined && value.basis !== 'confirmed' && value.basis !== 'estimate') report(`${where}.basis`, 'not "confirmed" or "estimate"')
}

function id(value: unknown, seen: Set<string>, where: string, report: Report) {
  if (typeof value !== 'string' || !ID.test(value)) return report(where, 'not 1-40 lower-case letters, digits or hyphens')
  if (seen.has(value)) report(where, 'used twice')
  seen.add(value)
}

function benefits(value: unknown, where: string, report: Report) {
  if (!Array.isArray(value)) return report(where, 'not a list')
  const seen = new Set<string>()
  value.forEach((item: unknown, index) => {
    const at = `${where}[${index}]`
    if (!object(item)) return report(at, 'not an object')
    const ofType = TYPE_FIELDS[item.type as string]
    if (ofType !== undefined) known(item, at, BENEFIT_FIELDS + ofType, report)
    id(item.id, seen, `${at}.id`, report)
    localized(item.name, `${at}.name`, report)
    if (!PERIODS.includes(item.period as string)) report(`${at}.period`, `not one of ${PERIODS.join(', ')}`)
    if (item.startsOn !== undefined && !date(item.startsOn)) report(`${at}.startsOn`, 'not a date')
    if (item.endsOn !== undefined && item.endsOn !== null && !date(item.endsOn)) report(`${at}.endsOn`, 'not a date')
    if (date(item.startsOn) && date(item.endsOn) && (item.endsOn as string) < (item.startsOn as string)) report(`${at}.endsOn`, 'before startsOn')
    if (![undefined, null, 'once', 'yearly'].includes(item.enrolment as string)) report(`${at}.enrolment`, 'not null, "once" or "yearly"')
    source(item.source, `${at}.source`, report)
    if (item.type === 'credit') {
      if (!positive(item.amountMinor)) report(`${at}.amountMinor`, 'not a positive integer')
      if (!Array.isArray(item.detect) || !item.detect.length || item.detect.length > MAX_DETECT_TEXTS) {
        report(`${at}.detect`, `not a list of 1 to ${MAX_DETECT_TEXTS} texts`)
      } else {
        item.detect.forEach((needle: unknown, position: number) => {
          if (!text(needle, MAX_DETECT_LENGTH)) report(`${at}.detect[${position}]`, `empty or over ${MAX_DETECT_LENGTH} characters`)
        })
      }
    } else if (item.type === 'award') {
      if (!positive(item.count)) report(`${at}.count`, 'not a positive integer')
      const days = item.arrivesAfterFeeDays
      if (days !== undefined && !(Array.isArray(days) && days.length === 2 && days.every(money) && days[0] <= days[1])) {
        report(`${at}.arrivesAfterFeeDays`, 'not two day counts, earliest first')
      }
      if (item.validMonths !== undefined && !positive(item.validMonths)) report(`${at}.validMonths`, 'not a positive integer')
    } else if (item.type !== 'status') {
      report(`${at}.type`, 'not "credit", "award" or "status"')
    }
  })
}

export function parseCardFile(value: unknown): { file: CardFile; problems: [] } | { file: null; problems: string[] } {
  const problems: string[] = []
  const report: Report = (where, reason) => { problems.push(`${where}: ${reason}`) }
  if (!object(value)) return { file: null, problems: ['$: not an object'] }
  known(value, '$', 'version cards programs', report)
  if (value.version !== 1) report('version', 'not 1')

  const programs = new Set<string>()
  if (!Array.isArray(value.programs)) report('programs', 'not a list')
  else {
    value.programs.forEach((program: unknown, index) => {
      if (!object(program)) return report(`programs[${index}]`, 'not an object')
      known(program, `programs[${index}]`, 'id name', report)
      id(program.id, programs, `programs[${index}].id`, report)
      localized(program.name, `programs[${index}].name`, report)
    })
  }

  if (!Array.isArray(value.cards)) report('cards', 'not a list')
  else {
    const seen = new Set<string>()
    value.cards.forEach((card: unknown, index) => {
      const at = `cards[${index}]`
      if (!object(card)) return report(at, 'not an object')
      known(card, at, 'id accountId name currency openedOn fee useFor program benefits downgradeTo', report)
      id(card.id, seen, `${at}.id`, report)
      if (card.accountId !== null && !text(card.accountId, 120)) report(`${at}.accountId`, 'not a ledger account id or null')
      localized(card.name, `${at}.name`, report)
      if (card.currency !== 'USD' && card.currency !== 'KRW') report(`${at}.currency`, 'not "USD" or "KRW"')
      if (card.openedOn !== null && !date(card.openedOn)) report(`${at}.openedOn`, 'not a date or null')
      fee(card.fee, `${at}.fee`, report)
      if (card.useFor !== undefined) localized(card.useFor, `${at}.useFor`, report)
      if (card.program !== undefined && card.program !== null && !programs.has(card.program as string)) report(`${at}.program`, 'not a listed program')
      benefits(card.benefits, `${at}.benefits`, report)
      const target = card.downgradeTo
      if (object(target)) {
        known(target, `${at}.downgradeTo`, 'name fee benefits source', report)
        localized(target.name, `${at}.downgradeTo.name`, report)
        fee(target.fee, `${at}.downgradeTo.fee`, report)
        benefits(target.benefits, `${at}.downgradeTo.benefits`, report)
        source(target.source, `${at}.downgradeTo.source`, report)
      } else if (target !== null) report(`${at}.downgradeTo`, 'not an object or null')
    })
  }
  return problems.length ? { file: null, problems } : { file: value as unknown as CardFile, problems: [] }
}

export type CardFileRead =
  | { status: 'missing' }
  | { status: 'invalid'; problems: string[] }
  | { status: 'ok'; file: CardFile }

function readText(file: string) {
  try {
    return fs.readFileSync(file, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
}

export function readCardFile(filePath = config.cardBenefitsPath): CardFileRead {
  let content: string | null
  let value: unknown
  try {
    content = readText(filePath)
    if (content === null) return { status: 'missing' }
    value = JSON.parse(content)
  } catch (error) {
    return { status: 'invalid', problems: [error instanceof SyntaxError ? '$: not valid JSON' : '$: cannot be read'] }
  }
  const parsed = parseCardFile(value)
  return parsed.file ? { status: 'ok', file: parsed.file } : { status: 'invalid', problems: parsed.problems }
}

/** Marks for a card or benefit the benefit file no longer has are valid and kept. */
export function parseStatusFile(value: unknown): CardStatus | null {
  if (!object(value) || value.version !== 1 || !Array.isArray(value.marks) || !object(value.assignments)) return null
  if (value.marks.length > MAX_MARKS) return null
  const markOk = (mark: unknown) => object(mark) &&
    text(mark.id, 64) && typeof mark.cardId === 'string' && ID.test(mark.cardId) &&
    typeof mark.benefitId === 'string' && ID.test(mark.benefitId) &&
    MARK_KINDS.includes(mark.kind as string) && date(mark.date) &&
    (mark.periodKey === undefined || (typeof mark.periodKey === 'string' && PERIOD_KEY.test(mark.periodKey))) &&
    (mark.amountMinor === undefined || money(mark.amountMinor)) &&
    (mark.note === undefined || (typeof mark.note === 'string' && mark.note.length <= MAX_NOTE_LENGTH)) &&
    (mark.sameAsDetected === undefined || typeof mark.sameAsDetected === 'boolean')
  if (!value.marks.every(markOk)) return null
  if (!Object.values(value.assignments).every(key => typeof key === 'string' && PERIOD_KEY.test(key))) return null
  return value as unknown as CardStatus
}

export type StatusFileRead = { status: 'ok'; value: CardStatus; fingerprint: string } | { status: 'invalid' }

/** The stored marks; a missing file is empty, with an empty fingerprint. */
export function readStatusFile(filePath = config.cardStatusPath): StatusFileRead {
  try {
    const content = readText(filePath)
    if (content === null) return { status: 'ok', value: { version: 1, marks: [], assignments: {} }, fingerprint: '' }
    const value = parseStatusFile(JSON.parse(content))
    return value ? { status: 'ok', value, fingerprint: createHash('sha256').update(content).digest('hex') } : { status: 'invalid' }
  } catch {
    return { status: 'invalid' }
  }
}

/** Atomic, and refused when the file changed since `fingerprint` was read or cannot be read at all. */
export function saveStatusFile(next: CardStatus, fingerprint: string, filePath = config.cardStatusPath): 'saved' | 'conflict' | 'invalid' {
  const current = readStatusFile(filePath)
  if (current.status !== 'ok' || !parseStatusFile(next)) return 'invalid'
  if (current.fingerprint !== fingerprint) return 'conflict'
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  const temporaryPath = `${filePath}.${process.pid}.tmp`
  fs.writeFileSync(temporaryPath, `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600 })
  fs.renameSync(temporaryPath, filePath)
  return 'saved'
}
