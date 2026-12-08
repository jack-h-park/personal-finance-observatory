import type { ReactNode } from 'react'
import { DataTable, type DataTableColumn } from '@/components/DataTable'
import { FormError } from '@/components/FormNotice'
import { Checkbox, Input } from '@/components/form'
import { CardRow, KpiBand } from '@/components/layout'
import { OperatorDetails } from '@/components/OperatorDetails'
import { PageHeader } from '@/components/PageHeader'
import { AccountCell, PositionCell } from '@/components/PositionCell'
import { Badge, Button, Callout, Card, EmptyState, Label, MetricField, MetricHeroCard, Note, SectionHeading, Signed, TextLink } from '@/components/ui'
import { getCashRaiseInput, type CashAccount, type CashRaiseInput, type CashRaisePosition, type HeldBack } from '@/lib/adapters/cash-raise-input'
import { portfolioToday } from '@/lib/adapters/portfolio-db'
import { ExclusionListError } from '@/lib/cash-raise/classify'
import { CASH_RAISE_PATH, cashRaiseHref, parseCashRaiseParams, toggles, type CashRaiseParams } from '@/lib/cash-raise/params'
import { buildCashRaisePlans, type CashRaisePlan, type CashRaiseResult } from '@/lib/cash-raise/plan'
import {
  bestMark,
  blockedToShow,
  choicesToUndo,
  forcedOvershootKrw,
  missingWonCost,
  NOT_COMPUTED,
  saleYears,
  salesState,
  type SaleRow,
} from '@/lib/cash-raise/view'
import { EMPTY_VALUE, fmtDateShort, fmtKrw, fmtMoney, fmtNumber } from '@/lib/format'
import type { Language } from '@/lib/i18n'
import { getLanguage } from '@/lib/i18n-server'
import { getAllocationPolicy } from '@/lib/rebalance/allocation-policy'
import { getTaxPolicyState, type TaxPolicyState } from '@/lib/tax-policy'
import { getPageCopy } from '@/lib/ui-copy'

export const dynamic = 'force-dynamic'

type Copy = ReturnType<typeof getPageCopy<'cashRaise'>>

export async function generateMetadata() {
  return { title: getPageCopy('cashRaise', await getLanguage()).title }
}

const QUANTITY_DIGITS = 6

/** The holding over the account it is held in: what to sell and where, in one cell that fits a phone. */
function HoldingCell({ position }: { position: CashRaisePosition }) {
  return (
    <div className="space-y-1">
      <PositionCell market={position.market} ticker={position.ticker} name={position.name} />
      <AccountCell brokerage={position.brokerage} account={position.account} />
    </div>
  )
}

const hasPicks = (plan: CashRaisePlan) => plan.years.some((year) => year.picks.length > 0)
const hasForced = (plan: CashRaisePlan) => plan.years.some((year) => year.forced.length > 0)

/**
 * A figure that covers the computed sales only. A holding put first adds a part that is not computed,
 * so the figure says so, and with nothing else sold there is no figure at all, never a zero.
 */
function Measured({ copy, picks, forced, children }: { copy: Copy; picks: boolean; forced: boolean; children: ReactNode }) {
  if (!forced) return children
  if (!picks) return <span className="text-ink-3">{copy.comparison.notComputed}</span>
  return (
    <>
      {children} <span className="text-ink-3">{copy.comparison.plusNotComputed}</span>
    </>
  )
}

export default async function CashRaisePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const language = await getLanguage()
  const copy = getPageCopy('cashRaise', language)
  const today = portfolioToday()
  const params = parseCashRaiseParams(await searchParams, today)
  const taxPolicy = getTaxPolicyState()
  const allocation = getAllocationPolicy()

  let body: ReactNode = null
  let input: CashRaiseInput | null = null
  if (allocation.error) {
    body = (
      <>
        <FormError title={copy.policyError.title} messages={[copy.policyError.body]} />
        <div className="mb-5 space-y-3">
          <TextLink href="/rebalance/settings">{copy.policyError.settings}</TextLink>
          <OperatorDetails language={language}>
            <code className="break-all">{allocation.error}</code>
          </OperatorDetails>
        </div>
      </>
    )
  } else if (params.error) {
    body = <FormError messages={[copy.errors[params.error]]} />
  } else if (!(params.targetKrw > 0)) {
    body = (
      <Card className="mb-5">
        <EmptyState hint={copy.noTargetHint}>{copy.noTarget}</EmptyState>
      </Card>
    )
  } else {
    // A database or tax policy that cannot be read throws to the error page, as on /tax-planning.
    // A list of listed funds that cannot be used is shown here, as the allocation policy is above.
    let exclusionsError: string | null = null
    try {
      input = getCashRaiseInput({ today, includeIsa: params.includeIsa })
    } catch (error) {
      if (!(error instanceof ExclusionListError)) throw error
      exclusionsError = error.message
    }
    if (exclusionsError != null || !input) {
      body = (
        <>
          <FormError title={copy.exclusionsError.title} messages={[copy.exclusionsError.body]} />
          <div className="mb-5">
            <OperatorDetails language={language}>
              <code className="break-all">{exclusionsError}</code>
            </OperatorDetails>
          </div>
        </>
      )
    } else {
      const result = buildCashRaisePlans({
        input,
        policy: taxPolicy.policy,
        targetKrw: params.targetKrw,
        keepBackKrw: params.keepBackKrw,
        neededBy: params.neededBy,
        excluded: params.excluded,
        sellFirst: params.sellFirst,
        excludedCash: params.excludedCash,
        includedCash: params.includedCash,
      })
      body = <Plans copy={copy} language={language} params={params} input={input} result={result} />
    }
  }
  const amountErrors = params.unreadable.map(([field, text]) => copy.errors.amount[field](text))

  return (
    <>
      <PageHeader parent="/tax-planning" language={language} title={copy.title} subtitle={copy.subtitle} autoRefresh={false} />
      <PlanForm copy={copy} params={params} />
      {amountErrors.length > 0 && <FormError messages={amountErrors} />}
      {body}
      <Notes copy={copy} language={language} params={params} input={input} taxPolicy={taxPolicy} />
    </>
  )
}

function PlanForm({ copy, params }: { copy: Copy; params: CashRaiseParams }) {
  const hidden = [
    ...[...params.excluded].map((id) => ['x', id]),
    ...[...params.sellFirst].map((id) => ['first', id]),
    ...[...params.excludedCash].map((id) => ['xc', id]),
    ...[...params.includedCash].map((id) => ['ic', id]),
  ]
  // What was typed and not understood stays in the box beside the message.
  const typed = new Map(params.unreadable)
  return (
    <form method="get" action={CASH_RAISE_PATH} className="mb-5">
      <div className="flex flex-wrap items-end gap-x-4 gap-y-3">
        <label className="block" htmlFor="cash-raise-target">
          <Label as="span" className="mb-1 block">{copy.form.target}</Label>
          <Input id="cash-raise-target" name="target" inputMode="numeric" autoComplete="off" defaultValue={typed.get('target') ?? (params.targetKrw > 0 ? fmtNumber(params.targetKrw) : '')} className="w-44" />
        </label>
        <label className="block" htmlFor="cash-raise-by">
          <Label as="span" className="mb-1 block">{copy.form.neededBy}</Label>
          <Input id="cash-raise-by" name="by" type="date" defaultValue={params.neededBy} className="w-44" />
        </label>
        <label className="block" htmlFor="cash-raise-keep">
          <Label as="span" className="mb-1 block">{copy.form.keepBack}</Label>
          <Input id="cash-raise-keep" name="keep" inputMode="numeric" autoComplete="off" defaultValue={typed.get('keep') ?? (params.keepBackKrw > 0 ? fmtNumber(params.keepBackKrw) : '')} className="w-44" />
        </label>
        <label className="flex min-h-10 items-center gap-2 text-caption text-ink-2" htmlFor="cash-raise-isa">
          <Checkbox id="cash-raise-isa" name="isa" value="1" defaultChecked={params.includeIsa} />
          {copy.form.includeIsa}
        </label>
        {hidden.map(([name, value]) => <input key={`${name}:${value}`} type="hidden" name={name} value={value} />)}
        <Button type="submit" variant="solid" size="md">{copy.form.submit}</Button>
      </div>
      {hidden.length > 0 && (
        <Note spacing="above-2">
          {copy.form.hiddenChoices(hidden.length)} <TextLink href={cashRaiseHref(params, toggles.clear())}>{copy.form.clearChoices}</TextLink>
        </Note>
      )}
    </form>
  )
}

function Plans({ copy, language, params, input, result }: {
  copy: Copy
  language: Language
  params: CashRaiseParams
  input: CashRaiseInput
  result: CashRaiseResult
}) {
  const hasRate = input.usdKrwRate > 0
  const selected = result.plans.find((plan) => plan.kind === params.plan) ?? result.plans.find((plan) => plan.kind === result.best)!
  const href = (patch: Partial<CashRaiseParams>) => cashRaiseHref(params, patch)
  const positions = new Map<string, CashRaisePosition>([...input.positions, ...input.heldBack].map((p) => [p.id, p]))
  const keptBack = Math.min(params.keepBackKrw, result.countedCashKrw)

  return (
    <>
      <CardRow columns="hero">
        <MetricHeroCard
          id="cash-raise-lead"
          title={copy.lead.title}
          eyebrow={copy.lead.eyebrow}
          value={fmtKrw(result.needKrw)}
          hint={result.needKrw > 0 ? copy.lead.hint : copy.lead.covered}
        >
          <KpiBand>
            <MetricField label={copy.lead.target} value={fmtKrw(params.targetKrw)} />
            <MetricField label={copy.lead.countedCash} value={fmtKrw(result.countedCashKrw)} />
            <MetricField label={copy.lead.keepBack} value={fmtKrw(keptBack)} />
          </KpiBand>
        </MetricHeroCard>
      </CardRow>

      <Comparison copy={copy} params={params} result={result} selected={selected} hasRate={hasRate} />

      <Sales copy={copy} language={language} params={params} input={input} result={result} plan={selected} hasRate={hasRate} href={href} />

      <CashCard copy={copy} language={language} params={params} cash={input.cash} counted={result.countedCashKrw} href={href} />

      <NotComputedCard copy={copy} params={params} heldBack={input.heldBack} href={href} />

      <LeftOutCard copy={copy} language={language} params={params} input={input} plan={selected} positions={positions} href={href} />
    </>
  )
}

function Comparison({ copy, params, result, selected, hasRate }: {
  copy: Copy
  params: CashRaiseParams
  result: CashRaiseResult
  selected: CashRaisePlan
  hasRate: boolean
}) {
  const c = copy.comparison
  // With no stored rate, or only uncomputed holdings sold, "lowest" would mean nothing.
  const best = bestMark(result.plans, hasRate)
  const notMeasured = (plan: CashRaisePlan) => !hasRate && hasPicks(plan)
  type Row = { key: string; label: string; cell: (plan: CashRaisePlan) => ReactNode }
  const rows: Row[] = [
    {
      key: 'tax',
      label: c.rows.tax,
      cell: (plan) =>
        notMeasured(plan) ? c.notComputed : <Measured copy={copy} picks={hasPicks(plan)} forced={hasForced(plan)}>{fmtKrw(plan.taxKrw)}</Measured>,
    },
    {
      key: 'net',
      label: c.rows.net,
      cell: (plan) => <Measured copy={copy} picks={hasPicks(plan)} forced={hasForced(plan)}><Signed value={plan.netGainKrw} format={fmtKrw} /></Measured>,
    },
    {
      key: 'carried',
      // Every plan offered is measured at the same year-end (lib/cash-raise/plan.ts).
      label: c.rows.carried(result.plans[0].lossCarriedInto),
      cell: (plan) =>
        notMeasured(plan) ? (
          c.notComputed
        ) : (
          <Measured copy={copy} picks={hasPicks(plan)} forced={hasForced(plan)}>
            {plan.lossCarried.shortUsd + plan.lossCarried.longUsd > 0
              ? c.carry(fmtMoney(plan.lossCarried.shortUsd, 'USD'), fmtMoney(plan.lossCarried.longUsd, 'USD'))
              : c.none}
          </Measured>
        ),
    },
    { key: 'unmet', label: c.rows.unmet, cell: (plan) => (plan.unmetKrw > 0 ? <span className="text-warning">{fmtKrw(plan.unmetKrw)}</span> : c.none) },
  ]
  const columns: DataTableColumn<Row>[] = [
    { key: 'label', label: c.plan, render: (row) => row.label },
    ...result.plans.map((plan): DataTableColumn<Row> => ({
      key: plan.kind,
      align: 'right',
      label: (
        <span className="inline-flex flex-col items-end gap-1">
          <TextLink href={cashRaiseHref(params, { plan: plan.kind })}>{c.plans[plan.kind]}</TextLink>
          <span className="flex flex-wrap justify-end gap-1">
            {best.mark && plan.kind === result.best && <Badge tone="success">{c.best}</Badge>}
            {plan.incomplete && <Badge tone="warning">{c.incomplete}</Badge>}
            {plan.kind === selected.kind && <Badge tone="info">{c.selected}</Badge>}
          </span>
        </span>
      ),
      render: (row) => row.cell(plan),
    })),
  ]
  return (
    <Card title={c.title} info={c.info} className="mb-5">
      <DataTable columns={columns} rows={rows} getRowKey={(row) => row.key} caption={c.title} minWidth="32rem" />
      {result.plans.length === 1 && <Note spacing="above-2">{c.onlyThisYear}</Note>}
      {result.plans.some((plan) => plan.incomplete) && <Note spacing="above-2">{c.incompleteNote}</Note>}
      {best.reason && <Note spacing="above-2">{c.noBest[best.reason]}</Note>}
    </Card>
  )
}

function SaleWhen({ copy, language, row }: { copy: Copy['sales']; language: Language; row: SaleRow }) {
  return (
    <>
      <span className="block">{row.waits ? copy.onOrAfter(fmtDateShort(row.earliest, language)) : copy.anyDay}</span>
      {row.longTermOn && <span className="block text-warning">{copy.shortTerm(fmtDateShort(row.longTermOn, language))}</span>}
    </>
  )
}

function Sales({ copy, language, params, input, result, plan, hasRate, href }: {
  copy: Copy
  language: Language
  params: CashRaiseParams
  input: CashRaiseInput
  result: CashRaiseResult
  plan: CashRaisePlan
  hasRate: boolean
  href: (patch: Partial<CashRaiseParams>) => string
}) {
  const s = copy.sales
  const years = saleYears(plan, input)
  const state = salesState(plan, result.needKrw)
  const overshoot = forcedOvershootKrw(plan, result.needKrw)
  const columns: DataTableColumn<SaleRow>[] = [
    { key: 'holding', label: s.columns.holding, render: (row) => <HoldingCell position={row.position} /> },
    { key: 'quantity', label: s.columns.quantity, align: 'right', nowrap: true, render: (row) => fmtNumber(row.quantity, QUANTITY_DIGITS, 0) },
    {
      key: 'when',
      label: s.columns.when,
      render: (row) => <SaleWhen copy={s} language={language} row={row} />,
    },
    {
      key: 'proceeds',
      label: s.columns.proceeds,
      align: 'right',
      nowrap: true,
      render: (row) => (row.proceedsKrw == null ? <span className="text-ink-3">{s.valueUnknown}</span> : fmtKrw(row.proceedsKrw)),
    },
    {
      key: 'gain',
      priority: 'secondary',
      label: s.columns.gain,
      align: 'right',
      nowrap: true,
      render: (row) => (row.gainKrw == null ? <span className="text-ink-3">{s.notComputed}</span> : <Signed value={row.gainKrw} format={fmtKrw} />),
    },
    {
      key: 'actions',
      label: s.columns.actions,
      render: (row) => (
        <span className="flex flex-wrap items-center gap-x-3">
          {params.sellFirst.has(row.positionId) ? (
            <>
              <Badge tone="info">{s.putFirst}</Badge>
              <TextLink href={href(toggles.notFirst(params, row.positionId))}>{s.notFirst}</TextLink>
            </>
          ) : (
            <TextLink href={href(toggles.sellFirst(params, row.positionId))}>{s.sellFirst}</TextLink>
          )}
          <TextLink href={href(toggles.exclude(params, row.positionId))}>{s.exclude}</TextLink>
        </span>
      ),
    },
  ]
  // The year's tax is unmeasured with no stored rate, and leaves out the tax of a holding put first.
  const yearTax = (taxKrw: number, rows: SaleRow[]) => {
    const picks = rows.some((row) => !row.forced)
    const forced = rows.some((row) => row.forced)
    if ((!hasRate && picks) || (forced && !picks)) return s.taxNotComputed
    return forced ? copy.comparison.withNotComputed(fmtKrw(taxKrw)) : fmtKrw(taxKrw)
  }

  return (
    <Card title={s.title} className="mb-5">
      <Note spacing="below-3">{s.subtitle(copy.comparison.plans[plan.kind])}</Note>
      {plan.unmetKrw > 0 && <Callout tone="warning" spacing="mb-3">{s.unmet(fmtKrw(plan.unmetKrw))}</Callout>}
      {overshoot > 0 && <Callout tone="info" spacing="mb-3">{s.forcedOvershoot(fmtKrw(overshoot))}</Callout>}
      {years.some((year) => year.forcedValueUnknown) && <Callout tone="warning" spacing="mb-3">{s.forcedUnknown}</Callout>}
      {state === 'covered' ? (
        <EmptyState ok>{s.empty}</EmptyState>
      ) : state === 'none_sellable' ? (
        // The unmet callout above says how much is missing; no all-clear here.
        <EmptyState>{s.noneSellable}</EmptyState>
      ) : (
        <div className="space-y-5">
          {years.map((year) => (
            <section key={year.year}>
              <SectionHeading
                level={3}
                size="sub"
                subtitle={s.yearNote(
                  fmtDateShort(year.windowStart, language),
                  fmtDateShort(year.saleDate, language),
                  fmtKrw(year.proceedsKrw),
                  yearTax(year.taxKrw, year.rows)
                )}
              >
                {s.yearHeading(year.year)}
              </SectionHeading>
              <div className="mt-2">
                <DataTable columns={columns} rows={year.rows} getRowKey={(row) => row.positionId} caption={s.yearHeading(year.year)} size="caption" />
              </div>
            </section>
          ))}
        </div>
      )}
    </Card>
  )
}

function CashCard({ copy, language, params, cash, counted, href }: {
  copy: Copy
  language: Language
  params: CashRaiseParams
  cash: CashAccount[]
  counted: number
  href: (patch: Partial<CashRaiseParams>) => string
}) {
  const c = copy.cash
  const columns: DataTableColumn<CashAccount>[] = [
    { key: 'account', label: c.columns.account, render: (row) => row.label },
    {
      key: 'kind',
      label: c.columns.kind,
      render: (row) => (
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span>{c.kinds[row.kind] ?? row.kind}</span>
          {row.derived && <Badge tone="neutral">{c.derived}</Badge>}
        </span>
      ),
    },
    { key: 'currency', label: c.columns.currency, render: (row) => row.currency },
    { key: 'amount', label: c.columns.amount, align: 'right', nowrap: true, render: (row) => fmtKrw(row.krw) },
    { key: 'asOf', label: c.columns.asOf, nowrap: true, render: (row) => fmtDateShort(row.asOf, language) },
    {
      key: 'status',
      label: c.columns.status,
      render: (row) =>
        row.excludedByPolicy ? (
          <span className="text-ink-3">{c.excludedByPolicy}</span>
        ) : row.offByDefault && !params.includedCash.has(row.id) ? (
          <span className="flex flex-wrap items-center gap-x-3">
            <span className="text-ink-3">{c.offByDefault[row.offByDefault]}</span>
            <TextLink href={href(toggles.countOffCash(params, row.id))}>{c.countIt}</TextLink>
          </span>
        ) : params.excludedCash.has(row.id) ? (
          <span className="flex flex-wrap items-center gap-x-3">
            <Badge tone="neutral">{c.excludedByYou}</Badge>
            <TextLink href={href(toggles.includeCash(params, row.id))}>{c.include}</TextLink>
          </span>
        ) : row.offByDefault ? (
          <span className="flex flex-wrap items-center gap-x-3">
            <Badge tone="info">{c.countedByYou}</Badge>
            <TextLink href={href(toggles.notCountOffCash(params, row.id))}>{c.stopCounting}</TextLink>
          </span>
        ) : (
          <span className="flex flex-wrap items-center gap-x-3">
            <span>{c.counted}</span>
            <TextLink href={href(toggles.excludeCash(params, row.id))}>{c.exclude}</TextLink>
          </span>
        ),
    },
  ]
  return (
    <Card title={c.title} className="mb-5">
      <DataTable columns={columns} rows={cash} getRowKey={(row) => row.id} caption={c.title} emptyMessage={c.empty} size="caption" />
      {cash.length > 0 && <Note spacing="above-2">{c.total(fmtKrw(counted))}</Note>}
      {cash.some((row) => row.derived) && <Note spacing="above-2">{c.derivedInfo}</Note>}
    </Card>
  )
}

function NotComputedCard({ copy, params, heldBack, href }: {
  copy: Copy
  params: CashRaiseParams
  heldBack: HeldBack[]
  href: (patch: Partial<CashRaiseParams>) => string
}) {
  const n = copy.notComputed
  const rows = heldBack.filter((row) => NOT_COMPUTED.has(row.reason))
  const columns: DataTableColumn<HeldBack>[] = [
    { key: 'holding', label: n.columns.holding, render: (row) => <HoldingCell position={row} /> },
    {
      key: 'value',
      label: n.columns.value,
      align: 'right',
      nowrap: true,
      render: (row) => (row.valueKrw == null ? <span className="text-ink-3">{copy.sales.valueUnknown}</span> : fmtKrw(row.valueKrw)),
    },
    { key: 'reason', label: n.columns.reason, render: (row) => n.reasons[row.reason as keyof typeof n.reasons] ?? row.reason },
    {
      key: 'actions',
      label: n.columns.actions,
      render: (row) =>
        params.excluded.has(row.id) ? (
          <span className="flex flex-wrap items-center gap-x-3">
            <Badge tone="neutral">{n.excluded}</Badge>
            <TextLink href={href(toggles.include(params, row.id))}>{copy.leftOut.include}</TextLink>
          </span>
        ) : params.sellFirst.has(row.id) ? (
          <span className="flex flex-wrap items-center gap-x-3">
            <Badge tone="info">{copy.sales.putFirst}</Badge>
            <TextLink href={href(toggles.notFirst(params, row.id))}>{copy.sales.notFirst}</TextLink>
          </span>
        ) : (
          <TextLink href={href(toggles.sellFirst(params, row.id))}>{copy.sales.sellFirst}</TextLink>
        ),
    },
  ]
  return (
    <Card title={n.title} info={n.info} className="mb-5">
      {rows.length === 0 ? (
        <EmptyState ok>{n.empty}</EmptyState>
      ) : (
        <DataTable columns={columns} rows={rows} getRowKey={(row) => row.id} caption={n.title} size="caption" />
      )}
    </Card>
  )
}

type LeftOutRow = { key: string; position: CashRaisePosition; reason: ReactNode; action: ReactNode; issue: boolean }

function LeftOutCard({ copy, language, params, input, plan, positions, href }: {
  copy: Copy
  language: Language
  params: CashRaiseParams
  input: CashRaiseInput
  plan: CashRaisePlan
  positions: Map<string, CashRaisePosition>
  href: (patch: Partial<CashRaiseParams>) => string
}) {
  const l = copy.leftOut
  const rows: LeftOutRow[] = []
  for (const row of input.heldBack) {
    if (NOT_COMPUTED.has(row.reason)) continue
    rows.push({ key: `held:${row.id}`, position: row, reason: l.reasons[row.reason as keyof typeof l.reasons] ?? row.reason, action: null, issue: true })
  }
  const blocked = blockedToShow(plan, input)
  for (const row of blocked) {
    const position = positions.get(row.positionId)
    if (!position) continue
    rows.push({
      key: `blocked:${row.positionId}`,
      position,
      reason: (
        <>
          <span className="block font-medium">{l.heldQuantity(fmtNumber(row.quantity, QUANTITY_DIGITS, 0))}</span>
          {row.reasons.map(({ reason, date }) => (
            <span key={reason} className="block">
              {(reason === 'wash_sale' ? l.washSale : l.nearLongTerm)(fmtDateShort(date, language))}
            </span>
          ))}
        </>
      ),
      // Sell first overrides the long-term hold, never the wash-sale block; a holding put first that is
      // still blocked gets its undo here.
      action: params.sellFirst.has(row.positionId) ? (
        <TextLink href={href(toggles.notFirst(params, row.positionId))}>{copy.sales.notFirst}</TextLink>
      ) : row.reasons.some((item) => item.reason === 'near_long_term') ? (
        <TextLink href={href(toggles.sellFirst(params, row.positionId))}>{copy.sales.sellFirst}</TextLink>
      ) : null,
      issue: true,
    })
  }
  for (const { position, choice } of choicesToUndo(params, input, plan)) {
    rows.push(
      choice === 'excluded'
        ? { key: `excluded:${position.id}`, position, reason: l.excludedByYou, action: <TextLink href={href(toggles.include(params, position.id))}>{l.include}</TextLink>, issue: false }
        : { key: `first:${position.id}`, position, reason: l.putFirstByYou, action: <TextLink href={href(toggles.notFirst(params, position.id))}>{copy.sales.notFirst}</TextLink>, issue: false }
    )
  }

  const excludedCash = input.cash.filter((row) => row.excludedByPolicy).map((row) => row.label)
  const omitted = (reason: CashRaiseInput['cashOmissions'][number]['reason']) =>
    input.cashOmissions.filter((row) => row.reason === reason).map((row) => `${row.label} (${row.currency})`)
  const wonCost = missingWonCost(plan).flatMap((id) => {
    const position = positions.get(id)
    return position ? [`${position.name} · ${position.accountLabel}`] : []
  })
  const notes: string[] = [
    ...input.caveats.map((caveat) => l.caveats[caveat]),
    ...(input.staleAccounts.length ? [l.stale(input.staleAccounts.join(', '))] : []),
    ...(excludedCash.length ? [l.excludedCash(excludedCash.join(', '))] : []),
    ...(['negative', 'conflicting'] as const).flatMap((reason) => (omitted(reason).length ? [l.cashOmitted[reason](omitted(reason).join(', '))] : [])),
    ...(wonCost.length ? [l.missingWonCost(wonCost.join(', '))] : []),
  ]
  const issues = rows.filter((row) => row.issue).length + notes.length

  const columns: DataTableColumn<LeftOutRow>[] = [
    { key: 'holding', label: l.columns.holding, render: (row) => <HoldingCell position={row.position} /> },
    { key: 'reason', label: l.columns.reason, render: (row) => row.reason },
    { key: 'actions', label: l.columns.actions, render: (row) => row.action ?? EMPTY_VALUE },
  ]
  return (
    <Card id="cash-raise-left-out" title={l.title} issues={{ count: issues }} className="mb-5">
      {rows.length === 0 && notes.length === 0 ? (
        <EmptyState ok>{l.empty}</EmptyState>
      ) : (
        <>
          {rows.length > 0 && <DataTable columns={columns} rows={rows} getRowKey={(row) => row.key} caption={l.title} size="caption" />}
          {blocked.length > 0 && <Note spacing="above-2">{l.heldQuantityInfo}</Note>}
          {notes.length > 0 && (
            <ul className="mt-3 list-disc space-y-1.5 pl-5 text-caption text-ink-2">
              {notes.map((note) => <li key={note}>{note}</li>)}
            </ul>
          )}
        </>
      )}
    </Card>
  )
}

function Notes({ copy, language, params, input, taxPolicy }: {
  copy: Copy
  language: Language
  params: CashRaiseParams
  input: CashRaiseInput | null
  taxPolicy: TaxPolicyState
}) {
  const n = copy.notes
  const items = [
    n.notAdvice,
    ...(input
      ? [
          input.fxAsOf
            ? n.sources(n.policySource[taxPolicy.source], fmtDateShort(input.priceAsOf, language), fmtDateShort(input.fxAsOf, language))
            : n.sourcesNoRate(n.policySource[taxPolicy.source], fmtDateShort(input.priceAsOf, language)),
        ]
      : []),
    n.taxNotAdded,
    n.fees,
    n.deduction,
    n.yearEnd,
    n.waiting,
    n.washSale,
    ...(params.includeIsa ? [n.isa] : []),
  ]
  return (
    <Card title={n.title} className="mb-5">
      <ul className="list-disc space-y-1.5 pl-5 text-caption text-ink-2">
        {items.map((item) => <li key={item}>{item}</li>)}
      </ul>
    </Card>
  )
}
