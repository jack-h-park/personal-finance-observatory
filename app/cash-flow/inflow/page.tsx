import type { ReactNode } from 'react'
import { DataTable, type DataTableColumn } from '@/components/DataTable'
import { RankedBarList } from '@/components/RankedBars'
import { cashInflowCountrySplit, cashInflowSecurityName, groupCashInflowRows, type CashInflowGroup } from '@/lib/cash-inflow-detail'
import { columnSortValue, formatSort, knownSort, parseSort, sortRows } from '@/lib/table-sort'
import { FilterBar } from '@/components/FilterBar'
import { PageHeader } from '@/components/PageHeader'
import { PageTabs } from '@/components/PageTabs'
import { ScrollOnHash } from '@/components/ScrollOnHash'
import { StackedBarChart } from '@/components/charts'
import { Card, Disclosure, EmptyCell, EmptyState, Label, MetricField, Note, Panel, SectionHeading, Swatch, TextLink } from '@/components/ui'
import {
  CASH_INFLOW_COUNTRIES,
  CASH_INFLOW_CURRENCIES,
  CASH_INFLOW_FILTERS,
  CASH_INFLOW_RANGES,
  CASH_INFLOW_SOURCES,
  cashInflowCategories,
  getCashInflow,
  getCashInflowRows,
  getCashInflowUnclassified,
  type CashInflowCategory,
  type CashInflowCountry,
  type CashInflowFigure,
  type CashInflowCurrency,
  type CashInflowFilter,
  type CashInflowRange,
  type CashInflowSource,
  type CashInflowPeriod,
  type CashInflowRow,
  getSecurityNames,
} from '@/lib/adapters/portfolio-db'
import { fmtNumber, fmtPct, fmtSigned } from '@/lib/format'
import { cashInflowChartSegments, cashInflowSplitsByCountry, cashInflowSummaryKeys, type CashInflowSegment, fractionPct, isSecurityNotNamed, ruleSnippet, type CashInflowSummaryKey } from '@/lib/cash-inflow-format'
import { signClass, signTone } from '@/lib/tone'
import { createMoneyFormatter } from '@/lib/currency'
import { getCurrencyPreferences } from '@/lib/currency-server'
import { getLanguage } from '@/lib/i18n-server'
import { getPageCopy } from '@/lib/ui-copy'
import { routeMetadata } from '@/lib/page-names'
import { cashInflowHeaderStatus } from '@/lib/header-status'
import { CardRow, KpiBand } from '@/components/layout'
import { maskAccountLabel } from '@/lib/account-label'
import { CASH_INFLOW_CATEGORY_COLOR, CASH_INFLOW_SPLIT_COLOR } from '@/lib/palette'
import { ShareSummary } from '@/components/ShareSummary'

export const dynamic = 'force-dynamic'
export const generateMetadata = routeMetadata('/cash-flow/inflow')

const BASE = '/cash-flow/inflow'
const DETAIL_PATTERN = /^\d{4}(-\d{2})?$/
const DETAIL_SORT_KEYS = ['date', 'security', 'amount', 'withheld']
/** How many groups the drill-down summary shows before folding the rest. */
const SUMMARY_GROUPS = 8

function first(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value
}

/** A query value from a fixed list, or the list's default. */
function pick<T extends string>(value: string | undefined, allowed: readonly T[], fallback: T): T {
  return allowed.includes(value as T) ? (value as T) : fallback
}

export default async function CashInflowPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const params = await searchParams
  const view = first(params.view) === 'year' ? 'year' : 'month'
  const filter = pick<CashInflowFilter>(first(params.category), CASH_INFLOW_FILTERS, 'All')
  const source = pick<CashInflowSource>(first(params.source), CASH_INFLOW_SOURCES, 'All')
  const currency = pick<CashInflowCurrency>(first(params.currency), CASH_INFLOW_CURRENCIES, 'All')
  const range = pick<CashInflowRange>(first(params.range), CASH_INFLOW_RANGES, '12m')
  const country = pick<CashInflowCountry>(first(params.country), CASH_INFLOW_COUNTRIES, 'All')
  const scope = { source, currency, range, country }
  const detailParam = first(params.detail)
  // A month under the yearly view (or a year under the monthly one) matches no row.
  const detail = detailParam && DETAIL_PATTERN.test(detailParam) && detailParam.length === (view === 'month' ? 7 : 4) ? detailParam : null
  const detailCategoryParam = first(params.detailCategory)

  const language = await getLanguage()
  const currencyPreferences = await getCurrencyPreferences()
  const money = createMoneyFormatter(currencyPreferences)
  const usd = currencyPreferences.displayCurrency === 'USD'
  const copy = getPageCopy('cashInflow', language)
  const cashFlow = getPageCopy('cashFlow', language)
  const data = getCashInflow(view, currencyPreferences.displayCurrency, undefined, filter, scope)
  const categories = cashInflowCategories(filter)
  // Under All the unclassified column stays visible, muted, as a to-do.
  // Under All, reimbursement and unclassified get a column only when a row shows some:
  // a column of dashes says nothing.
  const extraColumns = (['reimbursement', 'unclassified'] as const).filter((c) => filter === 'All' && data.periods.some((p) => p[c] !== 0))
  const tableCategories: CashInflowCategory[] = [...categories, ...extraColumns]
  const showTotal = categories.length > 1
  // A drill-down into a category the table does not show belongs to another filter.
  const detailCategory = tableCategories.includes(detailCategoryParam as CashInflowCategory) ? (detailCategoryParam as CashInflowCategory) : null
  // Periods arrive limited to the range already.
  const chartPeriods = data.periods
  const splitByCountry = cashInflowSplitsByCountry(filter, country)
  const chartSegments = cashInflowChartSegments(categories, chartPeriods, splitByCountry)
  const segmentLook = ({ category, country: of }: CashInflowSegment) =>
    splitByCountry && (category === 'dividend' || category === 'interest')
      ? { label: copy.split[category][of ?? 'none'], color: CASH_INFLOW_SPLIT_COLOR[category][of ?? 'none'] }
      : { label: copy.categories[category], color: CASH_INFLOW_CATEGORY_COLOR[category] }

  // The drill-down for a whole period lists what the row's Total counts, so its
  // subtotal matches it; unclassified rows open from their own cell.
  const detailCategories = detailCategory ? [detailCategory] : categories
  const detailRows = detail ? getCashInflowRows(detail, currencyPreferences.displayCurrency, detailCategories, scope) : []
  // Largest first: the panel is opened to see what made the period large.
  const detailSort = knownSort(parseSort(params.sort), DETAIL_SORT_KEYS, { key: 'amount', direction: 'desc' })
  const hasBrokerRows = detailRows.some((r) => r.source === 'dividend')
  const unclassifiedGroups = filter === 'unclassified' ? getCashInflowUnclassified(currencyPreferences.displayCurrency, scope) : []
  const detailLabel = detailCategory ? copy.categories[detailCategory] : copy.filter.options[filter]

  // Only non-default values go in the URL, the way FilterBar's chips write them.
  const scopeParams: Record<string, string> = {
    view,
    ...(filter !== 'All' ? { category: filter } : {}),
    ...(source !== 'All' ? { source } : {}),
    ...(currency !== 'All' ? { currency } : {}),
    ...(country !== 'All' ? { country } : {}),
    ...(range !== '12m' ? { range } : {}),
  }
  const href = (next: { view?: string; category?: CashInflowFilter; detail?: string | null; detailCategory?: CashInflowCategory | null; country?: 'KR' | 'US' | null; anchor?: boolean }) => {
    const q = new URLSearchParams({ ...scopeParams, view: next.view ?? view })
    if (next.category) {
      if (next.category === 'All') q.delete('category')
      else q.set('category', next.category)
    }
    if (next.country) q.set('country', next.country)
    if (next.detail) q.set('detail', next.detail)
    if (next.detail && next.detailCategory) q.set('detailCategory', next.detailCategory)
    return `${BASE}?${q.toString()}${next.anchor ? '#cash-inflow-detail' : ''}`
  }
  // Changing a filter closes any open drill-down: its rows belonged to the old selection.
  const filterParams = scopeParams

  // What the lead figure counts, plus the one note the chosen filter needs.
  const filterNote =
    filter === 'All' || filter === 'reimbursement' ? copy.reimbursementNote
      : filter === 'investment' ? copy.investmentInfo
        : filter === 'unclassified' ? copy.unclassifiedFilterNote
          : filter === 'earned' ? copy.earnedInfo
            : filter === 'nonEarned' ? copy.nonEarnedInfo
              : null
  const heroInfo = (
    <>
      {copy.rangeInfo(copy.scope.range.options[range], filter === 'All' ? copy.headlineEyebrow : copy.filter.options[filter])}
      {filterNote ? ` ${filterNote}` : null} {copy.chartNote} {copy.chartHint} {copy.legendHint}
    </>
  )
  const headlineLabel = filter === 'All' ? copy.headlineEyebrow : copy.filter.options[filter]
  const rangeLabel = copy.scope.range.options[range]
  // The period still in progress, at the view's granularity.
  const currentPeriod = view === 'month' ? data.currentMonth : data.currentMonth.slice(0, 4)
  const driver = data.totals.changeDriver
  const changeHint =
    data.totals.change == null ? null : (
      <>
        {driver ? copy.changeDriver(copy.categories[driver.category], fmtSigned(driver.delta, (n) => money(n, data.currency))) : null}
        {driver && data.totals.changeThrough ? ' · ' : null}
        {data.totals.changeThrough ? copy.changeThrough(data.totals.changeThrough) : null}
      </>
    )

  // A monthly average, or the empty mark when the range holds no completed month.
  const averageText = (value: number | null) => (value == null ? copy.notAvailable : money(value, data.currency))

  // The lead card's parts: each one's monthly average first, then its total, share of the headline and change.
  const summaryKeys = cashInflowSummaryKeys(filter)
  // With one country chosen the split says nothing. Under the financial filter the headline is the total, so each country gets a field.
  const countryFields = filter === 'investment' && country === 'All' ? (['KR', 'US'] as const) : []
  const fieldCount = summaryKeys.length + countryFields.length
  const summaryColumns = fieldCount >= 4 ? 5 : fieldCount === 3 ? 4 : 3
  const showFinancialNote = filter === 'investment' || summaryKeys.includes('financial')
  const figureField = (key: string, label: string, { amount, change, monthlyAverage }: CashInflowFigure, extra?: ReactNode) => {
    const share = data.totals.rangeTotal > 0 ? copy.shareOfTotal(fmtPct((amount / data.totals.rangeTotal) * 100, { digits: 1 })) : null
    return (
      <MetricField
        key={key}
        label={label}
        value={monthlyAverage == null ? copy.notAvailable : copy.perMonth(money(monthlyAverage, data.currency))}
        hint={
          <>
            {copy.rangeSum(money(amount, data.currency))}
            {share == null ? null : ` · ${share}`}
            {change == null ? null : (
              <>
                {' · '}
                <span className={signClass(change)}>{fmtPct(fractionPct(change), { digits: 1, signed: true })}</span>
              </>
            )}
            {extra}
          </>
        }
      />
    )
  }
  const summaryField = (key: CashInflowSummaryKey) => {
    const figure = key === 'earned' || key === 'financial' ? data.totals.groups[key] : data.totals.byCategory[key]
    const label = key === 'earned' ? copy.filter.options.earned : key === 'financial' ? copy.filter.options.investment : copy.categories[key]
    const { KR, US } = data.totals.financialByCountry
    const split = key === 'financial' && country === 'All' ? <span className="block">{copy.byCountry(averageText(KR.monthlyAverage), averageText(US.monthlyAverage))}</span> : null
    return figureField(key, label, figure, split)
  }

  // A category's amount, then its change when there is a window to compare with.
  const compositionDetail = (c: CashInflowCategory) => {
    const { amount, change } = data.totals.byCategory[c]
    return (
      <>
        {money(amount, data.currency)}
        {change == null ? null : (
          <>
            {' · '}
            <span className={signClass(change)}>{fmtPct(fractionPct(change), { digits: 1, signed: true })}</span>
          </>
        )}
      </>
    )
  }

  // The range in two lines under the periods: its total per column, then the
  // monthly average of the counted ones. Both come from the range, not the rows,
  // so under the yearly view they match the lead card rather than whole years.
  const footerAmount = (amount: number, muted = false) =>
    amount ? <span className={muted ? 'text-ink-3' : 'text-ink'}>{money(amount, data.currency)}</span> : <span className="text-ink-3">{copy.notAvailable}</span>
  const tableFooter: Record<string, ReactNode>[] =
    filter === 'unclassified'
      ? [{ period: <span className="whitespace-nowrap font-medium text-ink">{rangeLabel}</span>, unclassified: footerAmount(data.totals.byCategory.unclassified.amount) }]
      : [
          {
            period: <span className="whitespace-nowrap font-medium text-ink">{rangeLabel}</span>,
            ...Object.fromEntries(tableCategories.map((c) => [c, footerAmount(data.totals.byCategory[c].amount, extraColumns.includes(c as (typeof extraColumns)[number]))])),
            ...(showTotal ? { total: <span className="font-medium text-ink">{money(data.totals.rangeTotal, data.currency)}</span> } : {}),
          },
          {
            period: <span className="whitespace-nowrap text-ink-3">{copy.monthlyAverage}</span>,
            ...Object.fromEntries(categories.map((c) => [c, <span key={c} className="text-ink-3">{averageText(data.totals.byCategory[c].monthlyAverage)}</span>])),
            ...(showTotal ? { total: <span className="text-ink-2">{averageText(data.totals.monthlyAverage)}</span> } : {}),
          },
        ]

  const reasonText = (r: CashInflowRow) => {
    if (r.reasonKind === 'rule') return copy.reasons.rule(r.reason ?? '')
    if (r.reasonKind === 'broker' && r.reason) return copy.reasons.broker(r.reason)
    if (r.reasonKind === 'default') return r.category === 'dividend' ? copy.reasons.defaultDividend : copy.reasons.defaultInterest
    return copy.reasons.none
  }

  const amountCell = (p: CashInflowPeriod, c: CashInflowCategory) => {
    const text = money(p[c], data.currency)
    const muted = c === 'unclassified' && filter === 'All'
    // Zero is an empty value, not a link: nothing to open.
    if (!p[c]) return <EmptyCell>{copy.notAvailable}</EmptyCell>
    const current = detail === p.period && detailCategory === c
    // The table cell is ink-2; a plain amount reads in full ink, as it did before TextLink.
    return (
      <span className="text-ink">
        <TextLink
          variant="quiet"
          href={current ? href({}) : href({ detail: p.period, detailCategory: c })}
          scroll={false}
          aria-label={copy.cellLink(text, p.period, copy.categories[c])}
          current={current}
          tone={muted ? 'ink-3' : undefined}
        >
          {text}
        </TextLink>
      </span>
    )
  }

  // What each credit is called, the same in the summary and the list.
  const securityNames = detail ? getSecurityNames() : new Map<string, string>()
  const paidBy = (r: CashInflowRow) => {
    if (r.ticker) return cashInflowSecurityName(r, securityNames)
    if (isSecurityNotNamed(r)) return copy.securityNotNamed
    return r.category === 'interest' || !r.label ? maskAccountLabel(r.account) : r.label
  }
  const nativeText = (value: number, currency: string) => `${fmtNumber(value, currency === 'KRW' ? 0 : 2)} ${currency}`
  const detailColumns: DataTableColumn<CashInflowRow>[] = [
    { key: 'date', label: copy.columns.date, nowrap: true, sortable: true, sortFirst: 'asc' },
    {
      key: 'security',
      label: copy.drill.security,
      sortable: true,
      sortFirst: 'asc',
      sortValue: paidBy,
      // The name opens what the source printed, so the list stays one line per fact.
      render: (r) => {
        const name = paidBy(r)
        const account = maskAccountLabel(r.account)
        const under = [r.ticker && r.ticker !== name ? r.ticker : null, detailCategory ? null : copy.categories[r.category], name === account ? null : account]
        return (
          <div className="min-w-0">
            <Disclosure tone="ink" summary={name}>
              <div className="my-1 flex max-w-[28rem] flex-col gap-0.5 text-micro text-ink-3">
                {r.label && r.label !== name ? <span className="break-words">{r.label}</span> : null}
                {r.gross == null ? null : <span>{copy.drill.gross(nativeText(r.gross, r.currency))}</span>}
                <span>{reasonText(r)}</span>
              </div>
            </Disclosure>
            <div className="text-micro text-ink-3">{under.filter(Boolean).join(' · ')}</div>
          </div>
        )
      },
    },
    {
      key: 'amount',
      label: copy.columns.amount,
      align: 'right',
      nowrap: true,
      sortable: true,
      render: (r) => (
        <>
          <span className="text-ink">{money(r.amount, data.currency)}</span>
          {r.currency === data.currency ? null : <span className="block text-micro text-ink-3">{nativeText(r.native, r.currency)}</span>}
        </>
      ),
    },
    ...(hasBrokerRows
      ? [{
          key: 'withheld',
          label: copy.dividendColumns.withheld,
          align: 'right' as const,
          nowrap: true,
          priority: 'secondary' as const,
          sortable: true,
          render: (r: CashInflowRow) => (r.withheld ? nativeText(r.withheld, r.currency) : <span className="text-ink-3">{copy.notAvailable}</span>),
        }]
      : []),
  ]

  const detailPanel = () => {
    const subtotal = detailRows.reduce((s, r) => s + r.amount, 0)
    const groups = groupCashInflowRows(detailRows, securityNames)
    const split = cashInflowCountrySplit(detailRows)
    const groupItem = (g: CashInflowGroup) => ({
      key: g.key,
      label: g.kind === 'unnamed' ? copy.securityNotNamed : g.kind === 'account' ? maskAccountLabel(g.name) : g.ticker ? `${g.name} · ${g.ticker}` : g.name,
      value: g.amount,
      valueText: (
        <>
          <span className="text-ink">{money(g.amount, data.currency)}</span>
          <span className="ml-2 text-ink-3">{copy.drill.countShare(fmtNumber(g.count), g.share == null ? null : fmtPct(g.share * 100, { digits: 1 }))}</span>
        </>
      ),
    })
    const sortValue = columnSortValue(detailColumns)
    // The period table scrolls sideways on a phone; pinning the panel to the
    // visible width keeps its title, close link and own table on screen.
    return (
      <div id="cash-inflow-detail" key={`${detail}:${detailCategory ?? ''}`} className="sticky left-0 flex max-w-[calc(100vw-4rem)] scroll-mt-24 flex-col gap-4 md:max-w-none">
        <ScrollOnHash id="cash-inflow-detail" />
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <p className="text-body font-medium text-ink">{copy.detailTitle(detail!, detailLabel, fmtNumber(detailRows.length), money(subtotal, data.currency))}</p>
            {split.KR && split.US ? <Note>{copy.drill.countries(money(split.KR, data.currency), money(split.US, data.currency))}</Note> : null}
          </div>
          <TextLink href={href({})} scroll={false} size="label">
            {copy.close}
          </TextLink>
        </div>
        {groups.length > 1 ? (
          <section className="max-w-[48rem]">
            <SectionHeading level={3} size="minor" tone="ink-3" spacing="mb-2">{detailRows.every((r) => r.category === 'dividend') ? copy.drill.summaryDividend : copy.drill.summary}</SectionHeading>
            <RankedBarList items={groups.slice(0, SUMMARY_GROUPS).map(groupItem)} max={groups[0].amount} />
            {groups.length > SUMMARY_GROUPS ? (
              <Disclosure variant="link" spacing="mt-2" size="label" summary={copy.drill.more(fmtNumber(groups.length - SUMMARY_GROUPS))}>
                <div className="mt-2">
                  <RankedBarList items={groups.slice(SUMMARY_GROUPS).map(groupItem)} max={groups[0].amount} />
                </div>
              </Disclosure>
            ) : null}
          </section>
        ) : null}
        <section>
          <SectionHeading level={3} size="minor" tone="ink-3" spacing="mb-1">{copy.drill.list}</SectionHeading>
          <DataTable
            caption={copy.drill.list}
            rows={sortRows(detailRows, detailSort, sortValue)}
            minWidth="0"
            getRowKey={(r) => `${r.date}:${detailRows.indexOf(r)}`}
            sort={detailSort}
            sortHref={(next) => `${href({ detail, detailCategory })}&sort=${formatSort(next)}#cash-inflow-detail`}
            columns={detailColumns}
          />
        </section>
      </div>
    )
  }

  return (
    <>
      <PageHeader
        route="/cash-flow/inflow" language={language}
        title={cashFlow.title}
        emphasis={cashFlow.emphasis}
        subtitle={copy.subtitle}
        status={cashInflowHeaderStatus(copy, data.unclassifiedCount, data.undatedCount, href({ category: 'unclassified' }))}
      />
      <PageTabs page="/cash-flow" current="/cash-flow/inflow" language={language} />

      {!data.hasBankData ? (
        <Panel bordered={false} text="label-note">{copy.noBankData}</Panel>
      ) : null}

      {/* One lead card answers the page's question: the total, how it moved, and
          the trend, with the filters that shape all three above the chart. */}
      <Card id="cash-inflow-lead" title={copy.heroTitle} info={heroInfo} accent>
        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <Label variant="eyebrow">{`${headlineLabel} · ${rangeLabel}`}</Label>
              <div className="mt-2 text-hero-sm font-medium leading-none tracking-normal text-ink sm:text-hero">{money(data.totals.rangeTotal, data.currency)}</div>
            </div>
            {/* Unclassified money is a to-do, not income: no comparison, only how much is left to sort. */}
            {filter === 'unclassified' ? null : (
              <div className="min-w-0 sm:max-w-[50%] sm:text-right">
                <MetricField
                  label={copy.kpi.change}
                  labelClassName="sm:justify-end"
                  info={copy.changeInfo}
                  infoAlign="right"
                  value={fmtPct(fractionPct(data.totals.change), { signed: true, nullText: copy.notAvailable })}
                  tone={data.totals.change == null ? undefined : signTone(data.totals.change)}
                  hint={changeHint}
                />
              </div>
            )}
          </div>
          {filter === 'unclassified' ? (
            <KpiBand>
              <MetricField label={copy.triage.count} value={fmtNumber(data.unclassifiedCount)} />
              <MetricField label={copy.triage.groups} value={fmtNumber(unclassifiedGroups.length)} />
            </KpiBand>
          ) : (
            <KpiBand columns={summaryColumns}>
              <MetricField label={copy.monthlyAverage} value={averageText(data.totals.monthlyAverage)} hint={copy.averageBasis(data.totals.averageMonths)} />
              {summaryKeys.map(summaryField)}
              {countryFields.map((c) => figureField(c, copy.scope.country.options[c], data.totals.financialByCountry[c]))}
            </KpiBand>
          )}
          {/* A data caveat: the figure would otherwise read as the taxable one. */}
          {showFinancialNote ? <Note>{copy.financialNote}</Note> : null}
          <div className="border-t border-line-subtle pt-4">
            <FilterBar
              basePath={BASE}
              params={filterParams}
              groups={[
                { key: 'range', label: copy.scope.range.label, options: CASH_INFLOW_RANGES.map((value) => ({ value, label: copy.scope.range.options[value] })), selected: range, defaultValue: '12m' },
                { key: 'view', label: copy.viewLabel, options: [{ value: 'month', label: copy.monthly }, { value: 'year', label: copy.yearly }], selected: view, defaultValue: 'month', countsAsFilter: false },
                { key: 'category', label: copy.filter.label, options: CASH_INFLOW_FILTERS.map((value) => ({ value, label: copy.filter.options[value] })), selected: filter },
                { key: 'country', label: copy.scope.country.label, options: CASH_INFLOW_COUNTRIES.map((value) => ({ value, label: copy.scope.country.options[value] })), selected: country },
                { key: 'source', label: copy.scope.source.label, options: CASH_INFLOW_SOURCES.map((value) => ({ value, label: copy.scope.source.options[value] })), selected: source },
                { key: 'currency', label: copy.scope.currency.label, options: CASH_INFLOW_CURRENCIES.map((value) => ({ value, label: copy.scope.currency.options[value] })), selected: currency },
              ]}
            />
          </div>
          <div>
            <StackedBarChart
              data={chartPeriods.map((p) => ({
                period: view === 'month' ? p.period.slice(2) : p.period,
                ...Object.fromEntries(chartSegments.map((segment) => [segment.key, segment.value(p)])),
                partial: p.period === currentPeriod,
                // A segment click filters to its category, and its country when split, and opens its credits.
                links: Object.fromEntries(chartSegments.map((segment) => [segment.key, href({ category: segment.category, country: segment.country, detail: p.period, detailCategory: segment.category, anchor: true })])),
              }))}
              linkKey="links"
              partial={{ key: 'partial', label: copy.partialLabel }}
              toggleable
              xKey="period"
              series={chartSegments.map((segment) => ({ key: segment.key, ...segmentLook(segment) }))}
              height={320}
              yAxisLabel={usd ? copy.axisUsd : copy.axisKrw}
              allowDecimals={usd}
              unit={{ kind: 'money', currency: currencyPreferences.displayCurrency }}
              language={language}
              emptyMessage={copy.noTrend}
            />
            {/* A data caveat, not an explanation: the lighter bar would otherwise read as a fall. */}
            {chartPeriods.some((p) => p.period === currentPeriod) ? <Note spacing="above-2">{copy.partialNote(currentPeriod)}</Note> : null}
          </div>
        </div>
      </Card>

      {/* Where the money came from: one line per counted category, so the split
          reads at a glance; only when the filter shows more than one category. */}
      {categories.length > 1 && data.totals.rangeTotal > 0 ? (
        <CardRow columns={1}>
          <Card id="cash-inflow-composition" title={copy.compositionTitle} info={copy.compositionInfo}>
            <div className="max-w-2xl">
              <ShareSummary
                title={copy.compositionShare(headlineLabel)}
                items={categories.map((c) => ({
                  key: c,
                  label: copy.categories[c],
                  color: CASH_INFLOW_CATEGORY_COLOR[c],
                  pct: (data.totals.byCategory[c].amount / data.totals.rangeTotal) * 100,
                  detail: compositionDetail(c),
                }))}
              >
                {filter === 'All' ? (
                  <ul className="mt-3 flex flex-col gap-1.5 border-t border-line-subtle pt-3 text-caption">
                    {[
                      { key: 'earned', label: copy.earnedSubtotal, amount: data.totals.groups.earned.amount },
                      { key: 'investment', label: copy.investmentSubtotal, amount: data.totals.investment },
                    ].map((line) => (
                      <li key={line.key} className="flex items-baseline justify-between gap-3">
                        <span className="min-w-0 text-ink-3">{line.label}</span>
                        <span className="shrink-0 tabular-nums text-ink">
                          {fmtPct((line.amount / data.totals.rangeTotal) * 100, { digits: 1 })}
                          <span className="ml-2 text-ink-3">{money(line.amount, data.currency)}</span>
                        </span>
                      </li>
                    ))}
                    {data.totals.byCategory.reimbursement.amount > 0 ? (
                      <li className="flex items-baseline justify-between gap-3">
                        <span className="flex min-w-0 items-center gap-1.5 text-ink-3">
                          <Swatch color={CASH_INFLOW_CATEGORY_COLOR.reimbursement} />
                          <span className="truncate">{copy.categories.reimbursement}</span>
                        </span>
                        <span className="shrink-0 tabular-nums text-ink-3">
                          {copy.notInTotal}
                          <span className="ml-2">{money(data.totals.byCategory.reimbursement.amount, data.currency)}</span>
                        </span>
                      </li>
                    ) : null}
                  </ul>
                ) : null}
              </ShareSummary>
            </div>
          </Card>
        </CardRow>
      ) : null}

      <CardRow columns={1}>
        <Card title={copy.tableCard}>
          <DataTable
            caption={copy.tableCard}
            rows={[...data.periods].reverse()}
            // One or two amount columns need no 48rem floor; they would only scroll sideways.
            minWidth={tableCategories.length <= 2 ? '28rem' : undefined}
            getRowKey={(r) => r.period}
            expandedRowKey={detail}
            renderExpanded={detailPanel}
            footerRows={tableFooter}
            pinFirstColumn
            columns={[
              {
                key: 'period',
                label: copy.columns.period,
                render: (r: CashInflowPeriod) => (
                  <TextLink
                    variant="cell"
                    mono
                    size="caption"
                    href={detail === r.period && !detailCategory ? href({}) : href({ detail: r.period })}
                    scroll={false}
                  >
                    {r.period}
                  </TextLink>
                ),
              },
              ...tableCategories.map((c) => ({
                key: c,
                label: copy.categories[c],
                align: 'right' as const,
                render: (r: CashInflowPeriod) => amountCell(r, c),
              })),
              ...(showTotal ? [{ key: 'total', label: copy.columns.total, align: 'right' as const, render: (r: CashInflowPeriod) => (r.total ? <span className="font-medium text-ink">{money(r.total, data.currency)}</span> : <EmptyCell>{copy.notAvailable}</EmptyCell>) }] : []),
              // Yearly only: this year's total against the year before's, under the same filter and scope.
              ...(view === 'year' && filter !== 'unclassified'
                ? [{
                    key: 'yoy',
                    label: copy.yoyColumn,
                    align: 'right' as const,
                    render: (r: CashInflowPeriod) => {
                      const change = r.previousTotal != null && r.previousTotal > 0 ? (r.total - r.previousTotal) / r.previousTotal : null
                      return <span className={change == null ? 'text-ink-3' : signClass(change)}>{fmtPct(fractionPct(change), { signed: true, nullText: copy.notAvailable })}</span>
                    },
                  }]
                : []),
            ]}
          />
          {view === 'year' ? (
            <Note spacing="above-2">{copy.yearlyNote(data.periods.find((p) => p.previousThrough)?.previousThrough ?? null)}</Note>
          ) : null}
        </Card>
      </CardRow>

      {filter === 'unclassified' ? (
        <CardRow columns={1}>
          <Card title={copy.triage.title}>
            <div id="cash-inflow-unclassified" className="flex scroll-mt-24 flex-col gap-3">
              {/* The how-to-file note matters only when there is something to file. */}
              {unclassifiedGroups.length === 0 ? <EmptyState ok>{copy.triage.none}</EmptyState> : <Note>{copy.triage.note}</Note>}
              {unclassifiedGroups.length === 0 ? null : (
                unclassifiedGroups.map((g) => (
                  // Each group is its own bordered box: the kit's boxed variant draws that one edge.
                  // The row variant's rule inside a Panel edge drew a second line under the first.
                  <Disclosure
                    key={`${g.institution}|${g.account}|${g.description}`}
                    variant="boxed"
                    size="body"
                    weight="regular"
                    summary={
                      <span className="flex flex-wrap items-baseline justify-between gap-2">
                        <span className="font-medium text-ink">{g.description || maskAccountLabel(g.account)}</span>
                        <span className="text-caption text-ink-3">{maskAccountLabel(g.account)} · {copy.triage.group(fmtNumber(g.count), money(g.total, data.currency), g.first, g.last)}</span>
                      </span>
                    }
                  >
                    <div>
                      <ul className="flex flex-col gap-1 text-caption text-ink-2">
                        {g.rows.map((r, i) => (
                          <li key={i} className="flex justify-between gap-3 tabular-nums">
                            <span>{r.date}</span>
                            <span>{`${fmtNumber(r.native, r.currency === 'KRW' ? 0 : 2)} ${r.currency}`} · {money(r.amount, data.currency)}</span>
                          </li>
                        ))}
                      </ul>
                      <Disclosure spacing="mt-2" size="micro" tone="ink-2" weight="medium" summary={copy.triage.rule}>
                        <pre className="mt-1 overflow-x-auto rounded-sm bg-sunken px-2 py-1 text-micro text-ink-2">{ruleSnippet(g)}</pre>
                      </Disclosure>
                    </div>
                  </Disclosure>
                ))
              )}
            </div>
          </Card>
        </CardRow>
      ) : null}
    </>
  )
}
