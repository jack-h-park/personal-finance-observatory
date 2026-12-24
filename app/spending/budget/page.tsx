import { notFound } from 'next/navigation'
import { FilterBar } from '@/components/FilterBar'
import { PageHeader } from '@/components/PageHeader'
import { PageTabs } from '@/components/PageTabs'
import { SubmitButton } from '@/components/SubmitButton'
import { ProgressBar } from '@/components/bars'
import { Field, LabeledControl, Textarea } from '@/components/form'
import { Columns } from '@/components/layout'
import { Badge, Callout, Card, FormError, MetricField, Note } from '@/components/ui'
import { portfolioToday } from '@/lib/adapters/portfolio-db'
import { readSpendingReceived } from '@/lib/adapters/spending-automation'
import { loadSpendingPilot } from '@/lib/adapters/spending-view'
import { BUDGET_CURRENCIES, budgetMonth, budgetMonths, FIXED_GROUPS, type BudgetCurrency, type BudgetStatus } from '@/lib/domain/spending-budget'
import { assessSpendingCoverage } from '@/lib/domain/spending-coverage'
import { fmtMonth, localeFor } from '@/lib/format'
import { getLanguage } from '@/lib/i18n-server'
import { routeMetadata } from '@/lib/page-names'
import { withCanonicalCategories } from '@/lib/spending-categories'
import { getBudgetSettings, type BudgetSettingsErrorCode } from '@/lib/spending/budget-settings'
import type { Tone } from '@/lib/tone'
import { getPageCopy } from '@/lib/ui-copy'
import { saveSpendingBudgetAction } from './actions'

export const dynamic = 'force-dynamic'
export const generateMetadata = routeMetadata('/spending/budget')

type Params = { month?: string; saved?: string; error?: string; code?: string | string[] }

const STATUS_TONE: Record<BudgetStatus, Tone> = { within: 'success', ahead: 'warning', over: 'danger', unset: 'neutral' }
const BAR_TONE = { within: 'success', ahead: 'warning', over: 'warning', unset: 'info' } as const
const CODES: readonly BudgetSettingsErrorCode[] = ['not_a_number', 'out_of_range', 'too_many', 'write_failed']
const scale = (currency: BudgetCurrency) => currency === 'USD' ? 100 : 1

export default async function SpendingBudgetPage({ searchParams }: { searchParams: Promise<Params> }) {
  const pilot = loadSpendingPilot()
  if (pilot.status === 'disabled') notFound()
  const language = await getLanguage()
  const spendingCopy = getPageCopy('spending', language)
  const copy = getPageCopy('spendingBudget', language)
  const params = await searchParams
  const header = (
    <>
      <PageHeader
        route="/spending/budget" language={language}
        title={spendingCopy.title}
        subtitle={spendingCopy.subtitle}
        status={params.saved ? { severity: 'ok', label: copy.saved } : undefined}
        autoRefresh={false}
      />
      <PageTabs page="/spending" current="/spending/budget" language={language} />
    </>
  )
  if (pilot.status === 'unavailable') return <>{header}<Callout tone="danger" role="alert">{copy.unavailable}</Callout></>

  const state = getBudgetSettings()
  const today = portfolioToday()
  const months = budgetMonths(today)
  const month = months.find(item => item === params.month) ?? months[0]
  const rows = withCanonicalCategories(pilot.snapshot.rows)
  const result = budgetMonth(rows, state.budget, { month, today })
  const locale = localeFor(language)
  const count = new Intl.NumberFormat(locale).format
  const money = {
    USD: new Intl.NumberFormat(locale, { style: 'currency', currency: 'USD' }),
    KRW: new Intl.NumberFormat(locale, { style: 'currency', currency: 'KRW' }),
  }
  const amount = (minor: number, currency: BudgetCurrency) => money[currency].format(minor / scale(currency))
  const names = pilot.accounts[language]
  const coverageCurrency = new Map(pilot.snapshot.coverage.map(item => [item.accountId, item.currency]))
  const behind = result.current
    ? assessSpendingCoverage(pilot.snapshot, { today, received: readSpendingReceived() }).behind
    : []
  const behindIn = (currency: BudgetCurrency) => behind.filter(row => coverageCurrency.get(row.accountId) === currency)
    .map(row => names.get(row.accountId)?.label ?? row.accountId)
  const codes = (params.code === undefined ? [] : Array.isArray(params.code) ? params.code : [params.code]).map(entry => entry.split(':')[0])
  const messages = [...new Set(codes.filter((code): code is BudgetSettingsErrorCode => (CODES as readonly string[]).includes(code)))].map(code => copy.errors[code])
  const limitValue = (currency: BudgetCurrency) => {
    const minor = state.budget.limits[currency]
    return new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 }).format(minor / scale(currency))
  }

  return (
    <>
      {header}
      <div className="space-y-4">
        <p className="text-role-ui text-ink-2">{spendingCopy.viewDescriptions.budget}</p>
        <FilterBar basePath="/spending/budget" params={{ month: params.month }} groups={[
          { key: 'month', label: copy.filterMonth, selected: month, defaultValue: months[0],
            options: months.map(item => ({ value: item, label: fmtMonth(item, language, { year: true }) })) },
        ]} />
        {state.error ? <Callout tone="warning" role="status">{copy.unreadable}</Callout> : null}

        <Columns columns="sm-2" gap={4}>
          {BUDGET_CURRENCIES.map(currency => {
            const item = result.currencies[currency]
            const late = behindIn(currency)
            return (
              <Card key={currency} id={`budget-${currency.toLowerCase()}`} className="min-w-0" title={copy.currencyTitle[currency]}
                info={copy.statusInfo}
                action={<Badge tone={STATUS_TONE[item.status]}>{copy.status[item.status]}</Badge>}>
                <div className="flex flex-col gap-4">
                  <MetricField size="metric" label={copy.variable} value={amount(item.variableMinor, currency)}
                    hint={item.status === 'unset' ? copy.unsetHint
                      : `${copy.limit} ${amount(item.limitMinor, currency)} · ${result.current ? copy.dayOf(count(result.elapsedDays), count(result.daysInMonth)) : copy.pastMonth}`} />
                  {item.status === 'unset' ? null : <>
                    <ProgressBar pct={item.limitMinor ? item.variableMinor / item.limitMinor * 100 : 0} tone={BAR_TONE[item.status]} />
                    <MetricField label={item.remainingMinor < 0 ? copy.overBy : copy.remaining}
                      tone={item.remainingMinor < 0 ? 'danger' : 'neutral'}
                      value={amount(Math.abs(item.remainingMinor), currency)}
                      hint={result.current ? <>
                        {copy.pace(amount(item.paceMinor, currency))}
                        <br />{copy.projected(amount(item.projectedMinor, currency))}
                      </> : undefined} />
                  </>}
                  {late.length ? <Note tone="warning" size="caption">{copy.behind(late.join(', '))}</Note> : null}
                  <div className="border-t border-line-subtle pt-3">
                    <p className="text-label font-medium text-ink">{copy.fixedTotal(amount(item.fixedMinor, currency))}</p>
                    {item.fixedItems.length ? (
                      <dl className="mt-2 divide-y divide-line-subtle">
                        {item.fixedItems.map(row => (
                          <div key={`${row.group}:${row.name}`} className="flex justify-between gap-4 py-2 text-body">
                            <div className="min-w-0">
                              <dt className="break-words">{row.name}</dt>
                              <dd className="text-caption text-ink-2">{copy.groups[row.group]}</dd>
                            </div>
                            <dd className="shrink-0 tabular-nums">{amount(row.amountMinor, currency)}</dd>
                          </div>
                        ))}
                      </dl>
                    ) : <Note size="caption" spacing="above-2">{copy.noFixed}</Note>}
                  </div>
                </div>
              </Card>
            )
          })}
        </Columns>

        <Card id="budget-settings" title={copy.settings}>
          <Note size="caption" spacing="below-3">{copy.settingsHint}</Note>
          {params.error ? <>
            <FormError title={copy.errorsTitle} messages={messages} />
            <Note size="caption" spacing="below-4">{copy.errorsNote}</Note>
          </> : null}
          <form action={saveSpendingBudgetAction} className="space-y-5">
            <input type="hidden" name="month" value={month} />
            <Columns columns="sm-2" gap={4}>
              {BUDGET_CURRENCIES.map(currency => (
                <Field key={currency} type="text" name={`limit${currency}`} label={copy.limitField[currency]}
                  defaultValue={limitValue(currency)} suffix={copy.unit[currency]} hint={copy.limitHint} />
              ))}
            </Columns>
            <Columns columns="sm-2" gap={4}>
              {FIXED_GROUPS.map(group => (
                <LabeledControl key={group} label={copy.groups[group]} hint={copy.patternsHint}>
                  <Textarea name={`fixed-${group}`} rows={5} defaultValue={state.budget.fixed[group].join('\n')} />
                </LabeledControl>
              ))}
            </Columns>
            <SubmitButton>{copy.save}</SubmitButton>
          </form>
        </Card>
      </div>
    </>
  )
}
