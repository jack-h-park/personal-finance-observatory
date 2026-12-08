import { Card, Note } from '@/components/ui'
import { loadSpendingPilot } from '@/lib/adapters/spending-view'
import { ownerReviewDirectory, ownerReviewKey, reviewNote, reviewOutcomes } from '@/lib/adapters/spending-owner-review'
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
    <Card id="spending-owner-review" title={copy.title} className="mb-5">
      <Note size="caption" spacing="below-3">{copy.hint}</Note>
      {!spending.snapshot.holds.length ? <p>{copy.none}</p> : null}
      {spending.snapshot.holds.map(hold => {
        const key = ownerReviewKey(hold)
        const label = spending.accounts[language].get(hold.accountId)?.label ?? hold.accountId
        const value = hold.currency && hold.amountMinor !== null
          ? formatMoneyIn(hold.currency === 'USD' ? hold.amountMinor / 100 : hold.amountMinor, hold.currency)
          : EMPTY_VALUE
        const saved = reviewNote(directory, key)
        return (
          <form key={key} action="/api/spending-review" method="post" className="mb-4 grid gap-2">
            <input type="hidden" name="key" value={key} />
            <div>{label} · {hold.date ?? EMPTY_VALUE} · {value} · {copy.row} {hold.row}</div>
            <label htmlFor={key + '-outcome'}>{copy.outcome}</label>
            <select className="w-full rounded-md border border-line-control bg-control p-2" id={key + '-outcome'} name="outcome"
              defaultValue={saved?.outcome ?? 'needs_evidence'}>
              {reviewOutcomes.map(value => <option key={value} value={value}>{copy.outcomes[value]}</option>)}
            </select>
            <label htmlFor={key}>{copy.note}</label>
            <textarea className="w-full rounded-md border border-line-control bg-control p-2" id={key} name="note"
              defaultValue={saved?.note} maxLength={500} required rows={2} />
            <button className="min-h-11 justify-self-start rounded-md border border-line-control px-3 hover:border-line-strong" type="submit">{copy.save}</button>
          </form>
        )
      })}
    </Card>
  )
}
