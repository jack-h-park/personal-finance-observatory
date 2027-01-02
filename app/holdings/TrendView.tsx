import { PeriodChangeCard } from '@/components/PeriodChangeCard'
import { SnapshotTrendCard } from '@/components/SnapshotTrendCard'
import { DivergingBarList, RankedBarList } from '@/components/RankedBars'
import { HelpPopover } from '@/components/HelpPopover'
import { Columns, MiniStat, MiniStatGrid } from '@/components/layout'
import { Panel } from '@/components/card'
import { Label } from '@/components/metric'
import { Note, Signed } from '@/components/ui'
import { ShareBar } from '@/components/bars'
import type { getHoldings } from '@/lib/adapters/portfolio-db'
import { createMoneyFormatter } from '@/lib/currency'
import { getCurrencyPreferences } from '@/lib/currency-server'
import { fmtNumber, fmtPct } from '@/lib/format'
import { aggregateSecurities, concentration, gainContributors, securityWeights } from '@/lib/holdings-composition'
import type { Language } from '@/lib/i18n'
import { marketColor } from '@/lib/palette'
import { resolveBasis, resolvePeriod } from '@/lib/period-change'
import { positionHref } from '@/lib/position-url'
import { HOLDINGS_SNAPSHOT_PARAMS, holdingsSnapshotSelection } from '@/lib/snapshot-trend-navigation'
import { withParam } from '@/lib/table-filter'
import { getPageCopy } from '@/lib/ui-copy'
import { periodChangeView } from './period-change-view'

const BASE = '/holdings'

/**
 * How the whole portfolio has moved and what it is made of. Always every
 * holding: this tab has no search or filters.
 */
export async function TrendView({
  params,
  rows,
  language,
}: {
  params: Record<string, string | string[] | undefined>
  rows: ReturnType<typeof getHoldings>
  language: Language
}) {
  const copy = getPageCopy('holdings', language)
  const currencyPreferences = await getCurrencyPreferences()
  const money = createMoneyFormatter(currencyPreferences)
  const compositionCopy = copy.composition
  const securities = aggregateSecurities(rows)
  const topSecurities = securityWeights(securities).slice(0, 10)
  const concentrationNow = concentration(securities)
  const contributors = gainContributors(securities)
  const krw = (value: number) => money(value, 'KRW')
  const securityItem = (s: { key: string; market: string; ticker: string; name: string }) => ({ key: s.key, label: s.name, href: positionHref(s.market, s.ticker) })
  // The period change card's own parameters (?chg=, ?basis=).
  const changePeriod = resolvePeriod(params.chg)
  const changeBasis = resolveBasis(params.basis)

  return (
    <div className="space-y-4 [&>.grid>*]:min-w-0">
      <PeriodChangeCard
        view={periodChangeView(changePeriod, changeBasis, rows)}
        period={changePeriod}
        basis={changeBasis}
        copy={copy.periodChange}
        language={language}
        currencyPreferences={currencyPreferences}
        money={krw}
        href={(param, value) => withParam(BASE, params, param, (param === 'chg' ? value === '1d' : value === 'actual') ? null : value)}
      />
      <SnapshotTrendCard
        language={language}
        currencyPreferences={currencyPreferences}
        selection={holdingsSnapshotSelection(params)}
        hrefFor={(key, value) => withParam(BASE, params, HOLDINGS_SNAPSHOT_PARAMS[key], value)}
      />
      <Columns columns="lg-3" gap={3}>
        <Panel pad="md" layout="stack-2">
          <Label size="micro" className="flex items-center">
            {compositionCopy.topTitle}
            <HelpPopover>{compositionCopy.topInfo}</HelpPopover>
          </Label>
          {topSecurities.length ? (
            <RankedBarList
              items={topSecurities.map((s) => ({ ...securityItem(s), value: s.pct, valueText: fmtPct(s.pct, { digits: 1 }), color: marketColor(s.market) }))}
            />
          ) : (
            <Note size="caption">{compositionCopy.empty}</Note>
          )}
        </Panel>
        <Panel pad="md" layout="stack-2">
          <Label size="micro" className="flex items-center">
            {compositionCopy.concentrationTitle}
            <HelpPopover>{compositionCopy.concentrationInfo}</HelpPopover>
          </Label>
          {concentrationNow ? (
            <>
              <MiniStatGrid columns={3}>
                <MiniStat label={compositionCopy.top5} value={fmtPct(concentrationNow.top5Pct, { digits: 1 })} />
                <MiniStat label={compositionCopy.top10} value={fmtPct(concentrationNow.top10Pct, { digits: 1 })} />
                <MiniStat
                  label={compositionCopy.effective}
                  value={compositionCopy.effectiveValue(fmtNumber(concentrationNow.effectiveCount, 1), fmtNumber(concentrationNow.count))}
                />
              </MiniStatGrid>
              <ShareBar
                ariaHidden
                height="md"
                segments={[
                  { key: 'top5', pct: concentrationNow.top5Pct, className: 'bg-info' },
                  { key: 'next5', pct: concentrationNow.top10Pct - concentrationNow.top5Pct, className: 'bg-ink-3' },
                ]}
              />
              <div className="flex flex-wrap gap-x-4 text-label text-ink-3" aria-hidden="true">
                <span className="inline-flex items-center gap-1.5">
                  <span aria-hidden className="h-2 w-2 rounded-pill bg-info" />
                  {compositionCopy.barTop5}
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span aria-hidden className="h-2 w-2 rounded-pill bg-ink-3" />
                  {compositionCopy.barNext5}
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span aria-hidden className="h-2 w-2 rounded-pill bg-line-subtle" />
                  {compositionCopy.barRest}
                </span>
              </div>
            </>
          ) : (
            <Note size="caption">{compositionCopy.empty}</Note>
          )}
        </Panel>
        <Panel pad="md" layout="stack-2">
          <Label size="micro" className="flex items-center">
            {compositionCopy.gainTitle}
            <HelpPopover>{compositionCopy.gainInfo}</HelpPopover>
          </Label>
          <span className="block text-label text-ink-3">{compositionCopy.gainers}</span>
          {contributors.gainers.length ? (
            <DivergingBarList
              items={contributors.gainers.map((s) => ({ ...securityItem(s), value: s.gain, valueText: <Signed value={s.gain} format={krw} /> }))}
            />
          ) : (
            <Note size="caption">{compositionCopy.noGainers}</Note>
          )}
          <span className="block pt-1 text-label text-ink-3">{compositionCopy.losers}</span>
          {contributors.losers.length ? (
            <DivergingBarList
              items={contributors.losers.map((s) => ({ ...securityItem(s), value: s.gain, valueText: <Signed value={s.gain} format={krw} /> }))}
            />
          ) : (
            <Note size="caption">{compositionCopy.noLosers}</Note>
          )}
        </Panel>
      </Columns>
    </div>
  )
}
