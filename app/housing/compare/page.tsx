import type { ReactNode } from 'react'
import { DataTable, type DataTableColumn } from '@/components/DataTable'
import { FormError } from '@/components/FormNotice'
import { Checkbox, Input, LabeledControl } from '@/components/form'
import { CardRow, KpiBand } from '@/components/layout'
import { OperatorDetails } from '@/components/OperatorDetails'
import { PageHeader } from '@/components/PageHeader'
import { PageTabs } from '@/components/PageTabs'
import { Badge, Button, Callout, Card, Disclosure, EmptyState, MetricField, Note, SectionHeading, TextLink } from '@/components/ui'
import { getCashRaiseInput, type CashRaiseInput } from '@/lib/adapters/cash-raise-input'
import { getHousingBases } from '@/lib/adapters/housing-income'
import { periodChangeView } from '@/app/holdings/period-change-view'
import { getHoldings, portfolioToday } from '@/lib/adapters/portfolio-db'
import { ExclusionListError } from '@/lib/cash-raise/classify'
import { cashRaiseHref, parseCashRaiseParams } from '@/lib/cash-raise/params'
import { buildCashRaisePlans } from '@/lib/cash-raise/plan'
import { EMPTY_VALUE, fmtKrw, fmtNumber, fmtSigned } from '@/lib/format'
import { rentCapacity } from '@/lib/housing/affordable'
import { referenceReturnPct } from '@/lib/housing/reference-return'
import { compareHousing, fundingFrom, type CostLine, type Funding, type OptionCost } from '@/lib/housing/compare'
import { HOUSING_COMPARE_PATH, parseCompareParams, type CompareParams } from '@/lib/housing/params'
import { getHousingSettingsState, type HousingSettings } from '@/lib/housing/settings'
import { getLanguage } from '@/lib/i18n-server'
import { routeMetadata } from '@/lib/page-names'
import { getTaxPolicyState } from '@/lib/tax-policy'
import { getPageCopy } from '@/lib/ui-copy'

export const dynamic = 'force-dynamic'

export const generateMetadata = routeMetadata('/housing/compare')

type Copy = ReturnType<typeof getPageCopy<'housing'>>['compare']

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
  const params = parseCompareParams(await searchParams, settings, today)
  const messages = params.unreadable.map(([key, text]) => copy.unreadable(LABEL_FOR[key] ? copy.form[LABEL_FOR[key]] : key, text))

  let body: ReactNode
  if (params.error) {
    body = <FormError messages={[cashRaise.errors[params.error]]} />
  } else if (!(params.depositKrw > 0) || !(params.rentKrw > 0)) {
    body = (
      <Card spacing="below">
        <EmptyState hint={copy.noDepositHint}>{copy.noDeposit}</EmptyState>
      </Card>
    )
  } else {
    const jeonseTarget = Math.max(params.depositKrw - params.loanKrw, 0)
    let input: CashRaiseInput | null = null
    let exclusionsError: string | null = null
    if (jeonseTarget > 0 || params.wolseDepositKrw > 0) {
      try {
        input = getCashRaiseInput({ today, includeIsa: false })
      } catch (error) {
        if (!(error instanceof ExclusionListError)) throw error
        exclusionsError = error.message
      }
    }
    if (exclusionsError != null) {
      body = (
        <>
          <FormError title={cashRaise.exclusionsError.title} messages={[cashRaise.exclusionsError.body]} />
          <div className="mb-5">
            <OperatorDetails language={language}>
              <code className="break-all">{exclusionsError}</code>
            </OperatorDetails>
          </div>
        </>
      )
    } else {
      const policy = getTaxPolicyState().policy
      const fund = (targetKrw: number): Funding => {
        if (!input || !(targetKrw > 0)) return fundingFrom(null, 0, 0)
        const result = buildCashRaisePlans({
          input, policy, targetKrw, keepBackKrw: params.keepBackKrw, neededBy: params.neededBy,
          excluded: new Set(), sellFirst: new Set(), excludedCash: new Set(), includedCash: new Set(),
        })
        return fundingFrom(result, targetKrw, params.keepBackKrw)
      }
      const jeonse = fund(jeonseTarget)
      const wolse = fund(params.wolseDepositKrw)
      body = <Comparison copy={copy} params={params} settings={settings} jeonse={jeonse} wolse={wolse} today={today} />
    }
  }

  return (
    <>
      <PageHeader route="/housing/compare" language={language} title={housing.page.title} emphasis={housing.page.emphasis} subtitle={housing.page.subtitle} autoRefresh={false} />
      <PageTabs page="/housing" current="/housing/compare" language={language} />
      <SectionHeading spacing="mb-2">{copy.title}</SectionHeading>
      <CompareForm copy={copy} params={params} />
      <ReferenceReturn copy={copy} />
      {messages.length > 0 && <FormError messages={messages} />}
      {body}
      <div className="space-y-1">
        <Note>{copy.returnNote}</Note>
        <Note>{copy.scopeNote}</Note>
      </div>
    </>
  )
}

function CompareForm({ copy, params }: { copy: Copy; params: CompareParams }) {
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
      <div>
        <Note weight="medium" spacing="below-2">{f.jeonse}</Note>
        <div className="flex flex-wrap items-end gap-x-4 gap-y-3">
          {field('D', f.deposit, won('D', params.depositKrw), 'numeric')}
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
          {field('d', f.wolseDeposit, won('d', params.wolseDepositKrw), 'numeric')}
          {field('R', f.rent, won('R', params.rentKrw), 'numeric')}
          {field('conv', f.conversion, num('conv', params.conversionRatePct), 'decimal', 'w-28')}
        </div>
      </div>
      <div>
        <Note weight="medium" spacing="below-2">{f.assumptions}</Note>
        <div className="flex flex-wrap items-end gap-x-4 gap-y-3">
          {field('e', f.returnPct, num('e', params.returnPct), 'decimal', 'w-28')}
          {field('c', f.cashRate, num('c', params.cashRatePct), 'decimal', 'w-28')}
          {field('T', f.years, num('T', params.years), 'numeric', 'w-20')}
          {field('ins', f.insurance, num('ins', params.insuranceRatePct), 'decimal', 'w-28')}
          {field('loss', f.lossAllowance, num('loss', params.lossAllowancePct), 'decimal', 'w-28')}
          {field('keep', f.keep, won('keep', params.keepBackKrw), 'numeric')}
          <LabeledControl label={f.neededBy}>
            <Input id="housing-by" name="by" type="date" defaultValue={params.neededBy} className="w-44" />
          </LabeledControl>
          <Button type="submit" variant="solid" size="md">{f.submit}</Button>
        </div>
      </div>
    </form>
  )
}

function Comparison({ copy, params, settings, jeonse, wolse, today }: {
  copy: Copy
  params: CompareParams
  settings: HousingSettings
  jeonse: Funding
  wolse: Funding
  today: string
}) {
  const r = compareHousing(params, jeonse, wolse)
  // The rent the cash flow covers, on the Affordable rent tab's default basis and saved spending.
  const bases = getHousingBases(new Date(), settings)
  const ceiling = rentCapacity(bases.korea, { ratioPct: settings.ratioPct, expectedSpendKrw: settings.expectedSpendKrw > 0 ? settings.expectedSpendKrw : null }).availableKrw
  const planHref = cashRaiseHref(parseCashRaiseParams({}, today), {
    targetKrw: jeonse.targetKrw, neededBy: params.neededBy, keepBackKrw: params.keepBackKrw,
  })
  const baseMissing = params.loanTax && params.taxableBaseKrw == null && params.loanKrw > 0
  return (
    <>
      <CardRow>
        <OptionCard copy={copy} title={copy.options.jeonse} cost={r.jeonse} funding={jeonse} baseMissing={baseMissing} />
        <OptionCard copy={copy} title={copy.options.wolse} cost={r.wolse} funding={wolse} baseMissing={false} />
      </CardRow>
      <Card accent spacing="below" title={copy.breakEven.title} action={r.partial ? <Badge tone="warning">{copy.options.partial}</Badge> : undefined}>
        {r.partial && <Callout tone="warning" emphasis="soft" size="label" spacing="mb-3">{copy.breakEven.partial}</Callout>}
        <KpiBand>
          <MetricField label={copy.breakEven.rent} value={fmtKrw(r.breakEvenRentKrw)} hint={copy.breakEven.rentNote} />
          {r.legalRentKrw != null && <MetricField label={copy.breakEven.legalRent} value={fmtKrw(r.legalRentKrw)} />}
          <MetricField
            label={copy.breakEven.ceiling}
            value={ceiling == null ? EMPTY_VALUE : fmtSigned(ceiling, fmtKrw)}
            hint={ceiling == null ? copy.breakEven.ceilingNone : bases.koreaInfo.partial ? copy.breakEven.ceilingPartial(bases.koreaInfo.salaryMonths) : copy.breakEven.ceilingNote}
          />
        </KpiBand>
        <Note size="body" spacing="above-3">
          {r.direction === 'no_flip' ? copy.breakEven.no_flip : copy.breakEven[r.direction](pct(r.breakEvenReturnPct ?? 0))}
        </Note>
      </Card>
      <Card spacing="below" title={copy.sensitivity.title} action={r.partial ? <Badge tone="warning">{copy.options.partial}</Badge> : undefined}>
        <KpiBand>
          {r.sensitivity.map((s) => (
            <MetricField
              key={s.returnPct}
              label={copy.sensitivity.at(pct(s.returnPct))}
              size="caption"
              value={Math.abs(s.gapKrw) < 0.5 ? copy.sensitivity.same : s.gapKrw > 0 ? copy.sensitivity.wolseCheaper(fmtKrw(s.gapKrw)) : copy.sensitivity.jeonseCheaper(fmtKrw(-s.gapKrw))}
            />
          ))}
        </KpiBand>
      </Card>
      {jeonse.targetKrw > 0 && (
        <Disclosure variant="boxed" spacing="mb-5" summary={copy.plan.summary}>
          <div className="mt-3 space-y-3">
            <KpiBand columns={4}>
              <MetricField size="caption" label={copy.plan.cash} value={fmtKrw(jeonse.cashKrw)} />
              <MetricField size="caption" label={copy.plan.sold} value={fmtKrw(jeonse.soldKrw)} />
              <MetricField size="caption" label={copy.plan.saleTax} value={jeonse.saleTaxKrw == null ? copy.options.notComputed : fmtKrw(jeonse.saleTaxKrw)} />
              <MetricField size="caption" label={copy.plan.unfunded} value={fmtKrw(jeonse.unfundedKrw)} />
            </KpiBand>
            <TextLink href={planHref}>{copy.plan.open}</TextLink>
          </div>
        </Disclosure>
      )}
    </>
  )
}

type LineRow = { key: string; label: string; value: string }

function OptionCard({ copy, title, cost, funding, baseMissing }: { copy: Copy; title: string; cost: OptionCost; funding: Funding; baseMissing: boolean }) {
  const rows: LineRow[] = cost.lines
    .filter((line: CostLine) => line.monthlyKrw !== 0)
    .map((line) => ({ key: line.key, label: copy.lines[line.key], value: line.monthlyKrw == null ? copy.options.notComputed : fmtKrw(line.monthlyKrw) }))
  const columns: DataTableColumn<LineRow>[] = [
    { key: 'label', label: copy.options.cost },
    { key: 'value', label: copy.options.perMonth, align: 'right', nowrap: true },
  ]
  const notices = [
    funding.unfundedKrw > 0 ? copy.partial.unfunded(fmtKrw(funding.unfundedKrw)) : null,
    funding.incomplete ? copy.partial.taxNotComputed : null,
    baseMissing ? copy.partial.baseMissing : null,
  ].filter((text): text is string => text != null)
  return (
    <Card title={title} action={cost.partial ? <Badge tone="warning">{copy.options.partial}</Badge> : undefined}>
      <MetricField size="metric" label={copy.options.perMonth} value={fmtKrw(cost.monthlyKrw)} />
      <div className="mt-3">
        <DataTable columns={columns} rows={rows} getRowKey={(row) => row.key} size="caption" caption={title} />
      </div>
      {notices.length > 0 && (
        <div className="mt-3 space-y-2">
          {notices.map((text) => <Callout key={text} tone="warning" emphasis="soft" size="label">{text}</Callout>)}
        </div>
      )}
    </Card>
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
