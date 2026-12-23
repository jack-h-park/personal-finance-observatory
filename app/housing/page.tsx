import type { ReactNode } from 'react'
import { DataTable, type DataTableColumn } from '@/components/DataTable'
import { FormError } from '@/components/FormNotice'
import { Input, LabeledControl } from '@/components/form'
import { CardRow, KpiBand } from '@/components/layout'
import { ChipGroup, LinkSegmentedControl } from '@/components/LinkChips'
import { PageHeader } from '@/components/PageHeader'
import { PageTabs } from '@/components/PageTabs'
import { PartLine } from '@/app/housing/part-line'
import { yearExpenseNotes } from '@/app/housing/year-expenses'
import { StackedBarChart } from '@/components/charts'
import { Button, Callout, Card, EmptyState, MetricField, Note, SectionHeading, Signed, TextLink } from '@/components/ui'
import { getHousingBases, type HousingBases } from '@/lib/adapters/housing-income'
import { EMPTY_VALUE, fmtKrw, fmtMonth, fmtNumber, fmtSigned } from '@/lib/format'
import { rentCapacity, wonOrEmpty, type Capacity, type CapacityRow } from '@/lib/housing/affordable'
import { rentRange, type IncentiveSpread, type RentCase, type RentRange } from '@/lib/housing/rent-range'
import { glanceKrw } from '@/lib/housing/compare'
import { affordableHref, HOUSING_PATH, HOUSING_SETTINGS_PATH, parseAffordableParams, type AffordableParams, type IncomeBasis } from '@/lib/housing/params'
import { getHousingSettingsState } from '@/lib/housing/settings'
import { getLanguage } from '@/lib/i18n-server'
import type { Language } from '@/lib/i18n'
import { routeLabel, routeMetadata, routeName } from '@/lib/page-names'
import { CASH_FLOW_COLOR } from '@/lib/palette'
import { signTone } from '@/lib/tone'
import { getPageCopy } from '@/lib/ui-copy'

export const dynamic = 'force-dynamic'

export const generateMetadata = routeMetadata('/housing')

type Copy = ReturnType<typeof getPageCopy<'housing'>>['affordable']

/** Unknown expenses are a warning: without them there is no rent figure. */
const EXPENSE_NOTE_TONE = { entered: 'info', cashFlow: 'info', none: 'warning' } as const

const monthsOf = (bases: HousingBases, basis: IncomeBasis) => (basis === 'recent' ? bases.recent : bases.korea)
const signedWon = (value: number) => fmtSigned(value, fmtKrw)

export default async function HousingPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const language = await getLanguage()
  const housing = getPageCopy('housing', language)
  const copy = housing.affordable
  const settingsState = getHousingSettingsState()
  const params = parseAffordableParams(await searchParams, settingsState.settings)
  const bases = getHousingBases(new Date(), settingsState.settings)
  const options = { ratioPct: params.ratioPct, expectedSpendKrw: params.expectedSpendKrw }
  const capacity = rentCapacity(monthsOf(bases, params.basis), options)
  const recentCounted = bases.recent.filter((m) => m.counted).length
  const amountErrors = params.unreadable.map(([field, text]) => (field === 'ratio' ? copy.errors.ratio(text) : copy.errors.spend(text)))

  return (
    <>
      <PageHeader route="/housing" language={language} title={housing.page.title} emphasis={housing.page.emphasis} subtitle={housing.page.subtitle} autoRefresh={false} />
      <PageTabs page="/housing" current="/housing" language={language} />
      <SectionHeading spacing="mb-2">{copy.title}</SectionHeading>
      <AffordableForm copy={copy} params={params} />
      {amountErrors.length > 0 && <FormError messages={amountErrors} />}
      {capacity.incomeKrw == null ? (
        <Card spacing="below">
          <EmptyState hint={copy.empty.noInflowHint}>{copy.empty.noInflow}</EmptyState>
        </Card>
      ) : (
        <>
          <Lead copy={copy} params={params} bases={bases} capacity={capacity} recentCounted={recentCounted} language={language} />
          <Months copy={copy} params={params} bases={bases} capacity={capacity} language={language} />
          <Parts copy={copy} params={params} bases={bases} capacity={capacity} recentCounted={recentCounted} language={language} />
        </>
      )}
      <BothBases copy={copy} params={params} bases={bases} />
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
        <LabeledControl label={copy.form.spend}>
          <Input id="housing-spend" name="spend" inputMode="numeric" autoComplete="off" defaultValue={typed.get('spend') ?? (params.expectedSpendKrw != null ? fmtNumber(params.expectedSpendKrw) : '')} className="w-44" />
        </LabeledControl>
        <LabeledControl label={copy.form.ratio}>
          <Input id="housing-ratio" name="ratio" inputMode="decimal" autoComplete="off" defaultValue={typed.get('ratio') ?? String(params.ratioPct)} className="w-28" />
        </LabeledControl>
        <Button type="submit" variant="solid" size="md">{copy.form.submit}</Button>
      </div>
    </form>
  )
}

/** The lead answers the tab's question, the way Cash Flow's lead does: what comes in, what goes out, what is left for rent. */
function Lead({ copy, params, bases, capacity, recentCounted, language }: {
  copy: Copy
  params: AffordableParams
  bases: HousingBases
  capacity: Capacity
  recentCounted: number
  language: Language
}) {
  const info = bases.koreaInfo
  const available = capacity.availableKrw
  const ownYear = params.basis === '2023' && info.expensesFrom === 'year' && capacity.expensesSource === 'cashFlow'
  const [yearSource, ...yearLeftOut] = yearExpenseNotes(copy.lead, info)
  const expensesNote = capacity.expensesSource === 'entered' ? copy.lead.expensesEntered
    : ownYear ? yearSource
    : capacity.expensesSource === 'cashFlow' ? copy.lead.expensesCashFlow(recentCounted)
    // Unknown because no month is complete, not because Cash Flow has no snapshot: say which.
    : bases.completeCounted ? copy.lead.expensesNone : copy.lead.notComplete
  const incentives = params.basis === '2023' ? info.incentives : null
  const range = rentRange(capacity, incentives)
  const notes: ReactNode[] = [
    range && capacity.bonusShareKrw ? copy.lead.bonusShareNote(fmtKrw(capacity.bonusShareKrw)) : null,
    incentives ? copy.lead.incentives(incentives.payments, fmtKrw(incentives.averageKrw)) : null,
    ...(ownYear ? yearLeftOut : []),
    bases.completeCounted || capacity.expensesSource === 'none' ? null : copy.lead.notComplete,
    available != null && available < 0 ? copy.lead.none : null,
    available != null && available > 0 && capacity.ordinaryKrw != null && capacity.ordinaryKrw <= 0 ? copy.lead.ordinaryNone : null,
    capacity.shareCeilingKrw != null ? copy.lead.shareCeiling(params.ratioPct, fmtKrw(capacity.shareCeilingKrw)) : null,
    copy.takeHomeNote,
  ].filter((note) => note !== null)
  return (
    <Card id="housing-lead" accent spacing="below" title={copy.lead.title}>
      <div className="flex flex-col gap-4">
        <KpiBand>
          <MetricField label={copy.lead.income} value={wonOrEmpty(capacity.incomeKrw)} hint={copy.lead.perMonth(capacity.countedMonths)} />
          <MetricField label={copy.lead.expenses} value={wonOrEmpty(capacity.expensesKrw)} />
          <MetricField
            label={copy.lead.available}
            // The sign is printed as well as coloured, so the figure never reads by colour alone.
            value={available == null ? EMPTY_VALUE : signedWon(available)}
            tone={available == null ? 'neutral' : signTone(available)}
            hint={copy.lead.availableHint}
          />
        </KpiBand>
        <Callout tone={EXPENSE_NOTE_TONE[capacity.expensesSource]} emphasis="soft" size="label">
          {expensesNote} <TextLink href="/cash-flow">{copy.lead.cashFlowLink}</TextLink>
        </Callout>
        {ownYear && info.recordUnreadable && <Callout tone="warning" emphasis="soft" size="label">{copy.lead.recordUnreadable}</Callout>}
        {range && <RangeTable copy={copy} range={range} incentives={incentives} language={language} />}
        {params.basis === '2023' && (
          <div className="space-y-2">
            {info.partial && <Callout tone="warning" emphasis="soft" size="label">{copy.income.partial(info.salaryMonths)}</Callout>}
            {!info.ruleSet && (
              <Callout tone="warning" emphasis="soft" size="label">
                {copy.income.noRule} <TextLink href={HOUSING_SETTINGS_PATH}>{copy.income.settingsLink}</TextLink>
              </Callout>
            )}
            {info.ruleSet && !incentives && info.ruleMonth != null && (info.shiftedOutKrw > 0 || info.shiftedInKrw > 0) && (
              <Note>{copy.income.shifted(fmtKrw(info.shiftedOutKrw), fmtKrw(info.shiftedInKrw), fmtMonth(`2023-${String(info.ruleMonth).padStart(2, '0')}`, language))}</Note>
            )}
          </div>
        )}
        <div className="flex flex-col gap-1">
          {notes.map((note, index) => <Note key={index} size="caption">{note}</Note>)}
        </div>
        <div className="border-t border-line-subtle pt-4">
          <StackedBarChart
            data={capacity.months.map((m) => ({ month: m.month.slice(2), income: m.income, expenses: m.expenses ?? 0, notCounted: !m.counted }))}
            xKey="month"
            series={[
              { key: 'income', label: copy.chart.income, color: CASH_FLOW_COLOR.income, stack: 'income' },
              ...(capacity.expensesKrw != null ? [{ key: 'expenses', label: copy.chart.expenses, color: CASH_FLOW_COLOR.expenses, stack: 'expenses' }] : []),
            ]}
            partial={{ key: 'notCounted', label: copy.chart.notCounted }}
            height={260}
            yAxisLabel={copy.chart.axis}
            allowDecimals={false}
            unit={{ kind: 'money', currency: 'KRW' }}
            language={language}
            emptyMessage={copy.chart.empty}
          />
        </div>
      </div>
    </Card>
  )
}

/** The rent covered in each case, so no single year's incentive stands for every year. */
function RangeTable({ copy, range, incentives, language }: { copy: Copy; range: RentRange; incentives: IncentiveSpread | null; language: Language }) {
  const r = copy.range
  // Rounded: these are cases to weigh, and three columns have to fit a phone.
  const short = (krw: number) => glanceKrw(krw, language)
  const hint = (key: RentCase['key']) => {
    if (key === 'ordinary') return r.ordinaryHint
    if (key === 'average') return r.averageHint
    return incentives ? r.paidIn(short(incentives[key].krw), incentives[key].year) : null
  }
  const columns: DataTableColumn<RentCase>[] = [
    {
      key: 'kind',
      label: r.kind,
      render: (c) => (
        <>
          <span className={c.key === 'average' ? 'font-medium text-ink' : undefined}>{r.cases[c.key]}</span>
          <span className="block text-caption text-ink-3">{hint(c.key)}</span>
        </>
      ),
    },
    { key: 'spent', label: r.spent, align: 'right', render: (c) => <Signed value={c.spentKrw} format={short} nullText={EMPTY_VALUE} /> },
    { key: 'reinvested', label: r.reinvested, align: 'right', render: (c) => <Signed value={c.reinvestedKrw} format={short} nullText={EMPTY_VALUE} /> },
  ]
  return (
    <div className="border-t border-line-subtle pt-4">
      <Note weight="medium" spacing="below-2">{r.title}</Note>
      <DataTable caption={r.title} rows={range.cases} columns={columns} getRowKey={(c) => c.key} minWidth="0" />
    </div>
  )
}

function Months({ copy, params, bases, capacity, language }: { copy: Copy; params: AffordableParams; bases: HousingBases; capacity: Capacity; language: Language }) {
  const columns: DataTableColumn<CapacityRow>[] = [
    {
      key: 'month',
      label: copy.months.month,
      nowrap: true,
      render: (m) => (
        <>
          {fmtMonth(m.month, language, { year: true })}
          {m.counted ? null : <span className="ml-1.5 text-caption text-ink-3">{copy.months.notCounted}</span>}
        </>
      ),
    },
    { key: 'income', label: copy.months.income, align: 'right', render: (m) => fmtKrw(m.income) },
    { key: 'expenses', label: copy.months.expenses, align: 'right', render: (m) => wonOrEmpty(m.expenses) },
    { key: 'available', label: copy.months.available, align: 'right', render: (m) => <Signed value={m.available} format={fmtKrw} nullText={EMPTY_VALUE} /> },
  ]
  return (
    <CardRow columns={1}>
      <Card title={copy.months.title}>
        {params.basis === '2023' && (
          <Note spacing="below-3">
            {bases.koreaInfo.expensesFrom === 'year' ? copy.months.koreaNoteYear : copy.months.koreaNote}
            {bases.koreaInfo.incentives && bases.koreaInfo.ruleMonth != null ? ` ${copy.months.incentiveNote(fmtMonth(`2023-${String(bases.koreaInfo.ruleMonth).padStart(2, '0')}`, language))}` : null}
          </Note>
        )}
        <DataTable caption={copy.months.title} rows={[...capacity.months].reverse()} columns={columns} getRowKey={(m) => m.month} minWidth="28rem" pinFirstColumn />
      </Card>
    </CardRow>
  )
}

function Parts({ copy, params, bases, capacity, recentCounted, language }: { copy: Copy; params: AffordableParams; bases: HousingBases; capacity: Capacity; recentCounted: number; language: Language }) {
  // The 2023 basis shows 2023's own parts when Cash Flow has expenses for 2023.
  const ownYear = params.basis === '2023' && bases.koreaInfo.expensesFrom === 'year'
  const p = ownYear ? bases.koreaParts : bases.parts
  // With spending entered, the parts still show what Cash Flow recorded, so their total is Cash Flow's.
  const cashFlowExpenses = capacity.expensesSource === 'entered'
    ? rentCapacity(monthsOf(bases, params.basis), { ratioPct: 0, expectedSpendKrw: null }).expensesKrw
    : capacity.expensesKrw
  return (
    <CardRow columns={2}>
      <Card title={copy.parts.incomeTitle} action={<TextLink href="/cash-flow/inflow">{routeLabel('/cash-flow/inflow', language)}</TextLink>}>
        <dl className="text-body">
          <PartLine label={copy.parts.earned} value={wonOrEmpty(capacity.earnedKrw)} />
          <PartLine label={copy.parts.financial} value={wonOrEmpty(capacity.financialKrw)} />
          <PartLine label={copy.parts.income} value={wonOrEmpty(capacity.incomeKrw)} strong />
          <PartLine label={copy.parts.other} value={fmtKrw(p.other)} hint={copy.parts.otherHint} />
        </dl>
      </Card>
      <Card title={copy.parts.expenseTitle} action={<TextLink href="/spending">{routeName('/spending', language)}</TextLink>}>
        <Note spacing="below-2">{capacity.expensesSource === 'entered' ? copy.parts.entered : ownYear ? copy.parts.yearOnly : copy.parts.recentOnly(recentCounted)}</Note>
        <dl className="text-body">
          <PartLine label={copy.parts.tax} value={wonOrEmpty(p.tax)} />
          <PartLine label={copy.parts.consumption} value={wonOrEmpty(p.consumption)} hint={copy.parts.consumptionHint} />
          <PartLine label={copy.parts.insurance} value={wonOrEmpty(p.insurance)} />
          <PartLine label={copy.parts.loan} value={wonOrEmpty(p.loan)} />
          <PartLine label={copy.parts.household} value={wonOrEmpty(p.household)} />
          <PartLine label={copy.parts.expenses} value={wonOrEmpty(cashFlowExpenses)} strong />
          <PartLine label={ownYear ? copy.parts.rentYear : copy.parts.rent} value={wonOrEmpty(p.rent)} hint={copy.parts.rentHint} />
        </dl>
      </Card>
    </CardRow>
  )
}

type BasisRow = { key: IncomeBasis; label: string; capacity: Capacity }

function BothBases({ copy, params, bases }: { copy: Copy; params: AffordableParams; bases: HousingBases }) {
  const options = { ratioPct: params.ratioPct, expectedSpendKrw: params.expectedSpendKrw }
  const rows: BasisRow[] = (['2023', 'recent'] as const).map((key) => ({
    key,
    label: key === '2023' ? copy.form.basis2023 : copy.form.basisRecent,
    capacity: rentCapacity(monthsOf(bases, key), options),
  }))
  const signedOrEmpty = (value: number | null) => <Signed value={value} format={fmtKrw} nullText={EMPTY_VALUE} />
  const columns: DataTableColumn<BasisRow>[] = [
    { key: 'label', label: copy.bases.basis, render: (row) => <TextLink href={affordableHref(params, { basis: row.key })}>{row.label}</TextLink> },
    { key: 'income', label: copy.bases.income, align: 'right', render: (row) => wonOrEmpty(row.capacity.incomeKrw) },
    { key: 'expenses', label: copy.bases.expenses, align: 'right', render: (row) => wonOrEmpty(row.capacity.expensesKrw) },
    { key: 'available', label: copy.bases.available, align: 'right', render: (row) => signedOrEmpty(row.capacity.availableKrw) },
    { key: 'reinvested', label: copy.bases.reinvested, align: 'right', render: (row) => signedOrEmpty(row.capacity.reinvestedKrw) },
    { key: 'ordinary', label: copy.bases.ordinary, align: 'right', render: (row) => signedOrEmpty(row.capacity.ordinaryKrw) },
  ]
  return (
    <Card spacing="below" title={copy.bases.title}>
      <DataTable columns={columns} rows={rows} getRowKey={(row) => row.key} caption={copy.bases.title} />
    </Card>
  )
}
