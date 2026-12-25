import { Card, EmptyState, Note } from '@/components/ui'
import { SubmitButton } from '@/components/SubmitButton'
import { LabeledControl, Select, Textarea } from '@/components/form'
import { loadSpendingPilot } from '@/lib/adapters/spending-view'
import { ownerReviewDirectory, ownerReviewKey, reviewNote, reviewOutcomesFor } from '@/lib/adapters/spending-owner-review'
import { spendingOwnerReviewCopy } from '@/lib/ui-copy/spending-owner-review'
import type { Language } from '@/lib/i18n'
import { EMPTY_VALUE } from '@/lib/format'
import { formatMoneyIn } from '@/lib/currency'

export function SpendingOwnerReview({ language }: { language: Language }) {
  const directory = ownerReviewDirectory()
  const spending = loadSpendingPilot()
  if (!directory || spending.status !== 'available') return null
  const copy = spendingOwnerReviewCopy[language]
  return (
    <Card id="spending-owner-review" title={copy.title} spacing="below">
      <Note size="caption" spacing="below-3">{copy.hint}</Note>
      {!spending.snapshot.holds.length ? <EmptyState>{copy.none}</EmptyState> : null}
      {spending.snapshot.holds.map(hold => {
        const key = ownerReviewKey(hold)
        const label = spending.accounts[language].get(hold.accountId)?.label ?? hold.accountId
        const value = hold.currency && hold.amountMinor !== null
          ? formatMoneyIn(hold.currency === 'USD' ? hold.amountMinor / 100 : hold.amountMinor, hold.currency)
          : EMPTY_VALUE
        const saved = reviewNote(directory, key)
        const outcomes = reviewOutcomesFor(hold)
        return (
          <form key={key} action="/api/spending-review" method="post" className="mb-4 grid gap-2">
            <input type="hidden" name="key" value={key} />
            <div>{label} · {hold.date ?? EMPTY_VALUE} · {value} · {hold.description ?? `${copy.row} ${hold.row}`}</div>
            <LabeledControl label={copy.outcome}>
              <Select size="md" className="w-full" id={key + '-outcome'} name="outcome"
                defaultValue={saved && outcomes.includes(saved.outcome) ? saved.outcome : 'needs_evidence'}>
                {outcomes.map(value => <option key={value} value={value}>{copy.outcomes[value]}</option>)}
              </Select>
            </LabeledControl>
            <LabeledControl label={copy.note}>
              <Textarea size="md" id={key} name="note"
                defaultValue={saved?.note} maxLength={500} required rows={2} />
            </LabeledControl>
            <SubmitButton change="spending-review" size="md" className="justify-self-start">{copy.save}</SubmitButton>
          </form>
        )
      })}
    </Card>
  )
}
