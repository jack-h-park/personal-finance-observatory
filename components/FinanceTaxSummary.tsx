import { Badge, Card, Note, TextLink } from '@/components/ui'
import { readTaxHistory } from '@/lib/adapters/tax-history-store'
import { getAnnualTaxSummary, type AnnualTaxSummaryData } from '@/lib/application/annual-tax-summary'
import { formatTaxAmount, overviewTaxYears, type OverviewTaxYear } from '@/lib/overview-tax-status'
import { localeFor } from '@/lib/format'
import { getPageCopy } from '@/lib/ui-copy'
import type { Language } from '@/lib/i18n'

/**
 * The overview's tax card: one line per tax year (paid, still owed, how many need review).
 * The full reconciliation (every component, return figures, evidence) stays on /taxes;
 * this card only answers "where do my taxes stand" and links there.
 */
export function FinanceTaxSummary({ language }: { language: Language }) {
  const historyCopy = getPageCopy('taxHistory', language)
  const summaryCopy = getPageCopy('annualTaxSummary', language)
  let summary: AnnualTaxSummaryData | null = null
  try {
    summary = getAnnualTaxSummary(readTaxHistory())
  } catch {
    // A failed read is distinct from an empty history and never becomes zero tax.
  }
  return (
    <Card title={summaryCopy.overview.title} info={summaryCopy.overview.info} spacing="below">
      <OverviewTaxStatus summary={summary} language={language} />
      <div className="mt-4 flex flex-wrap gap-4">
        <TextLink href="/taxes">{historyCopy.yearView}</TextLink>
        <TextLink href="/taxes/history">{historyCopy.cashView}</TextLink>
        <TextLink href="/tax-planning">{historyCopy.planning}</TextLink>
      </div>
    </Card>
  )
}

export function OverviewTaxStatus({ summary, language }: { summary: AnnualTaxSummaryData | null; language: Language }) {
  const copy = getPageCopy('annualTaxSummary', language)
  if (!summary) return <p className="text-body text-ink-2" role="status">{copy.unavailable}</p>
  const years = overviewTaxYears(summary)
  if (!years.length) return <p className="text-body text-ink-2">{copy.empty}</p>
  return (
    <div>
      <ul className="divide-y divide-line-subtle">
        {years.map((year) => <TaxYearLine key={year.year} year={year} language={language} />)}
      </ul>
      {summary.unallocatedEventCount > 0 ? (
        <Note spacing="above-2">
          {copy.overview.unallocated(summary.unallocatedEventCount)}{' '}
          <TextLink variant="inline" href="/taxes/history?unit=__all__">{copy.allCash}</TextLink>
        </Note>
      ) : null}
    </div>
  )
}

function TaxYearLine({ year, language }: { year: OverviewTaxYear; language: Language }) {
  const copy = getPageCopy('annualTaxSummary', language).overview
  const locale = localeFor(language)
  const amounts = (rows: OverviewTaxYear['paid']) => rows.map((row) => formatTaxAmount(row, locale)).join(' · ')
  const owed = year.balance.filter((row) => BigInt(row.minor) > 0n)
  const credit = year.balance.filter((row) => BigInt(row.minor) < 0n)
  const balanceText = [
    owed.length ? amounts(owed) : null,
    credit.length ? copy.credit(amounts(credit.map((row) => ({ ...row, minor: (-BigInt(row.minor)).toString() })))) : null,
  ].filter(Boolean).join(' · ')
  const href = `/taxes?unit=${encodeURIComponent(year.unitId)}&year=${year.year}`
  return (
    <li className="flex flex-wrap items-center gap-x-6 gap-y-2 py-3">
      <div className="min-w-32 flex-1">
        <div className="text-body font-medium text-ink">{copy.year(year.year)}</div>
        <div className="mt-1 flex flex-wrap items-center gap-2 text-caption text-ink-3">
          <span>{copy.obligations(year.obligations)}</span>
          {year.needsReview > 0
            ? <Badge tone="warning">{copy.needsReview(year.needsReview)}</Badge>
            : <Badge tone="success">{copy.allReviewed}</Badge>}
        </div>
      </div>
      <div className="min-w-40 flex-[2]">
        <div className="text-caption text-ink-3">{copy.paid}</div>
        <div className="text-body font-medium tabular-nums text-ink">{year.paid.length ? amounts(year.paid) : copy.nothingRecorded}</div>
      </div>
      <div className="min-w-40 flex-[2]">
        <div className="text-caption text-ink-3">{copy.balance}</div>
        <div className="text-body font-medium tabular-nums text-ink">
          {balanceText || (year.unknownBalances < year.obligations ? copy.noBalance : null)}
          {year.unknownBalances > 0 ? (
            <span className={balanceText || year.unknownBalances < year.obligations ? 'ml-2 text-caption font-normal text-ink-3' : 'text-ink-3'}>
              {copy.unknownBalances(year.unknownBalances)}
            </span>
          ) : null}
        </div>
      </div>
      <TextLink variant="underlined" size="label" href={href}>{copy.open}</TextLink>
    </li>
  )
}
