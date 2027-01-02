/**
 * What has been used of each card benefit, and what is about to lapse.
 *
 * Reads the published spending snapshot and changes nothing in it. A credit the owner has not
 * approved yet still counts as used, and a period whose data has not arrived is never called
 * unused.
 */

import {
  addDays, addMonthsClamped, periodsFor,
  type Benefit, type CardDefinition, type CardFile, type CreditBenefit, type Period,
} from './card-benefits'
import { budgetText } from './spending-budget'
import type { SpendingReceived } from './spending-coverage'
import type { SpendingSnapshot } from './spending-view'

export type Mark = {
  id: string
  cardId: string
  benefitId: string
  kind: 'used' | 'enrolled' | 'received'
  date: string
  periodKey?: string
  amountMinor?: number
  note?: string
  sameAsDetected?: boolean
}
/** `assignments`: a ledger row id to the period key it belongs to. */
export type CardStatus = { version: 1; marks: Mark[]; assignments: Record<string, string> }
export type QueuedCredit = { accountId: string; date: string | null; amountMinor: number; description: string }

export type CreditState = 'used' | 'partly' | 'not-confirmed' | 'no-record' | 'missed' | 'unused'
export type NotConfirmedReason =
  'no-snapshot' | 'no-account' | 'no-received-date' | 'not-yet-received' | 'old-feed' | 'held-row' | 'no-open-date'
export type PeriodUse = Period & {
  detectedMinor: number
  markedMinor: number
  /** The part of `detectedMinor` that is waiting for review. */
  unapprovedMinor: number
  state: CreditState
  reason?: NotConfirmedReason
  mayBelongTo?: { periodKey: string; rowIds: string[] }
  /** Rows the owner filed under this period by hand. */
  assignedRowIds?: string[]
}
export type BenefitUse = {
  benefit: Benefit
  periods: PeriodUse[]
  current: PeriodUse | null
  year: { usedMinor: number; availableMinor: number } | null
  enrolled: boolean | null
  receivedOn: string | null
  expiresOn: string | null
  arrives: { from: string; to: string } | null
  /** How far the card's data reaches, when it is known. */
  through: string | null
}
export type Todo = {
  kind: 'credit' | 'opt-in' | 'award-expiry'
  cardId: string
  benefitId: string
  due: string
  leftMinor?: number
  state?: CreditState
  /** The card's data does not show whether the amount left is still left. */
  unconfirmed?: true
}

/** A credit seen in the ledger or waiting for review. Only a ledger row has an id to assign. */
type Item = { rowId?: string; date: string | null; amountMinor: number; unapproved: boolean }
type Chunk = Item & { assigned: boolean }

/** A credit posted this many days into a period may be the previous period's. */
const LATE_DAYS = 14
/** A card feed is current while its data is at most this many days old. */
const FEED_LAG_DAYS = 3
/** An ended period is settled once the data reaches this far past its end. */
const SETTLE_DAYS = 14
const CREDIT_NOTICE_DAYS = 14
const AWARD_NOTICE_DAYS = 90

const sum = (values: { amountMinor: number }[]) => values.reduce((total, item) => total + item.amountMinor, 0)

/**
 * The credits of one card, each filed under the first benefit whose text it carries. The same
 * credit seen in the ledger, among the held rows and in the review queue counts once; equal rows
 * within one of those stay separate.
 */
function collect(card: CardDefinition, snapshot: SpendingSnapshot | null, queued: readonly QueuedCredit[]) {
  const credits = card.benefits.filter((benefit): benefit is CreditBenefit => benefit.type === 'credit')
  const found = new Map<string, Item[]>(credits.map(benefit => [benefit.id, []]))
  if (!card.accountId) return found
  const matching = (description: string) => {
    const text = budgetText(description)
    return { text, benefit: credits.find(benefit => benefit.detect.some(needle => text.includes(budgetText(needle)))) }
  }
  const seen: { text: string; amountMinor: number; dates: (string | null)[] }[] = []

  for (const row of snapshot?.rows ?? []) {
    if (row.accountId !== card.accountId || row.currency !== card.currency) continue
    const { text, benefit } = matching(row.description)
    if (!benefit) continue
    seen.push({ text, amountMinor: row.amountMinor, dates: [row.activityDate, row.postedDate] })
    found.get(benefit.id)!.push({ rowId: row.id, date: row.activityDate, amountMinor: row.amountMinor, unapproved: false })
  }

  const addUnapproved = (items: { date: string | null; amountMinor: number; description: string }[]) => {
    const claimed = new Set<number>()
    for (const item of items) {
      const { text, benefit } = matching(item.description)
      if (!benefit || item.amountMinor <= 0) continue
      const known = seen.findIndex((entry, index) => !claimed.has(index) && entry.amountMinor === item.amountMinor &&
        entry.text === text && entry.dates.includes(item.date))
      if (known >= 0) {
        claimed.add(known)
        continue
      }
      claimed.add(seen.push({ text, amountMinor: item.amountMinor, dates: [item.date] }) - 1)
      found.get(benefit.id)!.push({ date: item.date, amountMinor: item.amountMinor, unapproved: true })
    }
  }

  addUnapproved((snapshot?.holds ?? []).flatMap(hold =>
    hold.accountId === card.accountId && (!hold.currency || hold.currency === card.currency) &&
    hold.description && hold.amountMinor !== null
      ? [{ date: hold.date, amountMinor: hold.amountMinor, description: hold.description }] : []))
  addUnapproved(queued.filter(item => item.accountId === card.accountId))
  return found
}

const within = (period: Period, date: string) => date >= period.from && date <= period.to

/**
 * A credit taken back comes off the credit it reverses, which may sit in an earlier period: an
 * earlier credit of the same amount first, else the latest ones. What matches none stays, and
 * counts against the period it posted in.
 */
function net(items: readonly Item[], today: string): Item[] {
  const byDate = (a: Item, b: Item) => (a.date ?? today).localeCompare(b.date ?? today)
  const credits = items.filter(item => item.amountMinor > 0).map(item => ({ ...item })).sort(byDate)
  const rest: Item[] = []
  for (const back of items.filter(item => item.amountMinor < 0).sort(byDate)) {
    let left = -back.amountMinor
    const earlier = credits.filter(item => item.amountMinor > 0 && (item.date ?? today) <= (back.date ?? today)).reverse()
    const exact = earlier.find(item => item.amountMinor === left)
    for (const credit of exact ? [exact] : earlier) {
      const part = Math.min(left, credit.amountMinor)
      credit.amountMinor -= part
      left -= part
    }
    if (left > 0) rest.push({ ...back, amountMinor: -left })
  }
  return [...credits.filter(item => item.amountMinor > 0), ...rest]
}

/** Files each credit under its period, then moves what exceeds a maximum back one period. */
function place(periods: Period[], items: Item[], max: number, marked: number[], assignments: Record<string, string>, today: string) {
  const chunks: Chunk[][] = periods.map(() => [])
  for (const item of items) {
    const date = item.date ?? today
    const own = periods.findIndex(period => within(period, date))
    if (own < 0) continue
    const chosen = item.rowId ? assignments[item.rowId] : undefined
    const assigned = chosen === periods[own].key ? own : own > 0 && chosen === periods[own - 1].key ? own - 1 : undefined
    chunks[assigned ?? own].push({ ...item, assigned: assigned !== undefined })
  }

  // Oldest first, so a period has already passed its own excess back before it receives any.
  for (let index = 1; index < periods.length; index++) {
    let move = Math.min(sum(chunks[index]) - max, max - sum(chunks[index - 1]) - marked[index - 1])
    const movable = chunks[index].filter(chunk => !chunk.assigned && chunk.amountMinor > 0)
      .sort((a, b) => (a.date ?? today).localeCompare(b.date ?? today))
    for (const chunk of movable) {
      if (move <= 0) break
      const part = Math.min(move, chunk.amountMinor)
      chunk.amountMinor -= part
      chunks[index - 1].push({ ...chunk, amountMinor: part })
      move -= part
    }
    chunks[index] = chunks[index].filter(chunk => chunk.amountMinor !== 0)
  }
  return chunks
}

function useCredit(input: {
  card: CardDefinition; benefit: CreditBenefit; items: Item[]; marks: Mark[]; status: CardStatus
  snapshot: SpendingSnapshot | null; received: ReadonlyMap<string, SpendingReceived | null>; today: string
}): { periods: PeriodUse[]; shownThisYear: boolean } {
  const { card, benefit, snapshot, today } = input
  const max = benefit.amountMinor
  const periods = periodsFor(benefit, card, today)
  const marked = periods.map(period => sum(input.marks
    .filter(mark => mark.kind === 'used' && !mark.sameAsDetected &&
      (mark.periodKey ? mark.periodKey === period.key : within(period, mark.date)))
    .map(mark => ({ amountMinor: mark.amountMinor ?? 0 }))))
  const chunks = place(periods, net(input.items, today), max, marked, input.status.assignments, today)

  const through = card.accountId ? input.received.get(card.accountId)?.through : undefined
  const firsts = (snapshot?.coverage ?? []).filter(item => item.accountId === card.accountId).map(item => item.first).sort()
  // A held row that could be this credit: no text to tell, or this credit's text and no amount.
  const named = (text: string) => benefit.detect.some(needle => budgetText(text).includes(budgetText(needle)))
  const unread = (period: Period) => (snapshot?.holds ?? []).some(hold =>
    hold.accountId === card.accountId && (!hold.date || within(period, hold.date)) &&
    (hold.description ? hold.amountMinor === null && named(hold.description)
      : hold.amountMinor === null || hold.amountMinor > 0))

  const notConfirmed = (period: Period): NotConfirmedReason | undefined => {
    if (!snapshot) return 'no-snapshot'
    if (!card.accountId) return 'no-account'
    if (!through) return 'no-received-date'
    if (period.to < today && through < addDays(period.to, SETTLE_DAYS)) return 'not-yet-received'
    if (period.to >= today && through < addDays(today, -FEED_LAG_DAYS)) return 'old-feed'
    if (unread(period)) return 'held-row'
  }

  const assigned = (list: Chunk[]) => list.flatMap(chunk => chunk.assigned && chunk.rowId ? [chunk.rowId] : [])

  const uses = periods.map((period, index): PeriodUse => {
    const detectedMinor = Math.max(0, sum(chunks[index]))
    const total = detectedMinor + marked[index]
    // A part-used credit keeps the reason too: the rest may be gone already. A card without a feed
    // has nothing to wait for once the owner has marked it.
    const why = total >= max ? undefined : notConfirmed(period)
    const reason = total > 0 && why === 'no-account' ? undefined : why
    const state: CreditState = total >= max ? 'used'
      : total > 0 ? 'partly'
        : reason ? 'not-confirmed'
          : firsts.length && period.to < firsts[0] ? 'no-record'
            : period.to < today ? 'missed' : 'unused'
    return {
      ...period, detectedMinor, markedMinor: marked[index],
      unapprovedMinor: Math.min(detectedMinor, sum(chunks[index].filter(chunk => chunk.unapproved))),
      state, ...(reason ? { reason } : {}),
      ...(assigned(chunks[index]).length ? { assignedRowIds: assigned(chunks[index]) } : {}),
    }
  })

  for (let index = 1; index < uses.length; index++) {
    const previous = uses[index - 1]
    if (previous.detectedMinor + previous.markedMinor >= max) continue
    const lastLateDay = addDays(uses[index].from, LATE_DAYS - 1)
    const rowIds = chunks[index].flatMap(chunk =>
      chunk.rowId && !chunk.assigned && chunk.amountMinor > 0 && chunk.date! <= lastLateDay ? [chunk.rowId] : [])
    if (rowIds.length) uses[index].mayBelongTo = { periodKey: previous.key, rowIds }
  }

  // Does a credit show that this year's opt-in was made? Not one that may be last year's.
  const newYear = `${today.slice(0, 4)}-01-01`
  const shownThisYear = chunks.some((list, index) => periods[index].to >= newYear && list.some(chunk => {
    const date = chunk.date ?? today
    const previous = uses[index - 1]
    const maybeLastYears = !chunk.assigned && previous !== undefined && previous.to < newYear &&
      date <= addDays(periods[index].from, LATE_DAYS - 1) && previous.detectedMinor + previous.markedMinor < max
    return chunk.amountMinor > 0 && date >= newYear && !maybeLastYears
  }))
  return { periods: uses, shownThisYear }
}

/**
 * The award still to be used that expires first: each receipt grants the benefit's count, and each
 * use takes one from the oldest grant that was open on its date.
 */
function awardDates(benefit: Benefit, marks: Mark[], today: string) {
  const dated = (kind: Mark['kind']) => marks.filter(mark => mark.kind === kind).map(mark => mark.date).sort()
  const months = benefit.type === 'award' ? benefit.validMonths : undefined
  const grants = dated('received').map(on =>
    ({ on, until: months ? addMonthsClamped(on, months) : null, left: benefit.type === 'award' ? benefit.count : 1 }))
  for (const used of dated('used')) {
    const grant = grants.find(item => item.left > 0 && item.on <= used && (item.until === null || item.until >= used))
    if (grant) grant.left -= 1
  }
  const open = grants.find(item => item.left > 0 && (item.until === null || item.until >= today))
  return { receivedOn: (open ?? grants.at(-1))?.on ?? null, expiresOn: open?.until ?? null }
}

export function buildCardUse(input: {
  file: CardFile
  status: CardStatus
  snapshot: SpendingSnapshot | null
  received: ReadonlyMap<string, SpendingReceived | null>
  queued: QueuedCredit[]
  today: string
}): { cards: { card: CardDefinition; benefits: BenefitUse[] }[]; todos: Todo[] } {
  const { status, today } = input
  const year = today.slice(0, 4)
  const todos: Todo[] = []

  const cards = input.file.cards.map(card => {
    const found = collect(card, input.snapshot, input.queued)
    const benefits = card.benefits.map((benefit): BenefitUse => {
      const marks = status.marks.filter(mark => mark.cardId === card.id && mark.benefitId === benefit.id)
      const items = found.get(benefit.id) ?? []
      const credit = benefit.type === 'credit' ? useCredit({ ...input, card, benefit, items, marks }) : null
      const periods = credit?.periods ?? []
      const current = periods.find(period => within(period, today)) ?? null
      const ids = { cardId: card.id, benefitId: benefit.id }

      const enrolled = !benefit.enrolment ? null : benefit.enrolment === 'yearly'
        ? marks.some(mark => mark.kind === 'enrolled' && mark.date.startsWith(year)) || !!credit?.shownThisYear
        : marks.length > 0 || items.some(item => item.amountMinor > 0)

      const { receivedOn, expiresOn } = awardDates(benefit, marks, today)
      const arrives = benefit.type === 'award' && benefit.arrivesAfterFeeDays && card.fee.nextOn
        ? { from: addDays(card.fee.nextOn, benefit.arrivesAfterFeeDays[0]), to: addDays(card.fee.nextOn, benefit.arrivesAfterFeeDays[1]) }
        : null

      if (benefit.type === 'credit' && current && current.to <= addDays(today, CREDIT_NOTICE_DAYS)) {
        const leftMinor = benefit.amountMinor - current.detectedMinor - current.markedMinor
        if (leftMinor > 0) {
          todos.push({ kind: 'credit', ...ids, due: current.to, leftMinor, state: current.state,
            ...(current.reason ? { unconfirmed: true as const } : {}) })
        }
      }
      const started = (benefit.startsOn ?? card.openedOn ?? today) <= today
      if (benefit.enrolment === 'yearly' && !enrolled && started && (benefit.endsOn ?? today) >= today) {
        const period = periodsFor(benefit, card, today).find(item => within(item, today))
        todos.push({ kind: 'opt-in', ...ids, due: period?.to ?? `${year}-12-31` })
      }
      if (expiresOn && expiresOn >= today && expiresOn <= addDays(today, AWARD_NOTICE_DAYS)) {
        todos.push({ kind: 'award-expiry', ...ids, due: expiresOn })
      }

      const thisYear = periods.filter(period => period.from.startsWith(year))
      const max = benefit.type === 'credit' ? benefit.amountMinor : 0
      return {
        benefit, periods, current, enrolled, receivedOn, expiresOn, arrives,
        through: (card.accountId ? input.received.get(card.accountId)?.through : undefined) ?? null,
        year: thisYear.length ? {
          usedMinor: thisYear.reduce((total, period) => total + Math.min(period.detectedMinor + period.markedMinor, max), 0),
          availableMinor: thisYear.length * max,
        } : null,
      }
    })
    return { card, benefits }
  })

  todos.sort((a, b) => a.due.localeCompare(b.due) || a.cardId.localeCompare(b.cardId) || a.benefitId.localeCompare(b.benefitId))
  return { cards, todos }
}
