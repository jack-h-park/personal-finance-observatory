import { DataTable } from '@/components/DataTable'
import { PageHeader } from '@/components/PageHeader'
import { PageTabs } from '@/components/PageTabs'
import { Badge, Card, EmptyState, marketTone } from '@/components/ui'
import {
  getDataOpsReview,
  type TickerlessSuggestion,
  type ValuationReason,
} from '@/lib/adapters/portfolio-db'
import { EMPTY_VALUE, fmtNumber } from '@/lib/format'
import { createMoneyFormatter, formatMoneyIn } from '@/lib/currency'
import { getCurrencyPreferences } from '@/lib/currency-server'
import { getLanguage } from '@/lib/i18n-server'
import { getPageCopy, getUiCopy } from '@/lib/ui-copy'
import { labelFor } from '@/lib/ui-copy/label'
import { MAPPING_STATUS_SEVERITY, mappingStatusKey, statusTone } from '@/lib/tone'
import { routeMetadata } from '@/lib/page-names'
import { CardRow } from '@/components/layout'
import { PositionCell } from '@/components/PositionCell'
import { maskAccountLabel } from '@/lib/account-label'
import { mappingSuggestionRows } from '@/lib/header-status'

export const dynamic = 'force-dynamic'
export const generateMetadata = routeMetadata('/data-ops/mappings')

export default async function DataMappingsPage() {
  const language = await getLanguage()
  const money = createMoneyFormatter(await getCurrencyPreferences())
  const copy = getPageCopy('dataOps', language)
  const incomeCategoryLabels = getUiCopy(language).incomeCategories
  const transactionTypes = getUiCopy(language).transactionTypes
  const ops = getDataOpsReview()

  return (
    <>
      <PageHeader
        route="/data-ops/mappings" language={language}
        title={copy.title}
        emphasis={copy.emphasis}
        subtitle={copy.mappingsSubtitle}
      />
      <PageTabs page="/data-ops" current="/data-ops/mappings" language={language} />

      <CardRow>
        <Card title={copy.manualSettings} info={copy.manualSettingsInfo}>
          <div className="space-y-2 text-caption text-ink-2">
            <div className="flex items-center justify-between gap-3">
              <span>{copy.version}</span>
              <span className="font-medium tabular-nums text-ink">{ops.manualMappings.version ?? copy.notRecorded}</span>
            </div>
            <div className="flex items-center justify-between gap-3">
              <span>{copy.incomeMappingRules}</span>
              <span className="font-medium tabular-nums text-ink">{fmtNumber(ops.manualMappings.incomeRuleCount)}</span>
            </div>
            <div className="flex items-center justify-between gap-3">
              <span>{copy.dividendOverrides}</span>
              <span className="font-medium tabular-nums text-ink">{fmtNumber(ops.manualMappings.overrideCount)}</span>
            </div>
            <code className="block break-words rounded-sm border border-line-subtle bg-sunken px-2 py-1 font-mono text-label text-ink-3">
              {ops.manualMappings.path}
            </code>
          </div>
        </Card>

        <Card title={copy.mappingStatus}>
          <DataTable
            rows={ops.mappingSummary}
            caption={copy.mappingStatusCaption}
            columns={[
              { key: 'mapping_status', label: copy.columns.status, render: (r) => <Badge tone={statusTone(MAPPING_STATUS_SEVERITY, mappingStatusKey(r.mapping_status))}>{copy.mappingStatuses[r.mapping_status] ?? r.mapping_status}</Badge> },
              { key: 'income_category', label: copy.columns.category, render: (r) => labelFor(incomeCategoryLabels, r.income_category) },
              { key: 'row_count', label: copy.columns.rows, align: 'right', render: (r) => fmtNumber(r.row_count) },
              { key: 'base_income', label: copy.columns.baseIncome, align: 'right', render: (r) => money(r.base_income) },
            ]}
          />
        </Card>
      </CardRow>

      <CardRow>
        <Card id="data-ops-manual-mappings" title={copy.manualSuggestions} issues={{ count: mappingSuggestionRows(ops.mappingSuggestions) }}>
          {ops.mappingSuggestions.length === 0 ? (
            <EmptyState ok>{copy.noManualSuggestions}</EmptyState>
          ) : (
            <DataTable
              caption={copy.manualSuggestions}
              rows={ops.mappingSuggestions}
              columns={[
                { key: 'market', label: copy.columns.market, render: (r) => <Badge tone={marketTone(r.market)}>{r.market}</Badge> },
                { key: 'brokerage', label: copy.columns.broker },
                { key: 'income_category', label: copy.columns.category, render: (r) => labelFor(incomeCategoryLabels, r.income_category) },
                { key: 'row_count', label: copy.columns.rows, align: 'right', render: (r) => fmtNumber(r.row_count) },
                { key: 'base_income', label: copy.columns.base, align: 'right', render: (r) => money(r.base_income) },
                { key: 'rule', label: copy.columns.suggestedRule, render: (r) => <code className="block max-w-[24rem] whitespace-pre-wrap font-mono text-label text-ink-2">{r.rule}</code> },
              ]}
            />
          )}
        </Card>

        <Card id="data-ops-valuation" title={copy.valuationFixSuggestions} issues={{ count: ops.valuationFixes.length }}>
          {ops.valuationFixes.length === 0 ? (
            <EmptyState ok>{copy.noValuationFixes}</EmptyState>
          ) : (
            <DataTable
              caption={copy.valuationFixSuggestions}
              rows={ops.valuationFixes}
              columns={[
                { key: 'market', label: copy.columns.market, render: (r) => <Badge tone={marketTone(r.market)}>{r.market}</Badge> },
                {
                  key: 'ticker',
                  label: copy.columns.position,
                  render: (r) => <PositionCell market={r.market} ticker={r.ticker} layout="ticker" />,
                },
                { key: 'reason', label: copy.columns.reason, render: (r: { reason: ValuationReason }) => copy.valuationReason[r.reason] ?? r.reason },
                { key: 'suggestion', label: copy.columns.suggestion, render: (r: { reason: ValuationReason }) => <span className="block min-w-[12rem] text-caption text-ink-2">{copy.valuationSuggestion[r.reason] ?? r.reason}</span> },
              ]}
            />
          )}
        </Card>
      </CardRow>

      <Card title={copy.tickerlessTriage} issues={{ count: ops.tickerlessIncome.length }}>
        {ops.tickerlessIncome.length === 0 ? (
          <EmptyState ok>{copy.allIncomeMapped}</EmptyState>
        ) : (
          <DataTable
            caption={copy.tickerlessTriage}
            rows={ops.tickerlessIncome}
            columns={[
              { key: 'market', label: copy.columns.market, render: (r) => <Badge tone={marketTone(r.market)}>{r.market}</Badge> },
              { key: 'income_category', label: copy.columns.category, render: (r) => labelFor(incomeCategoryLabels, r.income_category) },
              { key: 'brokerage', label: copy.columns.broker },
              { key: 'name', label: copy.columns.name },
              { key: 'type', label: copy.columns.type, render: (r) => labelFor(transactionTypes, r.type) },
              { key: 'row_count', label: copy.columns.rows, align: 'right', render: (r) => fmtNumber(r.row_count) },
              { key: 'native_income', label: copy.columns.native, align: 'right', render: (r) => formatMoneyIn(r.native_income, r.currency) },
              { key: 'base_income', label: copy.columns.base, align: 'right', render: (r) => money(r.base_income) },
              { key: 'suggestion', label: copy.columns.suggestion, render: (r: { suggestion: TickerlessSuggestion }) => <span className="block min-w-[12rem]">{copy.tickerlessSuggestion[r.suggestion] ?? r.suggestion}</span> },
              { key: 'suggestedRule', label: copy.columns.rule, render: (r) => <code className="block max-w-[18rem] whitespace-pre-wrap font-mono text-label text-ink-3">{r.suggestedRule}</code> },
            ]}
          />
        )}
      </Card>

      <div className="mt-5">
        <Card title={copy.missingValuation}>
          {ops.missingValuation.length === 0 ? (
            <EmptyState ok>{copy.noMissingValuation}</EmptyState>
          ) : (
            <DataTable
              caption={copy.missingValuation}
              rows={ops.missingValuation}
              columns={[
                { key: 'market', label: copy.columns.market, render: (r) => <Badge tone={marketTone(r.market)}>{r.market}</Badge> },
                {
                  key: 'ticker',
                  label: copy.columns.position,
                  render: (r) => <PositionCell market={r.market} ticker={r.ticker} layout="ticker" />,
                },
                { key: 'name', label: copy.columns.name },
                { key: 'account', label: copy.columns.account, render: (r) => maskAccountLabel(r.account) },
                { key: 'native_cost', label: copy.columns.nativeCost, align: 'right', render: (r) => formatMoneyIn(r.native_cost, r.currency) },
                { key: 'base_cost', label: copy.columns.baseCost, align: 'right', render: (r) => (r.base_cost == null ? EMPTY_VALUE : money(r.base_cost)) },
                { key: 'reason', label: copy.columns.reason, render: (r: { reason: ValuationReason }) => copy.valuationReason[r.reason] ?? r.reason },
                { key: 'suggestion', label: copy.columns.suggestion, render: (r: { reason: ValuationReason }) => <span className="block min-w-[12rem]">{copy.valuationSuggestion[r.reason] ?? r.reason}</span> },
              ]}
            />
          )}
        </Card>
      </div>
    </>
  )
}
