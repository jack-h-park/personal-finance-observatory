import { DataTable, type DataTableColumn } from '@/components/DataTable'
import { FormError } from '@/components/FormNotice'
import { Input, LabeledControl } from '@/components/form'
import { CardRow, KpiBand } from '@/components/layout'
import { ChipGroup, LinkSegmentedControl } from '@/components/LinkChips'
import { PageHeader } from '@/components/PageHeader'
import { PageTabs } from '@/components/PageTabs'
import { Button, Callout, Card, EmptyState, MetricField, Note, SectionHeading, TextLink } from '@/components/ui'
import { getHousingIncome, type HousingIncome } from '@/lib/adapters/housing-income'
import { portfolioToday } from '@/lib/adapters/portfolio-db'
import { readSpendingFxRates } from '@/lib/adapters/spending-fx'
import { loadSpendingPilot } from '@/lib/adapters/spending-view'
import { fmtKrw, fmtNumber } from '@/lib/format'
import { actualMonthlySpending, affordableRent, wonOrEmpty } from '@/lib/housing/affordable'
import { affordableHref, HOUSING_PATH, HOUSING_SETTINGS_PATH, parseAffordableParams, type AffordableParams, type IncomeBasis } from '@/lib/housing/params'
import { getHousingSettingsState } from '@/lib/housing/settings'
import { getLanguage } from '@/lib/i18n-server'
import { signTone } from '@/lib/tone'
import { routeMetadata } from '@/lib/page-names'
import { getPageCopy } from '@/lib/ui-copy'

export const dynamic = 'force-dynamic'

export const generateMetadata = routeMetadata('/housing')

type Copy = ReturnType<typeof getPageCopy<'housing'>>['affordable']

/** Earned and financial income a month for one basis; earned is null when no deposit was found. */
function basisIncome(income: HousingIncome, basis: IncomeBasis) {
  const earned = basis === 'recent' ? income.recent.earnedMonthlyKrw : income.korea.earnedMonthlyKrw
  const financial = income.financial.monthlyKrw ?? 0
  return { earned, financial, total: earned == null ? null : earned + financial }
}

export default async function HousingPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const language = await getLanguage()
  const housing = getPageCopy('housing', language)
  const copy = housing.affordable
  const settingsState = getHousingSettingsState()
  const params = parseAffordableParams(await searchParams, settingsState.settings)
  const today = portfolioToday()
  const income = getHousingIncome(new Date(), settingsState.settings)
  const chosen = basisIncome(income, params.basis)

  const pilot = loadSpendingPilot()
  const actual = pilot.status === 'available' ? actualMonthlySpending(pilot.snapshot.rows, readSpendingFxRates(), today) : null
  const amountErrors = params.unreadable.map(([field, text]) => (field === 'ratio' ? copy.errors.ratio(text) : copy.errors.spend(text)))

  return (
    <>
      <PageHeader route="/housing" language={language} title={housing.page.title} emphasis={housing.page.emphasis} subtitle={housing.page.subtitle} autoRefresh={false} />
      <PageTabs page="/housing" current="/housing" language={language} />
      <SectionHeading spacing="mb-2">{copy.title}</SectionHeading>
      <AffordableForm copy={copy} params={params} />
      {amountErrors.length > 0 && <FormError messages={amountErrors} />}
      {chosen.total == null ? (
        <Card spacing="below">
          <EmptyState hint={copy.empty.noInflowHint}>{copy.empty.noInflow}</EmptyState>
        </Card>
      ) : (
        <>
          <IncomeCard copy={copy} params={params} income={income} earned={chosen.earned ?? 0} financial={chosen.financial} total={chosen.total} />
          <Result copy={copy} params={params} total={chosen.total} actual={actual} />
        </>
      )}
      <BothBases copy={copy} params={params} income={income} />
    </>
  )
}

function AffordableForm({ copy, params }: { copy: Copy; params: AffordableParams }) {
  const typed = new Map(params.unreadable)
  return (
    <form method="get" action={HOUSING_PATH} className="mb-5 space-y-3">
      <ChipGroup label={copy.form.basis}>
        <LinkSegmentedControl
          current={params.basis}
          items={[
            { key: '2023', label: copy.form.basis2023, href: affordableHref(params, { basis: '2023' }) },
            { key: 'recent', label: copy.form.basisRecent, href: affordableHref(params, { basis: 'recent' }) },
          ]}
        />
      </ChipGroup>
      <Note>{copy.form.basisWhy}</Note>
      <div className="flex flex-wrap items-end gap-x-4 gap-y-3">
        <input type="hidden" name="basis" value={params.basis} />
        <LabeledControl label={copy.form.ratio}>
          <Input id="housing-ratio" name="ratio" inputMode="decimal" autoComplete="off" defaultValue={typed.get('ratio') ?? String(params.ratioPct)} className="w-28" />
        </LabeledControl>
        <LabeledControl label={copy.form.spend}>
          <Input id="housing-spend" name="spend" inputMode="numeric" autoComplete="off" defaultValue={typed.get('spend') ?? (params.expectedSpendKrw != null ? fmtNumber(params.expectedSpendKrw) : '')} className="w-44" />
        </LabeledControl>
        <Button type="submit" variant="solid" size="md">{copy.form.submit}</Button>
      </div>
    </form>
  )
}

function IncomeCard({ copy, params, income, earned, financial, total }: {
  copy: Copy
  params: AffordableParams
  income: HousingIncome
  earned: number
  financial: number
  total: number
}) {
  const korea = income.korea
  return (
    <Card spacing="below" title={copy.income.title}>
      <KpiBand>
        <MetricField label={copy.income.earned} value={fmtKrw(earned)} hint={params.basis === 'recent' ? copy.income.recentRange(income.recent.months) : copy.income.koreaRange} />
        <MetricField label={copy.income.financial} value={fmtKrw(financial)} hint={copy.income.financialRange(income.financial.months)} />
        <MetricField label={copy.income.total} value={fmtKrw(total)} />
      </KpiBand>
      {params.basis === '2023' && (
        <div className="mt-4 space-y-2">
          {korea.partial && <Callout tone="warning" emphasis="soft" size="label">{copy.income.partial(korea.salaryMonths)}</Callout>}
          {!korea.ruleSet && (
            <Callout tone="warning" emphasis="soft" size="label">
              {copy.income.noRule} <TextLink href={HOUSING_SETTINGS_PATH}>{copy.income.settingsLink}</TextLink>
            </Callout>
          )}
          {korea.ruleSet && (korea.shiftedOutKrw > 0 || korea.shiftedInKrw > 0) && (
            <Note>{copy.income.shifted(fmtKrw(korea.shiftedOutKrw), fmtKrw(korea.shiftedInKrw))}</Note>
          )}
        </div>
      )}
    </Card>
  )
}

function Result({ copy, params, total, actual }: {
  copy: Copy
  params: AffordableParams
  total: number
  actual: { averageKrw: number; months: number } | null
}) {
  const rent = affordableRent({ incomeMonthlyKrw: total, ratioPct: params.ratioPct, expectedSpendKrw: params.expectedSpendKrw })
  return (
    <CardRow>
      <Card accent title={copy.ceiling.title}>
        <MetricField size="metric" label={copy.ceiling.at(params.ratioPct)} value={fmtKrw(rent.ceilingKrw)} />
        <Note spacing="above-3">{copy.takeHomeNote}</Note>
      </Card>
      <Card title={copy.check.title}>
        {rent.surplusKrw == null ? (
          <Note size="body">{copy.check.notAvailable}</Note>
        ) : (
          <>
            <KpiBand>
              <MetricField label={copy.check.surplus} value={fmtKrw(rent.surplusKrw)} />
              <MetricField label={copy.check.left} value={fmtKrw(rent.leftAfterCeilingKrw)} tone={signTone(rent.leftAfterCeilingKrw)} hint={rent.fits ? copy.check.fits : copy.check.doesNotFit} />
            </KpiBand>
            <Note size="body" spacing="above-3">{rent.saferCeilingKrw > 0 ? copy.check.safer(fmtKrw(rent.saferCeilingKrw)) : copy.check.none}</Note>
          </>
        )}
        {actual && (
          <div className="mt-4 border-t border-line-subtle pt-3">
            <MetricField size="caption" label={copy.check.actual} value={fmtKrw(actual.averageKrw)} hint={copy.check.actualNote(actual.months)} />
          </div>
        )}
      </Card>
    </CardRow>
  )
}

type BasisRow = { key: IncomeBasis; label: string; earned: number | null; financial: number; total: number | null; ceiling: number | null }

function BothBases({ copy, params, income }: { copy: Copy; params: AffordableParams; income: HousingIncome }) {
  const rows: BasisRow[] = (['2023', 'recent'] as const).map((key) => {
    const b = basisIncome(income, key)
    return {
      key,
      label: key === '2023' ? copy.form.basis2023 : copy.form.basisRecent,
      ...b,
      ceiling: b.total == null ? null : affordableRent({ incomeMonthlyKrw: b.total, ratioPct: params.ratioPct, expectedSpendKrw: null }).ceilingKrw,
    }
  })
  const columns: DataTableColumn<BasisRow>[] = [
    { key: 'label', label: copy.bases.basis, render: (row) => <TextLink href={affordableHref(params, { basis: row.key })}>{row.label}</TextLink> },
    { key: 'earned', label: copy.bases.earned, align: 'right', render: (row) => wonOrEmpty(row.earned) },
    { key: 'financial', label: copy.bases.financial, align: 'right', render: (row) => fmtKrw(row.financial) },
    { key: 'total', label: copy.bases.total, align: 'right', render: (row) => wonOrEmpty(row.total) },
    { key: 'ceiling', label: copy.bases.ceiling, align: 'right', render: (row) => wonOrEmpty(row.ceiling) },
  ]
  return (
    <Card spacing="below" title={copy.bases.title}>
      <DataTable columns={columns} rows={rows} getRowKey={(row) => row.key} caption={copy.bases.title} />
    </Card>
  )
}
