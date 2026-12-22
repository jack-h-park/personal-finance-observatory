import type { ReactNode } from 'react'
import { DataTable, type DataTableColumn } from '@/components/DataTable'
import { FormError } from '@/components/FormNotice'
import { Checkbox, Input, LabeledControl } from '@/components/form'
import { KpiBand, Stat, StatStrip } from '@/components/layout'
import { OperatorDetails } from '@/components/OperatorDetails'
import { PageHeader } from '@/components/PageHeader'
import { PageTabs } from '@/components/PageTabs'
import { AccountCell, PositionCell } from '@/components/PositionCell'
import { Badge, Button, Callout, Card, Disclosure, EmptyState, MetricField, MetricHeroCard, Note, Panel, SectionHeading, Signed, TextLink } from '@/components/ui'
import { getCashRaiseInput, type CashAccount, type CashRaiseInput, type CashRaisePosition, type HeldBack } from '@/lib/adapters/cash-raise-input'
import { portfolioToday } from '@/lib/adapters/portfolio-db'
import { ExclusionListError } from '@/lib/cash-raise/classify'
import { CASH_RAISE_PATH, cashRaiseHref, parseCashRaiseParams, toggles, type CashRaiseParams } from '@/lib/cash-raise/params'
import { buildCashRaisePlans, type CashRaisePlan, type CashRaiseResult, type TaxParts } from '@/lib/cash-raise/plan'
import type { PricePeak } from '@/lib/cash-raise/price-peak'
import {
  accountName,
  bestMark,
  blockedToShow,
  byAccount,
  choicesToUndo,
  forcedOvershootKrw,
  gainPct,
  gainTotals,
  lotsHref,
  missingWonCost,
  NOT_COMPUTED,
  orderConditions,
  orderGroups,
  raiseParts,
  reasonGroups,
  saleYears,
  salesState,
  shortfallSources,
  taxAfterDeductionKrw,
  taxEffect,
  whyBest,
  type LotLine,
  type OrderGroup,
  type RowReason,
  type SaleRow,
  type SaleYear,
  type ShortfallSource,
} from '@/lib/cash-raise/view'
import { EMPTY_VALUE, fmtDateShort, fmtKrw, fmtMoney, fmtNumber, fmtPct, fmtSigned } from '@/lib/format'
import type { Language } from '@/lib/i18n'
import { getLanguage } from '@/lib/i18n-server'
import { routeMetadata } from '@/lib/page-names'
import { getAllocationPolicy } from '@/lib/rebalance/allocation-policy'
import { getTaxPolicyState, type TaxPolicyState } from '@/lib/tax-policy'
import { getPageCopy } from '@/lib/ui-copy'
import { PlanSwitch } from './PlanSwitch'

export const dynamic = 'force-dynamic'

type Copy = ReturnType<typeof getPageCopy<'cashRaise'>>

export const generateMetadata = routeMetadata('/tax-planning/cash-raise')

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

/** A plan's tax as words: how much the sales add or take off, or that it is not computed. */
function TaxFigure({ copy, plan, hasRate }: { copy: Copy; plan: CashRaisePlan; hasRate: boolean }) {
  if (!hasRate && hasPicks(plan)) return <span className="text-ink-3">{copy.comparison.notComputed}</span>
  const effect = taxEffect(plan.taxKrw)
  return (
    <Measured copy={copy} picks={hasPicks(plan)} forced={hasForced(plan)}>
      {effect.kind === 'none' ? copy.tax.none : copy.tax[effect.kind](fmtKrw(effect.krw))}
    </Measured>
  )
}

/** A tax change in words: how much it adds or takes off, or none. */
function taxWords(copy: Copy, krw: number) {
  const effect = taxEffect(krw)
  return effect.kind === 'none' ? copy.tax.none : copy.tax[effect.kind](fmtKrw(effect.krw))
}

/** Whether any plan's sales change the loss deduction, so a figure with it differs from one without. */
const deductionMatters = (plans: CashRaisePlan[], hasRate: boolean) =>
  hasRate && plans.some((plan) => taxEffect(plan.deductionSavingKrw).kind !== 'none')

/** A section kept folded until it is wanted. Its heading says how much there is to report. */
function Fold({ id, title, count, open, children }: { id?: string; title: string; count?: ReactNode; open?: boolean; children: ReactNode }) {
  return (
    <Disclosure
      variant="card"
      id={id}
      defaultOpen={open}
      spacing="mb-3"
      size="body"
      tone="ink"
      summary={<>
        {title}
        {count ? <span className="ml-2 text-caption font-normal text-ink-3">{count}</span> : null}
      </>}
    >
      {/* px-1 widens the kit's 12px padding to the 16px a scroll table bleeds by, so the tables end on the box edge. */}
      <div className="border-t border-line-subtle px-1 pt-3">{children}</div>
    </Disclosure>
  )
}

export default async function CashRaisePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const language = await getLanguage()
  const copy = getPageCopy('cashRaise', language)
  const planning = getPageCopy('taxPlanning', language)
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
      <Card spacing="below">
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
      <PageHeader
        route="/tax-planning/cash-raise" language={language}
        title={planning.page.title}
        emphasis={planning.page.emphasis}
        subtitle={copy.subtitle}
        autoRefresh={false}
      />
      <PageTabs page="/tax-planning" current="/tax-planning/cash-raise" language={language} />
      <SectionHeading spacing="mb-2">{copy.title}</SectionHeading>
      <PlanForm copy={copy} language={language} params={params} folded={input != null && amountErrors.length === 0} />
      {amountErrors.length > 0 && <FormError messages={amountErrors} />}
      {body}
      <Notes copy={copy} language={language} params={params} input={input} taxPolicy={taxPolicy} />
    </>
  )
}

/** The amount and date. With a plan on the page it folds to one line, so the order sheet comes first. */
function PlanForm({ copy, language, params, folded }: { copy: Copy; language: Language; params: CashRaiseParams; folded: boolean }) {
  const hidden = [
    ...[...params.excluded].map((id) => ['x', id]),
    ...[...params.sellFirst].map((id) => ['first', id]),
    ...[...params.excludedCash].map((id) => ['xc', id]),
    ...[...params.includedCash].map((id) => ['ic', id]),
  ]
  // What was typed and not understood stays in the box beside the message.
  const typed = new Map(params.unreadable)
  const form = (
    <form method="get" action={CASH_RAISE_PATH} className={folded ? 'border-t border-line-subtle px-1 pt-3' : 'mb-5'}>
      <div className="flex flex-wrap items-end gap-x-4 gap-y-3">
        <LabeledControl label={copy.form.target}>
          <Input id="cash-raise-target" name="target" inputMode="numeric" autoComplete="off" defaultValue={typed.get('target') ?? (params.targetKrw > 0 ? fmtNumber(params.targetKrw) : '')} className="w-44" />
        </LabeledControl>
        <LabeledControl label={copy.form.neededBy}>
          <Input id="cash-raise-by" name="by" type="date" defaultValue={params.neededBy} className="w-44" />
        </LabeledControl>
        <LabeledControl label={copy.form.keepBack}>
          <Input id="cash-raise-keep" name="keep" inputMode="numeric" autoComplete="off" defaultValue={typed.get('keep') ?? (params.keepBackKrw > 0 ? fmtNumber(params.keepBackKrw) : '')} className="w-44" />
        </LabeledControl>
        <LabeledControl layout="checkbox" size="caption" label={copy.form.includeIsa}>
          <Checkbox id="cash-raise-isa" name="isa" value="1" defaultChecked={params.includeIsa} />
        </LabeledControl>
        {hidden.map(([name, value]) => <input key={`${name}:${value}`} type="hidden" name={name} value={value} />)}
        <Button type="submit" variant="solid" size="md">{copy.form.submit}</Button>
      </div>
    </form>
  )
  const choices = hidden.length > 0 && (
    <Note spacing="below-3">
      {copy.form.hiddenChoices(hidden.length)} <TextLink href={cashRaiseHref(params, toggles.clear())}>{copy.form.clearChoices}</TextLink>
    </Note>
  )
  if (!folded) return <>{form}{choices}</>
  return (
    <>
      <Disclosure
        variant="card"
        spacing="mb-3"
        size="body"
        tone="ink"
        summary={<>
          {copy.details.figures}
          <span className="ml-2 text-caption font-normal text-ink-3">{copy.details.figuresNow(fmtKrw(params.targetKrw), fmtDateShort(params.neededBy, language))}</span>
        </>}
      >
        {form}
      </Disclosure>
      {choices}
    </>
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
  const positions = new Map<string, CashRaisePosition>([...input.positions, ...input.heldBack].map((p) => [p.id, p]))
  // Nothing to sell means nothing to compare: no plan cards and no sales. Covered depends on the need
  // alone, so it is the same for every plan.
  const selling = salesState(selected, result.needKrw) !== 'covered'

  // Each plan's sections link with that plan kept. With none asked for, the best plan's links ask for
  // none either, so a change made from them is planned again from the best plan.
  const sections = (plan: CashRaisePlan) => {
    const planParams: CashRaiseParams = params.plan == null && plan.kind === result.best ? params : { ...params, plan: plan.kind }
    const href = (patch: Partial<CashRaiseParams>) => cashRaiseHref(planParams, patch)
    return {
      lead: (
        <>
          {selling && plan.unmetKrw > 0 && <Shortfall copy={copy} params={planParams} input={input} result={result} plan={plan} href={href} />}
          {selling ? (
            <OrderSheet copy={copy} language={language} params={planParams} input={input} result={result} plan={plan} hasRate={hasRate} />
          ) : (
            <Covered copy={copy} params={planParams} result={result} />
          )}
        </>
      ),
      detail: (
        <>
          {selling && <SaleReasons copy={copy} language={language} params={planParams} input={input} result={result} plan={plan} hasRate={hasRate} href={href} />}
          {selling && <LotsSold copy={copy} language={language} input={input} plan={plan} />}
          {selling && <TaxBreakdown copy={copy} plan={plan} hasRate={hasRate} />}
          <CashSection copy={copy} language={language} params={planParams} cash={input.cash} counted={result.countedCashKrw} href={href} />
          <UnsoldSection copy={copy} language={language} params={planParams} input={input} plan={plan} positions={positions} href={href} />
        </>
      ),
    }
  }

  if (selling && result.plans.length > 1) {
    const cards = planCards(copy, input, result, hasRate)
    return (
      <PlanSwitch
        initial={selected.kind}
        selectedLabel={copy.comparison.selected}
        foldTitle={copy.otherPlans}
        between={<PlanComparison copy={copy} result={result} hasRate={hasRate} />}
        plans={result.plans.map((plan) => ({ kind: plan.kind, href: cashRaiseHref(params, { plan: plan.kind }), ...cards(plan), ...sections(plan) }))}
      />
    )
  }
  const only = sections(selected)
  return (
    <>
      <div id="cash-raise-lead">{only.lead}</div>
      {selling && (
        <div className="mb-5">
          <PlanComparison copy={copy} result={result} hasRate={hasRate} />
        </div>
      )}
      {only.detail}
    </>
  )
}

/** The cash counted covers the amount: nothing to sell, so no order sheet. */
function Covered({ copy, params, result }: { copy: Copy; params: CashRaiseParams; result: CashRaiseResult }) {
  const v = copy.verdict
  const keptBack = Math.min(params.keepBackKrw, result.countedCashKrw)
  return (
    <div className="mb-5">
      <MetricHeroCard title={v.title} eyebrow={v.noSale} value={v.covered} hint={v.coveredHint}>
        <KpiBand columns={3}>
          <MetricField label={v.target} value={fmtKrw(params.targetKrw)} />
          <MetricField label={v.cash} value={fmtKrw(params.targetKrw - result.needKrw)} />
          {keptBack > 0 && <MetricField label={v.keepBack} value={fmtKrw(keptBack)} />}
        </KpiBand>
      </MetricHeroCard>
      <Note spacing="above-2">{copy.notes.notAdvice}</Note>
    </div>
  )
}

/** How a plan's tax compares with the marked plan's, in words. */
function VsBest({ copy, krw, best }: { copy: Copy; krw: number; best: string }) {
  const v = copy.comparison.vsBest
  const effect = taxEffect(krw)
  return (
    <span className={`block text-caption ${effect.kind === 'more' ? 'text-ink-2' : 'text-ink-3'}`}>
      {effect.kind === 'none' ? v.none(best) : v[effect.kind](fmtKrw(effect.krw), best)}
    </span>
  )
}

/**
 * What is short, said once, at the top: the amount, and where the money the plan does not reach sits,
 * with the change that brings each source in where the page can make it.
 */
function Shortfall({ copy, params, input, result, plan, href }: {
  copy: Copy
  params: CashRaiseParams
  input: CashRaiseInput
  result: CashRaiseResult
  plan: CashRaisePlan
  href: (patch: Partial<CashRaiseParams>) => string
}) {
  const f = copy.shortfall
  const value = (krw: number | null) => (krw == null ? copy.sales.scope.valueUnknown : fmtKrw(krw))
  const countable = input.cash.filter((row) => !row.excludedByPolicy && (params.excludedCash.has(row.id) || (row.offByDefault != null && !params.includedCash.has(row.id))))
  const line = (source: ShortfallSource): { text: string; action: ReactNode } => {
    switch (source.kind) {
      case 'out_of_scope':
        return {
          text: f.sources.out_of_scope[source.scope](source.count, value(source.valueKrw)),
          action: source.scope === 'isa' && !params.includeIsa ? <TextLink href={href({ includeIsa: true })}>{f.actions.includeIsa}</TextLink> : null,
        }
      case 'keep_back':
        return { text: f.sources.keep_back(fmtKrw(source.valueKrw)), action: <TextLink href={href({ keepBackKrw: 0 })}>{f.actions.useKeepBack}</TextLink> }
      case 'cash_off':
        return {
          text: f.sources.cash_off(source.count, fmtKrw(source.valueKrw)),
          action: countable.length ? (
            <TextLink
              href={href({
                excludedCash: new Set(),
                includedCash: new Set([...params.includedCash, ...countable.filter((row) => row.offByDefault != null).map((row) => row.id)]),
              })}
            >
              {f.actions.countCash}
            </TextLink>
          ) : null,
        }
      case 'excluded':
        return { text: f.sources.excluded(source.count, value(source.valueKrw)), action: <TextLink href={href({ excluded: new Set() })}>{f.actions.includeExcluded}</TextLink> }
      default:
        return { text: f.sources[source.kind](source.count, value(source.valueKrw)), action: null }
    }
  }
  const sources = shortfallSources(plan, input, params, result.countedCashKrw)
  return (
    <Callout tone="warning" spacing="mb-4" role="note">
      <p className="font-medium text-ink">{f.title(fmtKrw(plan.unmetKrw))}</p>
      {sources.length > 0 ? (
        <>
          <p className="mt-1">{f.body}</p>
          <ul className="mt-1 list-disc space-y-0.5 pl-5">
            {sources.map((source) => {
              const { text, action } = line(source)
              return (
                <li key={source.kind === 'out_of_scope' ? `${source.kind}:${source.scope}` : source.kind}>
                  {text}
                  {action && <> · {action}</>}
                </li>
              )
            })}
          </ul>
        </>
      ) : (
        <p className="mt-1">{f.nothingElse}</p>
      )}
    </Callout>
  )
}

/** A plan card's name line and figures. Which card is chosen is the switch's to show. */
function planCards(copy: Copy, input: CashRaiseInput, result: CashRaiseResult, hasRate: boolean) {
  const c = copy.comparison
  const best = bestMark(result.plans, hasRate)
  const bestPlan = result.plans.find((plan) => plan.kind === result.best)!
  // The banner above says what is short; a card repeats it only when the plans differ in it.
  const shortDiffers = result.plans.some((plan) => Math.abs(plan.unmetKrw - bestPlan.unmetKrw) >= 1)
  // A tax difference only between two measured figures: a rate, computed sales, none put first.
  const measured = (plan: CashRaisePlan) => hasRate && hasPicks(plan) && !hasForced(plan)
  return (plan: CashRaisePlan) => ({
    heading: (
      <>
        <span className="mr-1 text-body font-medium text-ink">{c.plans[plan.kind]}</span>
        {best.mark && plan.kind === result.best && <Badge tone="success">{c.best[whyBest(result.plans, result.best)]}</Badge>}
        {plan.incomplete && <Badge tone="warning">{c.incomplete}</Badge>}
      </>
    ),
    figures: (
      <>
        <span className="mt-1 block text-body-lg tabular-nums text-ink">
          <TaxFigure copy={copy} plan={plan} hasRate={hasRate} />
        </span>
        {deductionMatters(result.plans, hasRate) && hasPicks(plan) && (
          <span className="block text-caption text-ink-2">{c.afterDeduction(taxWords(copy, taxAfterDeductionKrw(plan)))}</span>
        )}
        {best.mark && plan.kind !== result.best && measured(plan) && measured(bestPlan) && (
          <VsBest copy={copy} krw={plan.taxKrw - bestPlan.taxKrw} best={c.plans[bestPlan.kind]} />
        )}
        {saleYears(plan, input).length > 0 && (
          <span className="mt-1 block text-caption text-ink-3">
            {saleYears(plan, input).map((year) => c.yearSales(year.year, fmtKrw(year.proceedsKrw))).join(' · ')}
          </span>
        )}
        {shortDiffers && plan.unmetKrw > 0 && <span className="block text-caption text-warning">{c.short(fmtKrw(plan.unmetKrw))}</span>}
      </>
    ),
  })
}

/** The notes on the plans and the folded comparison table: the same whichever plan is shown. */
function PlanComparison({ copy, result, hasRate }: {
  copy: Copy
  result: CashRaiseResult
  hasRate: boolean
}) {
  const c = copy.comparison
  // With no stored rate, or only uncomputed holdings sold, "lowest" would mean nothing.
  const best = bestMark(result.plans, hasRate)
  const notMeasured = (plan: CashRaisePlan) => !hasRate && hasPicks(plan)
  type Row = { key: string; label: string; cell: (plan: CashRaisePlan) => ReactNode }
  const rows: Row[] = [
    { key: 'tax', label: c.rows.tax, cell: (plan) => <TaxFigure copy={copy} plan={plan} hasRate={hasRate} /> },
    ...(deductionMatters(result.plans, hasRate)
      ? [{
          key: 'afterDeduction',
          label: c.rows.afterDeduction,
          cell: (plan: CashRaisePlan) => (
            <Measured copy={copy} picks={hasPicks(plan)} forced={hasForced(plan)}>{taxWords(copy, taxAfterDeductionKrw(plan))}</Measured>
          ),
        }]
      : []),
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
    ...(hasRate && result.plans.some((plan) => taxEffect(plan.deductionSavingKrw).kind !== 'none')
      ? [{
          key: 'deduction',
          label: c.rows.deduction,
          cell: (plan: CashRaisePlan) => {
            const saving = taxEffect(-plan.deductionSavingKrw)
            return saving.kind === 'none' ? c.none : c[saving.kind === 'less' ? 'deductionSaves' : 'deductionGivesUp'](fmtKrw(saving.krw))
          },
        }]
      : []),
    ...(result.plans.some((plan) => plan.costsKrw >= 1)
      ? [{
          key: 'costs',
          label: c.rows.costs,
          cell: (plan: CashRaisePlan) =>
            plan.costsKrw < 1 ? (
              c.none
            ) : (
              <>
                {fmtKrw(plan.costsKrw)}
                {hasRate && plan.costsTaxEffectKrw >= 1 && <span className="block text-caption text-ink-3">{c.costsTax(fmtKrw(plan.costsTaxEffectKrw))}</span>}
              </>
            ),
        }]
      : []),
    { key: 'unmet', label: c.rows.unmet, cell: (plan) => (plan.unmetKrw > 0 ? <span className="text-warning">{fmtKrw(plan.unmetKrw)}</span> : c.none) },
  ]
  const columns: DataTableColumn<Row>[] = [
    { key: 'label', label: c.plan, render: (row) => row.label },
    ...result.plans.map((plan): DataTableColumn<Row> => ({
      key: plan.kind,
      align: 'right',
      label: c.plans[plan.kind],
      render: (row) => row.cell(plan),
    })),
  ]
  return (
    <>
      {result.plans.length === 1 && <Note spacing="below-3">{c.onlyThisYear}</Note>}
      {result.plans.some((plan) => plan.incomplete) && <Note spacing="below-3">{c.incompleteNote}</Note>}
      {best.reason && <Note spacing="below-3">{c.noBest[best.reason]}</Note>}
      <Fold title={c.title}>
        <Note spacing="below-3">{c.info}</Note>
        <DataTable columns={columns} rows={rows} getRowKey={(row) => row.key} caption={c.title} minWidth="32rem" />
      </Fold>
      <Fold title={copy.sales.method.title}>
        <ul className="list-disc space-y-1.5 pl-5 text-caption text-ink-2">
          {copy.sales.method.items.map((item) => <li key={item}>{item}</li>)}
        </ul>
      </Fold>
    </>
  )
}

const wrapperName = (s: Copy['sales'], wrapper: string) => s.wrappers[wrapper] ?? s.otherWrapper(wrapper)

/** Which accounts the plan sells from, and what it leaves out, with the ISA switch. */
function Scope({ copy, params, input, href }: {
  copy: Copy
  params: CashRaiseParams
  input: CashRaiseInput
  href: (patch: Partial<CashRaiseParams>) => string
}) {
  const sc = copy.sales.scope
  const isaIn = params.includeIsa && !input.caveats.includes('isa_not_measurable')
  const wrappers = (isaIn ? ['taxable', 'isa'] : ['taxable']).map((w) => sc.wrapperList[w]).join(' · ')
  const managed = input.heldBack.filter((h) => h.reason === 'managed').length
  const value = (krw: number | null) => (krw == null ? sc.valueUnknown : fmtKrw(krw))
  const items: ReactNode[] = [
    ...input.outOfScope.map((row) => (
      <li key={row.kind}>
        {sc.kinds[row.kind](row.accounts, value(row.valueKrw))}
        {row.kind === 'isa' && !params.includeIsa && (
          <> · <TextLink href={href({ includeIsa: true })}>{sc.includeIsa}</TextLink></>
        )}
      </li>
    )),
    ...(params.includeIsa && input.caveats.includes('isa_not_measurable') ? [<li key="isa-off">{sc.isaNotMeasurable}</li>] : []),
    ...(managed ? [<li key="managed">{sc.managed(managed)}</li>] : []),
  ]
  return (
    <Panel as="section" label={sc.title} pad="md" fill="none" text="caption-2" spacing="mb-4">
      <p className="font-medium text-ink">{sc.title}</p>
      <p className="mt-1">
        {sc.inScope(wrappers)}
        {isaIn && <> <TextLink href={href({ includeIsa: false })}>{sc.excludeIsa}</TextLink></>}
      </p>
      {items.length > 0 && (
        <>
          <p className="mt-2">{sc.leftOut}</p>
          <ul className="mt-1 list-disc space-y-1 pl-5">{items}</ul>
        </>
      )}
    </Panel>
  )
}

/** The lots a row sells, why the account's lot method reaches them, and the link to see them all. */
function LotDetail({ copy, language, row }: { copy: Copy['sales']; language: Language; row: SaleRow }) {
  const l = copy.lots
  const columns: DataTableColumn<LotLine>[] = [
    { key: 'acquired', label: l.columns.acquired, nowrap: true, render: (lot) => fmtDateShort(lot.acquired, language) },
    { key: 'quantity', label: l.columns.quantity, align: 'right', nowrap: true, render: (lot) => fmtNumber(lot.quantity, QUANTITY_DIGITS, 0) },
    { key: 'term', label: l.columns.term, nowrap: true, render: (lot) => l.terms[lot.term] },
    { key: 'proceeds', label: l.columns.proceeds, align: 'right', nowrap: true, priority: 'secondary', render: (lot) => fmtKrw(lot.proceedsKrw) },
    { key: 'gainKrw', label: l.columns.gainKrw, align: 'right', nowrap: true, render: (lot) => <Signed value={lot.gainKrw} format={fmtKrw} /> },
    {
      key: 'gainUsd',
      label: l.columns.gainUsd,
      align: 'right',
      nowrap: true,
      render: (lot) => (lot.gainUsd == null ? <span className="text-ink-3">{l.noRate}</span> : <Signed value={lot.gainUsd} format={(n) => fmtMoney(n, 'USD')} />),
    },
  ]
  return (
    <Disclosure variant="boxed" spacing="mt-2" size="caption" tone="ink-2" summary={l.summary(row.position.name, row.lots.length)}>
      <div className="mt-2 space-y-2">
        <Note>{l.reach[row.reach]}</Note>
        <DataTable columns={columns} rows={row.lots} getRowKey={(lot) => lot.lotId} caption={l.summary(row.position.name, row.lots.length)} size="caption" minWidth="20rem" />
        <TextLink href={lotsHref(row.position)}>{l.open}</TextLink>
      </div>
    </Disclosure>
  )
}

/** A percentage with its sign, to one digit. */
const percent = (n: number) => fmtPct(n, { digits: 1, signed: true })

const shares = (n: number) => fmtNumber(n, QUANTITY_DIGITS, 0)

/**
 * What the plan's sales come to, once: the cash, the tax change, the loss deduction and the two taxes
 * together, so nothing on the page has to be added up by the reader.
 */
function OrderSummary({ copy, params, input, result, plan, hasRate }: {
  copy: Copy
  params: CashRaiseParams
  input: CashRaiseInput
  result: CashRaiseResult
  plan: CashRaisePlan
  hasRate: boolean
}) {
  const s = copy.decision.summary
  const parts = raiseParts(plan, input, { targetKrw: params.targetKrw, needKrw: result.needKrw })
  const totals = gainTotals(saleYears(plan, input))
  const change = (krw: number) => {
    if (!hasRate && hasPicks(plan)) return <span className="text-ink-3">{copy.comparison.notComputed}</span>
    const effect = taxEffect(krw)
    return (
      <Measured copy={copy} picks={hasPicks(plan)} forced={hasForced(plan)}>
        {effect.kind === 'none' ? s.none : s[effect.kind](fmtKrw(effect.krw))}
      </Measured>
    )
  }
  return (
    <div className="mb-4">
      <StatStrip columns="sm-3">
        <Stat size="body-lg" label={s.raised} value={fmtKrw(parts.years.reduce((n, year) => n + year.krw, 0))} sub={s.need(fmtKrw(params.targetKrw), fmtKrw(parts.cashKrw))} />
        <Stat
          size="body-lg"
          label={s.loss}
          value={<Measured copy={copy} picks={hasPicks(plan)} forced={hasForced(plan)}><Signed value={totals.lossKrw} format={fmtKrw} /></Measured>}
          sub={<>
            {totals.lossPct != null ? s.lossHint(percent(totals.lossPct)) : hasPicks(plan) ? s.noLoss : null}
            {totals.gainKrw > 0 && <span className="block">{s.gains(fmtSigned(totals.gainKrw, fmtKrw))}</span>}
          </>}
        />
        <Stat size="body-lg" label={s.costs} value={<Measured copy={copy} picks={hasPicks(plan)} forced={hasForced(plan)}>{fmtKrw(plan.costsKrw)}</Measured>} sub={s.costsHint} />
        <Stat size="body-lg" label={s.total} value={change(taxAfterDeductionKrw(plan))} sub={s.totalHint} />
        <Stat size="body-lg" label={s.tax} value={change(plan.taxKrw)} sub={s.taxHint} />
        <Stat size="body-lg" label={s.deduction} value={change(-plan.deductionSavingKrw)} sub={s.deductionHint(plan.lossCarriedInto - 1)} />
      </StatStrip>
    </div>
  )
}

/** What the year's orders depend on: the last trade day, and no buying around a loss sale. */
function Conditions({ copy, language, year }: { copy: Copy; language: Language; year: SaleYear }) {
  const c = copy.decision.conditions
  const { lastDay, yearEnd, overseas, lossCount, noBuyUntil } = orderConditions(year)
  const day = fmtDateShort(lastDay, language)
  return (
    <Callout tone="warning" emphasis="soft" size="body" role="note">
      <p className="font-medium text-ink">{c.title}</p>
      <ul className="mt-1 list-disc space-y-1 pl-5">
        <li>{yearEnd ? c.yearEnd(day, year.year) : c.settles(day)}</li>
        {yearEnd && overseas && <li>{c.overseas}</li>}
        {noBuyUntil && <li>{c.noBuy(lossCount, fmtDateShort(noBuyUntil, language))}</li>}
      </ul>
    </Callout>
  )
}

/**
 * The orders for one account and one span of days, one row each. On a phone the held and left counts
 * move under the quantity and the gain under the amount, and below a wide screen the 52-week high moves
 * under the name, so the row fits without scrolling sideways.
 */
function OrderTable({ copy, language, group }: { copy: Copy; language: Language; group: OrderGroup }) {
  const d = copy.decision
  const s = copy.sales
  const gain = (row: SaleRow) => {
    if (row.gainKrw == null) return <span className="text-ink-3">{s.notComputed}</span>
    const pct = gainPct(row.proceedsKrw, row.gainKrw)
    return (
      <>
        <span className="block"><Signed value={row.gainKrw} format={fmtKrw} /></span>
        {pct != null && <span className="block text-ink-2">{percent(pct)}</span>}
      </>
    )
  }
  // In words and in no gain or loss colour: it compares prices, and must not read as the loss beside it.
  const below = (peak: PricePeak) => (peak.belowPct >= 0.05 ? d.peak.below(fmtPct(peak.belowPct, { digits: 1 })) : d.peak.at)
  const high = (peak: PricePeak) => (
    <span className="block text-label text-ink-3">
      <span className="whitespace-nowrap">{fmtMoney(peak.high, peak.currency)} ·</span> <span className="whitespace-nowrap">{fmtDateShort(peak.date, language)}</span>
      {peak.since && <span className="block">{d.peak.since(fmtDateShort(peak.since, language))}</span>}
    </span>
  )
  const peakCell = ({ position: { peak } }: SaleRow) =>
    peak ? <><span className="block text-ink-2">{below(peak)}</span>{high(peak)}</> : <span className="text-ink-3">{d.peak.none}</span>
  // A loss on the US return the won figure does not show still falls under the no-buying rule above.
  const hiddenLoss = (row: SaleRow) => row.usLoss === true && (row.gainKrw ?? 0) >= 0 && <span className="block text-label text-ink-3">{d.includesLoss}</span>
  // One width per column in every group, so the figures line up down the whole sheet.
  const wide = (text: string, width: string) => <span className={`inline-block ${width}`}>{text}</span>
  const columns: DataTableColumn<SaleRow>[] = [
    {
      key: 'holding',
      label: wide(d.columns.holding, 'md:w-36 xl:w-44'),
      render: (row) => (
        <>
          <span className="block break-words text-body font-medium text-ink">{row.position.name}</span>
          <PositionCell market={row.position.market} ticker={row.position.ticker} layout="ticker" />
          {row.washClear && <span className="mt-1 block break-keep text-label text-warning">{d.notBefore(fmtDateShort(row.washClear, language))}</span>}
          <span className="mt-1 block break-keep text-label text-ink-3 xl:hidden">
            <span className="whitespace-nowrap">{d.peak.short}</span>{' '}
            <span className="whitespace-nowrap text-ink-2">{row.position.peak ? below(row.position.peak) : d.peak.none}</span>
            {row.position.peak && high(row.position.peak)}
          </span>
        </>
      ),
    },
    {
      key: 'sell',
      label: wide(d.columns.sell, 'md:w-16'),
      align: 'right',
      nowrap: true,
      render: (row) => (
        <>
          <span className="block text-title font-medium leading-tight text-ink">{shares(row.quantity)}</span>
          <span className="block text-label text-ink-3 md:hidden">
            {row.left > 0 ? (
              <>
                <span className="block">{d.heldShort(shares(row.held))}</span>
                <span className="block">{d.leftShort(shares(row.left))}</span>
              </>
            ) : (
              <Badge tone="neutral">{d.sellAll}</Badge>
            )}
          </span>
        </>
      ),
    },
    { key: 'held', label: wide(d.columns.held, 'md:w-12'), align: 'right', nowrap: true, priority: 'secondary', render: (row) => shares(row.held) },
    { key: 'left', label: wide(d.columns.left, 'md:w-12'), align: 'right', nowrap: true, priority: 'secondary', render: (row) => (row.left === 0 ? <Badge tone="neutral">{d.sellAll}</Badge> : shares(row.left)) },
    {
      key: 'proceeds',
      label: wide(d.columns.proceeds, 'md:w-24'),
      align: 'right',
      nowrap: true,
      render: (row) => (
        <>
          <span className="block text-ink">{row.proceedsKrw == null ? <span className="text-ink-3">{s.valueUnknown}</span> : fmtKrw(row.proceedsKrw)}</span>
          <span className="block md:hidden">{gain(row)}{hiddenLoss(row)}</span>
        </>
      ),
    },
    { key: 'gain', label: wide(d.columns.gain, 'md:w-28'), align: 'right', nowrap: true, priority: 'secondary', render: (row) => <>{gain(row)}{hiddenLoss(row)}</> },
    { key: 'peak', label: wide(d.columns.peak, 'w-40'), align: 'right', nowrap: true, priority: 'tertiary', render: peakCell },
  ]
  const dates = d.dates(fmtDateShort(group.from, language), fmtDateShort(group.to, language))
  const account = `${group.account} · ${wrapperName(s, group.wrapper)}`
  return (
    <section>
      <SectionHeading level={3} subtitle={`${account} · ${d.group(group.rows.length, fmtKrw(group.proceedsKrw))}`}>{dates}</SectionHeading>
      {group.waitsFor.map((reason) => <Note key={reason} size="caption" tone={reason === 'wash_sale' ? 'warning' : 'muted'} spacing="above-1">{d.waitsFor[reason]}</Note>)}
      <div className="mt-2">
        <DataTable columns={columns} rows={group.rows} getRowKey={(row) => row.positionId} caption={`${dates} · ${account}`} size="caption" minWidth="0" />
      </div>
    </section>
  )
}

/** The answer first: the orders to place, by the days they can be placed on and the account. */
function OrderSheet({ copy, language, params, input, result, plan, hasRate }: {
  copy: Copy
  language: Language
  params: CashRaiseParams
  input: CashRaiseInput
  result: CashRaiseResult
  plan: CashRaisePlan
  hasRate: boolean
}) {
  const d = copy.decision
  const years = saleYears(plan, input)
  const name = copy.comparison.plans[plan.kind]
  const best = result.plans.length > 1 && bestMark(result.plans, hasRate).mark && plan.kind === result.best
  const overshoot = forcedOvershootKrw(plan, result.needKrw)
  if (!years.length) {
    // The shortfall banner above says how much is missing; no all-clear here.
    return <Card title={d.title} spacing="below"><EmptyState>{copy.sales.noneSellable}</EmptyState></Card>
  }
  return (
    <Card title={d.title} spacing="below">
      <Note size="caption" spacing="below-3">{best ? d.best[whyBest(result.plans, result.best)](name) : d.plan(name)}</Note>
      <OrderSummary copy={copy} params={params} input={input} result={result} plan={plan} hasRate={hasRate} />
      {overshoot > 0 && <Callout tone="info" spacing="mb-3">{copy.sales.forcedOvershoot(fmtKrw(overshoot))}</Callout>}
      {years.some((year) => year.forcedValueUnknown) && <Callout tone="warning" spacing="mb-3">{copy.sales.forcedUnknown}</Callout>}
      <div className="space-y-8">
        {years.map((year) => (
          <section key={year.year} className="space-y-5">
            {years.length > 1 && <SectionHeading level={3} subtitle={d.yearNote(year.rows.length, fmtKrw(year.proceedsKrw))}>{d.year(year.year)}</SectionHeading>}
            <Conditions copy={copy} language={language} year={year} />
            {orderGroups(year).map((group) => <OrderTable key={group.key} copy={copy} language={language} group={group} />)}
          </section>
        ))}
      </div>
      <Note spacing="above-3">{d.peak.note}</Note>
      <Note spacing="above-2">{copy.notes.notAdvice}</Note>
    </Card>
  )
}

const PART_ROWS: (keyof TaxParts)[] = ['usFederalKrw', 'niitKrw', 'stateKrw', 'krTaxKrw', 'krCreditForUsTaxKrw', 'usCreditForKrTaxKrw', 'totalKrw']
/** Credits lower the total, so they are shown as negative amounts. */
const CREDIT_PARTS = new Set<keyof TaxParts>(['krCreditForUsTaxKrw', 'usCreditForKrTaxKrw'])

/** Each year's tax by part, without and with the plan's sales: where the tax change comes from. */
function TaxBreakdown({ copy, plan, hasRate }: { copy: Copy; plan: CashRaisePlan; hasRate: boolean }) {
  const b = copy.breakdown
  const years = plan.years.filter((year) => year.picks.length > 0)
  if (!hasRate || !years.length) return null
  type Row = { part: keyof TaxParts; without: number; with: number }
  const signed = (part: keyof TaxParts, krw: number) => (CREDIT_PARTS.has(part) ? -krw : krw)
  const columns: DataTableColumn<Row>[] = [
    { key: 'part', label: b.columns.part, render: (row) => (row.part === 'totalKrw' ? <span className="font-medium">{b.parts[row.part]}</span> : b.parts[row.part]) },
    { key: 'without', label: b.columns.without, align: 'right', nowrap: true, priority: 'secondary', render: (row) => fmtKrw(signed(row.part, row.without)) },
    { key: 'with', label: b.columns.with, align: 'right', nowrap: true, render: (row) => fmtKrw(signed(row.part, row.with)) },
    { key: 'change', label: b.columns.change, align: 'right', nowrap: true, render: (row) => <Signed value={signed(row.part, row.with - row.without)} format={fmtKrw} /> },
  ]
  const creditFalls = years.some((year) => year.breakdown.with.krCreditForUsTaxKrw < year.breakdown.without.krCreditForUsTaxKrw - 1)
  return (
    <Fold title={b.title}>
      <Note spacing="below-3">{b.info}</Note>
      <div className="space-y-4">
        {years.map((year) => {
          // A part that is zero with and without the sales says nothing; the total always shows.
          const rows: Row[] = PART_ROWS.map((part) => ({ part, without: year.breakdown.without[part], with: year.breakdown.with[part] })).filter(
            (row) => row.part === 'totalKrw' || Math.abs(row.without) >= 1 || Math.abs(row.with) >= 1
          )
          return (
            <section key={year.year}>
              <SectionHeading level={3} size="sub">{b.heading(year.year)}</SectionHeading>
              <div className="mt-2">
                <DataTable columns={columns} rows={rows} getRowKey={(row) => row.part} caption={`${b.title} · ${b.heading(year.year)}`} size="caption" minWidth="20rem" />
              </div>
            </section>
          )
        })}
      </div>
      {creditFalls && <Note spacing="above-2">{b.creditFalls}</Note>}
      {hasForced(plan) && <Note spacing="above-2">{b.notComputed}</Note>}
    </Fold>
  )
}

/** A reason whose sentence every row of its group shares, with only the amount differing by row. */
const withAmount = (reason: RowReason) => ('krw' in reason ? reason : null)

/**
 * Why each holding is sold in its year, with the links that change the choice. Rows sold for one reason
 * sit under it, so the sentence is said once.
 */
function SaleReasons({ copy, language, params, input, result, plan, hasRate, href }: {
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
  const showDeduction = deductionMatters(result.plans, hasRate)
  type Row = { row: SaleRow; reason: RowReason }
  const sentence = (reason: RowReason) => {
    switch (reason.kind) {
      case 'put_first':
      case 'loss':
      case 'least_tax':
        return s.reasons[reason.kind]
      case 'other_year_washed':
      case 'same_either_year':
        return s.reasons[reason.kind](reason.year)
      default:
        return s.reasons.shared[reason.kind]
    }
  }
  const holding: DataTableColumn<Row> = {
    key: 'holding',
    label: s.columns.holding,
    render: ({ row }) => (
      <>
        <span className="block text-ink">{row.position.name}</span>
        <span className="block text-label text-ink-3">{accountName(row.position.brokerage, row.position.account)}</span>
        {row.longTermOn && <span className="block text-label text-warning">{s.shortTerm(fmtDateShort(row.longTermOn, language))}</span>}
      </>
    ),
  }
  const moved = (year: number): DataTableColumn<Row> => ({
    key: 'moved',
    label: s.reasons.moved(year),
    align: 'right',
    render: ({ reason }) => {
      const amount = withAmount(reason)
      if (!amount) return null
      const krw = amount.kind === 'cheaper_other' ? -amount.krw : amount.krw
      return (
        <>
          <span className="block">{taxWords(copy, krw)}</span>
          {showDeduction && Math.abs(amount.afterDeductionKrw - krw) >= 1 && (
            <span className="block text-label text-ink-3">{s.reasons.afterDeduction(taxWords(copy, amount.afterDeductionKrw))}</span>
          )}
        </>
      )
    },
  })
  const actions: DataTableColumn<Row> = {
    key: 'actions',
    label: s.columns.actions,
    render: ({ row }) => (
      <span className="flex flex-wrap items-center gap-x-3">
        {params.sellFirst.has(row.positionId) ? (
          <>
            <Badge tone="info">{s.putFirst}</Badge>
            <TextLink className="whitespace-nowrap" href={href(toggles.notFirst(params, row.positionId))}>{s.notFirst}</TextLink>
          </>
        ) : (
          <TextLink className="whitespace-nowrap" href={href(toggles.sellFirst(params, row.positionId))}>{s.sellFirst}</TextLink>
        )}
        <TextLink className="whitespace-nowrap" href={href(toggles.exclude(params, row.positionId))}>{s.exclude}</TextLink>
      </span>
    ),
  }
  const count = years.reduce((n, year) => n + year.rows.length, 0)
  // A choice made from a row here keeps the section open, so its undo stays in view.
  const open = years.some((year) => year.rows.some((row) => params.sellFirst.has(row.positionId)))
  return (
    <Fold title={copy.details.title} count={copy.details.count(count)} open={open}>
      <Scope copy={copy} params={params} input={input} href={href} />
      <div className="space-y-5">
        {years.map((year) => (
          <section key={year.year} className="space-y-4">
            {years.length > 1 && <SectionHeading level={3} size="sub">{s.yearHeading(year.year)}</SectionHeading>}
            {reasonGroups(plan, year, params.sellFirst).map((group) => {
              const amount = withAmount(group.reason)
              const text = sentence(group.reason)
              return (
                <div key={group.kind}>
                  <p className="text-caption text-ink-2">
                    <span className="font-medium text-ink">{copy.details.count(group.rows.length)}</span> · {text}
                  </p>
                  <div className="mt-1">
                    <DataTable
                      columns={amount ? [holding, moved(amount.year), actions] : [holding, actions]}
                      rows={group.rows}
                      getRowKey={({ row }) => row.positionId}
                      caption={text}
                      size="caption"
                      minWidth="0"
                    />
                  </div>
                </div>
              )
            })}
          </section>
        ))}
        {plan.moves.length > 0 && <Note>{s.reasons.info}</Note>}
      </div>
    </Fold>
  )
}

/** The lots behind each order, one closed disclosure per holding. */
function LotsSold({ copy, language, input, plan }: { copy: Copy; language: Language; input: CashRaiseInput; plan: CashRaisePlan }) {
  const s = copy.sales
  const years = saleYears(plan, input).filter((year) => year.rows.some((row) => row.lots.length > 0))
  if (!years.length) return null
  return (
    <Fold title={copy.details.lots} count={copy.details.count(years.reduce((n, year) => n + year.rows.filter((row) => row.lots.length > 0).length, 0))}>
      <div className="space-y-4">
        {years.map((year) => (
          <section key={year.year}>
            {years.length > 1 && <SectionHeading level={3} size="sub">{s.yearHeading(year.year)}</SectionHeading>}
            {byAccount(year.rows.filter((row) => row.lots.length > 0)).map((group) => (
              <div key={group.key} className="mt-2">
                <p className="text-caption font-medium text-ink-2">{s.account(group.name, wrapperName(s, group.wrapper), fmtKrw(group.proceedsKrw))}</p>
                {group.rows.map((row) => <LotDetail key={row.positionId} copy={s} language={language} row={row} />)}
              </div>
            ))}
          </section>
        ))}
      </div>
    </Fold>
  )
}

function CashSection({ copy, language, params, cash, counted, href }: {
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
    <Fold title={c.title} count={fmtKrw(counted)} open={params.excludedCash.size + params.includedCash.size > 0}>
      <DataTable columns={columns} rows={cash} getRowKey={(row) => row.id} caption={c.title} emptyMessage={c.empty} size="caption" />
      {cash.length > 0 && <Note spacing="above-2">{c.total(fmtKrw(counted))}</Note>}
      {cash.some((row) => row.derived) && <Note spacing="above-2">{c.derivedInfo}</Note>}
    </Fold>
  )
}

function NotComputedList({ copy, params, heldBack, href }: {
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
  if (rows.length === 0) return null
  return (
    <section className="mt-5">
      <SectionHeading level={3} size="sub" subtitle={n.info}>{n.title}</SectionHeading>
      <div className="mt-2">
        <DataTable columns={columns} rows={rows} getRowKey={(row) => row.id} caption={n.title} size="caption" />
      </div>
    </section>
  )
}

type LeftOutRow = { key: string; position: CashRaisePosition; reason: ReactNode; action: ReactNode; issue: boolean }

function UnsoldSection({ copy, language, params, input, plan, positions, href }: {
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
              {l.washSale(fmtDateShort(date, language))}
            </span>
          ))}
        </>
      ),
      // Sell first never overrides the wash-sale block; a holding put first that is still blocked gets its
      // undo here.
      action: params.sellFirst.has(row.positionId) ? (
        <TextLink href={href(toggles.notFirst(params, row.positionId))}>{copy.sales.notFirst}</TextLink>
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
  const notComputed = input.heldBack.filter((row) => NOT_COMPUTED.has(row.reason))
  const count = rows.length + notComputed.length
  const issues = rows.filter((row) => row.issue).length + notes.length
  // A choice made from a row here keeps the section open, so its undo stays in view.
  const open = rows.some((row) => !row.issue) || notComputed.some((row) => params.excluded.has(row.id) || params.sellFirst.has(row.id))

  const columns: DataTableColumn<LeftOutRow>[] = [
    { key: 'holding', label: l.columns.holding, render: (row) => <HoldingCell position={row.position} /> },
    { key: 'reason', label: l.columns.reason, render: (row) => row.reason },
    { key: 'actions', label: l.columns.actions, render: (row) => row.action ?? EMPTY_VALUE },
  ]
  return (
    <Fold title={l.title} count={l.count(count, issues)} open={open}>
      {count === 0 && notes.length === 0 && <EmptyState ok>{l.empty}</EmptyState>}
      {rows.length > 0 && <DataTable columns={columns} rows={rows} getRowKey={(row) => row.key} caption={l.title} size="caption" />}
      {blocked.length > 0 && <Note spacing="above-2">{l.heldQuantityInfo}</Note>}
      <NotComputedList copy={copy} params={params} heldBack={input.heldBack} href={href} />
      {notes.length > 0 && (
        <ul className="mt-3 list-disc space-y-1.5 pl-5 text-caption text-ink-2">
          {notes.map((note) => <li key={note}>{note}</li>)}
        </ul>
      )}
    </Fold>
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
    // With a plan on the page this line is already under the verdict.
    ...(input ? [] : [n.notAdvice]),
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
    <Fold title={n.title}>
      <ul className="list-disc space-y-1.5 pl-5 text-caption text-ink-2">
        {items.map((item) => <li key={item}>{item}</li>)}
      </ul>
    </Fold>
  )
}
