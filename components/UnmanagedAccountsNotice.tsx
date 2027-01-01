import React from 'react'
import { Badge, Card } from '@/components/ui'
import { getPageCopy } from '@/lib/ui-copy'
import { maskAccountLabel } from '@/lib/account-label'
import { fmtDate } from '@/lib/format'
import type { Language } from '@/lib/i18n'
import type { UnmanagedAccountsReview } from '@/lib/adapters/unmanaged-accounts'
import type { Filing } from '@/lib/domain/assets/unmanaged-accounts'

/**
 * Warns about accounts the app does not collect. With `filing`, only the
 * accounts that filing may need, as the page that prepares it shows them.
 */
export function UnmanagedAccountsNotice({ review, language, filing }: { review: UnmanagedAccountsReview; language: Language; filing?: Filing }) {
  const copy = getPageCopy('unmanagedAccounts', language)
  const accounts = filing ? review.accounts.filter((account) => account.filings.includes(filing)) : review.accounts
  const problems = [
    ...(review.unreadable ? [copy.unreadable] : []),
    ...(review.invalid ? [copy.invalid(review.invalid)] : []),
  ]
  if (!accounts.length && !problems.length) return null
  const country = (code: string) => (copy.countries as Record<string, string>)[code] ?? code
  return (
    <section id="unmanaged-accounts" className="mb-5" aria-label={copy.title}>
      <Card title={copy.title}>
        {problems.map((problem) => (
          <p key={problem} className="mb-2 text-label text-warning">{problem}</p>
        ))}
        {accounts.length ? (
          <>
            <p className="mb-3 text-label leading-relaxed text-ink-2">{filing === 'fbar_8938' ? copy.fbarNotice : copy.notice}</p>
            <ul className="divide-y divide-line-subtle">
              {accounts.map((account) => (
                <li key={`${account.institution}|${account.name}|${account.country}|${account.kind}`} className="flex flex-col gap-1 py-2 sm:flex-row sm:items-start sm:justify-between sm:gap-3">
                  <div className="min-w-0 break-words">
                    <div className="text-body font-medium text-ink">{account.institution}</div>
                    <div className="text-label text-ink-3">{maskAccountLabel(account.name)}</div>
                    <div className="text-label text-ink-3">
                      {country(account.country)} · {copy.kinds[account.kind]}
                      {account.closedOn ? ` · ${copy.closed(fmtDate(account.closedOn, language))}` : null}
                    </div>
                  </div>
                  <div className="flex flex-col items-start gap-1 sm:items-end">
                    {account.filings.map((item) => (
                      <Badge key={item} tone="warning">{copy.filings[item]}</Badge>
                    ))}
                  </div>
                </li>
              ))}
            </ul>
          </>
        ) : null}
      </Card>
    </section>
  )
}
