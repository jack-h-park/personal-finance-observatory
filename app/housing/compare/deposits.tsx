import { PlaceholderLines, SectionSkeleton } from '@/components/PageSkeleton'
import { CardRow } from '@/components/layout'
import { LinkSegmentedControl } from '@/components/LinkChips'
import { PartLine } from '@/app/housing/part-line'
import type { PlanInput } from '@/app/housing/compare/plan-input'
import { Badge, Card, Disclosure, MetricField, Note, TextLink } from '@/components/ui'
import { EMPTY_VALUE, fmtKrw, fmtSigned } from '@/lib/format'
import { bonusReliance, wonOrEmpty, type Capacity } from '@/lib/housing/affordable'
import { GLANCE_DEPOSITS_KRW, GLANCE_RETURNS_PCT, glanceKrw, glanceLoanKrw, glanceGroups, glancePartial, jeonseAtAGlance, type CostLine, type Funding, type GlanceRow } from '@/lib/housing/compare'
import { housingFunding, type FundingSource } from '@/lib/housing/funding'
import { rangePosition, type IncentiveSpread, type RentRange } from '@/lib/housing/rent-range'
import { glanceParams, glanceReturnHref, HOUSING_PATH, parseGlanceReturn } from '@/lib/housing/params'
import type { HousingSettings } from '@/lib/housing/settings'
import type { Language } from '@/lib/i18n'
import type { TaxPolicy } from '@/lib/tax-policy'
import type { getPageCopy } from '@/lib/ui-copy'

export type Copy = ReturnType<typeof getPageCopy<'housing'>>['compare']

/**
 * The deposits at a glance, once their funding is known. It reads settings and defaults only, so
 * nothing typed into the listing form moves it. Nothing shows when the exclusions list cannot be
 * read: the listing section says why.
 */
export async function DepositSection({ copy, affordable, plan, policy, settings, today, raw, ceiling, language, fund = housingFunding }: {
  copy: Copy
  affordable: AffordableCopy
  plan: Promise<PlanInput>
  policy: TaxPolicy
  settings: HousingSettings
  today: string
  raw: Record<string, string | string[] | undefined>
  ceiling: Ceiling
  language: Language
  fund?: FundingSource
}) {
  const read = await plan
  if (read.input == null) return null
  const g = glanceParams(settings, today)
  const funding = new Map<number, Funding>()
  // One after another: each long calculation lets other requests in before it starts.
  for (const d of GLANCE_DEPOSITS_KRW) {
    funding.set(d, await fund({ input: read.input, policy, targetKrw: d - glanceLoanKrw(g, d), keepBackKrw: g.keepBackKrw, neededBy: g.neededBy }))
  }
  return (
    <Glance
      copy={copy}
      affordable={affordable}
      rows={jeonseAtAGlance(g, funding)}
      returnPct={parseGlanceReturn(raw)}
      returnHref={(pct) => glanceReturnHref(raw, pct)}
      partial={glancePartial(g, funding)}
      ceiling={ceiling}
      years={g.years}
      language={language}
    />
  )
}

/** The section's shape while its figures are worked out: one status says so, the cards only hold the place. */
export function DepositFallback({ copy }: { copy: Copy }) {
  const g = copy.glance
  return (
    <>
      <Card accent spacing="below" title={g.title}>
        <div className="flex flex-col gap-3">
          <Note>{g.intro}</Note>
          <SectionSkeleton label={g.calculating} lines={4} />
        </div>
      </Card>
      <CardRow columns={2}>
        {GLANCE_DEPOSITS_KRW.map((d) => <Card key={d}><PlaceholderLines lines={16} /></Card>)}
      </CardRow>
    </>
  )
}

/** `krw` is the average rent covered, `range` the span the cards are judged by; no range when nothing is covered or it is unknown. */
export type Ceiling = { krw: number | null; range: RentRange | null; incentives: IncentiveSpread | null; partialMonths: number | null; capacity: Capacity; yearNotes: string[] }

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
  const range = ceiling.range
  const groups = range && glanceGroups(rows, returnPct, range)
  const verdicts = groups ? ([['below', g.verdictBelow], ['within', g.verdictWithin], ['above', g.verdictAbove]] as const).flatMap(([kind, text]) => (groups[kind].length ? [text(groups[kind].map(short$).join(' · '))] : [])) : []
  const headline = ceiling.krw == null ? g.ceilingNone : range == null ? affordable.lead.none : g.rangeIs(short$(range.lowKrw), short$(range.highKrw))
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
            {headline}
            {ceiling.krw != null && ceiling.partialMonths != null ? ` ${g.ceilingPartial(ceiling.partialMonths)}` : null}
          </p>
          {verdicts.length > 0 && (
            <ul className="flex flex-col gap-1 text-body text-ink-2">
              {verdicts.map((text) => <li key={text}>{text}</li>)}
            </ul>
          )}
          {range && <Note size="caption">{ceiling.incentives ? g.rangeWhy : g.rangeWhyPlain}{bonusText != null ? ` ${bonusText}` : null}</Note>}
          {ceiling.krw != null && <CeilingBasis copy={copy} affordable={affordable} ceiling={ceiling} short$={short$} />}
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
        {rows.map((r) => <DepositCard key={r.depositKrw} copy={copy} row={r} cell={cellOf(r)} range={range} short$={short$} />)}
      </CardRow>
    </>
  )
}

/** Sales that realize losses can lower the year's tax, so the sale tax can be below zero. */
export const lowersTax = (line: CostLine) => line.key === 'saleTax' && line.monthlyKrw != null && line.monthlyKrw < 0

/** One deposit: its monthly cost as rent, where that falls against the range of rent covered, how it is raised, what each part costs, and how to read it. */
function DepositCard({ copy, row, cell, range, short$ }: { copy: Copy; row: GlanceRow; cell: GlanceRow['cells'][number]; range: RentRange | null; short$: (krw: number) => string }) {
  const g = copy.glance
  const raised = [
    { key: 'loan', label: g.loan, krw: row.loanKrw },
    { key: 'cash', label: g.cash, krw: row.cashKrw },
    { key: 'sold', label: g.sold, krw: row.soldKrw },
    { key: 'unfunded', label: g.unfunded, krw: row.unfundedKrw },
  ].filter((part) => part.krw > 0)
  const lines = cell.lines.filter((line) => line.monthlyKrw !== 0)
  const at = range && rangePosition(cell.monthlyKrw, range)
  return (
    <Card title={g.cardTitle(short$(row.depositKrw))} action={cell.partial ? <Badge tone="warning">{copy.options.partial}</Badge> : undefined}>
      <MetricField size="metric" label={g.asRent} value={short$(cell.monthlyKrw)} />
      <Note size="caption" spacing="above-2">{g.reading(short$(cell.monthlyKrw))}</Note>
      {range && at && (
        <Note size="caption" spacing="above-2">
          {at.kind === 'above' ? g.aboveRange(short$(range.highKrw), short$(at.gapKrw))
            : at.kind === 'below' ? g.belowRange(short$(range.lowKrw), short$(at.gapKrw))
            : g.withinRange(short$(range.lowKrw), short$(range.highKrw))}
        </Note>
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
function CeilingBasis({ copy, affordable, ceiling, short$ }: { copy: Copy; affordable: AffordableCopy; ceiling: Ceiling; short$: (krw: number) => string }) {
  const g = copy.glance
  const c = ceiling.capacity
  const a = affordable
  const expensesNote = c.expensesSource === 'entered' ? g.basisSpendSaved : ceiling.yearNotes.join(' ')
  const showOrdinary = c.availableKrw != null && c.availableKrw > 0 && c.ordinaryKrw != null && c.bonusShareKrw != null
  return (
    <Disclosure variant="link" size="caption" summary={ceiling.range ? g.basisSummary(short$(ceiling.range.lowKrw), short$(ceiling.range.highKrw)) : g.how}>
      <div className="mt-2 max-w-xl">
        <Note size="caption" spacing="below-2">{g.basisIntro(c.countedMonths)}</Note>
        <dl className="text-caption">
          <PartLine label={a.parts.earned} value={wonOrEmpty(c.earnedKrw)} hint={ceiling.incentives ? a.lead.incentives(ceiling.incentives.payments, fmtKrw(ceiling.incentives.averageKrw)) : undefined} />
          <PartLine label={a.parts.financial} value={wonOrEmpty(c.financialKrw)} />
          <PartLine label={a.lead.income} value={wonOrEmpty(c.incomeKrw)} strong />
          <PartLine label={`− ${a.lead.expenses}`} value={wonOrEmpty(c.expensesKrw)} hint={expensesNote || undefined} />
          <PartLine label={a.lead.available} value={c.availableKrw == null ? EMPTY_VALUE : fmtSigned(c.availableKrw, fmtKrw)} strong />
          {showOrdinary && c.reinvestedKrw != null && <PartLine label={a.lead.reinvested} value={fmtSigned(c.reinvestedKrw, fmtKrw)} hint={a.lead.reinvestedHint} />}
          {ceiling.range && ceiling.incentives && <PartLine label={g.basisLow} value={fmtKrw(ceiling.range.lowKrw)} hint={a.range.paidIn(fmtKrw(ceiling.incentives.low.krw), ceiling.incentives.low.year)} />}
          {showOrdinary && <PartLine label={a.lead.ordinary} value={fmtSigned(c.ordinaryKrw!, fmtKrw)} hint={a.lead.ordinaryHint} />}
          {showOrdinary && <PartLine label={a.lead.bonusShare} value={fmtKrw(c.bonusShareKrw!)} hint={a.lead.bonusShareHint} />}
        </dl>
        <TextLink href={HOUSING_PATH}>{g.basisLink}</TextLink>
      </div>
    </Disclosure>
  )
}
