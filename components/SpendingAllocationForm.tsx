import fs from 'node:fs'
import { saveAllocationAction, undoAllocationAction } from '@/app/spending/transactions/actions'
import { Input, Select } from '@/components/form'
import { NoticeLine } from '@/components/FormNotice'
import { ScrollToResult } from '@/components/ScrollOnHash'
import { EntryLine } from '@/components/layout'
import { SubmitButton } from '@/components/SubmitButton'
import { Card, Note } from '@/components/ui'
import { readAllocations, readHistory, readRevision } from '@/lib/adapters/spending-owner-store'
import { MAX_LABEL_LENGTH, MAX_PARTS, type AllocationActor, type AllocationPart } from '@/lib/domain/spending-allocation'
import { countsAsSpending, type Currency } from '@/lib/domain/spending-import'
import type { Draft, DraftLine } from '@/lib/spending/allocation-form'
import type { SpendingViewRow } from '@/lib/domain/spending-view'
import { fmtDate, fmtDateTime, localeFor } from '@/lib/format'
import type { Language } from '@/lib/i18n'
import { SPENDING_CATEGORY_KEYS, SPENDING_SUBCATEGORY_PARENT, spendingCategoryName } from '@/lib/spending-categories'
import { getPageCopy } from '@/lib/ui-copy'

const EMPTY_LINES = 3

const subcategories = (parent: string) =>
  Object.entries(SPENDING_SUBCATEGORY_PARENT).flatMap(([key, of]) => (of === parent ? [key] : []))

function formatter(language: Language) {
  return (minor: number, currency: Currency) =>
    new Intl.NumberFormat(localeFor(language), { style: 'currency', currency }).format(Math.abs(minor) / (currency === 'USD' ? 100 : 1))
}

/** A stored amount as the field takes it back: a magnitude, dollars with cents or whole won. */
const typed = (minor: number, currency: Currency) => (currency === 'USD' ? (Math.abs(minor) / 100).toFixed(2) : String(Math.abs(minor)))

function panelCopy(language: Language) {
  const copy = getPageCopy('spending', language)
  const name = (category: string) => (category === 'excluded' ? copy.notHousehold : spendingCategoryName(category, copy.categoryNames))
  return { copy, text: copy.allocation, name }
}

/**
 * The category editor under a selected transaction. It renders nothing where there is no store
 * (editing is off) or for a row that is not spending. Its lines come from the stored allocation,
 * not the row, which has its excluded parts taken out.
 */
export function SpendingAllocationForm({ row, store, language, actor, feedback, draft }: {
  row: SpendingViewRow
  store: string | undefined
  language: Language
  /** Who is looking, so their own edits read as theirs. */
  actor: AllocationActor
  feedback: { saved?: string; error?: string; difference?: string }
  /** What was typed into a save that was refused. */
  draft?: Draft
}) {
  if (!store || !fs.existsSync(store) || (!countsAsSpending(row.kind) && !row.excluded)) return null
  const { copy, text, name } = panelCopy(language)
  const money = formatter(language)
  const allocation = readAllocations(store).find((item) => item.transactionId === row.id)
  const revision = readRevision(store, row.id)
  const history = readHistory(store, row.id).reverse()
  const stored = allocation?.parts ?? []
  // After a refused save the lines hold what was typed. Not when someone else has saved since:
  // their value is what has to be looked at.
  const refused = feedback.error !== 'stale' ? draft : undefined
  const overtaken = !!feedback.error && !!refused && refused.revision !== revision
  const kept = feedback.error && !overtaken ? refused?.lines : undefined
  const filled: DraftLine[] = kept ?? stored.map((part) => ({
    category: part.category, amount: typed(part.amountMinor, row.currency), label: part.label ?? '',
  }))
  const count = Math.min(MAX_PARTS, Math.max(stored.length + EMPTY_LINES, filled.length))
  const lines = Array.from({ length: count }, (_, index) => filled[index])
  const outdated = !!allocation && allocation.ledgerAmountMinor !== (row.ledgerAmountMinor ?? row.amountMinor)
  const who = (value: AllocationActor) => (value === actor ? text.you : text.deciders[value])
  const decided = allocation && !outdated ? who(allocation.actor)
    : row.categorySource ? text.deciders[row.categorySource] : undefined
  const summary = (parts: AllocationPart[]) => parts.map((part) => `${name(part.category)} ${money(part.amountMinor, row.currency)}`).join(' · ')

  // Only known codes and whole numbers from the address reach the page.
  const errors = text.errors
  const difference = /^-?\d{1,15}$/.test(feedback.difference ?? '') ? Number(feedback.difference) : 0
  const code = overtaken ? 'stale' : feedback.error
  const message = code === 'sum' && difference
    ? (Math.sign(difference) === Math.sign(row.ledgerAmountMinor ?? row.amountMinor) ? errors.sumShort : errors.sumOver)(money(difference, row.currency))
    : code && Object.hasOwn(errors, code) ? errors[code as Exclude<keyof typeof errors, 'sumShort' | 'sumOver'>] : undefined

  return (
    <Card title={text.title} id="spending-allocation">
      {feedback.saved || feedback.error ? <ScrollToResult id="spending-allocation" /> : null}
      <div className="space-y-3">
        {message ? <NoticeLine tone="danger">{message}</NoticeLine> : null}
        {feedback.saved ? <NoticeLine tone="success">{text.saved}</NoticeLine> : null}
        {outdated ? <NoticeLine tone="warning">{text.stale}</NoticeLine> : null}
        <p className="text-caption text-ink-2">{decided ? text.decidedBy(decided) : text.undecided}</p>
        <Note size="caption">{text.hint(money(row.ledgerAmountMinor ?? row.amountMinor, row.currency))}</Note>
        <form action={saveAllocationAction} className="space-y-3">
          <input type="hidden" name="id" value={row.id} />
          <input type="hidden" name="revision" value={revision} />
          {lines.map((line, index) => (
            // The key follows the line's values: after an action React resets the form, and a select
            // that stayed mounted goes back to the choice it was first drawn with.
            <EntryLine key={JSON.stringify([revision, index, line?.category, line?.amount, line?.label])}>
              <Select name={`category-${index}`} defaultValue={line?.category ?? ''} aria-label={text.category(index + 1)}>
                <option value="">{text.chooseCategory}</option>
                {SPENDING_CATEGORY_KEYS.flatMap((key) => [
                  <option key={key} value={key}>{name(key)}</option>,
                  ...subcategories(key).map((sub) => <option key={sub} value={sub}>{`— ${name(sub)}`}</option>),
                ])}
                <option value="excluded">{copy.notHousehold}</option>
              </Select>
              <Input name={`amount-${index}`} inputMode="decimal" autoComplete="off" placeholder={`${text.amount} (${row.currency === 'USD' ? '$' : '₩'})`}
                aria-label={`${text.amountLine(index + 1)} (${row.currency})`} defaultValue={line?.amount ?? ''} />
              <Input name={`label-${index}`} maxLength={MAX_LABEL_LENGTH} autoComplete="off" placeholder={text.note}
                aria-label={text.noteLine(index + 1)} defaultValue={line?.label ?? ''} className="col-span-2 sm:col-span-1" />
            </EntryLine>
          ))}
          <SubmitButton change="spending-category">{text.save}</SubmitButton>
        </form>
        {history.length ? (
          <div className="space-y-2 border-t border-line-subtle pt-3">
            <form action={undoAllocationAction}>
              <input type="hidden" name="id" value={row.id} />
              <input type="hidden" name="revision" value={revision} />
              <SubmitButton change="spending-category">{text.undo}</SubmitButton>
            </form>
            <p className="text-caption text-ink-2">{text.history}</p>
            <ul className="space-y-1 text-caption text-ink-2">
              {history.map((entry, index) => (
                <li key={index}>
                  {`${fmtDateTime(entry.at, language)} · ${who(entry.actor)} · ${entry.after ? summary(entry.after) : text.removed}`}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>
    </Card>
  )
}

/** On the review tab: edits that no longer fit their transaction, so that none disappears quietly. */
export function SpendingOrphanedEdits({ ids, rows, store, language }: {
  ids: readonly string[]
  rows: readonly SpendingViewRow[]
  store: string | undefined
  language: Language
}) {
  if (!ids.length || !store) return null
  const { text, name } = panelCopy(language)
  const money = formatter(language)
  const byId = new Map(rows.map((row) => [row.id, row]))
  const allocations = new Map(readAllocations(store).map((item) => [item.transactionId, item]))
  return (
    <Card title={text.orphansTitle} id="spending-orphaned-edits">
      <div className="space-y-2">
        <Note size="caption">{text.orphansHint}</Note>
        <ul className="divide-y divide-line-subtle text-body">
          {ids.map((id) => {
            const row = byId.get(id)
            // Without the row there is no currency, so the amounts cannot be shown as money.
            const parts = (allocations.get(id)?.parts ?? [])
              .map((part) => (row ? `${name(part.category)} ${money(part.amountMinor, row.currency)}` : name(part.category)))
            return (
              <li key={id} className="py-2">
                <p>{row ? `${fmtDate(row.activityDate, language)} · ${row.description}` : text.orphanMissing}</p>
                <p className="text-caption text-ink-2">{parts.join(' · ')}</p>
              </li>
            )
          })}
        </ul>
      </div>
    </Card>
  )
}
