import type { CardFile } from '@/lib/domain/card-benefits'
import { periodsFor } from '@/lib/domain/card-benefits'
import type { CardStatus, Mark } from '@/lib/domain/card-use'
import { strictIsoDate } from '@/lib/domain/assets/query-coverage'
import { MAX_NOTE_LENGTH } from '@/lib/spending/card-files'

/** Past any card credit or fee, short of float trouble. */
const MAX_AMOUNT_MINOR = 10_000_000_000

/** An amount as typed: dollars with optional cents, or whole won; commas allowed. */
function readAmount(raw: string, currency: 'USD' | 'KRW') {
  const pattern = currency === 'USD' ? /^(\d{1,3}(,\d{3})+|\d+)(\.\d{1,2})?$/ : /^(\d{1,3}(,\d{3})+|\d+)$/
  if (!pattern.test(raw)) return null
  const minor = Math.round(Number(raw.replace(/,/g, '')) * (currency === 'USD' ? 100 : 1))
  return minor <= MAX_AMOUNT_MINOR ? minor : null
}

/**
 * The status file after one form post on /spending/cards, or null when the post does not fit the
 * benefit file: an unknown card or benefit, a period it does not have, or an unreadable value.
 */
export function applyCardForm(
  status: CardStatus,
  input: (name: string) => string | null,
  context: { file: CardFile; today: string; newId: () => string },
): CardStatus | null {
  const field = (name: string) => (input(name) ?? '').trim()
  const intent = field('intent')

  if (intent === 'unmark') {
    const marks = status.marks.filter(mark => mark.id !== field('markId'))
    return marks.length < status.marks.length ? { ...status, marks } : null
  }

  const card = context.file.cards.find(item => item.id === field('cardId'))
  const benefit = card?.benefits.find(item => item.id === field('benefitId'))
  if (!card || !benefit) return null
  const periodKey = field('periodKey')
  const knownPeriod = () => benefit.type === 'credit' && periodsFor(benefit, card, context.today).some(period => period.key === periodKey)

  if (intent === 'assign') {
    const rowId = field('rowId')
    if (!rowId || rowId.length > 200) return null
    const assignments = { ...status.assignments }
    if (!periodKey) delete assignments[rowId]
    else if (knownPeriod()) assignments[rowId] = periodKey
    else return null
    return { ...status, assignments }
  }
  if (intent !== 'mark') return null

  const kind = field('kind') as Mark['kind']
  const date = field('date')
  const note = field('note')
  if (!['used', 'enrolled', 'received'].includes(kind) || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !strictIsoDate(date) ||
      date > context.today || note.length > MAX_NOTE_LENGTH) return null

  const mark: Mark = { id: context.newId(), cardId: card.id, benefitId: benefit.id, kind, date }
  if (kind === 'used' && benefit.type === 'credit') {
    if (periodKey) {
      if (!knownPeriod()) return null
      mark.periodKey = periodKey
    }
    const raw = field('amount')
    if (raw) {
      const amount = readAmount(raw, card.currency)
      if (amount === null) return null
      mark.amountMinor = amount
    } else if (!note) return null
    if (field('sameAsDetected')) mark.sameAsDetected = true
  }
  if (note) mark.note = note
  return { ...status, marks: [...status.marks, mark] }
}
