import { Callout, Card, Disclosure, Label, Note } from '@/components/ui'
import { Select } from '@/components/form'
import { SubmitButton } from '@/components/SubmitButton'
import { batchApprovalExists, readBatchQueue } from '@/lib/adapters/spending-batch-review'
import { ownerReviewDirectory } from '@/lib/adapters/spending-owner-review'
import { loadSpendingPilot } from '@/lib/adapters/spending-view'
import { spendingBatchReviewCopy } from '@/lib/ui-copy/spending-batch-review'
import type { Language } from '@/lib/i18n'
import { formatMoneyIn } from '@/lib/currency'

export function SpendingBatchReview({ language }: { language: Language }) {
  const directory = ownerReviewDirectory()
  if (!directory) return null
  const queue = readBatchQueue(directory)
  const spending = loadSpendingPilot()
  const copy = spendingBatchReviewCopy[language]
  return (
    <Card id="spending-batches" title={copy.title} spacing="below">
      {!queue ? <Note size="caption">{copy.unavailable}</Note> : <>
        <Note size="caption" spacing="below-3">{queue.fresh ? copy.intro : copy.stale}</Note>
        {queue.fresh && queue.batches.length === 0 && queue.unreadable.length === 0 ? <p>{copy.clear}</p> : null}
        {queue.unreadable.length > 0 ? <Callout tone="warning" role="status" spacing="mb-3">
          {copy.unreadable(queue.unreadable.map(item => item.source).join(', '))}
        </Callout> : null}
        {queue.batches.map(batch => {
          const account = spending.status === 'available' ? spending.accounts[language].get(batch.account)?.label : undefined
          const currency = batch.currency ?? 'USD'
          const korean = currency === 'KRW'
          // Won has no minor unit; US amounts arrive in cents.
          const money = (amount: number) => formatMoneyIn(korean ? amount : amount / 100, currency)
          const submitted = batchApprovalExists(directory, batch.key) && !batch.conflict
          const enabled = queue.fresh && !submitted && !batch.issueCount &&
            (batch.canApprove || batch.rows.some(row => row.kinds.length))
          return (
            <Disclosure key={batch.key} spacing="mb-3"
              summary={<>{account ?? batch.account} · {copy.counts(batch.inserted, batch.matched, batch.held)}</>}>
              <form action="/api/spending-review" method="post">
                <input type="hidden" name="action" value="batch" />
                <input type="hidden" name="key" value={batch.key} />
                {submitted ? <p>{copy.queued}</p> : null}
                {batch.conflict ? <p>{copy.conflict}</p> : null}
                {batch.issueCount > 0 ? <p>{copy.blocked}</p> : null}
                {korean && batch.held > 0 ? <Note size="caption" spacing="below-3">{copy.koreanHolds}</Note> : null}
                {batch.ready.length > 0 ? <ul>
                  {batch.ready.map((row, index) => (
                    <li key={index}>{row.date} · {money(row.amount)} · {row.description} · {copy.kinds[row.kind as keyof typeof copy.kinds] ?? row.kind}</li>
                  ))}
                </ul> : null}
                {batch.rows.map(row => {
                  const id = `${batch.key}-${row.row}`
                  return (
                    <div className="my-3" key={row.row}>
                      <p id={id + '-evidence'}>{row.day ?? (row.workbook === 'banksalad' ? copy.bankSaladRow(row.row) : copy.row(row.row))}{row.amount !== undefined ? ` · ${money(row.amount)}` : ''}
                        {row.description ? ` · ${row.description}` : ''}</p>
                      {row.kinds.length ? <>
                        <Label as="label" htmlFor={id}>{copy.decision}</Label>{' '}
                        <Select id={id} aria-describedby={id + '-evidence'} name={`row-${row.row}`} disabled={!enabled}>
                          <option value="">{copy.leave}</option>
                          {row.kinds.map(kind => <option key={kind} value={kind}>{copy.kinds[kind]}</option>)}
                        </Select>
                      </> : <Note size="caption">{korean ? copy.koreanReason : copy.reason}</Note>}
                    </div>
                  )
                })}
                {enabled ? <SubmitButton variant="solid" size="md">{copy.approve}</SubmitButton> : null}
              </form>
            </Disclosure>
          )
        })}
      </>}
    </Card>
  )
}
