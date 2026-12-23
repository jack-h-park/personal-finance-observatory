import { Suspense } from 'react'
import { FormError } from '@/components/FormNotice'
import { Checkbox, Input, LabeledControl } from '@/components/form'
import { PageHeader } from '@/components/PageHeader'
import { PageTabs } from '@/components/PageTabs'
import { Button, Disclosure, Note, SectionHeading } from '@/components/ui'
import { DepositFallback, DepositSection, type Ceiling, type Copy } from '@/app/housing/compare/deposits'
import { ListingFallback, ListingSection } from '@/app/housing/compare/listing'
import { readPlanInput } from '@/app/housing/compare/plan-input'
import { yearExpenseNotes } from '@/app/housing/year-expenses'
import { getHousingBases } from '@/lib/adapters/housing-income'
import { periodChangeView } from '@/app/holdings/period-change-view'
import { getHoldings, portfolioToday } from '@/lib/adapters/portfolio-db'
import { fmtNumber } from '@/lib/format'
import { rentCapacity } from '@/lib/housing/affordable'
import { rentRange } from '@/lib/housing/rent-range'
import { referenceReturnPct } from '@/lib/housing/reference-return'
import { detailsChanged, HOUSING_COMPARE_PATH, parseCompareParams, type CompareParams } from '@/lib/housing/params'
import { getHousingSettingsState } from '@/lib/housing/settings'
import { getLanguage } from '@/lib/i18n-server'
import { routeMetadata } from '@/lib/page-names'
import { getTaxPolicyState } from '@/lib/tax-policy'
import { getPageCopy } from '@/lib/ui-copy'

export const dynamic = 'force-dynamic'

export const generateMetadata = routeMetadata('/housing/compare')

const pct = (value: number) => value.toFixed(1)

/** The form label for each query key, so an unreadable entry is named the way the form names it. */
const LABEL_FOR: Record<string, keyof Copy['form']> = {
  D: 'deposit', d: 'wolseDeposit', R: 'rent', L: 'loan', rl: 'loanRate', off: 'officialRate', B: 'base', T: 'years',
  e: 'returnPct', c: 'cashRate', ins: 'insurance', loss: 'lossAllowance', conv: 'conversion', keep: 'keep',
}

export default async function HousingComparePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const language = await getLanguage()
  const housing = getPageCopy('housing', language)
  const cashRaise = getPageCopy('cashRaise', language)
  const copy = housing.compare
  const today = portfolioToday()
  const settings = getHousingSettingsState().settings
  const raw = await searchParams
  const params = parseCompareParams(raw, settings, today)
  const messages = params.unreadable.map(([key, text]) => copy.unreadable(LABEL_FOR[key] ? copy.form[LABEL_FOR[key]] : key, text))

  // The rent the cash flow covers, on the Affordable rent tab's default basis and saved spending.
  const bases = getHousingBases(new Date(), settings)
  const capacity = rentCapacity(bases.korea, { ratioPct: settings.ratioPct, expectedSpendKrw: settings.expectedSpendKrw > 0 ? settings.expectedSpendKrw : null })
  const ceiling: Ceiling = {
    krw: capacity.availableKrw,
    range: rentRange(capacity, bases.koreaInfo.incentives),
    incentives: bases.koreaInfo.incentives,
    partialMonths: bases.koreaInfo.partial ? bases.koreaInfo.salaryMonths : null,
    capacity,
    yearNotes: bases.koreaInfo.expensesFrom === 'year' ? yearExpenseNotes(housing.affordable.lead, bases.koreaInfo) : [],
  }

  // One read for both sections. It starts now and is awaited inside them, so the page does not wait.
  const plan = readPlanInput(today)
  const policy = getTaxPolicyState().policy

  return (
    <>
      <PageHeader route="/housing/compare" language={language} title={housing.page.title} emphasis={housing.page.emphasis} subtitle={housing.page.subtitle} autoRefresh={false} />
      <PageTabs page="/housing" current="/housing/compare" language={language} />
      <SectionHeading spacing="mb-2">{copy.title}</SectionHeading>
      {/* No key on either boundary: a press of the return switch keeps the cards until the new ones are ready. */}
      <Suspense fallback={<DepositFallback copy={copy} />}>
        <DepositSection copy={copy} affordable={housing.affordable} plan={plan} policy={policy} settings={settings} today={today} raw={raw} ceiling={ceiling} language={language} />
      </Suspense>
      <ReferenceReturn copy={copy} />
      <SectionHeading spacing="mb-2">{copy.form.listing}</SectionHeading>
      <CompareForm copy={copy} params={params} detailsOpen={detailsChanged(params, settings, today)} />
      {messages.length > 0 && <FormError messages={messages} />}
      {params.error ? <FormError messages={[cashRaise.errors[params.error]]} /> : (
        <Suspense fallback={<ListingFallback copy={copy} params={params} />}>
          <ListingSection copy={copy} exclusionsCopy={cashRaise.exclusionsError} plan={plan} policy={policy} params={params} ceiling={ceiling} today={today} language={language} />
        </Suspense>
      )}
      <div className="space-y-1">
        <Note>{copy.returnNote}</Note>
        <Note>{copy.scopeNote}</Note>
      </div>
    </>
  )
}

function CompareForm({ copy, params, detailsOpen }: { copy: Copy; params: CompareParams; detailsOpen: boolean }) {
  const typed = new Map(params.unreadable)
  const won = (key: string, value: number | null) => typed.get(key) ?? (value != null && value > 0 ? fmtNumber(value) : '')
  const num = (key: string, value: number) => typed.get(key) ?? String(value)
  const field = (key: string, label: string, value: string, mode: 'numeric' | 'decimal', width = 'w-44') => (
    <LabeledControl label={label}>
      <Input id={`housing-${key}`} name={key} inputMode={mode} autoComplete="off" defaultValue={value} className={width} />
    </LabeledControl>
  )
  const f = copy.form
  return (
    <form method="get" action={HOUSING_COMPARE_PATH} className="mb-5 space-y-4">
      <div className="flex flex-wrap items-end gap-x-4 gap-y-3">
        {field('D', f.deposit, won('D', params.depositKrw), 'numeric')}
        {field('d', f.wolseDeposit, won('d', params.wolseDepositKrw), 'numeric')}
        {field('R', f.rent, won('R', params.rentKrw), 'numeric')}
        {field('e', f.returnPct, num('e', params.returnPct), 'decimal', 'w-28')}
        <Button type="submit" variant="solid" size="md">{f.submit}</Button>
      </div>
      {/* Folded fields still submit, so the comparison always runs on every condition. */}
      <Disclosure variant="boxed" summary={f.details} defaultOpen={detailsOpen}>
        <div className="mt-3 space-y-4">
          <div>
            <Note weight="medium" spacing="below-2">{f.jeonse}</Note>
            <div className="flex flex-wrap items-end gap-x-4 gap-y-3">
              {field('L', f.loan, won('L', params.loanKrw), 'numeric')}
              {field('rl', f.loanRate, num('rl', params.loanRatePct), 'decimal', 'w-28')}
              {field('off', f.officialRate, num('off', params.officialRatePct), 'decimal', 'w-28')}
              {field('B', f.base, won('B', params.taxableBaseKrw), 'numeric')}
              <LabeledControl layout="checkbox" size="caption" label={f.loanTax}>
                {/* Checked sends tax=1 before the hidden tax=0, and the first value wins; unchecked sends only tax=0. */}
                <Checkbox id="housing-tax" name="tax" value="1" defaultChecked={params.loanTax} />
              </LabeledControl>
              <input type="hidden" name="tax" value="0" />
            </div>
          </div>
          <div>
            <Note weight="medium" spacing="below-2">{f.wolse}</Note>
            <div className="flex flex-wrap items-end gap-x-4 gap-y-3">
              {field('conv', f.conversion, num('conv', params.conversionRatePct), 'decimal', 'w-28')}
            </div>
          </div>
          <div>
            <Note weight="medium" spacing="below-2">{f.assumptions}</Note>
            <div className="flex flex-wrap items-end gap-x-4 gap-y-3">
              {field('c', f.cashRate, num('c', params.cashRatePct), 'decimal', 'w-28')}
              {field('T', f.years, num('T', params.years), 'numeric', 'w-20')}
              {field('ins', f.insurance, num('ins', params.insuranceRatePct), 'decimal', 'w-28')}
              {field('loss', f.lossAllowance, num('loss', params.lossAllowancePct), 'decimal', 'w-28')}
              {field('keep', f.keep, won('keep', params.keepBackKrw), 'numeric')}
              <LabeledControl label={f.neededBy}>
                <Input id="housing-by" name="by" type="date" defaultValue={params.neededBy} className="w-44" />
              </LabeledControl>
            </div>
          </div>
        </div>
      </Disclosure>
    </form>
  )
}

/**
 * The past market effect of the holdings over the last year and the longest stored range, beside the
 * return input. Read from stored snapshots as the holdings period change reads them: money moved in
 * or out is left out, so deposits never count as return. Hidden when neither range can be measured.
 */
function ReferenceReturn({ copy }: { copy: Copy }) {
  const held = getHoldings(1000, true)
  const starts = new Set<string>()
  const lines = (['1y', '3y'] as const).flatMap((period) => {
    const view = periodChangeView(period, 'actual', held)
    if (view.kind !== 'actual') return []
    const { from, to, marketEffect, startValue } = view.summary
    // With no older snapshots the longest range is the last year again: show it once.
    if (starts.has(from)) return []
    starts.add(from)
    const value = referenceReturnPct({ marketEffect, startValue, from, to })
    if (value == null) return []
    return [(period === '1y' ? copy.reference.oneYear : copy.reference.longest)(pct(value), from, to)]
  })
  if (lines.length === 0) return null
  return (
    <Note spacing="below-4">
      {copy.reference.label}: {lines.join(' · ')}
    </Note>
  )
}
