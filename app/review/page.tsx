import { DataTable } from '@/components/DataTable'
import { PageHeader } from '@/components/PageHeader'
import { Card, EmptyState, Note, Panel, Signed } from '@/components/ui'
import { getOperationalHealth, getPortfolioReview, type ReviewPosition } from '@/lib/adapters/portfolio-db'
import { EMPTY_VALUE, fmtNumber, fmtPct, fmtQuantity } from '@/lib/format'
import { createMoneyFormatter } from '@/lib/currency'
import { getCurrencyPreferences } from '@/lib/currency-server'
import { getGlossary } from '@/lib/glossary'
import { getLanguage } from '@/lib/i18n-server'
import { reviewLinkedIssues } from '@/lib/header-status'
import { getPageCopy } from '@/lib/ui-copy'
import { signTone } from '@/lib/tone'
import { routeMetadata, routeSection } from '@/lib/page-names'
import { CardRow, Stat, StatStrip } from '@/components/layout'
import { ProgressBar } from '@/components/bars'
import { PositionCell } from '@/components/PositionCell'

export const dynamic = 'force-dynamic'
export const generateMetadata = routeMetadata('/review')

type ReviewCopy = ReturnType<typeof getPageCopy<'review'>>

function PositionTable({
  rows,
  caption,
  mode,
  copy,
  money,
}: {
  rows: ReviewPosition[]
  /** The title of the card the table sits in, as its sr-only caption. */
  caption: string
  mode: 'gain' | 'loss' | 'term' | 'missing'
  copy: ReviewCopy
  money: (value: number | null | undefined, currency?: string | null | undefined) => string
}) {
  if (rows.length === 0) return <EmptyState ok>{copy.noRows}</EmptyState>
  return (
    <DataTable
      caption={caption}
      rows={rows}
      columns={[
        { key: 'ticker', label: copy.columns.position, render: (r) => <PositionCell market={r.market} ticker={r.ticker} name={r.name} /> },
        { key: 'account_count', label: copy.columns.accounts, align: 'right', render: (r) => fmtNumber(r.account_count) },
        { key: 'quantity', label: copy.columns.quantity, align: 'right', render: (r) => fmtQuantity(r.quantity, 4) },
        { key: 'native_market_value', label: copy.columns.market, align: 'right', render: (r) => (r.native_market_value == null ? EMPTY_VALUE : money(r.native_market_value, r.currency)) },
        { key: 'base_market_value', label: copy.columns.baseMarket, align: 'right', render: (r) => (r.base_market_value == null ? EMPTY_VALUE : money(r.base_market_value)) },
        {
          key: 'base_unrealized_gl',
          label: mode === 'term' ? copy.columns.shortPct : copy.columns.baseGl,
          align: 'right',
          render: (r) => (mode === 'term' ? fmtPct(r.short_term_ratio) : <Signed value={r.base_unrealized_gl} format={(m) => money(m, 'KRW')} />),
        },
        {
          key: 'base_unrealized_gl_pct',
          label: mode === 'missing' ? copy.columns.lots : copy.columns.glPct,
          align: 'right',
          render: (r) => (mode === 'missing' ? fmtNumber(r.lot_count) : fmtPct(r.base_unrealized_gl_pct)),
        },
      ]}
    />
  )
}

export default async function ReviewPage() {
  const language = await getLanguage()
  const money = createMoneyFormatter(await getCurrencyPreferences())
  const copy = getPageCopy('review', language)
  const glossary = getGlossary(language)
  const review = getPortfolioReview()
  const operational = getOperationalHealth()
  const totalReturnPct =
    review.totals.base_cost > 0 ? (review.totals.base_unrealized_gl / review.totals.base_cost) * 100 : 0
  const readiness = reviewLinkedIssues(copy, operational.staleItems.length)

  return (
    <>
      <PageHeader
        eyebrow={routeSection('/review', language)}
        title={copy.title}
        emphasis={copy.emphasis}
        subtitle={copy.subtitle}
        status={readiness.status}
      />

      {/* No hero. The market value that used to headline this page is the same
          number the overview leads with, so the reader met it twice and learned
          nothing the second time. What is left is what only this page frames:
          how many positions, how they split, and how much needs attention. */}
      <div id="review-summary" className="mb-5">
        <StatStrip columns="sm-3">
          <Stat label={copy.positions} value={fmtNumber(review.totals.position_count)} sub={copy.accounts(fmtNumber(review.totals.account_count))} />
          <Stat
            label={copy.positiveNegative}
            value={`${fmtNumber(review.totals.positive_positions)} / ${fmtNumber(review.totals.negative_positions)}`}
            sub={copy.positionsByResult}
          />
          <Stat
            label={copy.unrealizedGl}
            info={glossary.unrealizedGl.description}
            value={money(review.totals.base_unrealized_gl)}
            sub={fmtPct(totalReturnPct)}
            tone={signTone(review.totals.base_unrealized_gl)}
          />
        </StatStrip>
      </div>

      <Panel as="p" bordered={false} text="label-note" spacing="mb-5">{copy.readOrder}</Panel>

      <Card title={copy.concentration} spacing="below">
        <div className="grid gap-3 text-caption">
          <div className="flex items-center justify-between">
            <span className="text-ink-3">{copy.topShare(1)}</span>
            <span className="font-medium tabular-nums text-ink">{fmtPct(review.concentration.top1Share)}</span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-ink-3">{copy.topShare(5)}</span>
            <span className="font-medium tabular-nums text-ink">{fmtPct(review.concentration.top5Share)}</span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-ink-3">{copy.topShare(10)}</span>
            <span className="font-medium tabular-nums text-ink">{fmtPct(review.concentration.top10Share)}</span>
          </div>
          <ProgressBar pct={review.concentration.top5Share} tone="info" track="sunken" roundedFill />
        </div>
        <Note spacing="above-2">{copy.concentrationBasis}</Note>
      </Card>

      <CardRow>
        <Card title={copy.topGains}>
          <PositionTable rows={review.topGainers} caption={copy.topGains} mode="gain" copy={copy} money={money} />
        </Card>
        <Card title={copy.topLosses}>
          <PositionTable rows={review.topLosers} caption={copy.topLosses} mode="loss" copy={copy} money={money} />
        </Card>
      </CardRow>

      <CardRow spacing="none">
        <Card title={copy.shortTermHeavy}>
          <PositionTable rows={review.shortTermHeavy} caption={copy.shortTermHeavy} mode="term" copy={copy} money={money} />
        </Card>
        <Card title={copy.missingMarketValue} issues={{ count: review.noMarketValue.length }}>
          <PositionTable rows={review.noMarketValue} caption={copy.missingMarketValue} mode="missing" copy={copy} money={money} />
        </Card>
      </CardRow>
    </>
  )
}
