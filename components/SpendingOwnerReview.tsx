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
      <div className="divide-y divide-line-subtle">
      {spending.snapshot.holds.map(hold => {
        const key = ownerReviewKey(hold)
        const label = spending.accounts[language].get(hold.accountId)?.label ?? hold.accountId
        const value = hold.currency && hold.amountMinor !== null
          ? formatMoneyIn(hold.currency === 'USD' ? hold.amountMinor / 100 : hold.amountMinor, hold.currency)
          : EMPTY_VALUE
        const saved = reviewNote(directory, key)
        const outcomes = reviewOutcomesFor(hold)
        return (
          <form key={key} action="/api/spending-review" method="post" className="flex flex-col gap-2 py-3 lg:flex-row lg:items-end">
            <input type="hidden" name="key" value={key} />
            <div className="min-w-0 lg:flex-1 lg:self-center">
              <div className="font-semibold text-ink">{label}</div>
              <div className="text-caption text-ink-2">{hold.date ?? EMPTY_VALUE} · {value} · {hold.description ?? `${copy.row} ${hold.row}`}</div>
            </div>
            <div className="lg:w-48"><LabeledControl label={copy.outcome}>
              <Select size="md" className="w-full" id={key + '-outcome'} name="outcome" required
                defaultValue={saved && outcomes.includes(saved.outcome) ? saved.outcome : ''}>
                <option value="">{copy.choose}</option>
                {outcomes.map(value => <option key={value} value={value}>{copy.outcomes[value]}</option>)}
              </Select>
            </LabeledControl></div>
            <div className="lg:w-64"><LabeledControl label={copy.note}>
              <Textarea size="md" id={key} name="note"
                defaultValue={saved?.note} maxLength={500} required rows={1} />
            </LabeledControl></div>
            <SubmitButton change="spending-review" size="md" className="self-start lg:self-end">{copy.save}</SubmitButton>
          </form>
        )
      })}
      </div>
    </Card>
  )
}
