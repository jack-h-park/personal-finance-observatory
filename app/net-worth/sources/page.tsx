import { ChangeWaterfall, type WaterfallStep } from '@/components/ChangeWaterfall'
import { DataTable } from '@/components/DataTable'
import { Disclosure } from '@/components/Disclosure'
import { ChipGroup, LinkChips } from '@/components/LinkChips'
import { PageHeader } from '@/components/PageHeader'
import { PageTabs } from '@/components/PageTabs'
import { StackedBarChart } from '@/components/charts'
import { Columns } from '@/components/layout'
import { Callout, Card, EmptyState, MetricField, Note, SectionHeading, Signed, TextLink } from '@/components/ui'
import { getAssetSources } from '@/lib/adapters/asset-sources'
import { dbAvailable, portfolioToday } from '@/lib/adapters/portfolio-db'
import { convertMoney, createMoneyFormatter } from '@/lib/currency'
import { getCurrencyPreferences } from '@/lib/currency-server'
import {
  BRIDGE_PERIODS,
  BRIDGE_READINGS,
  EARNED_KEYS,
  earnedFirst,
  MOVE_KEYS,
  periodMonths,
  resolveBridgePeriod,
  resolveReading,
  SOURCE_KEYS,
  sourceShares,
  summarizeBridge,
  yearlyBridges,
  type BridgePeriod,
  type BridgeReading,
  type BridgeSummary,
} from '@/lib/domain/asset-sources'
import { FUNDING_READINGS, resolveFundingReading, returnOn, shortAccountLabel, type FundingReading, type TracedGroup } from '@/lib/domain/sale-trace'
import { compactAmount } from '@/lib/chart-format'
import { fmtDate, fmtMonth, fmtPct, fmtPctRange, fmtSigned } from '@/lib/format'
import { getLanguage } from '@/lib/i18n-server'
import { routeMetadata } from '@/lib/page-names'
import { ASSET_SOURCE_COLOR } from '@/lib/palette'
import { signTone } from '@/lib/tone'
import { getPageCopy } from '@/lib/ui-copy'

export const dynamic = 'force-dynamic'
export const generateMetadata = routeMetadata('/net-worth/sources')

const BASE = '/net-worth/sources'
/** Stocks listed under the sale money, the most of it first. */
const FUNDING_STOCK_LIMIT = 10
/** The sale money panel, where its reading links land. */
const FUNDING_ANCHOR = 'sale-money'
const pageHref = (period: BridgePeriod, reading: BridgeReading, funding: FundingReading, anchor?: string) => {
  const query = new URLSearchParams()
  if (period !== 'all') query.set('period', period)
  if (reading !== 'bridge') query.set('reading', reading)
  if (funding !== 'investFirst') query.set('funding', funding)
  const text = query.toString()
  return `${text ? `${BASE}?${text}` : BASE}${anchor ? `#${anchor}` : ''}`
}
type Figure = (typeof SOURCE_KEYS)[number] | (typeof MOVE_KEYS)[number] | 'expenses' | 'notExplained' | 'combined' | 'earnedKept' | 'earnedUnmatched'
const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value)

export default async function AssetSourcesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams
  const period = resolveBridgePeriod(first(params.period))
  const reading = resolveReading(first(params.reading))
  const fundingReading = resolveFundingReading(first(params.funding))
  const language = await getLanguage()
  const copy = getPageCopy('assetSources', language)
  const netWorthCopy = getPageCopy('netWorth', language)
  const preferences = await getCurrencyPreferences()
  // Every figure is won; the formatter shows it in the display currency.
  const money = createMoneyFormatter(preferences)
  const krw = (value: number) => money(value)
  // A short amount (1.45억, ₩1.45B) for the sale money panel; the exact figure is its title.
  const short = (value: number) => {
    const shown = convertMoney(value, 'KRW', preferences.displayCurrency, preferences.usdKrwRate)
    return compactAmount(shown.value, { kind: 'money', currency: shown.currency === 'USD' ? 'USD' : 'KRW' }, language)
  }
  const amount = (value: number) => <span title={krw(value)}>{short(value)}</span>
  const signedAmount = (value: number) => (
    <span title={fmtSigned(value, krw)}>
      <Signed value={value} format={short} />
    </span>
  )

  const header = (
    <>
      <PageHeader route="/net-worth/sources" language={language} title={netWorthCopy.title} emphasis={netWorthCopy.emphasis} subtitle={copy.subtitle} />
      <PageTabs page="/net-worth" current="/net-worth/sources" language={language} />
    </>
  )
  const empty = (text: string) => (
    <>
      {header}
      <Card spacing="below">
        <EmptyState>{text}</EmptyState>
      </Card>
    </>
  )

  if (!dbAvailable()) return empty(netWorthCopy.empty ?? copy.noMonths)
  const read = getAssetSources()
  if (read.state === 'noStart') return empty(read.reason === 'noIncome' ? copy.noIncome : copy.noOverlap)

  const months = periodMonths(read.months, period, portfolioToday())
  const summary = summarizeBridge(months)
  const chips = (
    <div className="flex flex-wrap gap-x-6 gap-y-3">
      <ChipGroup label={copy.periodLabel}>
        <LinkChips variant="ink" current={period} items={BRIDGE_PERIODS.map((key) => ({ key, href: pageHref(key, reading, fundingReading), label: copy.periods[key] }))} />
      </ChipGroup>
      <ChipGroup label={copy.readingLabel}>
        <LinkChips variant="ink" current={reading} items={BRIDGE_READINGS.map((key) => ({ key, href: pageHref(period, key, fundingReading), label: copy.readings[key] }))} />
      </ChipGroup>
    </div>
  )
  if (!summary)
    return (
      <>
        {header}
        <Card spacing="below">
          {chips}
          <EmptyState>{copy.noMonths}</EmptyState>
        </Card>
      </>
    )

  const monthLabel = (month: string) => fmtMonth(month, language, { year: true })
  const amountOf = (summary: BridgeSummary, figure: Figure) =>
    figure === 'expenses' ? -summary.expenses
    : figure === 'notExplained' ? summary.notExplained
    : figure === 'combined' ? summary.combined
    : figure === 'earnedKept' ? earnedFirst(summary).kept
    : figure === 'earnedUnmatched' ? earnedFirst(summary).earnedUnmatched
    : figure === 'propertyPrincipal' || figure === 'propertyPurchase' ? summary.moves[figure]
    : summary.sources[figure]
  // Expenses and the plain remainder exist only for months with spending data; the combined figure only for months without.
  const measuredMonths = months.length - summary.combinedMonths.length
  // Real estate shows once the ledger has an entry; a principal or purchase figure only when the period has one.
  const ledgerEntries = read.propertyLedger?.entries ?? 0
  // Money received shows once anything was received, by the bank or in the gift ledger.
  const beforeStart = read.receivedBeforeStart
  const anyReceived = read.months.some((m) => m.sources.received !== 0) || (beforeStart?.entries ?? 0) > 0
  const bridgeFigures: Figure[] = [
    ...SOURCE_KEYS.filter((key) => (key !== 'realEstate' || ledgerEntries > 0) && (key !== 'received' || anyReceived)),
    ...MOVE_KEYS.filter((key) => summary.moves[key] !== 0),
    ...(measuredMonths ? (['expenses', 'notExplained'] as const) : []),
    ...(summary.combinedMonths.length ? (['combined'] as const) : []),
  ]
  // Earned income first: earned income and expenses become what was kept of earned income, plus the
  // earned income of months without spending data, which has nothing to net against.
  const figures: Figure[] =
    reading === 'bridge' ? bridgeFigures
    : bridgeFigures.flatMap((key): Figure[] =>
        key === 'earned' ? [...(measuredMonths ? (['earnedKept'] as const) : []), ...(summary.combinedMonths.length ? (['earnedUnmatched'] as const) : [])]
        : key === 'expenses' ? []
        : [key]
      )
  const split = earnedFirst(summary)
  const steps: WaterfallStep[] = figures.map((key) => ({ key, value: amountOf(summary, key), color: ASSET_SOURCE_COLOR[key] }))
  const shares = sourceShares(summary.sources)
  const missingText = (key: Figure) => {
    const list = key in summary.missing ? summary.missing[key as keyof typeof summary.missing] : []
    return list.length ? copy.missing(list.length > 3 ? `${monthLabel(list[0])} … ${monthLabel(list.at(-1)!)} (${list.length})` : list.map(monthLabel).join(', ')) : null
  }

  // One stacked bar per year in the display currency; sources above zero, expenses and losses below.
  // Without a rate the conversion keeps won, and the axis says so.
  const chartCurrency = convertMoney(0, 'KRW', preferences.displayCurrency, preferences.usdKrwRate).currency as 'KRW' | 'USD'
  const toDisplay = (value: number) => convertMoney(value, 'KRW', preferences.displayCurrency, preferences.usdKrwRate).value
  const years = yearlyBridges(months).map(({ year, summary: y }) => ({
    year,
    partial: read.partialMonth?.startsWith(year) ?? false,
    ...Object.fromEntries(figures.map((key) => [key, toDisplay(amountOf(y, key))])),
  }))

  return (
    <>
      {header}
      <Card spacing="below" accent title={copy.bridgeTitle}>
        <div className="space-y-4">
          {chips}
          <Note relaxed>{copy.bridgeNote}</Note>
          {reading === 'earnedFirst' ? (
            <Callout tone="info" emphasis="soft" size="label">
              {copy.readingNote}{' '}
              {measuredMonths
                ? split.kept >= 0
                  ? copy.keptCovered(krw(split.earnedMeasured), krw(summary.expenses), krw(split.kept))
                  : copy.keptShort(krw(split.earnedMeasured), krw(summary.expenses), krw(-split.kept))
                : null}
            </Callout>
          ) : null}
          <Note relaxed>{`${copy.window(monthLabel(summary.from), monthLabel(summary.to))}${read.partialMonth === summary.to ? ` ${copy.partial}` : ''}`}</Note>
          <ChangeWaterfall
            start={summary.start}
            end={summary.end}
            steps={steps}
            labels={{ start: copy.start, end: copy.end, steps: copy.steps, summary: copy.summary }}
            money={krw}
          />
          {period === 'all' ? <Note relaxed>{copy.startUnknown(fmtDate(read.startDate, language))}</Note> : null}
          {summary.combinedMonths.length ? (
            <Note relaxed>
              {copy.combinedMonths(summary.combinedMonths.length, `${monthLabel(summary.combinedMonths[0])} – ${monthLabel(summary.combinedMonths.at(-1)!)}`)}
            </Note>
          ) : null}
          {period === 'all' && (read.unclassified.inflows || read.unclassified.outflows) ? (
            <Callout tone="warning" emphasis="soft" size="label">
              {copy.unclassified(krw(read.unclassified.inflows), krw(read.unclassified.outflows))}{' '}
              <TextLink href="/cash-flow/inflow">{copy.unclassifiedLink}</TextLink>
            </Callout>
          ) : null}
          {ledgerEntries === 0 ? <Note relaxed>{copy.noLedger}</Note> : null}
          {read.propertyLedger?.ignored.length ? <Note relaxed>{copy.ignoredProperties(read.propertyLedger.ignored.join(', '))}</Note> : null}
        </div>
      </Card>

      <Card spacing="below" title={copy.sharesTitle}>
        <Note relaxed spacing="below-3">{copy.sharesNote}</Note>
        {shares.positive.length ? (
          <ul className="space-y-2">
            {shares.positive.map((item) => (
              <li key={item.key} className="flex items-center gap-3">
                <span className="w-28 shrink-0 text-label text-ink-2">{copy.steps[item.key]}</span>
                <span className="relative h-3 flex-1 rounded-[2px] bg-line-subtle" aria-hidden="true">
                  <span className="absolute inset-y-0 left-0 rounded-[2px]" style={{ width: `${item.share * 100}%`, backgroundColor: ASSET_SOURCE_COLOR[item.key] }} />
                </span>
                <span className="w-32 shrink-0 text-right text-label tabular-nums text-ink">{`${fmtPct(item.share * 100, { digits: 0 })} · ${krw(item.value)}`}</span>
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState>{copy.sharesEmpty}</EmptyState>
        )}
        {shares.negative.length ? (
          <Note relaxed spacing="above-2">{copy.sharesNegative(shares.negative.map((item) => `${copy.steps[item.key]} ${krw(item.value)}`).join(', '))}</Note>
        ) : null}
      </Card>

      <Card spacing="below" title={copy.originTitle}>
        <Note relaxed spacing="below-3">{copy.originNote}</Note>
        <Columns columns="1-sm-3" gap={4}>
          <MetricField
            label={copy.originEarned}
            hint={copy.originEarnedHint}
            value={<Signed value={EARNED_KEYS.reduce((sum, key) => sum + summary.sources[key], 0)} format={krw} />}
          />
          <MetricField label={copy.originReceived} hint={copy.originReceivedHint} value={<Signed value={summary.sources.received} format={krw} />} />
          <MetricField label={copy.originOther} hint={copy.originOtherHint} value={<Signed value={summary.sources.other} format={krw} />} />
        </Columns>
        {period === 'all' && beforeStart && beforeStart.entries > 0 ? (
          <Note relaxed spacing="above-2">
            {copy.originBeforeStart(krw(summary.start), krw(beforeStart.amount), krw(beforeStart.amount + summary.sources.received))}
          </Note>
        ) : null}
        {!anyReceived ? <Note relaxed spacing="above-2">{copy.originNoneYet}</Note> : null}
      </Card>

      {read.saleFunding.map((sale) => {
        const investFirst = fundingReading === 'investFirst'
        const traced = investFirst ? sale.investFirst : sale.traced
        const other = investFirst ? sale.traced : sale.investFirst
        const otherReading = FUNDING_READINGS.find((key) => key !== fundingReading) ?? 'pooled'
        const pct = (fraction: number) => fmtPct(fraction * 100, { digits: 0 })
        const rate = (fraction: number | null) => (fraction == null ? copy.none : fmtPct(fraction * 100, { digits: 1, signed: true }))
        const [low, high] = [sale.cashUnspent.ofTotal, sale.allInvested.ofTotal].sort((a, b) => (a ?? 0) - (b ?? 0))
        const simple = low == null || high == null ? null : pct(low) === pct(high) ? pct(high) : fmtPctRange(low * 100, high * 100, 0)
        const returnRate = returnOn(traced.gainKrw, traced.pricedStockKrw)
        const valueKrw = traced.stockKrw + traced.gainKrw
        const outside = traced.cashKrw + traced.cryptoKrw + traced.restKrw
        const columns = (label: string) => [
          {
            key: 'label',
            label,
            render: (row: TracedGroup) => (
              <>
                <span className="text-ink">{shortAccountLabel(row.label)}</span>
                <span className="block whitespace-nowrap text-caption text-ink-3">{copy.fundingRowShare(pct(row.saleCostKrw / row.costKrw))}</span>
              </>
            ),
          },
          { key: 'saleCost', label: copy.fundingColumns.saleCost, align: 'right' as const, nowrap: true, render: (row: TracedGroup) => amount(row.saleCostKrw) },
          // On a phone the return moves under the gain, so the name column keeps room for long account names.
          {
            key: 'gain',
            label: copy.fundingColumns.gain,
            align: 'right' as const,
            nowrap: true,
            render: (row: TracedGroup) => (
              <>
                {signedAmount(row.saleGainKrw)}
                <span className="block text-caption text-ink-3 md:hidden">{rate(returnOn(row.saleGainKrw, row.salePricedCostKrw))}</span>
              </>
            ),
          },
          { key: 'return', label: copy.fundingColumns.return, align: 'right' as const, nowrap: true, priority: 'secondary' as const, render: (row: TracedGroup) => rate(returnOn(row.saleGainKrw, row.salePricedCostKrw)) },
        ]
        const stocks = traced.stocks.slice(0, FUNDING_STOCK_LIMIT)
        const more = traced.stocks.length - stocks.length
        return (
          <Card key={sale.id} id={FUNDING_ANCHOR} spacing="below" title={copy.fundingTitle}>
            <Note relaxed spacing="below-3">{copy.fundingNote(sale.label)}</Note>
            <div className="space-y-5">
              <Columns columns="1-sm-3" gap={4}>
                <MetricField size="metric" label={copy.fundingReceived} value={amount(sale.proceedsKrw)} hint={copy.fundingReceivedHint(fmtDate(sale.from, language))} />
                <MetricField
                  size="metric"
                  label={copy.fundingInvested}
                  value={amount(traced.stockKrw)}
                  hint={investFirst && traced.realizedKrw > 0 ? copy.fundingInvestedReinvested(short(traced.realizedKrw)) : copy.fundingInvestedHint}
                />
                <MetricField
                  size="metric"
                  tone={signTone(traced.gainKrw)}
                  label={copy.fundingValue}
                  value={amount(valueKrw)}
                  hint={copy.fundingValueHint(fmtSigned(traced.gainKrw, short), rate(returnRate))}
                />
              </Columns>
              <Columns columns="2-sm-4" gap={4}>
                <MetricField size="caption" label={copy.fundingUnrealized} value={signedAmount(traced.gainKrw)} />
                <MetricField size="caption" label={copy.fundingRealized} value={signedAmount(traced.realizedKrw)} />
                {investFirst ? (
                  <MetricField size="caption" label={copy.fundingWaiting} value={amount(traced.cashKrw)} />
                ) : (
                  <MetricField
                    size="caption"
                    label={copy.fundingOutside}
                    value={amount(outside)}
                    hint={copy.fundingOutsideHint(short(traced.cashKrw), short(traced.cryptoKrw), short(traced.restKrw))}
                  />
                )}
              </Columns>
              <div className="space-y-2 border-t border-line-subtle pt-4">
                <p className="text-body text-ink" id={`${FUNDING_ANCHOR}-question`}>{copy.fundingQuestion}</p>
                <div role="group" aria-labelledby={`${FUNDING_ANCHOR}-question`} className="flex flex-wrap items-center gap-1.5">
                  <LinkChips
                    variant="ink"
                    current={fundingReading}
                    items={FUNDING_READINGS.map((key) => ({ key, href: pageHref(period, reading, key, FUNDING_ANCHOR), label: copy.fundingReadings[key] }))}
                  />
                </div>
                <Note relaxed>
                  {copy.fundingOther(copy.fundingReadingNames[otherReading], short(other.stockKrw), rate(returnOn(other.gainKrw, other.pricedStockKrw)))}
                </Note>
              </div>
              {traced.accounts.length ? (
                <>
                  <div>
                    <SectionHeading level={3} size="minor" spacing="mb-2">{copy.fundingAccounts}</SectionHeading>
                    <DataTable caption={copy.fundingAccounts} rows={traced.accounts} getRowKey={(row) => row.key} columns={columns(copy.fundingColumns.account)} minWidth="20rem" size="caption" />
                  </div>
                  <div>
                    <SectionHeading level={3} size="minor" spacing="mb-2">{copy.fundingByStock}</SectionHeading>
                    <DataTable caption={copy.fundingByStock} rows={stocks} getRowKey={(row) => row.key} columns={columns(copy.fundingColumns.stock)} minWidth="20rem" size="caption" />
                    {more ? <Note relaxed spacing="above-2">{copy.fundingMore(stocks.length, traced.stocks.length)}</Note> : null}
                  </div>
                </>
              ) : (
                <EmptyState>{copy.fundingEmpty}</EmptyState>
              )}
              <Disclosure variant="link" size="caption" summary={copy.fundingMethodToggle}>
                <div className="mt-2 space-y-2">
                  <Note relaxed>{investFirst ? copy.fundingInvestFirstNote : copy.fundingPooledNote}</Note>
                  {traced.ofTotal != null ? (
                    <Note relaxed>{copy.fundingShareLine(fmtSigned(sale.totalGainKrw, krw), fmtSigned(traced.gainKrw, krw), pct(traced.ofTotal))}</Note>
                  ) : null}
                  {traced.ofTotal != null && traced.ofTotal > 1 ? <Note relaxed>{copy.fundingOverWhole(fmtSigned(sale.totalGainKrw - traced.gainKrw, krw))}</Note> : null}
                  {investFirst ? (
                    <Note relaxed>{copy.fundingInvestFirstMethod(fmtSigned(traced.realizedKrw, krw))}</Note>
                  ) : (
                    <Note relaxed>{simple ? `${copy.fundingMethod} ${copy.fundingCheck(simple)}` : copy.fundingMethod}</Note>
                  )}
                  {sale.unpriced ? <Note relaxed>{copy.fundingUnpriced(sale.unpriced)}</Note> : null}
                </div>
              </Disclosure>
            </div>
          </Card>
        )
      })}

      <Card spacing="below" title={copy.yearsTitle}>
        <Note relaxed spacing="below-3">{copy.yearsNote}</Note>
        <StackedBarChart
          data={years}
          xKey="year"
          series={figures.map((key) => ({ key, label: copy.steps[key], color: ASSET_SOURCE_COLOR[key] }))}
          partial={{ key: 'partial', label: copy.partial }}
          height={280}
          allowDecimals={chartCurrency === 'USD'}
          unit={{ kind: 'money', currency: chartCurrency }}
          language={language}
          emptyMessage={copy.noMonths}
          toggleable
        />
      </Card>

      <Card spacing="below" title={copy.tableTitle}>
        <DataTable
          caption={copy.tableTitle}
          rows={figures.map((key) => ({ key, amount: amountOf(summary, key) }))}
          getRowKey={(row) => row.key}
          columns={[
            { key: 'figure', label: copy.columns.figure, render: (row) => <span className="text-ink">{copy.steps[row.key]}</span> },
            { key: 'amount', label: copy.columns.amount, align: 'right', nowrap: true, render: (row) => <Signed value={row.amount} format={krw} /> },
            {
              key: 'measured',
              label: copy.columns.measured,
              render: (row) => (
                <>
                  {copy.measured[row.key]}
                  {missingText(row.key) ? <span className="mt-1 block text-caption text-ink-3">{missingText(row.key)}</span> : null}
                </>
              ),
            },
            { key: 'leaves', label: copy.columns.leaves, priority: 'secondary', render: (row) => copy.leaves[row.key] },
            { key: 'open', label: copy.open, priority: 'secondary', nowrap: true, render: (row) => <TextLink href={copy.links[row.key]}>{copy.open}</TextLink> },
          ]}
        />
      </Card>

      <Card spacing="below" title={copy.pensionsTitle}>
        <Note relaxed spacing="below-3">{copy.pensionsNote}</Note>
        <Columns columns="1-sm-3" gap={4}>
          <MetricField label={copy.pensionsStart} value={summary.pensions.start == null ? copy.none : krw(summary.pensions.start)} />
          <MetricField label={copy.pensionsEnd} value={summary.pensions.end == null ? copy.none : krw(summary.pensions.end)} />
          <MetricField
            label={copy.pensionsChange}
            value={<Signed value={summary.pensions.start == null || summary.pensions.end == null ? null : summary.pensions.end - summary.pensions.start} format={krw} nullText={copy.none} />}
          />
        </Columns>
      </Card>
    </>
  )
}
