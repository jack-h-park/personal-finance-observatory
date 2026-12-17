import type { ReactNode } from 'react'
import { DataTable } from '@/components/DataTable'
import { ChipGroup, LinkChips } from '@/components/LinkChips'
import { PageHeader } from '@/components/PageHeader'
import { PageTabs } from '@/components/PageTabs'
import { StackedBarChart } from '@/components/charts'
import { CardRow, KpiBand } from '@/components/layout'
import { Callout, Card, Disclosure, EmptyState, Label, MetricField, Note, Panel, Signed, TextLink } from '@/components/ui'
import { getCashFlow, UNCLASSIFIED_GROUP_LIMIT, type CashFlowRead } from '@/lib/adapters/cash-flow'
import { dbAvailable } from '@/lib/adapters/portfolio-db'
import { CASH_FLOW_PERIODS, OVERLAP_DAYS, resolveCashFlowPeriod, type CashFlowMonth, type CashFlowPeriod } from '@/lib/domain/cash-flow'
import { HOUSEHOLD_HOLD_DAYS } from '@/lib/domain/household-pool'
import { maskAccountLabel } from '@/lib/account-label'
import { createMoneyFormatter } from '@/lib/currency'
import { getCurrencyPreferences } from '@/lib/currency-server'
import { fmtDate, fmtMonth, fmtNumber, fmtSigned } from '@/lib/format'
import { getLanguage } from '@/lib/i18n-server'
import { routeLabel, routeMetadata, routeName, routeSection } from '@/lib/page-names'
import { CASH_FLOW_COLOR } from '@/lib/palette'
import { signTone } from '@/lib/tone'
import { getPageCopy } from '@/lib/ui-copy'

export const dynamic = 'force-dynamic'
export const generateMetadata = routeMetadata('/cash-flow')

const BASE = '/cash-flow'
const UNCLASSIFIED_ID = 'cash-flow-unclassified'

function first(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value
}

/** The default period stays out of the URL, the way FilterBar's chips write it. */
const periodHref = (period: CashFlowPeriod) => (period === '12m' ? BASE : `${BASE}?period=${period}`)

/** One labelled amount in a parts card, with an optional line under the label; `sub` indents it under the line above. */
function PartLine({ label, value, hint, strong = false, sub = false }: { label: ReactNode; value: ReactNode; hint?: ReactNode; strong?: boolean; sub?: boolean }) {
  return (
    <div className={`flex items-baseline justify-between gap-3 ${sub ? 'pb-2 pl-4 text-caption' : 'py-2'}${strong ? ' border-t border-line-subtle' : ''}`}>
      <dt className="min-w-0">
        <span className={strong ? 'font-medium text-ink' : sub ? 'text-ink-3' : 'text-ink-2'}>{label}</span>
        {hint ? <span className="mt-0.5 block text-caption text-ink-3">{hint}</span> : null}
      </dt>
      <dd className={`shrink-0 tabular-nums ${strong ? 'font-medium text-ink' : 'text-ink'}`}>{value}</dd>
    </div>
  )
}

export default async function CashFlowPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const params = await searchParams
  const period = resolveCashFlowPeriod(first(params.period))
  const language = await getLanguage()
  const currencyPreferences = await getCurrencyPreferences()
  const display = currencyPreferences.displayCurrency
  const usd = display === 'USD'
  const formatMoney = createMoneyFormatter(currencyPreferences)
  // Every figure arrives in the display currency already.
  const money = (value: number) => formatMoney(value, display)
  const copy = getPageCopy('cashFlow', language)

  const header = (
    <>
      <PageHeader
        eyebrow={routeSection(BASE, language)}
        title={copy.title}
        emphasis={copy.emphasis}
        subtitle={copy.subtitle}
      />
      <PageTabs page="/cash-flow" current="/cash-flow" language={language} />
    </>
  )

  if (!dbAvailable()) {
    return (
      <>
        {header}
        <Panel bordered={false} text="label-note">{copy.noDatabase}</Panel>
      </>
    )
  }

  let data: CashFlowRead
  try {
    data = getCashFlow(period, display)
  } catch (error) {
    return (
      <>
        {header}
        <Callout tone="danger" role="alert">
          <p>{copy.loadFailed}</p>
          <p>{copy.loadFailedHint(routeName('/data-ops', language))}</p>
          <Disclosure spacing="mt-2" text="caption" summary={copy.technicalReason}>
            <span className="break-words">{error instanceof Error ? error.message : String(error)}</span>
          </Disclosure>
        </Callout>
      </>
    )
  }

  const { totals } = data
  const spendingAvailable = data.spendingState === 'available'
  const spendingReason = data.spendingState === 'notPublished' ? copy.spendingNotPublished : data.spendingState === 'unreadable' ? copy.spendingUnreadable : null
  const amountOrDash = (value: number | null) => (value === null ? copy.notAvailable : money(value))
  const signed = (value: number | null) => <Signed value={value} format={money} nullText={copy.notAvailable} />
  const windowLabel = copy.window(fmtMonth(data.window.start, language, { year: true }), fmtMonth(data.window.end, language, { year: true }))
  const householdTouched = data.pendingHousehold > 0 || (totals.expenseParts.household ?? 0) > 0
  const hasIncomplete = data.months.some((month) => !month.complete)

  const notes: ReactNode[] = [
    data.quietAccounts.length
      ? copy.quietAccounts(data.quietAccounts.map((s) => ({ account: maskAccountLabel(s.account), date: fmtDate(s.reach, language) })))
      : null,
    // The money that may still come back is noted on its own line in the expense parts.
    householdTouched ? copy.recentMayChange : null,
    data.droppedOverlaps > 0 ? copy.droppedOverlaps(fmtNumber(data.droppedOverlaps), OVERLAP_DAYS) : null,
    data.missingFx > 0 ? copy.missingFx(fmtNumber(data.missingFx)) : null,
  ].filter((note) => note !== null)

  const otherIncome = totals.incomeParts.other + totals.incomeParts.householdExcess

  return (
    <>
      {header}

      {/* The lead answers the page's question: what came in, what went out, and what was left. */}
      <Card id="cash-flow-lead" title={copy.leadTitle} info={copy.definitions} accent>
        <div className="flex flex-col gap-4">
          <ChipGroup label={copy.periodLabel}>
            <LinkChips
              variant="ink"
              current={period}
              items={CASH_FLOW_PERIODS.map((key) => ({ key, href: periodHref(key), label: copy.periods[key] }))}
            />
          </ChipGroup>
          <div>
            <Label variant="eyebrow">{`${copy.periods[period]} · ${windowLabel}`}</Label>
            <KpiBand className="mt-3">
              <MetricField label={copy.figures.income} value={money(totals.income)} />
              <MetricField label={copy.figures.expenses} value={amountOrDash(totals.expenses)} />
              <MetricField
                label={copy.figures.leftOver}
                // The sign is printed as well as coloured, so the figure never reads by colour alone.
                value={totals.leftOver === null ? copy.notAvailable : fmtSigned(totals.leftOver, money)}
                tone={totals.leftOver === null ? 'neutral' : signTone(totals.leftOver)}
                hint={data.completeThrough ? copy.completeThrough(fmtDate(data.completeThrough, language)) : copy.noCompleteDate}
              />
            </KpiBand>
          </div>
          {spendingReason ? <Callout tone="warning" emphasis="soft" size="caption" role="status">{spendingReason}</Callout> : null}
          {data.unclassified.count > 0 ? (
            <Callout tone="warning" emphasis="soft" size="caption" role="status">
              {copy.unclassified(fmtNumber(data.unclassified.count), money(data.unclassified.amount))}{' '}
              <TextLink href={`#${UNCLASSIFIED_ID}`}>{copy.unclassifiedLink}</TextLink>
            </Callout>
          ) : null}
          {notes.length ? (
            <div className="flex flex-col gap-1">
              {notes.map((note, index) => <Note key={index} size="caption">{note}</Note>)}
            </div>
          ) : null}
          <div className="border-t border-line-subtle pt-4">
            <StackedBarChart
              data={data.months.map((month) => ({
                month: month.month.slice(2),
                income: month.income,
                expenses: month.expenses,
                incomplete: !month.complete,
              }))}
              xKey="month"
              series={[
                { key: 'income', label: copy.chart.income, color: CASH_FLOW_COLOR.income, stack: 'income' },
                ...(spendingAvailable ? [{ key: 'expenses', label: copy.chart.expenses, color: CASH_FLOW_COLOR.expenses, stack: 'expenses' }] : []),
              ]}
              partial={{ key: 'incomplete', label: copy.chart.incomplete }}
              height={280}
              yAxisLabel={usd ? copy.chart.axisUsd : copy.chart.axisKrw}
              allowDecimals={usd}
              unit={{ kind: 'money', currency: display }}
              language={language}
              emptyMessage={copy.chart.empty}
            />
            {hasIncomplete ? <Note spacing="above-2">{copy.incompleteNote}</Note> : null}
          </div>
        </div>
      </Card>

      <CardRow columns={1}>
        <Card title={copy.monthsTitle}>
          <DataTable
            caption={copy.monthsTitle}
            rows={[...data.months].reverse()}
            minWidth="28rem"
            getRowKey={(month) => month.month}
            pinFirstColumn
            columns={[
              {
                key: 'month',
                label: copy.columns.month,
                nowrap: true,
                render: (month: CashFlowMonth) => (
                  <>
                    {fmtMonth(month.month, language, { year: true })}
                    {month.complete ? null : <span className="ml-1.5 text-caption text-ink-3">{copy.incompleteTag}</span>}
                  </>
                ),
              },
              { key: 'income', label: copy.columns.income, align: 'right', render: (month: CashFlowMonth) => money(month.income) },
              { key: 'expenses', label: copy.columns.expenses, align: 'right', render: (month: CashFlowMonth) => amountOrDash(month.expenses) },
              { key: 'leftOver', label: copy.columns.leftOver, align: 'right', render: (month: CashFlowMonth) => signed(month.leftOver) },
            ]}
            footerRows={[{
              month: <span className="font-medium text-ink">{copy.total}</span>,
              income: <span className="font-medium text-ink">{money(totals.income)}</span>,
              expenses: <span className="font-medium text-ink">{amountOrDash(totals.expenses)}</span>,
              leftOver: <span className="font-medium">{signed(totals.leftOver)}</span>,
            }]}
          />
        </Card>
      </CardRow>

      <CardRow columns={2}>
        <Card title={copy.incomeTitle} action={<TextLink href="/cash-flow/inflow">{routeLabel('/cash-flow/inflow', language)}</TextLink>}>
          <dl className="text-body">
            <PartLine label={copy.incomeParts.earned} value={money(totals.incomeParts.earned)} />
            <PartLine label={copy.incomeParts.financial} value={money(totals.incomeParts.financial)} />
            <PartLine
              label={copy.incomeParts.other}
              value={money(otherIncome)}
              hint={totals.incomeParts.householdExcess > 0 ? copy.householdExcessHint(money(totals.incomeParts.householdExcess)) : undefined}
            />
            <PartLine label={copy.figures.income} value={money(totals.income)} strong />
          </dl>
        </Card>
        <Card
          title={copy.expenseTitle}
          action={data.spendingState === 'notPublished' ? undefined : <TextLink href="/cash-flow/spending">{routeLabel('/cash-flow/spending', language)}</TextLink>}
        >
          <dl className="text-body">
            <PartLine label={copy.expenseParts.tax} value={money(totals.expenseParts.tax ?? 0)} />
            <PartLine
              label={copy.expenseParts.consumption}
              value={amountOrDash(totals.expenseParts.consumption)}
              hint={spendingReason ?? copy.consumptionHint}
            />
            {/* The offset already taken out of consumption, on its own line so it can be seen. */}
            {totals.reimbursement !== 0 ? (
              <PartLine sub label={copy.reimbursementLine} value={fmtSigned(-totals.reimbursement, money)} />
            ) : null}
            <PartLine label={copy.expenseParts.rent} value={money(totals.expenseParts.rent ?? 0)} />
            <PartLine label={copy.expenseParts.insurance} value={money(totals.expenseParts.insurance ?? 0)} />
            <PartLine label={copy.expenseParts.loan} value={money(totals.expenseParts.loan ?? 0)} />
            <PartLine
              label={copy.expenseParts.household}
              value={money(totals.expenseParts.household ?? 0)}
              hint={data.pendingHousehold > 0 ? copy.pendingHousehold(money(data.pendingHousehold), HOUSEHOLD_HOLD_DAYS) : undefined}
            />
            <PartLine label={copy.figures.expenses} value={amountOrDash(totals.expenses)} strong />
          </dl>
        </Card>
      </CardRow>

      <CardRow columns={1}>
        <Card id={UNCLASSIFIED_ID} title={copy.unclassifiedTitle}>
          {data.unclassifiedGroups.length === 0 ? (
            <EmptyState ok>{copy.unclassifiedNone}</EmptyState>
          ) : (
            <div className="flex flex-col gap-3">
              <Note>{copy.unclassifiedNote(UNCLASSIFIED_GROUP_LIMIT)}</Note>
              <DataTable
                caption={copy.unclassifiedTitle}
                rows={data.unclassifiedGroups}
                minWidth="32rem"
                getRowKey={(group) => `${group.account}|${group.description}|${group.currency}`}
                columns={[
                  { key: 'description', label: copy.unclassifiedColumns.description, render: (group) => group.description || <span className="text-ink-3">{copy.noDescription}</span> },
                  { key: 'account', label: copy.unclassifiedColumns.account, render: (group) => maskAccountLabel(group.account) },
                  { key: 'count', label: copy.unclassifiedColumns.count, align: 'right', render: (group) => fmtNumber(group.count) },
                  {
                    key: 'amount',
                    label: copy.unclassifiedColumns.amount,
                    align: 'right',
                    nowrap: true,
                    render: (group) => `${fmtNumber(group.amount, group.currency === 'KRW' ? 0 : 2)} ${group.currency}`,
                  },
                ]}
              />
            </div>
          )}
        </Card>
      </CardRow>
    </>
  )
}
