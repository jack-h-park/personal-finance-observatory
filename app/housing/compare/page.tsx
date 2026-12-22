import type { ReactNode } from 'react'
import { DataTable, type DataTableColumn } from '@/components/DataTable'
import { FormError } from '@/components/FormNotice'
import { Checkbox, Input, LabeledControl } from '@/components/form'
import { CardRow, KpiBand } from '@/components/layout'
import { LinkSegmentedControl } from '@/components/LinkChips'
import { OperatorDetails } from '@/components/OperatorDetails'
import { PageHeader } from '@/components/PageHeader'
import { PageTabs } from '@/components/PageTabs'
import { PartLine } from '@/app/housing/part-line'
import { Badge, Button, Callout, Card, Disclosure, EmptyState, MetricField, Note, SectionHeading, TextLink } from '@/components/ui'
import { getCashRaiseInput, type CashRaiseInput } from '@/lib/adapters/cash-raise-input'
import { getHousingBases } from '@/lib/adapters/housing-income'
import { periodChangeView } from '@/app/holdings/period-change-view'
import { getHoldings, portfolioToday } from '@/lib/adapters/portfolio-db'
import { ExclusionListError } from '@/lib/cash-raise/classify'
import { cashRaiseHref, parseCashRaiseParams } from '@/lib/cash-raise/params'
import { buildCashRaisePlans } from '@/lib/cash-raise/plan'
import { EMPTY_VALUE, fmtKrw, fmtNumber, fmtSigned } from '@/lib/format'
import { bonusReliance, rentCapacity, wonOrEmpty, type Capacity } from '@/lib/housing/affordable'
import { referenceReturnPct } from '@/lib/housing/reference-return'
import { compareHousing, fundingFrom, GLANCE_DEPOSITS_KRW, GLANCE_RETURNS_PCT, glanceKrw, glanceLoanKrw, glancePartial, glanceVerdict, jeonseAtAGlance, type CostLine, type Funding, type GlanceRow, type OptionCost } from '@/lib/housing/compare'
import { detailsChanged, glanceParams, glanceReturnHref, HOUSING_COMPARE_PATH, HOUSING_PATH, parseCompareParams, parseGlanceReturn, type CompareParams } from '@/lib/housing/params'
import { getHousingSettingsState } from '@/lib/housing/settings'
import type { Language } from '@/lib/i18n'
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
  const raw = await searchParams
  const params = parseCompareParams(raw, settings, today)
  const messages = params.unreadable.map(([key, text]) => copy.unreadable(LABEL_FOR[key] ? copy.form[LABEL_FOR[key]] : key, text))

  // The rent the cash flow covers, on the Affordable rent tab's default basis and saved spending.
  const bases = getHousingBases(new Date(), settings)
  const capacity = rentCapacity(bases.korea, { ratioPct: settings.ratioPct, expectedSpendKrw: settings.expectedSpendKrw > 0 ? settings.expectedSpendKrw : null })
  const ceiling: Ceiling = {
    krw: capacity.availableKrw,
    partialMonths: bases.koreaInfo.partial ? bases.koreaInfo.salaryMonths : null,
    capacity,
    expensesFromYear: bases.koreaInfo.expensesFrom === 'year',
  }

  // One planner input for the table and the listing; an unreadable exclusions list stops both.
  let input: CashRaiseInput | null = null
  let exclusionsError: string | null = null
  try {
    input = getCashRaiseInput({ today, includeIsa: false })
  } catch (error) {
    if (!(error instanceof ExclusionListError)) throw error
    exclusionsError = error.message
  }
  const policy = getTaxPolicyState().policy
  const fundWith = (p: CompareParams, targetKrw: number): Funding => {
    if (!input || !(targetKrw > 0)) return fundingFrom(null, 0, 0)
    const result = buildCashRaisePlans({
      input, policy, targetKrw, keepBackKrw: p.keepBackKrw, neededBy: p.neededBy,
      excluded: new Set(), sellFirst: new Set(), excludedCash: new Set(), includedCash: new Set(),
    })
    return fundingFrom(result, targetKrw, p.keepBackKrw)
  }
  const fund = (targetKrw: number) => fundWith(params, targetKrw)

  // The table reads settings and defaults only, so nothing typed into the listing form moves it.
  let glance: ReactNode = null
  if (exclusionsError == null) {
    const g = glanceParams(settings, today)
    const funding = new Map(GLANCE_DEPOSITS_KRW.map((d) => [d as number, fundWith(g, d - glanceLoanKrw(g, d))]))
    const returnPct = parseGlanceReturn(raw)
    glance = (
      <Glance
        copy={copy}
        affordable={housing.affordable}
        rows={jeonseAtAGlance(g, funding, ceiling.krw)}
        returnPct={returnPct}
        returnHref={(pct) => glanceReturnHref(raw, pct)}
        partial={glancePartial(g, funding)}
        ceiling={ceiling}
        years={g.years}
        language={language}
      />
    )
  }

  let body: ReactNode
  if (params.error) {
    body = <FormError messages={[cashRaise.errors[params.error]]} />
  } else if (exclusionsError != null) {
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
    if (!(params.depositKrw > 0) || !(params.rentKrw > 0)) {
      body = (
        <Card spacing="below">
          <EmptyState hint={copy.noDepositHint}>{copy.noDeposit}</EmptyState>
        </Card>
      )
    } else {
      const jeonse = fund(Math.max(params.depositKrw - params.loanKrw, 0))
      const wolse = fund(params.wolseDepositKrw)
      body = <Comparison copy={copy} params={params} ceiling={ceiling} jeonse={jeonse} wolse={wolse} today={today} />
    }
  }

  return (
    <>
      <PageHeader route="/housing/compare" language={language} title={housing.page.title} emphasis={housing.page.emphasis} subtitle={housing.page.subtitle} autoRefresh={false} />
      <PageTabs page="/housing" current="/housing/compare" language={language} />
      <SectionHeading spacing="mb-2">{copy.title}</SectionHeading>
      {glance}
      <ReferenceReturn copy={copy} />
      <SectionHeading spacing="mb-2">{copy.form.listing}</SectionHeading>
      <CompareForm copy={copy} params={params} detailsOpen={detailsChanged(params, settings, today)} />
      {messages.length > 0 && <FormError messages={messages} />}
      {body}
      <div className="space-y-1">
        <Note>{copy.returnNote}</Note>
        <Note>{copy.scopeNote}</Note>
      </div>
    </>
  )
}

function CompareForm({ copy, params, detailsOpen }: { copy: Copy; params: CompareParams; detailsOpen: boolean }) {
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
      <div className="flex flex-wrap items-end gap-x-4 gap-y-3">
        {field('D', f.deposit, won('D', params.depositKrw), 'numeric')}
        {field('d', f.wolseDeposit, won('d', params.wolseDepositKrw), 'numeric')}
        {field('R', f.rent, won('R', params.rentKrw), 'numeric')}
        {field('e', f.returnPct, num('e', params.returnPct), 'decimal', 'w-28')}
        <Button type="submit" variant="solid" size="md">{f.submit}</Button>
      </div>
      {/* Folded fields still submit, so the comparison always runs on every condition. */}
      <Disclosure variant="boxed" summary={f.details} defaultOpen={detailsOpen}>
        <div className="mt-3 space-y-4">
          <div>
            <Note weight="medium" spacing="below-2">{f.jeonse}</Note>
            <div className="flex flex-wrap items-end gap-x-4 gap-y-3">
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
              {field('conv', f.conversion, num('conv', params.conversionRatePct), 'decimal', 'w-28')}
            </div>
          </div>
          <div>
            <Note weight="medium" spacing="below-2">{f.assumptions}</Note>
            <div className="flex flex-wrap items-end gap-x-4 gap-y-3">
              {field('c', f.cashRate, num('c', params.cashRatePct), 'decimal', 'w-28')}
              {field('T', f.years, num('T', params.years), 'numeric', 'w-20')}
              {field('ins', f.insurance, num('ins', params.insuranceRatePct), 'decimal', 'w-28')}
              {field('loss', f.lossAllowance, num('loss', params.lossAllowancePct), 'decimal', 'w-28')}
              {field('keep', f.keep, won('keep', params.keepBackKrw), 'numeric')}
              <LabeledControl label={f.neededBy}>
                <Input id="housing-by" name="by" type="date" defaultValue={params.neededBy} className="w-44" />
              </LabeledControl>
            </div>
          </div>
        </div>
      </Disclosure>
    </form>
  )
}

type Ceiling = { krw: number | null; partialMonths: number | null; capacity: Capacity; expensesFromYear: boolean }

type AffordableCopy = ReturnType<typeof getPageCopy<'housing'>>['affordable']

/**
 * Each jeonse deposit priced as monthly rent at one return: a verdict against the rent the cash flow
 * covers, where that rent comes from, and a card per deposit saying how it is raised and what it costs.
 */
function Glance({ copy, affordable, rows, returnPct, returnHref, partial: why, ceiling, years, language }: {
  copy: Copy
  affordable: AffordableCopy
  language: Language
  rows: GlanceRow[]
  returnPct: number
  returnHref: (pct: number) => string
  partial: { saleTax: boolean; baseMissing: boolean }
  ceiling: Ceiling
  years: number
}) {
  const g = copy.glance
  const short$ = (krw: number) => glanceKrw(krw, language)
  const short = rows.some((r) => r.unfundedKrw > 0)
  const cellOf = (r: GlanceRow) => r.cells.find((c) => c.returnPct === returnPct) ?? r.cells[0]
  const partial = rows.some((r) => cellOf(r).partial)
  const verdict = glanceVerdict(rows, returnPct, ceiling.krw)
  const ceiling$ = ceiling.krw == null ? '' : short$(ceiling.krw)
  const verdictText = ceiling.krw == null ? g.ceilingNone
    : verdict == null ? affordable.lead.none
    : verdict.kind === 'all' ? g.verdictAll(ceiling$)
    : verdict.kind === 'none' ? g.verdictNone(short$(verdict.aboveKrw), ceiling$)
    : g.verdictUpTo(short$(verdict.coveredKrw), short$(verdict.aboveKrw), ceiling$)
  const reliance = bonusReliance(ceiling.capacity)
  const bonusText = reliance === 'all' ? g.bonusAll : reliance === 'part' ? g.bonusPart(short$(ceiling.capacity.bonusShareKrw!)) : null
  return (
    <>
      <Card accent spacing="below" title={g.title} action={partial ? <Badge tone="warning">{copy.options.partial}</Badge> : undefined}>
        <div className="flex flex-col gap-3">
          <Note>{g.intro}</Note>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="text-label text-ink-2">{g.returnLabel}</span>
            <LinkSegmentedControl
              label={g.returnLabel}
              current={String(returnPct)}
              items={GLANCE_RETURNS_PCT.map((r) => ({ key: String(r), label: `${r}%`, href: returnHref(r) }))}
            />
          </div>
          <Note size="caption">{g.returnHint}</Note>
          <p className="text-body font-medium text-ink">
            {verdictText}
            {ceiling.krw != null && ceiling.partialMonths != null ? ` ${g.ceilingPartial(ceiling.partialMonths)}` : null}
            {bonusText != null ? ` ${bonusText}` : null}
          </p>
          {ceiling.krw != null && <CeilingBasis copy={copy} affordable={affordable} ceiling={ceiling} amount={ceiling$} />}
          <Disclosure variant="link" size="caption" summary={g.how}>
            <div className="mt-2 flex flex-col gap-1">
              {short && <Note size="caption">{g.shortNote}</Note>}
              {why.saleTax && <Note size="caption">{g.partial}</Note>}
              {why.baseMissing && <Note size="caption">{g.baseMissing}</Note>}
              <Note size="caption">{g.assumptions(years)}</Note>
              <Note size="caption">{g.rounded}</Note>
            </div>
          </Disclosure>
        </div>
      </Card>
      <CardRow columns={2}>
        {rows.map((r) => <DepositCard key={r.depositKrw} copy={copy} row={r} cell={cellOf(r)} ceiling$={ceiling$} short$={short$} />)}
      </CardRow>
    </>
  )
}

/** Sales that realize losses can lower the year's tax, so the sale tax can be below zero. */
const lowersTax = (line: CostLine) => line.key === 'saleTax' && line.monthlyKrw != null && line.monthlyKrw < 0

/** One deposit: its monthly cost as rent, how far that is from the rent covered, how it is raised, what each part costs, and how to read it. */
function DepositCard({ copy, row, cell, ceiling$, short$ }: { copy: Copy; row: GlanceRow; cell: GlanceRow['cells'][number]; ceiling$: string; short$: (krw: number) => string }) {
  const g = copy.glance
  const raised = [
    { key: 'loan', label: g.loan, krw: row.loanKrw },
    { key: 'cash', label: g.cash, krw: row.cashKrw },
    { key: 'sold', label: g.sold, krw: row.soldKrw },
    { key: 'unfunded', label: g.unfunded, krw: row.unfundedKrw },
  ].filter((part) => part.krw > 0)
  const lines = cell.lines.filter((line) => line.monthlyKrw !== 0)
  const over = cell.overCeilingKrw
  return (
    <Card title={g.cardTitle(short$(row.depositKrw))} action={cell.partial ? <Badge tone="warning">{copy.options.partial}</Badge> : undefined}>
      <MetricField size="metric" label={g.asRent} value={short$(cell.monthlyKrw)} />
      <Note size="caption" spacing="above-2">{g.reading(short$(cell.monthlyKrw))}</Note>
      {over != null && (
        <Note size="caption" spacing="above-2">{over > 0 ? g.overCeiling(ceiling$, short$(over)) : g.underCeiling(ceiling$, short$(-over))}</Note>
      )}
      <div className="mt-4 flex flex-col gap-3">
        <div>
          <Note weight="medium" size="caption">{g.raised}</Note>
          <dl className="text-caption">
            {raised.map((part) => <PartLine key={part.key} label={part.label} value={short$(part.krw)} />)}
          </dl>
        </div>
        <div>
          <Note weight="medium" size="caption">{g.costTitle}</Note>
          <dl className="text-caption">
            {lines.map((line) => (
              <PartLine
                key={line.key}
                label={copy.lines[line.key]}
                value={line.monthlyKrw == null ? copy.options.notComputed : short$(line.monthlyKrw)}
                hint={lowersTax(line) ? copy.saleTaxLowers : undefined}
              />
            ))}
          </dl>
        </div>
      </div>
    </Card>
  )
}

/** Where the rent the cash flow covers comes from, to the won: the Affordable rent tab's 2023 basis. */
function CeilingBasis({ copy, affordable, ceiling, amount }: { copy: Copy; affordable: AffordableCopy; ceiling: Ceiling; amount: string }) {
  const g = copy.glance
  const c = ceiling.capacity
  const a = affordable
  const expensesNote = c.expensesSource === 'entered' ? g.basisSpendSaved : ceiling.expensesFromYear ? a.lead.expensesYear : null
  const showOrdinary = c.availableKrw != null && c.availableKrw > 0 && c.ordinaryKrw != null && c.bonusShareKrw != null
  return (
    <Disclosure variant="link" size="caption" summary={g.basisSummary(amount)}>
      <div className="mt-2 max-w-xl">
        <Note size="caption" spacing="below-2">{g.basisIntro(c.countedMonths)}</Note>
        <dl className="text-caption">
          <PartLine label={a.parts.earned} value={wonOrEmpty(c.earnedKrw)} />
          <PartLine label={a.parts.financial} value={wonOrEmpty(c.financialKrw)} />
          <PartLine label={a.lead.income} value={wonOrEmpty(c.incomeKrw)} strong />
          <PartLine label={`− ${a.lead.expenses}`} value={wonOrEmpty(c.expensesKrw)} hint={expensesNote ?? undefined} />
          <PartLine label={a.lead.available} value={c.availableKrw == null ? EMPTY_VALUE : fmtSigned(c.availableKrw, fmtKrw)} strong />
          {showOrdinary && <PartLine label={a.lead.ordinary} value={fmtSigned(c.ordinaryKrw!, fmtKrw)} hint={a.lead.ordinaryHint} />}
          {showOrdinary && <PartLine label={a.lead.bonusShare} value={fmtKrw(c.bonusShareKrw!)} hint={a.lead.bonusShareHint} />}
        </dl>
        <TextLink href={HOUSING_PATH}>{g.basisLink}</TextLink>
      </div>
    </Disclosure>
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
            hint={ceiling.krw == null ? copy.breakEven.ceilingNone : ceiling.partialMonths != null ? copy.breakEven.ceilingPartial(ceiling.partialMonths) : copy.breakEven.ceilingNote}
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
