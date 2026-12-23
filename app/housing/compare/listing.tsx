import { DataTable, type DataTableColumn } from '@/components/DataTable'
import { FormError } from '@/components/FormNotice'
import { CardRow, KpiBand } from '@/components/layout'
import { OperatorDetails } from '@/components/OperatorDetails'
import { SectionSkeleton } from '@/components/PageSkeleton'
import { lowersTax, type Ceiling, type Copy } from '@/app/housing/compare/deposits'
import type { PlanInput } from '@/app/housing/compare/plan-input'
import { Badge, Callout, Card, Disclosure, EmptyState, MetricField, Note, TextLink } from '@/components/ui'
import { cashRaiseHref, parseCashRaiseParams } from '@/lib/cash-raise/params'
import { EMPTY_VALUE, fmtKrw, fmtSigned } from '@/lib/format'
import { compareHousing, type CostLine, type Funding, type OptionCost } from '@/lib/housing/compare'
import { housingFunding, type FundingSource } from '@/lib/housing/funding'
import type { CompareParams } from '@/lib/housing/params'
import type { Language } from '@/lib/i18n'
import type { TaxPolicy } from '@/lib/tax-policy'

const pct = (value: number) => value.toFixed(1)

const entered = (params: CompareParams) => params.depositKrw > 0 && params.rentKrw > 0

/** The listing's result: the comparison, the hint to enter one, or why the planner cannot run. */
export async function ListingSection({ copy, exclusionsCopy, plan, policy, params, ceiling, today, language, fund = housingFunding }: {
  copy: Copy
  exclusionsCopy: { title: string; body: string }
  plan: Promise<PlanInput>
  policy: TaxPolicy
  params: CompareParams
  ceiling: Ceiling
  today: string
  language: Language
  fund?: FundingSource
}) {
  const { input, exclusionsError } = await plan
  if (input == null) {
    return (
      <>
        <FormError title={exclusionsCopy.title} messages={[exclusionsCopy.body]} />
        <div className="mb-5">
          <OperatorDetails language={language}>
            <code className="break-all">{exclusionsError}</code>
          </OperatorDetails>
        </div>
      </>
    )
  }
  if (!entered(params)) return <NoListing copy={copy} />
  const common = { input, policy, keepBackKrw: params.keepBackKrw, neededBy: params.neededBy }
  const jeonse = await fund({ ...common, targetKrw: Math.max(params.depositKrw - params.loanKrw, 0) })
  const wolse = await fund({ ...common, targetKrw: params.wolseDepositKrw })
  return <Comparison copy={copy} params={params} ceiling={ceiling} jeonse={jeonse} wolse={wolse} today={today} />
}

/** With no listing entered the hint is already the answer, so it shows at once. */
export function ListingFallback({ copy, params }: { copy: Copy; params: CompareParams }) {
  if (!entered(params)) return <NoListing copy={copy} />
  return <Card spacing="below"><SectionSkeleton label={copy.calculating} lines={6} /></Card>
}

function NoListing({ copy }: { copy: Copy }) {
  return (
    <Card spacing="below">
      <EmptyState hint={copy.noDepositHint}>{copy.noDeposit}</EmptyState>
    </Card>
  )
}

function Comparison({ copy, params, ceiling, jeonse, wolse, today }: {
  copy: Copy
  params: CompareParams
  ceiling: Ceiling
  jeonse: Funding
  wolse: Funding
  today: string
}) {
  const r = compareHousing(params, jeonse, wolse)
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
      <Card spacing="below" title={copy.breakEven.title} action={r.partial ? <Badge tone="warning">{copy.options.partial}</Badge> : undefined}>
        {r.partial && <Callout tone="warning" emphasis="soft" size="label" spacing="mb-3">{copy.breakEven.partial}</Callout>}
        <KpiBand>
          <MetricField label={copy.breakEven.rent} value={fmtKrw(r.breakEvenRentKrw)} hint={copy.breakEven.rentNote} />
          {r.legalRentKrw != null && <MetricField label={copy.breakEven.legalRent} value={fmtKrw(r.legalRentKrw)} />}
          <MetricField
            label={copy.breakEven.ceiling}
            value={ceiling.krw == null ? EMPTY_VALUE : fmtSigned(ceiling.krw, fmtKrw)}
            hint={ceiling.krw == null ? copy.breakEven.ceilingNone : ceiling.partialMonths != null ? copy.breakEven.ceilingPartial(ceiling.partialMonths) : `${copy.breakEven.ceilingNote}${ceiling.range ? ` ${copy.breakEven.ceilingLow(fmtKrw(ceiling.range.lowKrw))}` : ''}`}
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
        <DataTable columns={columns} rows={rows} getRowKey={(row) => row.key} size="caption" caption={title} minWidth="16rem" />
      </div>
      {cost.lines.some(lowersTax) && <Note size="caption" spacing="above-2">{copy.saleTaxLowers}</Note>}
      {notices.length > 0 && (
        <div className="mt-3 space-y-2">
          {notices.map((text) => <Callout key={text} tone="warning" emphasis="soft" size="label">{text}</Callout>)}
        </div>
      )}
    </Card>
  )
}
