import type { ReactNode } from 'react'
import { PageHeader } from '@/components/PageHeader'
import { Tabs } from '@/components/Tabs'
import { HOLDINGS_VIEWS, holdingsViewHref, resolveHoldingsView } from '@/lib/holdings-tabs'
import { MarketMixView } from './MarketMixView'
import { WeightsView } from './WeightsView'
import { TrendView } from './TrendView'
import { Label } from '@/components/metric'
import { SortSelect } from '@/components/SortSelect'
import { HoldingList } from '@/components/HoldingList'
import { LinkSegmentedControl } from '@/components/LinkChips'
import { DataTable, type DataTableColumn } from '@/components/DataTable'
import { FilterBar } from '@/components/FilterBar'
import { Badge, Button, Card, Signed, TextLink, marketTone } from '@/components/ui'
import { getHoldings, getPositionTrendRows, getValuationBasis } from '@/lib/adapters/portfolio-db'
import { periodChangeView } from './period-change-view'
import { ValuationBasisStrip } from '@/components/ValuationBasisStrip'
import { groupBySecurity, holdingWeight, trendChangePct, trendDates, trendSeries, weightTotal, type GroupAccount } from '@/lib/holdings-view'
import { marketColor } from '@/lib/palette'
import { DivergingBar, InlineBar } from '@/components/bars'
import { Sparkline } from '@/components/Sparkline'
import { createMoneyFormatter, formatMoneyIn, needsDisplayLine } from '@/lib/currency'
import { getCurrencyPreferences } from '@/lib/currency-server'
import { fmtNumber, fmtPct, fmtQuantity } from '@/lib/format'
import { getLanguage } from '@/lib/i18n-server'
import { holdingsTotals } from '@/lib/holdings-totals'
import { positionHref } from '@/lib/position-url'
import { getPageCopy, getUiCopy } from '@/lib/ui-copy'
import { applyFilters, applySearch, filterOptions, readFilters, withParam, type FilterGroup } from '@/lib/table-filter'
import { columnSortValue, formatSort, knownSort, parseSort, sortRows, sortableKeys, type TableSort } from '@/lib/table-sort'
import { COST_BASIS_STATUS_TONE } from '@/lib/tone'
import { routeMetadata } from '@/lib/page-names'
import { AccountCell, AccountGroupCell } from '@/components/PositionCell'
import { accountSortValue } from '@/lib/account-label'

export const dynamic = 'force-dynamic'
export const generateMetadata = routeMetadata('/holdings')

const BASE = '/holdings'

// `status` keeps the parameter name /cost-basis used, so its old links land on
// the same filter here.
const GROUPS: FilterGroup<any>[] = [
  { key: 'market', label: 'Market' },
  { key: 'brokerage', label: 'Broker' },
  { key: 'account', label: 'Account' },
  { key: 'status', label: 'Status', valueFor: (row) => row.cost_status },
]

// Statuses under which a row's own cost or value is missing.
const ROW_FIGURES_INCOMPLETE = new Set(['missing_cost', 'unpriced'])

/** A table row: one holding, or with ?group=security one security across the accounts listed in `accounts`. */
type TableRow = Omit<ReturnType<typeof getHoldings>[number], 'id'> & { id: number | string; accounts?: GroupAccount[] }

const DEFAULT_SORT: TableSort = { key: 'base_market_value', direction: 'desc' }

/** Rows the list shows before the reader asks for all of them. */
const FIRST_ROWS = 20

export default async function HoldingsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const params = await searchParams
  const language = await getLanguage()
  const copy = getPageCopy('holdings', language)
  const labels = getUiCopy(language).common
  const currencyPreferences = await getCurrencyPreferences()
  const money = createMoneyFormatter(currencyPreferences)
  const rows = getHoldings(1000, true)
  const view = resolveHoldingsView(params.view)
  const header = (
    <>
      <PageHeader
        route="/holdings" language={language}
        title={copy.title}
        emphasis={copy.emphasis}
        // It offers a search, which only the holdings tab has.
        subtitle={view === 'holdings' ? copy.subtitle(fmtNumber(rows.length)) : undefined}
      />
      <Tabs
        label={copy.title}
        current={view}
        items={HOLDINGS_VIEWS.map((v) => ({ key: v, href: holdingsViewHref(params, v), label: copy.views[v], description: copy.viewDescriptions[v] }))}
      />
    </>
  )
  // The trend tabs load their own data; everything below is the holdings tab's.
  if (view === 'mix') {
    return (
      <>
        {header}
        <MarketMixView params={params} rows={rows} language={language} />
      </>
    )
  }
  if (view === 'weights') {
    return (
      <>
        {header}
        <WeightsView params={params} rows={rows} language={language} />
      </>
    )
  }

  if (view === 'trend') {
    return (
      <>
        {header}
        <TrendView params={params} rows={rows} language={language} />
      </>
    )
  }

  const marketsHeld = new Set(rows.map((r) => r.market))
  // What the value and gain columns are valued as of: the price file of each market the list holds, and the rate.
  const valuationBasis = getValuationBasis({ withGold: false }).filter((item) => item.key === 'FX' || marketsHeld.has(item.key))

  const selected = readFilters(params, GROUPS)
  const options = filterOptions(rows, GROUPS, selected)
  const query = typeof params.q === 'string' ? params.q : ''
  // Filtered before the columns are built: the weight column divides by the
  // displayed total, which the sort does not change.
  const matched = applySearch(applyFilters(rows, GROUPS, selected), query, (r) => [r.ticker, r.name, r.account, r.brokerage])
  // ?group=security folds the accounts that hold one security into one row,
  // after the filters, so an account filter still narrows what is summed.
  const perSecurity = (Array.isArray(params.group) ? params.group[0] : params.group) === 'security'
  const shownRows: TableRow[] = perSecurity ? groupBySecurity(matched) : matched
  const displayedValue = weightTotal(shownRows)
  // Bars are drawn against the largest weight, so the list reads as a ranking.
  const maxWeight = Math.max(0, ...shownRows.map((r) => holdingWeight(r.base_market_value, displayedValue) ?? 0))

  // Month-end values per security, for the trend column. Absent (no
  // position_snapshots table) or flat-empty, the column is left out.
  const trendRows = getPositionTrendRows()
  const trendAxis = trendRows ? trendDates([...new Set(trendRows.map((row) => row.date))]) : []
  const trends = trendRows && trendAxis.length >= 2 ? trendSeries(trendRows, trendAxis, rows) : null

  // The native figure in its own currency, never converted; under it, the KRW
  // base figure in the display currency, left out when it would repeat the
  // first line's currency.
  type Format = (value: number) => string
  const twoCurrencies = (native: number | null, base: number | null, currency: string, render: (value: number | null, format: Format) => ReactNode) => (
    <>
      <span className="block">{render(native, (n) => formatMoneyIn(n, currency))}</span>
      {needsDisplayLine(currency, currencyPreferences) && <span className="mt-0.5 block text-label text-ink-3">{render(base, (n) => money(n, 'KRW'))}</span>}
    </>
  )
  const amount = (value: number | null, format: Format) => (value == null ? labels.noValue : format(value))
  const signedAmount = (value: number | null, format: Format) => <Signed value={value} format={format} />

  const columns: DataTableColumn<TableRow>[] = [
    {
      key: 'ticker',
      label: copy.instrument,
      sortable: true,
      sortFirst: 'asc',
      sortValue: (r) => r.name ?? r.ticker,
      // The market badge sits with the ticker it qualifies, which saves the
      // column it used to fill; the market filter above still selects by it.
      render: (r) => (
        <TextLink variant="quiet" layout="block" href={positionHref(r.market, r.ticker)} className="min-w-[10.5rem]">
          <span className="flex items-center gap-1.5">
            <Badge tone={marketTone(r.market)}>{r.market}</Badge>
            <span className="font-mono text-caption text-info">{r.ticker}</span>
          </span>
          <span className="mt-1 block max-w-[10.5rem] truncate text-caption font-medium text-ink xl:max-w-[13rem]">{r.name}</span>
          {/* Below 1800px the status column is hidden, so a row whose own figures
              are incomplete says so here. The figures of an estimated row are
              whole (only its tax-lot coverage is not), so it stays quiet. */}
          {ROW_FIGURES_INCOMPLETE.has(r.cost_status) && (
            <span className="mt-1 block min-[1800px]:hidden">
              <Badge tone={COST_BASIS_STATUS_TONE[r.cost_status] ?? 'neutral'}>{copy.costStatus[r.cost_status] ?? r.cost_status}</Badge>
            </span>
          )}
        </TextLink>
      ),
    },
    { key: 'account', label: copy.account, sortable: true, sortFirst: 'asc', sortValue: accountSortValue, priority: 'secondary',
      // Narrower until 2xl, so a long account name truncates instead of widening the table.
      render: (r) => <div className="max-w-[9rem] xl:max-w-[11rem] 2xl:max-w-none">{
        r.accounts && r.accounts.length > 1 ? (
          <AccountGroupCell
            accounts={r.accounts}
            countLabel={copy.accountCount(fmtNumber(r.accounts.length))}
            shareText={(share) => (share == null ? labels.noValue : fmtPct(share, { digits: 0 }))}
          />
        ) : (
          <AccountCell brokerage={r.brokerage} account={r.account} />
        )
      }</div>,
    },
    {
      key: 'weight',
      label: copy.weight,
      description: copy.weightDescription,
      align: 'right',
      sortable: true,
      sortValue: (r) => r.base_market_value,
      nowrap: true,
      render: (r) => {
        const weight = holdingWeight(r.base_market_value, displayedValue)
        if (weight == null) return <span className="text-ink-3">{labels.noValue}</span>
        return (
          <div className="min-w-[4rem]">
            <span className="tabular-nums">{fmtPct(weight)}</span>
            <InlineBar pct={maxWeight > 0 ? (weight / maxWeight) * 100 : 0} color={marketColor(r.market)} />
          </div>
        )
      },
    },
    { key: 'quantity', label: copy.quantity, priority: 'wide', align: 'right', sortable: true, nowrap: true, render: (r) => fmtQuantity(r.quantity, 2) },
    {
      key: 'base_cost',
      label: copy.costBasis,
      description: copy.costDescription,
      align: 'right',
      sortable: true,
      sortValue: (r) => r.base_cost ?? r.total_cost_krw,
      priority: 'tertiary',
      nowrap: true,
      render: (r) => twoCurrencies(r.native_cost, r.base_cost ?? r.total_cost_krw, r.currency, amount),
    },
    {
      key: 'base_market_value',
      label: copy.marketValue,
      description: copy.marketValueDescription,
      align: 'right',
      sortable: true,
      nowrap: true,
      render: (r) => twoCurrencies(r.native_market_value, r.base_market_value, r.currency, amount),
    },
    {
      key: 'base_unrealized_gl',
      label: copy.sort.gain,
      description: copy.gainDescription,
      align: 'right',
      sortable: true,
      priority: 'secondary',
      nowrap: true,
      render: (r) => (
        <>
          {twoCurrencies(r.native_unrealized_gl, r.base_unrealized_gl, r.currency, signedAmount)}
          {/* The return has its own column only from 1800px. */}
          <span className="mt-0.5 block text-label min-[1800px]:hidden">
            <Signed value={r.native_unrealized_gl_pct} format={(m) => fmtPct(m)} />
          </span>
        </>
      ),
    },
    {
      key: 'native_unrealized_gl_pct',
      label: copy.sort.return,
      description: copy.returnDescription,
      align: 'right',
      sortable: true,
      priority: 'widest',
      nowrap: true,
      render: (r) => (
        <div className="min-w-[4rem]">
          <Signed value={r.native_unrealized_gl_pct} format={(m) => fmtPct(m)} />
          <DivergingBar value={r.native_unrealized_gl_pct} />
        </div>
      ),
    },
    {
      key: 'lot_count',
      label: copy.taxLots,
      description: copy.taxLotsDescription,
      align: 'right',
      sortable: true,
      priority: 'wide',
      nowrap: true,
      render: (r) => (
        <>
          <span className="block tabular-nums">{copy.taxLotSummary(fmtNumber(r.long_term_qty, 2), fmtNumber(r.short_term_qty, 2))}</span>
          {r.lot_count != null && <span className="mt-0.5 block text-label text-ink-3">{copy.lotCount(Number(r.lot_count), fmtNumber(r.lot_count))}</span>}
        </>
      ),
    },
    {
      key: 'cost_status',
      label: copy.costStatusColumn,
      // What each status means, said once here instead of in a per-row note
      // column: that column repeated the badge as a sentence, and as the
      // last column of the table, unwrapped, it collapsed to a few pixels and
      // stretched every row to hundreds of pixels tall.
      // Spans, not <p>/<dl>: the help panel is itself a span inside the header.
      description: (
        <>
          <span className="block">{copy.costStatusDescription}</span>
          {Object.keys(copy.costStatus).map((status) => (
            <span key={status} className="mt-1.5 block">
              <span className="block font-medium text-ink">{copy.costStatus[status]}</span>
              <span className="block">{copy.costNotes[status]}</span>
            </span>
          ))}
        </>
      ),
      priority: 'widest',
      sortable: true,
      sortFirst: 'asc',
      nowrap: true,
      render: (r) => <Badge tone={COST_BASIS_STATUS_TONE[r.cost_status] ?? 'neutral'}>{copy.costStatus[r.cost_status] ?? r.cost_status}</Badge>,
    },
  ]
  // Last, so its help opens inward: the status column before it is hidden
  // below 1800px. Pushed rather than spread into the array, so the column scan in
  // tests/table-priority.test.ts still reads the literal.
  if (trends) {
    columns.push({
      key: 'trend',
      label: copy.trend,
      description: copy.trendDescription,
      priority: 'tertiary',
      render: (r) => {
        const values = trends.get(`${r.market}:${r.ticker}`) ?? []
        const change = trendChangePct(values)
        return (
          <Sparkline
            values={values}
            color={marketColor(r.market)}
            label={copy.trendLabel(r.name ?? r.ticker, change == null ? null : fmtPct(change, { signed: true }))}
          />
        )
      },
    })
  }
  const sort = knownSort(parseSort(params.sort, DEFAULT_SORT), sortableKeys(columns), DEFAULT_SORT) ?? DEFAULT_SORT
  const filtered = sortRows(shownRows, sort, columnSortValue(columns))
  const totals = holdingsTotals(filtered)
  const incompleteTotals = filtered.length > 0 && Object.values(totals).includes(null)

  const gainPct = totals.unrealized != null && totals.cost != null && totals.cost > 0 ? (totals.unrealized / totals.cost) * 100 : null
  // The last month's profit and loss over every holding, as a way into the trend tab.
  const month = periodChangeView('1m', 'actual', rows)
  const monthChange = month.kind === 'actual' ? month.summary.marketEffect : null
  const showAll = params.all === '1'
  const listed = showAll ? filtered : filtered.slice(0, FIRST_ROWS)
  const total = perSecurity ? new Set(rows.map((r) => `${r.market}:${r.ticker}`)).size : rows.length
  const groupHref = (value: 'account' | 'security') => withParam(BASE, params, 'group', value === 'account' ? null : value)
  const sortHref = (next: TableSort) => withParam(BASE, params, 'sort', formatSort(next))
  const phoneSorts = [
    { key: 'base_market_value', direction: 'desc', label: copy.sort.value },
    { key: 'native_unrealized_gl_pct', direction: 'desc', label: copy.sort.return },
    { key: 'ticker', direction: 'asc', label: copy.sort.name },
  ] as const

  const groupLabels: Record<string, string> = {
    market: copy.market,
    brokerage: copy.broker,
    account: copy.account,
    status: copy.costStatusFilter,
  }

  return (
    <>
      {header}
      <section aria-label={copy.summaryLabel} className="mb-4 space-y-1">
        <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
          <div>
            <Label>{copy.marketValue}</Label>
            <p className="flex flex-wrap items-baseline gap-x-3">
              <span className="text-title font-semibold tabular-nums text-ink">{totals.marketValue == null ? labels.noValue : money(totals.marketValue, 'KRW')}</span>
              <span className="text-body font-semibold">
                <span className="sr-only">{copy.sort.gain} </span>
                {totals.unrealized != null && <Signed value={totals.unrealized} format={(m) => money(m, 'KRW')} />}
                {gainPct != null && <> · <Signed value={gainPct} format={(m) => fmtPct(m)} /></>}
              </span>
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-caption text-ink-2">
            <span>{copy.costBasis} <span className="tabular-nums">{totals.cost == null ? labels.noValue : money(totals.cost, 'KRW')}</span></span>
            <TextLink href={holdingsViewHref(params, 'trend')} className="inline-flex min-h-6 items-center gap-1">
              {monthChange != null && <>{copy.lastMonth} <Signed value={monthChange} format={(m) => money(m, 'KRW')} /> · </>}
              {copy.trendLink}
            </TextLink>
          </div>
        </div>
        {incompleteTotals && <p className="text-caption text-ink-2">{copy.incompleteTotals}</p>}
        {/* How old the prices and FX behind the value and gain are, under the figures they qualify. */}
        {/* On a phone the chips carry the name and status; the date is in each popover. */}
        <div className="md:hidden">
          <ValuationBasisStrip items={valuationBasis} language={language} compact />
        </div>
        <div className="hidden md:block">
          <ValuationBasisStrip items={valuationBasis} language={language} />
        </div>
      </section>
      <Card>
        <div className="space-y-3">
          <FilterBar
            collapsed
            basePath={BASE}
            params={params}
            search={{ key: 'q', label: labels.search, placeholder: copy.searchPlaceholder, value: query }}
            groups={GROUPS.map((group) => ({
              key: group.key,
              label: groupLabels[group.key] ?? group.label,
              // The status column stores a machine value; the chip shows the
              // wording, and the URL keeps the value.
              options: options[group.key].map((value: string) => ({
                value,
                label: group.key === 'status' ? (copy.costStatus[value] ?? value) : value,
              })),
              selected: selected[group.key],
            }))}
          />
          <div className="flex flex-wrap items-center justify-between gap-2 px-4">
            {/* Regroups the rows rather than narrowing them, so it is not one of the filters. */}
            <LinkSegmentedControl
              label={copy.rowsFilter}
              current={perSecurity ? 'security' : 'account'}
              items={[
                { key: 'account', href: groupHref('account'), label: copy.perAccount },
                { key: 'security', href: groupHref('security'), label: copy.perSecurity },
              ]}
            />
            <span className="hidden text-caption text-ink-3 md:inline">{copy.filtered} {fmtNumber(filtered.length)} / {fmtNumber(total)}</span>
            {/* The list below md has no column headers to sort by. */}
            <div className="md:hidden">
              <SortSelect
                label={copy.sortLabel}
                value={sort.key}
                options={phoneSorts.map((o) => ({ key: o.key, href: sortHref({ key: o.key, direction: o.direction }), label: o.label }))}
              />
            </div>
          </div>
          <HoldingList
            rows={listed}
            totalValue={displayedValue ?? 0}
            language={language}
            amount={(krw) => money(krw, 'KRW')}
            emptyMessage={rows.length ? copy.noMatchingHoldings : copy.noHoldings}
          />
          <div className="hidden md:block">
            <DataTable
              rows={listed}
              caption={copy.caption}
              emptyMessage={rows.length ? copy.noMatchingHoldings : copy.noHoldings}
              sort={sort}
              sortHref={sortHref}
              columns={columns}
              minWidth="0"
            />
          </div>
          {listed.length < filtered.length && (
            <div className="px-4 pb-3">
              <Button href={withParam(BASE, params, 'all', '1')} scroll={false} className="w-full">
                {copy.showAll(fmtNumber(filtered.length - listed.length))}
              </Button>
            </div>
          )}
        </div>
      </Card>
    </>
  )
}
