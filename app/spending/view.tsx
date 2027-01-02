import { cookies, headers } from 'next/headers'
import { notFound } from 'next/navigation'
import { DataTable } from '@/components/DataTable'
import { PageHeader } from '@/components/PageHeader'
import { FilterBar } from '@/components/FilterBar'
import { PageTabs } from '@/components/PageTabs'
import { ALL } from '@/lib/table-filter'
import { spendingCategoryName, withCanonicalCategories } from '@/lib/spending-categories'
import { matchesSpendingCategory, resolveTransactionOptions, spendingAmountText, spendingCategoryText, visibleTransactions } from '@/lib/spending-transactions'
import { spendingFilterParams, spendingHref, spendingPath, type SpendingView } from '@/lib/spending-links'
import { SpendingAllocationForm, SpendingOrphanedEdits } from '@/components/SpendingAllocationForm'
import { SpendingAnalytics } from '@/components/SpendingAnalytics'
import { SpendingTransactionTitle } from '@/components/SpendingTransactionTitle'
import { Callout, Card, Disclosure, Label, MetricField, Note, TextLink } from '@/components/ui'
import { KpiBand } from '@/components/layout'
import { portfolioToday } from '@/lib/adapters/portfolio-db'
import { loadSpendingPilot, spendingOwnerStorePath } from '@/lib/adapters/spending-view'
import { readSpendingFxRates } from '@/lib/adapters/spending-fx'
import { assessSpendingCoverage } from '@/lib/domain/spending-coverage'
import { readSpendingReceived } from '@/lib/adapters/spending-automation'
import { analyzeSpending, compareSpendingPeriods, projectSpending, resolveSpendingPeriod, SPENDING_PERIODS, spendingIn, spendingMerchantKey, type SpendingHold } from '@/lib/domain/spending-view'
import { CurrencySwitcher } from '@/components/LanguageSwitcher'
import { getDisplayCurrency } from '@/lib/currency-server'
import { EMPTY_VALUE, fmtDate, fmtMonth, fmtPct, localeFor } from '@/lib/format'
import { fractionPct } from '@/lib/cash-inflow-format'
import { spendingLinkedIssues, type HeaderStatus } from '@/lib/header-status'
import { getLanguage } from '@/lib/i18n-server'
import { getPageCopy } from '@/lib/ui-copy'
import type { RouteHref } from '@/lib/page-names'
import { viewerFrom } from '@/lib/viewer-role'
import { decodeDraft, DRAFT_COOKIE } from '@/lib/spending/allocation-form'

const pageSize = 25
const currencies = ['USD', 'KRW'] as const

export type SpendingSearch = Record<string, string | string[] | undefined>

/**
 * The Spending page. Its three views share one header, one tab row and one
 * filter bar; each tab's page.tsx names the view it shows.
 */
export async function SpendingScreen({ searchParams, view }: {
  searchParams: Promise<SpendingSearch>
  view: SpendingView
}) {
  const pilot = loadSpendingPilot()
  if (pilot.status === 'disabled') notFound()
  const language = await getLanguage()
  const copy = getPageCopy('spending', language)
  const href: RouteHref = view === 'review' ? '/spending/review' : view === 'transactions' ? '/spending/transactions' : '/spending'
  const source = pilot.status === 'available' && pilot.publicationDate ? copy.published(pilot.publicationDate) : copy.pilot
  const header = (status?: HeaderStatus) => (
    <>
      <PageHeader
        status={status}
        route={href} language={language}
        title={copy.title}
        subtitle={<>{copy.subtitle}<span className="mt-1 block text-caption text-ink-3">{source}</span></>}
        autoRefresh={false}
      />
      <PageTabs page="/spending" current={view === 'review' ? '/spending/review' : view === 'transactions' ? '/spending/transactions' : '/spending'} language={language} />
    </>
  )
  if (pilot.status === 'unavailable') {
    return <>{header()}<Callout tone="danger" role="alert"><p>{copy.unavailable}</p><p>{copy.unavailableHint}</p></Callout></>
  }

  const { snapshot } = pilot
  // One category list: issuer and BankSalad labels read as the same keys everywhere on the page.
  const categorized = { ...snapshot, rows: withCanonicalCategories(snapshot.rows) }
  const accounts = pilot.accounts[language]
  const params = await searchParams
  const param = (key: string) => typeof params[key] === 'string' ? params[key] : undefined
  const { account, month, rows: ledgerRows, holds } =
    projectSpending(categorized, { account: param('account'), month: view === 'transactions' ? param('month') : undefined })
  const period = resolveSpendingPeriod(param('period'))
  const today = portfolioToday()
  // Rates are read on every tab: the header pill counts transactions without one.
  const rates = readSpendingFxRates()
  // Each transaction stays in the currency it was paid in; only totals follow the app's switch.
  const total = await getDisplayCurrency()
  const switcherCopy = getPageCopy('sidebar', language)
  const analytics = analyzeSpending(categorized.rows, { today, period, account, rates, to: total })
  const comparison = compareSpendingPeriods(categorized.rows, { today, period, account, rates, to: total })
  const currency = currencies.find(unit => unit === param('currency'))
  const category = param('category')
  const merchant = param('merchant')
  const transaction = param('transaction')
  const matches = ledgerRows.filter(row =>
    (month || row.activityDate >= analytics.firstDay && row.activityDate <= analytics.lastDay) &&
    (!currency || row.currency === currency) &&
    (!category || matchesSpendingCategory(row, category)) &&
    (!merchant || spendingMerchantKey(row.merchantLabel ?? row.description) === merchant && row.kind === 'purchase'))
  const selected = transaction ? matches.find(row => row.id === transaction) : undefined
  // Whose edits read as "you" in the category editor.
  const editor = selected && viewerFrom(await headers()) === 'owner' ? 'owner' : 'spouse'
  const draft = selected && param('error') ? decodeDraft((await cookies()).get(DRAFT_COOKIE)?.value, selected.id) : undefined
  const options = resolveTransactionOptions({ kinds: param('kinds'), sort: param('sort') })
  const listed = visibleTransactions(matches, options, row => spendingIn(row, rates, total).amount)
  const rows = selected ? [selected] : listed.rows
  const locale = localeFor(language)
  const count = new Intl.NumberFormat(locale).format
  const money = {
    USD: new Intl.NumberFormat(locale, { style: 'currency', currency: 'USD' }),
    KRW: new Intl.NumberFormat(locale, { style: 'currency', currency: 'KRW' }),
  }
  const amount = (minor: number, currency: keyof typeof money) => money[currency].format(minor / (currency === 'USD' ? 100 : 1))
  // A selected transaction paid in the other currency also shows what it counts as in the totals.
  const converted = selected && spendingIn(selected, rates, total)
  const selectedRate = converted?.quote
  const name = (id: string) => accounts.get(id)?.label ?? id
  const accountIds = [...new Set(snapshot.coverage.map(item => item.accountId))]
  const viewHref = (target: SpendingView, options: Record<string, string | undefined> = {}) => spendingHref(target, { period, account }, options)
  const filterParams = spendingFilterParams({ period, account, month, currency, category, merchant, ...options })
  // Months of the period with spending activity, newest first, plus a month the URL names outside it.
  const monthChoices = [...(month && !analytics.months.some(item => item.month === month) ? [month] : []),
    ...analytics.months.filter(item => item.USD !== null || item.KRW !== null).map(item => item.month)]
  const lastPage = Math.max(1, Math.ceil(rows.length / pageSize))
  const requestedPage = param('page')
  const page = requestedPage && /^\d{1,6}$/.test(requestedPage) ? Math.max(1, Math.min(Number(requestedPage), lastPage)) : 1
  const shown = rows.slice((page - 1) * pageSize, page * pageSize)
  const listOptions = { kinds: options.kinds === 'all' ? 'all' : undefined, sort: options.sort === 'largest' ? 'largest' : undefined }
  const pageHref = (next: number) => viewHref('transactions', { month, currency, category, merchant, ...listOptions, page: String(next) })
  // The hash brings the selected transaction into view: on a phone the header fills the screen.
  const transactionHref = (row: typeof ledgerRows[number]) => viewHref('transactions', {
    month: row.activityDate.slice(0, 7), transaction: row.id, ...listOptions,
  }) + '#spending-transactions'
  const categoryText = (row: typeof ledgerRows[number]) => spendingCategoryText(row, value => spendingCategoryName(value, copy.categoryNames), copy.notHousehold)
  const merchantTitle = merchant && (matches[0]?.merchantLabel ?? matches[0]?.description ?? merchant)
  const byAccount = new Map<string, SpendingHold[]>()
  const holdReasons = new Map<string, number>()
  for (const hold of holds) {
    holdReasons.set(hold.reason, (holdReasons.get(hold.reason) ?? 0) + 1)
    const group = byAccount.get(hold.accountId) ?? []
    group.push(hold)
    byAccount.set(hold.accountId, group)
  }

  // Accounts whose transactions stopped arriving: their recent months are incomplete, not low.
  const behind = assessSpendingCoverage(snapshot, { today, received: readSpendingReceived() }).behind.filter(row => !account || row.accountId === account)
  const linked = spendingLinkedIssues(copy, {
    holds: holds.length,
    reviewIncomplete: snapshot.reviewIncomplete,
    missingFx: analytics.combined.missingFx,
    reviewHref: viewHref('review') + '#spending-holds',
    behind: behind.length,
    coverageHref: '/accounts#spending-coverage',
  })

  return (
    <>
      {header(linked.status)}
      <div className="space-y-4">
        <p className="text-role-ui text-ink-2">{copy.viewDescriptions[view]}</p>
        {view === 'review' ? null : <div className="flex flex-wrap items-center gap-2">
          <span className="text-caption text-ink-2">{copy.totalCurrency}</span>
          <CurrencySwitcher displayCurrency={total} label={copy.totalCurrency} labels={switcherCopy.currencies} />
        </div>}
        <FilterBar basePath={spendingPath(view)} params={filterParams} groups={[
          { key: 'period', label: copy.filterPeriod, selected: String(period), defaultValue: '12',
            options: SPENDING_PERIODS.map(item => ({ value: String(item), label: copy.periods[item] })) },
          { key: 'account', label: copy.account, selected: account ?? ALL,
            options: [{ value: ALL, label: copy.allAccounts }, ...accountIds.map(id => ({ value: id, label: name(id) }))] },
          ...(view === 'transactions' ? [
            { key: 'month', label: copy.filterMonth, selected: month ?? ALL,
              options: [{ value: ALL, label: copy.periods[period] }, ...monthChoices.map(item => ({ value: item, label: fmtMonth(item, language, { year: true }) }))] },
            { key: 'kinds', label: copy.filterKinds, selected: options.kinds, defaultValue: 'spending',
              options: (['spending', 'all'] as const).map(value => ({ value, label: copy.kindsOptions[value] })) },
            { key: 'sort', label: copy.filterSort, selected: options.sort, defaultValue: 'recent', countsAsFilter: false as const,
              options: (['recent', 'largest'] as const).map(value => ({ value, label: copy.sortOptions[value] })) },
          ] : []),
        ]} />

        {view === 'summary' && behind.length ? (
          <div id="spending-behind">
            <Callout tone="warning" role="status">
              <p>{copy.behindLead(behind.length, count(behind.length))}</p>
              <ul className="mt-1 list-disc pl-5">
                {behind.map(row => <li key={row.accountId}>{copy.behindItem(name(row.accountId), fmtDate(row.through, language))}</li>)}
              </ul>
              <p className="mt-1"><TextLink href="/accounts#spending-coverage">{copy.viewCoverage}</TextLink></p>
            </Callout>
          </div>
        ) : null}

        {view === 'summary' ? <>
          {/* The lead answers the page's question: how much, against what, over which months. */}
          <Card id="spending-lead" title={copy.combinedNet} info={copy.exchangePolicy} accent>
            <div className="flex flex-col gap-4">
              <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
                <div>
                  <Label variant="eyebrow">{`${copy.convertedTo[total]} · ${copy.periods[period]}`}</Label>
                  <div className="mt-2 text-hero-sm font-medium leading-none tracking-normal text-ink sm:text-hero">
                    {analytics.combined.net === null ? EMPTY_VALUE : amount(analytics.combined.net, total)}
                  </div>
                  <Note size="caption" spacing="above-2">{copy.window(fmtDate(analytics.firstDay, language), fmtDate(analytics.lastDay, language))}</Note>
                </div>
                <div className="min-w-0 sm:max-w-[50%] sm:text-right">
                  <MetricField
                    label={copy.change}
                    labelClassName="sm:justify-end"
                    info={copy.changeInfo}
                    infoAlign="right"
                    value={fmtPct(fractionPct(comparison.change), { signed: true, nullText: copy.notAvailable })}
                    hint={comparison.change === null ? null : <>
                      {comparison.previous === null ? null : copy.changePrevious(amount(comparison.previous, total))}
                      {comparison.previous !== null && comparison.comparedThrough ? ' · ' : null}
                      {comparison.comparedThrough ? copy.changeThrough(fmtMonth(comparison.comparedThrough, language, { year: true })) : null}
                    </>}
                  />
                </div>
              </div>
              <KpiBand columns={4}>
                <MetricField label={copy.monthlyAverage} value={comparison.monthlyAverage === null ? EMPTY_VALUE : amount(Math.round(comparison.monthlyAverage), total)} />
                {currencies.map(unit => (
                  <MetricField key={unit} label={copy.nativeNet[unit]}
                    value={analytics.totals[unit].net === null ? EMPTY_VALUE : amount(analytics.totals[unit].net!, unit)} />
                ))}
                <MetricField label={copy.monthsRecorded} value={`${count(analytics.combined.observedMonths)} / ${count(analytics.months.length)}`} />
              </KpiBand>
              {currencies.some(unit => analytics.taxes[unit]) ? (
                <Note size="caption" spacing="above-2">
                  {copy.taxesApart(currencies.filter(unit => analytics.taxes[unit]).map(unit => amount(analytics.taxes[unit], unit)).join(' · '))}
                </Note>
              ) : null}
              {analytics.combined.missingFx ? (
                <Callout tone="warning" role="status">{copy.exchangeMissing(count(analytics.combined.missingFx))}</Callout>
              ) : null}
            </div>
          </Card>
          <SpendingAnalytics data={analytics} total={total} language={language} currentMonth={today.slice(0, 7)} amount={amount} count={count}
            monthHref={target => viewHref('transactions', { month: target })}
            rankingHref={(filter, term) => viewHref('transactions', {
              [filter]: filter === 'merchant' ? spendingMerchantKey(term) : term,
            })}
            largestHref={viewHref('transactions', { sort: 'largest' })} />
        </> : null}

        {view === 'review' ? <>
        {/* Coverage has one home, the accounts page; this tab links there. */}
        <Note size="caption" spacing="below-3">{copy.coverageElsewhere} <TextLink href="/accounts#spending-coverage">{copy.viewCoverage}</TextLink></Note>

        <Card title={copy.holds} id="spending-holds" issues={linked.issues}
          action={<TextLink href="/data-ops#spending-review">{copy.spendingReview}</TextLink>}>
          <p className="text-caption text-ink-2">{copy.holdsHint}</p>
          {snapshot.reviewIncomplete ? <p role="status" className="mt-2 text-caption text-warning">{copy.incomplete}</p> : null}
          {holds.some(row => row.date === null) ? <p className="mt-2 text-caption text-ink-2">{copy.unknownDates}</p> : null}
          {holds.length === 0 && !snapshot.reviewIncomplete ? <p className="mt-3 text-body">{copy.allClear}</p> : null}
          {holdReasons.size ? <dl className="mt-3 divide-y divide-line-subtle">
            {[...holdReasons].sort((a, b) => b[1] - a[1]).map(([reason, total]) =>
              <div key={reason} className="flex justify-between gap-4 py-2 text-body">
                <div>
                  <dt>{copy.reasons[reason] ?? copy.unknownReason}</dt>
                  {copy.evidenceForHold[reason] ? <dd className="text-caption text-ink-2">{copy.evidenceForHold[reason]}</dd> : null}
                </div>
                <dd className="shrink-0 font-mono">{count(total)}</dd>
              </div>)}
          </dl> : null}
          {/* Each row's kit rule is the line between rows: no divide-y of its own. */}
          <div className="mt-2">
            {[...byAccount].map(([id, items]) => (
              <div key={id}>
                <Disclosure variant="row" size="body" defaultOpen={items.length <= 5} summary={<>
                  <span className="font-medium">{name(id)}</span>
                  <span className="ml-2 text-caption text-ink-2">{copy.heldCount(count(items.length))}</span>
                </>}>
                  <DataTable rows={items} caption={name(id)} minWidth="35rem"
                    getRowKey={row => `${row.source}:${row.row}:${row.reason}`}
                    columns={[
                      { key: 'date', label: copy.date, nowrap: true, render: row => row.date ?? EMPTY_VALUE },
                      { key: 'source', label: copy.source, render: row => copy.sources[row.source] },
                      { key: 'row', label: copy.row, align: 'right', render: row => count(row.row) },
                      { key: 'reason', label: copy.reason, render: row => copy.reasons[row.reason] ?? copy.unknownReason },
                      { key: 'amount', label: copy.amount, align: 'right', nowrap: true,
                        render: row => row.currency && row.amountMinor !== null ? amount(row.amountMinor, row.currency) : EMPTY_VALUE },
                    ]}
                  />
                </Disclosure>
              </div>
            ))}
          </div>
        </Card>

        <SpendingOrphanedEdits ids={snapshot.orphanedEdits ?? []} rows={snapshot.rows} store={spendingOwnerStorePath()} language={language} />
        </> : null}

        {view === 'transactions' && !selected && param('error') === 'not_found'
          ? <Callout tone="danger" role="alert">{copy.allocation.errors.not_found}</Callout> : null}

        {view === 'transactions' ? <Card title={selected ? copy.selectedTransaction : copy.transactions} id="spending-transactions">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-caption text-ink-2">
            <p>{[month ?? copy.periods[period], currency, category && spendingCategoryName(category, copy.categoryNames), merchantTitle].filter(Boolean).join(' · ')}</p>
            {selected ? <TextLink href={viewHref('transactions', { month })}>{copy.backToMatches}</TextLink> : null}
            {!selected && (category || merchant || currency) ? <TextLink href={viewHref('transactions', { month })}>{copy.clearDetail}</TextLink> : null}
          </div>
          <p className="mb-3 text-caption text-ink-2">
            {copy.pageSummary(count(shown.length), count(rows.length))}
            {!selected && listed.hidden ? ` · ${copy.hiddenRows(count(listed.hidden))}` : null}
          </p>
          <Note size="caption" spacing="below-3">{copy.amountSignNote}</Note>
          {selectedRate ? <p className="mb-3 text-caption text-ink-2">
            {copy.rateDetail(selectedRate.date, new Intl.NumberFormat(locale, { maximumFractionDigits: 4 }).format(selectedRate.rate), selectedRate.source)}
            {converted?.amount != null ? ` · ≈ ${amount(-converted.amount, total)}` : null}
          </p> : null}
          {/* No minimum width: a phone shows two columns, and they fit it. */}
          <DataTable rows={shown} caption={copy.transactions} emptyMessage={copy.noRows} minWidth="0"
            getRowKey={row => row.id}
            columns={[
              { key: 'activityDate', label: copy.activityDate, priority: 'secondary', nowrap: true, render: row => fmtDate(row.activityDate, language) },
              { key: 'description', label: copy.description, render: row => <SpendingTransactionTitle language={language}
                title={selected ? row.description : row.merchantLabel ?? row.description} href={selected ? undefined : transactionHref(row)}
                date={row.activityDate} category={categoryText(row) ?? copy.uncategorized} /> },
              { key: 'accountId', label: copy.account, priority: 'secondary', render: row => name(row.accountId) },
              { key: 'category', label: copy.category, priority: 'secondary', render: row => categoryText(row) ?? EMPTY_VALUE },
              { key: 'kind', label: copy.type, priority: 'tertiary', render: row => copy.kinds[row.kind] },
              { key: 'amount', label: copy.paidAmount, nowrap: true, align: 'right',
                render: row => <span className="tabular-nums">{spendingAmountText(row, value => amount(value, row.currency), copy.partOf)}</span> },
            ]}
          />
          {lastPage > 1 ? (
            <div className="mt-3 flex flex-wrap gap-4">
              {page > 1 ? <TextLink href={pageHref(page - 1)} className="flex min-h-8 items-center">{copy.previous}</TextLink> : null}
              {page < lastPage ? <TextLink href={pageHref(page + 1)} className="flex min-h-8 items-center">{copy.next}</TextLink> : null}
            </div>
          ) : null}
        </Card> : null}

        {view === 'transactions' && selected ? <SpendingAllocationForm row={selected} store={spendingOwnerStorePath()} language={language}
          actor={editor} draft={draft} feedback={{ saved: param('saved'), error: param('error'), difference: param('difference') }} /> : null}
      </div>
    </>
  )
}
