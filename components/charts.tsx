'use client'

import { FINANCE_ASSET_CLASSES, type FinanceAssetClass } from '@/lib/domain/assets/overview'
import { useEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Line,
  LineChart,
  ReferenceArea,
  ReferenceLine,
  ResponsiveContainer,
  Legend,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { ASSET_CLASS_COLOR, CHILDREN_COLOR, marketColor } from '@/lib/palette'
import { EMPTY_VALUE, fmtDateShort, fmtMonth, fmtSigned, localeFor } from '@/lib/format'
import type { CumulativeEffectPoint, DailyChangePoint } from '@/lib/daily-change'
import { axisTick, hasPlottablePoint, tooltipValue, type ChartUnit } from '@/lib/chart-format'
import type { Language } from '@/lib/i18n'
import { EmptyState, LegendItem, TextLink } from '@/components/ui'
import { useViewPush } from '@/components/view-navigation'
import { orderedDragRange, rangeHref } from '@/lib/range-selection'

const AXIS = { fontSize: 10, fill: 'var(--text-tertiary)' }

// Brand 4-color cycle for `multicolor` bars — one solid color per bar (no
// per-bar gradient). Used on time-series trends to carry the brand identity
// without sacrificing readability. Categorical charts keep a single `color`.
// Exported for tests/chart-colors.test.ts only.
export const BRAND_BARS = ['var(--brand-pink)', 'var(--brand-purple)', 'var(--brand-blue)', 'var(--chart-cyan)']
/**
 * The tooltip's surface. Four charts declared this object inline, so a change
 * to the chrome meant finding all four.
 */
const TOOLTIP_SURFACE = {
  background: 'var(--bg-raised)',
  border: '1px solid var(--border-default)',
  boxShadow: 'var(--shadow-popover)',
  borderRadius: 6,
  fontSize: 12,
} as const

/**
 * Default tooltip text. Recharts paints each item in its series colour, and
 * series colours are marks, not text: values take ink, the date takes tertiary.
 */
const TOOLTIP_ITEM = { color: 'var(--text-primary)' } as const
const TOOLTIP_LABEL = { color: 'var(--text-tertiary)' } as const

/** A line chart's hover cursor. Recharts' default #ccc barely shows on a light card. */
const LINE_CURSOR = { stroke: 'var(--text-tertiary)', strokeDasharray: '3 3' } as const

/**
 * A series name in a tooltip or legend: ink-2 text after a dot in the series
 * colour. The shared LegendItem, so chart and table legends draw one dot.
 */
function SeriesName({ color, children }: { color: string; children: ReactNode }) {
  return (
    <LegendItem color={color} tone="ink-2">
      {children}
    </LegendItem>
  )
}

/** A legend entry's name in ink-2; the legend's own square keeps the series colour. */
const legendName = (name: string) => <span style={{ color: 'var(--text-secondary)' }}>{name}</span>

/**
 * The chart contract, shared by all five charts: raw values in `unit`, short
 * ticks on the Y axis, the full amount in the tooltip.
 */
type ChartContract = {
  unit: ChartUnit
  language: Language
  /** Shown instead of the chart when no series has a finite value. */
  emptyMessage: ReactNode
}

const tickFormatter = (unit: ChartUnit, language: Language) => (value: number) => axisTick(value, unit, language)

/**
 * Percent ticks print whole percents, so a half-percent step would repeat a
 * label (0.5% and 1% both read "1%"). Percent axes ask recharts for integer ticks.
 */
const integerTicks = (unit: ChartUnit, allowDecimals?: boolean) => (unit.kind === 'percent' ? false : allowDecimals)

const tooltipFormatter = (unit: ChartUnit, language: Language) => (value: number, name: string) =>
  [tooltipValue(value, unit, language), name] as [string, string]

/** One item of the payload Recharts hands a tooltip's `content`. */
type TooltipItem = { name?: string | number; value?: unknown; color?: string; dataKey?: unknown; payload?: Record<string, unknown> }

/**
 * The tooltip of a chart with several series: the label, then one row per
 * series, its name after a dot in its colour and its value in ink.
 *
 * Recharts' default content shows an item's name only when the formatter
 * returns a string or number, so a coloured dot cannot go through `formatter`:
 * the names vanish. Rows keep Recharts' order and, like the default, skip an
 * item with no value. Exported for tests/chart-colors.test.ts only.
 */
export function SeriesTooltip({
  active,
  label,
  payload,
  unit,
  language,
  partial,
}: {
  active?: boolean
  label?: ReactNode
  payload?: readonly TooltipItem[]
  unit: ChartUnit
  language: Language
  /** A row whose `payload[partial.key]` is true adds `partial.label` to the title: a period still in progress. */
  partial?: { key: string; label: string }
}) {
  if (!active || !payload?.length) return null
  const rows = payload.filter((item) => item.value != null && item.name != null)
  const title = partial && payload[0]?.payload?.[partial.key] ? <>{label} · {partial.label}</> : label
  return (
    <div style={{ ...TOOLTIP_SURFACE, padding: '6px 8px' }}>
      <div style={{ marginBottom: 4, ...TOOLTIP_LABEL }}>{title}</div>
      {rows.map((item, i) => (
        <div key={`${String(item.dataKey ?? item.name)}-${i}`} style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
          <SeriesName color={item.color ?? 'var(--text-tertiary)'}>{item.name}</SeriesName>
          <span style={{ ...TOOLTIP_ITEM, fontVariantNumeric: 'tabular-nums' }}>{tooltipValue(Number(item.value), unit, language)}</span>
        </div>
      ))}
    </div>
  )
}

// marketColor lives in lib/palette.ts with the other chart colours. This
// re-export has no reader left and is kept for one release only; import it
// from '@/lib/palette'.
export { marketColor }

/** TrendBarChart's default `barColorMap`. Exported for tests/chart-colors.test.ts only. */
export const MARKET_BARS: Record<string, string> = Object.fromEntries(
  ['KR', 'US', 'CRYPTO', 'KRW', 'USD'].map((key) => [key, marketColor(key)])
)

/**
 * How a TrendBarChart bar is painted while one bar is selected, or with no
 * selection (`plain`). The selected bar keeps its full fill and takes an ink
 * outline. The others fade their fill and keep a 1px edge in their own colour,
 * at full strength: the edge holds the 3:1 a chart mark needs on the card. No
 * single fill opacity could, because the palette sits just above 3:1 at full
 * strength (brand pink needs 0.99 in the light theme, brand blue 0.95), so any
 * fade that reads as a fade drops below it. Exported for
 * tests/chart-colors.test.ts only.
 */
export function barCellPaint(fill: string, state: 'plain' | 'selected' | 'dimmed') {
  if (state === 'selected') return { fill, fillOpacity: 1, stroke: 'var(--text-primary)', strokeWidth: 1.5 }
  if (state === 'dimmed') return { fill, fillOpacity: 0.25, stroke: fill, strokeWidth: 1 }
  return { fill, fillOpacity: 1, stroke: undefined, strokeWidth: 0 }
}

export function TrendBarChart({
  data,
  xKey,
  yKey,
  color = 'var(--brand-blue)',
  multicolor = false,
  height = 180,
  selectedKey,
  onBarSelect,
  xTickFormatter,
  xAxisInterval,
  xAxisHeight = 30,
  xTickAngle = 0,
  barColorKey,
  barColorMap = MARKET_BARS,
  allowDecimals = false,
  yAxisLabel,
  valueName,
  unit,
  language,
  emptyMessage,
}: ChartContract & {
  data: Record<string, unknown>[]
  xKey: string
  yKey: string
  /** The series name in the tooltip, in the page language. */
  valueName: string
  color?: string
  // Cycle each bar through the brand palette (pink→purple→blue→cyan). Leave off
  // for categorical charts that encode meaning with a single deliberate color.
  multicolor?: boolean
  height?: number
  // Cross-filter affordance: when set, the bar whose xKey value === selectedKey is
  // drawn at full opacity with an ink outline and the rest are dimmed (barCellPaint);
  // clicking any bar calls onBarSelect with that bar's xKey value. Omitting both
  // keeps the chart a plain read-only trend.
  selectedKey?: string
  onBarSelect?: (key: string) => void
  xTickFormatter?: (value: string) => string
  xAxisInterval?: number | 'preserveStart' | 'preserveEnd' | 'preserveStartEnd' | 'equidistantPreserveStart'
  xAxisHeight?: number
  xTickAngle?: number
  barColorKey?: string
  barColorMap?: Record<string, string>
  allowDecimals?: boolean
  yAxisLabel?: string
}) {
  if (!hasPlottablePoint(data, [yKey])) return <EmptyState>{emptyMessage}</EmptyState>
  const interactive = !!onBarSelect
  const hasSelection = selectedKey != null && selectedKey !== ''
  const chartData = data.map((d) => {
    const value = Number(d[yKey])
    return { ...d, [yKey]: Number.isFinite(value) ? value : 0 }
  })
  const values = chartData.map((d) => Number(d[yKey])).filter(Number.isFinite)
  const minValue = Math.min(0, ...values)
  const maxValue = Math.max(0, ...values)
  const domainPadding = Math.max(1, (maxValue - minValue) * 0.1)
  const yDomain: [number, number] = [
    Math.floor(minValue < 0 ? minValue - domainPadding : 0),
    Math.ceil(maxValue + domainPadding),
  ]
  return (
    <ResponsiveContainer width="100%" height={height}>
      <BarChart data={chartData} margin={{ top: 4, right: 4, bottom: 0, left: -24 }}>
        <CartesianGrid strokeDasharray="3 3" stroke="var(--border-subtle)" vertical={false} />
        <XAxis
          dataKey={xKey}
          tick={AXIS}
          tickLine={false}
          axisLine={{ stroke: 'var(--border-default)' }}
          tickFormatter={xTickFormatter}
          interval={xAxisInterval}
          height={xAxisHeight}
          angle={xTickAngle}
          textAnchor={xTickAngle === 0 ? 'middle' : 'end'}
        />
        <YAxis
          tick={AXIS}
          tickLine={false}
          axisLine={false}
          allowDecimals={integerTicks(unit, allowDecimals)}
          domain={yDomain}
          tickFormatter={tickFormatter(unit, language)}
          label={yAxisLabel ? { value: yAxisLabel, angle: -90, position: 'insideLeft', style: AXIS } : undefined}
        />
        <Tooltip
          cursor={{ fill: 'var(--bg-hover)' }}
          contentStyle={TOOLTIP_SURFACE}
          itemStyle={TOOLTIP_ITEM}
          labelStyle={TOOLTIP_LABEL}
          formatter={tooltipFormatter(unit, language)}
        />
        <Bar
          dataKey={yKey}
          name={valueName}
          fill={color}
          radius={[3, 3, 0, 0]}
          maxBarSize={28}
          minPointSize={2}
          cursor={interactive ? 'pointer' : undefined}
          onClick={interactive ? (entry: Record<string, unknown>) => onBarSelect!(String(entry[xKey])) : undefined}
        >
          {chartData.map((d, i) => {
            const isSelected = hasSelection && String(d[xKey]) === selectedKey
            const dimmed = hasSelection && !isSelected
            const mappedColor = barColorKey ? barColorMap[String(d[barColorKey])] : undefined
            const fill = mappedColor ?? (multicolor ? BRAND_BARS[i % BRAND_BARS.length] : color)
            return <Cell key={i} {...barCellPaint(fill, isSelected ? 'selected' : dimmed ? 'dimmed' : 'plain')} />
          })}
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  )
}

export function PortfolioTrendChart({
  data,
  dataKey,
  color = 'var(--brand-blue)',
  height = 240,
  axisLabel,
  valueName,
  unit,
  language,
  emptyMessage,
}: ChartContract & {
  data: { date: string; value: number | null }[]
  dataKey: string
  color?: string
  height?: number
  axisLabel?: string
  /** The series name in the tooltip, in the page language. */
  valueName: string
}) {
  if (!hasPlottablePoint(data, [dataKey])) return <EmptyState>{emptyMessage}</EmptyState>
  return (
    <ResponsiveContainer width="100%" height={height}>
      <LineChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: -18 }}>
        <CartesianGrid strokeDasharray="3 3" stroke="var(--border-subtle)" vertical={false} />
        <XAxis dataKey="date" tick={AXIS} tickLine={false} axisLine={{ stroke: 'var(--border-default)' }} />
        <YAxis
          tick={AXIS}
          tickLine={false}
          axisLine={false}
          allowDecimals={integerTicks(unit)}
          tickFormatter={tickFormatter(unit, language)}
          label={axisLabel ? { value: axisLabel, angle: -90, position: 'insideLeft', style: AXIS } : undefined}
        />
        <Tooltip
          cursor={LINE_CURSOR}
          contentStyle={TOOLTIP_SURFACE}
          itemStyle={TOOLTIP_ITEM}
          labelStyle={TOOLTIP_LABEL}
          formatter={(value: number) => [tooltipValue(value, unit, language), valueName]}
        />
        <Line
          type="linear"
          dataKey={dataKey}
          name={valueName}
          connectNulls={false}
          stroke={color}
          strokeWidth={2}
          dot={data.length <= 80 ? { r: 2, strokeWidth: 1, fill: color } : false}
          activeDot={{ r: 4, fill: color, stroke: 'var(--bg-card)', strokeWidth: 2 }}
        />
      </LineChart>
    </ResponsiveContainer>
  )
}

export function PortfolioMultiTrendChart({
  data,
  series,
  height = 240,
  axisLabel,
  rightAxisLabel,
  unit,
  language,
  emptyMessage,
}: ChartContract & {
  data: { date: string; [key: string]: number | string | null }[]
  // `axis: 'right'` puts a series on its own scale, for one far smaller than
  // the rest that would otherwise draw as a flat line along the bottom.
  series: { dataKey: string; name: string; color: string; axis?: 'left' | 'right' }[]
  height?: number
  axisLabel?: string
  rightAxisLabel?: string
}) {
  if (!hasPlottablePoint(data, series.map((item) => item.dataKey))) return <EmptyState>{emptyMessage}</EmptyState>
  const formatTick = tickFormatter(unit, language)
  const rightSeries = series.filter((item) => item.axis === 'right')
  return (
    <ResponsiveContainer width="100%" height={height}>
      <LineChart data={data} margin={{ top: 8, right: rightSeries.length ? -18 : 8, bottom: 0, left: -18 }}>
        <CartesianGrid strokeDasharray="3 3" stroke="var(--border-subtle)" vertical={false} />
        <XAxis dataKey="date" tick={AXIS} tickLine={false} axisLine={{ stroke: 'var(--border-default)' }} />
        <YAxis
          yAxisId="left"
          tick={AXIS}
          tickLine={false}
          axisLine={false}
          allowDecimals={integerTicks(unit)}
          tickFormatter={formatTick}
          label={axisLabel ? { value: axisLabel, angle: -90, position: 'insideLeft', style: AXIS } : undefined}
        />
        {rightSeries.length > 0 && (
          <YAxis
            yAxisId="right"
            orientation="right"
            tick={AXIS}
            tickLine={false}
            axisLine={false}
            allowDecimals={integerTicks(unit)}
            tickFormatter={formatTick}
            label={rightAxisLabel ? { value: rightAxisLabel, angle: 90, position: 'insideRight', style: AXIS } : undefined}
          />
        )}
        <Tooltip
          cursor={LINE_CURSOR}
          content={({ active, label, payload }) => (
            <SeriesTooltip active={active} label={label} payload={payload} unit={unit} language={language} />
          )}
        />
        <Legend wrapperStyle={{ fontSize: 11 }} formatter={legendName} />
        {series.map((item) => (
          <Line
            key={item.dataKey}
            yAxisId={item.axis ?? 'left'}
            type="linear"
            dataKey={item.dataKey}
            name={item.name}
            connectNulls={false}
            stroke={item.color}
            strokeWidth={2}
            dot={data.length <= 80 ? { r: 2, strokeWidth: 1, fill: item.color } : false}
            activeDot={{ r: 4, fill: item.color, stroke: 'var(--bg-card)', strokeWidth: 2 }}
          />
        ))}
      </LineChart>
    </ResponsiveContainer>
  )
}

type AssetClass = FinanceAssetClass

/**
 * `children` is the children's accounts, present only when the page includes
 * them: drawn as its own band on top, never folded into `total`, which stays the
 * maintainer's own.
 */
type StackedAssetPoint = { date: string; total: number; children?: number | null } & Record<AssetClass, number | null>

/** One stacked band: the point field it reads, its legend and tooltip name, and its colour. */
export type StackedSeries = { key: string; label: string; color: string }
type StackedSeriesPoint = { date: string; total: number; children?: number | null } & Record<string, number | null | undefined | string>

/**
 * Every asset class stacked: StackedSeriesChart with the classes' fixed
 * colours, in the fixed stack order, limited to `classes`.
 */
export function StackedAssetChart({
  labels,
  classes = FINANCE_ASSET_CLASSES,
  ...rest
}: Omit<Parameters<typeof StackedSeriesChart>[0], 'series' | 'totalLabel' | 'points'> & {
  points: StackedAssetPoint[]
  labels: Record<AssetClass | 'total', string>
  /** The classes drawn, in any order (stack order is fixed); a class left out draws no area, start line or tooltip row. */
  classes?: readonly AssetClass[]
}) {
  const series = FINANCE_ASSET_CLASSES.filter((key) => classes.includes(key) && (key !== 'memberCapital' || rest.points.some(point => point.memberCapital != null))).map((key) => ({ key, label: labels[key], color: ASSET_CLASS_COLOR[key] }))
  return <StackedSeriesChart {...rest} series={series} totalLabel={labels.total} />
}

/**
 * Series stacked, one area each, values already in the chart's unit. A series
 * that has not started is null and draws nothing (recharts stacks it as zero),
 * and a dashed line marks where each series after the first date begins. The
 * tooltip lists every series, with a dash for one not yet started, and the total.
 */
export function StackedSeriesChart({
  points,
  startsOn = {},
  series,
  totalLabel,
  height = 260,
  axisLabel,
  markers = [],
  childrenBand,
  unit,
  language,
  emptyMessage,
  rangeSelect,
  legend = true,
}: ChartContract & {
  points: StackedSeriesPoint[]
  /** Where each series begins, for the dashed start lines. */
  startsOn?: Partial<Record<string, string>>
  /** Bottom of the stack first. */
  series: readonly StackedSeries[]
  totalLabel: string
  height?: number
  axisLabel?: string
  /** Numbered event markers (lib/asset-events chartMarkers), one per plotted date. */
  markers?: { date: string; label: string }[]
  /** Labels for the children's band and the combined total, when the page includes the children. Absent: no band. */
  childrenBand?: { label: string; combinedLabel: string }
  /**
   * Turns on drag-to-select: dragging across the plot navigates to `baseHref`
   * with `from`/`to` set. `from`/`to` are the period already in the URL (drawn
   * as a persistent band, with a clear link); `baseHref` must carry no #fragment.
   */
  rangeSelect?: { from: string | null; to: string | null; baseHref: string; clearHref: string; clearLabel: string }
  /** False when the page draws its own legend, such as filter chips with the series' colours. */
  legend?: boolean
}) {
  const pushView = useViewPush()
  const [dragStart, setDragStart] = useState<string | null>(null)
  const [dragEnd, setDragEnd] = useState<string | null>(null)
  const shown = series.map((s) => s.key)
  const seriesKeys: string[] = childrenBand ? [...shown, 'children'] : [...shown]
  const rows: Record<string, unknown>[] = points
  if (!hasPlottablePoint(rows, seriesKeys)) return <EmptyState>{emptyMessage}</EmptyState>
  const formatValue = (value: number) => tooltipValue(value, unit, language)
  const firstDate = points[0]?.date
  const starts = shown.filter((key) => startsOn[key] && startsOn[key] !== firstDate)
  const endDrag = () => {
    const range = orderedDragRange(dragStart, dragEnd)
    setDragStart(null)
    setDragEnd(null)
    // Stay where the reader is: the default scrolls a client navigation to the top.
    if (range && rangeSelect) pushView(rangeHref(rangeSelect.baseHref, range[0], range[1]), { scroll: false })
  }
  const dragging = rangeSelect ? orderedDragRange(dragStart, dragEnd) : null
  const selectedBand = rangeSelect?.from && rangeSelect.to ? [rangeSelect.from, rangeSelect.to] : null
  const chart = (
    <ResponsiveContainer width="100%" height={height}>
      <AreaChart
        data={points}
        margin={{ top: markers.length ? 18 : 8, right: 8, bottom: 0, left: -18 }}
        style={rangeSelect ? { cursor: 'crosshair', userSelect: 'none' } : undefined}
        onMouseDown={rangeSelect ? (state) => { setDragStart(state?.activeLabel ?? null); setDragEnd(null) } : undefined}
        onMouseMove={rangeSelect ? (state) => { if (dragStart) setDragEnd(state?.activeLabel ?? null) } : undefined}
        onMouseUp={rangeSelect ? endDrag : undefined}
        onMouseLeave={rangeSelect ? () => { setDragStart(null); setDragEnd(null) } : undefined}
      >
        <CartesianGrid strokeDasharray="3 3" stroke="var(--border-subtle)" vertical={false} />
        <XAxis dataKey="date" tick={AXIS} tickLine={false} axisLine={{ stroke: 'var(--border-default)' }} />
        <YAxis
          tick={AXIS}
          tickLine={false}
          axisLine={false}
          allowDecimals={integerTicks(unit)}
          tickFormatter={tickFormatter(unit, language)}
          domain={unit.kind === 'percent' ? [0, 100] : undefined}
          label={axisLabel ? { value: axisLabel, angle: -90, position: 'insideLeft', style: AXIS } : undefined}
        />
        <Tooltip
          content={({ active, label, payload }) => {
            if (!active || !payload?.length) return null
            const point = payload[0].payload as StackedSeriesPoint
            const valueOf = (key: string) => {
              const v = point[key]
              return typeof v === 'number' ? v : null
            }
            return (
              <div style={{ ...TOOLTIP_SURFACE, padding: '6px 8px' }}>
                <div style={{ marginBottom: 4, color: 'var(--text-tertiary)' }}>{label}</div>
                {childrenBand ? (
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
                    <SeriesName color={CHILDREN_COLOR}>{childrenBand.label}</SeriesName>
                    <span style={{ fontVariantNumeric: 'tabular-nums' }}>{point.children == null ? EMPTY_VALUE : formatValue(point.children)}</span>
                  </div>
                ) : null}
                {[...series].reverse().map((s) => (
                  <div key={s.key} style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
                    <SeriesName color={s.color}>{s.label}</SeriesName>
                    <span style={{ fontVariantNumeric: 'tabular-nums' }}>{valueOf(s.key) == null ? EMPTY_VALUE : formatValue(valueOf(s.key)!)}</span>
                  </div>
                ))}
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, marginTop: 4, borderTop: '1px solid var(--border-subtle)', paddingTop: 4, fontWeight: 500 }}>
                  <span>{totalLabel}</span>
                  <span style={{ fontVariantNumeric: 'tabular-nums' }}>{formatValue(point.total)}</span>
                </div>
                {childrenBand ? (
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
                    <span>{childrenBand.combinedLabel}</span>
                    <span style={{ fontVariantNumeric: 'tabular-nums' }}>{formatValue(point.total + (point.children ?? 0))}</span>
                  </div>
                ) : null}
              </div>
            )
          }}
        />
        {legend ? <Legend wrapperStyle={{ fontSize: 11 }} formatter={legendName} /> : null}
        {starts.map((key) => (
          <ReferenceLine key={key} x={startsOn[key]} stroke={series.find((s) => s.key === key)!.color} strokeDasharray="3 3" />
        ))}
        {markers.map((marker) => (
          <ReferenceLine
            key={`event-${marker.date}`}
            x={marker.date}
            stroke="var(--text-tertiary)"
            strokeDasharray="2 4"
            label={{ value: marker.label, position: 'top', fontSize: 10, fill: 'var(--text-secondary)' }}
          />
        ))}
        {series.map((s) => (
          <Area
            key={s.key}
            type="linear"
            dataKey={s.key}
            name={s.label}
            stackId="assets"
            stroke={s.color}
            fill={s.color}
            fillOpacity={0.35}
            strokeWidth={1.5}
            connectNulls={false}
            isAnimationActive={false}
          />
        ))}
        {childrenBand ? (
          <Area
            key="children"
            type="linear"
            dataKey="children"
            name={childrenBand.label}
            stackId="assets"
            stroke={CHILDREN_COLOR}
            fill={CHILDREN_COLOR}
            fillOpacity={0.2}
            strokeDasharray="4 2"
            strokeWidth={1.5}
            connectNulls={false}
            isAnimationActive={false}
          />
        ) : null}
        {selectedBand && !dragging ? (
          <ReferenceArea x1={selectedBand[0]} x2={selectedBand[1]} fill="var(--accent-link)" fillOpacity={0.12} stroke="var(--accent-link)" strokeOpacity={0.5} ifOverflow="visible" />
        ) : null}
        {dragging ? (
          <ReferenceArea x1={dragging[0]} x2={dragging[1]} fill="var(--accent-link)" fillOpacity={0.2} ifOverflow="visible" />
        ) : null}
      </AreaChart>
    </ResponsiveContainer>
  )
  if (!rangeSelect) return chart
  return (
    <div>
      {selectedBand ? (
        <div className="mb-1 flex justify-end">
          <TextLink href={rangeSelect.clearHref}>
            {rangeSelect.clearLabel}
          </TextLink>
        </div>
      ) : null}
      {chart}
    </div>
  )
}

export function StackedBarChart({
  data,
  xKey,
  series,
  height = 240,
  yAxisLabel,
  allowDecimals = false,
  linkKey,
  toggleable = false,
  partial,
  unit,
  language,
  emptyMessage,
}: ChartContract & {
  data: Record<string, unknown>[]
  xKey: string
  /** Series sharing a `stack` stack into one bar; series with different stacks stand side by side. Default: one stack. */
  series: { key: string; label: string; color: string; stack?: string }[]
  /** When set, `data[i][linkKey][seriesKey]` is the href a click on that
   *  segment opens. The hrefs are built by the page; the chart only navigates. */
  linkKey?: string
  height?: number
  yAxisLabel?: string
  allowDecimals?: boolean
  /** Clicking a legend item hides or shows that series, in this chart only. */
  toggleable?: boolean
  /** Rows whose `data[i][partial.key]` is true are drawn lighter, and their
   *  tooltip title adds `partial.label`: a period still in progress. */
  partial?: { key: string; label: string }
}) {
  const pushView = useViewPush()
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set())
  const toggle = (key: unknown) => {
    if (typeof key !== 'string') return
    setHidden((current) => {
      const next = new Set(current)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }
  const open = (seriesKey: string) => (entry: { payload?: Record<string, unknown> }) => {
    const links = linkKey ? (entry?.payload?.[linkKey] as Record<string, string> | undefined) : undefined
    const href = links?.[seriesKey]
    if (href) pushView(href)
  }
  if (!hasPlottablePoint(data, series.map((s) => s.key))) return <EmptyState>{emptyMessage}</EmptyState>
  return (
    <ResponsiveContainer width="100%" height={height}>
      <BarChart data={data} margin={{ top: 4, right: 4, bottom: 0, left: 0 }}>
        <CartesianGrid strokeDasharray="3 3" stroke="var(--border-subtle)" vertical={false} />
        <XAxis dataKey={xKey} tick={AXIS} tickLine={false} axisLine={{ stroke: 'var(--border-default)' }} />
        <YAxis
          width={64}
          tick={AXIS}
          tickLine={false}
          axisLine={false}
          allowDecimals={integerTicks(unit, allowDecimals)}
          tickFormatter={tickFormatter(unit, language)}
          label={yAxisLabel ? { value: yAxisLabel, angle: -90, position: 'insideLeft', style: AXIS } : undefined}
        />
        <Tooltip
          cursor={{ fill: 'var(--bg-hover)' }}
          content={({ active, label, payload }) => (
            <SeriesTooltip active={active} label={label} payload={payload} unit={unit} language={language} partial={partial} />
          )}
        />
        <Legend
          wrapperStyle={{ fontSize: 11, cursor: toggleable ? 'pointer' : undefined }}
          onClick={toggleable ? (entry: { dataKey?: unknown }) => toggle(entry.dataKey) : undefined}
          // The square carries the series colour; a name in a light shade would not read.
          formatter={(name: string, entry) => (
            <span style={{ color: 'var(--text-secondary)', textDecoration: hidden.has(String(entry.dataKey)) ? 'line-through' : undefined }}>{name}</span>
          )}
        />
        {series.map((s) => (
          <Bar
            key={s.key}
            hide={hidden.has(s.key)}
            dataKey={s.key}
            stackId={s.stack ?? 'a'}
            fill={s.color}
            name={s.label}
            maxBarSize={28}
            onClick={linkKey ? open(s.key) : undefined}
            style={linkKey ? { cursor: 'pointer' } : undefined}
          >
            {partial ? data.map((row, i) => {
              const inProgress = Boolean(row[partial.key])
              return (
                <Cell
                  key={i}
                  fillOpacity={inProgress ? 0.4 : 1}
                  stroke={inProgress ? 'var(--text-secondary)' : undefined}
                />
              )
            }) : null}
          </Bar>
        ))}
      </BarChart>
    </ResponsiveContainer>
  )
}

/**
 * Each plotted date's market effect, one signed bar per market stacked around
 * zero. Gains rise above the line and losses fall below it, so the colour only
 * names the market; the sign is in the tooltip as "+" or "-". Draws on the same
 * dates as the area chart above it, with the same side margins, so the two line up.
 */
export function DailyChangeBarChart({
  points,
  series,
  totalLabel,
  gapNote,
  monthly,
  height = 140,
  unit,
  language,
  emptyMessage,
}: ChartContract & {
  points: DailyChangePoint[]
  series: { key: 'KR' | 'US' | 'CRYPTO'; label: string; color: string }[]
  totalLabel: string
  /** The note for a date whose pair left securities out; `{count}` is replaced by the count. Plain text, so a server page can pass it. */
  gapNote: string
  /** One bar per month rather than per day: the tooltip names the month. */
  monthly: boolean
  height?: number
}) {
  const rows: Record<string, unknown>[] = points
  if (!hasPlottablePoint(rows, series.map((s) => s.key))) return <EmptyState>{emptyMessage}</EmptyState>
  const signed = (value: number) => fmtSigned(value, (n) => tooltipValue(n, unit, language))
  return (
    <ResponsiveContainer width="100%" height={height}>
      <BarChart data={points} stackOffset="sign" margin={{ top: 4, right: 8, bottom: 0, left: -18 }}>
        <CartesianGrid strokeDasharray="3 3" stroke="var(--border-subtle)" vertical={false} />
        <XAxis dataKey="date" tick={AXIS} tickLine={false} axisLine={false} />
        <YAxis tick={AXIS} tickLine={false} axisLine={false} allowDecimals={integerTicks(unit)} tickFormatter={tickFormatter(unit, language)} />
        <ReferenceLine y={0} stroke="var(--text-tertiary)" />
        <Tooltip
          cursor={{ fill: 'var(--bg-hover)' }}
          content={({ active, payload }) => {
            if (!active || !payload?.length) return null
            const point = payload[0].payload as DailyChangePoint
            const shown = series.filter((s) => point[s.key] !== 0)
            return (
              <div style={{ ...TOOLTIP_SURFACE, padding: '6px 8px' }}>
                <div style={{ marginBottom: 4, color: 'var(--text-tertiary)' }}>
                  {monthly ? fmtMonth(point.date.slice(0, 7), language, { year: true }) : fmtDateShort(point.date, language)}
                </div>
                {shown.map((s) => (
                  <div key={s.key} style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
                    <SeriesName color={s.color}>{s.label}</SeriesName>
                    <span style={{ fontVariantNumeric: 'tabular-nums' }}>{signed(point[s.key])}</span>
                  </div>
                ))}
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, marginTop: 4, borderTop: '1px solid var(--border-subtle)', paddingTop: 4, fontWeight: 500 }}>
                  <span>{totalLabel}</span>
                  <span style={{ fontVariantNumeric: 'tabular-nums' }}>{signed(point.total)}</span>
                </div>
                {point.gaps > 0 ? <div style={{ marginTop: 4, color: 'var(--text-tertiary)' }}>{gapNote.replace('{count}', String(point.gaps))}</div> : null}
              </div>
            )
          }}
        />
        {series.map((s) => (
          <Bar key={s.key} dataKey={s.key} name={s.label} stackId="effect" fill={s.color} maxBarSize={14} isAnimationActive={false} />
        ))}
      </BarChart>
    </ResponsiveContainer>
  )
}

export function CumulativeEffectChart({
  points,
  label,
  keyboardHelp,
  currency,
  language,
  monthly = false,
}: {
  points: CumulativeEffectPoint[]
  label: string
  keyboardHelp: string
  currency: 'KRW' | 'USD'
  language: Language
  monthly?: boolean
}) {
  const [tapToInspect, setTapToInspect] = useState(false)
  const [activeIndex, setActiveIndex] = useState<number | undefined>()
  useEffect(() => {
    const query = window.matchMedia('(hover: none)')
    const update = () => setTapToInspect(query.matches)
    update()
    query.addEventListener('change', update)
    return () => query.removeEventListener('change', update)
  }, [])

  const data = useMemo(() => points.map((point) => ({ ...point, time: Date.parse(point.date) })), [points])
  const unit = { kind: 'money', currency } as const
  const formatPoint = (point: CumulativeEffectPoint) => fmtSigned(point.total, (value) => tooltipValue(value, unit, language))
  const activePoint = activeIndex == null ? undefined : points[activeIndex]
  const announcePoint = ({ activeTooltipIndex }: { activeTooltipIndex?: number }) => setActiveIndex(activeTooltipIndex)
  const tickDate = new Intl.DateTimeFormat(localeFor(language), {
    month: 'short',
    ...(monthly ? { year: 'numeric' } : { day: 'numeric' }),
    timeZone: 'UTC',
  })

  return (
    <div className="min-w-0 rounded-sm [&_svg:focus-visible]:outline [&_svg:focus-visible]:outline-2 [&_svg:focus-visible]:-outline-offset-2 [&_svg:focus-visible]:outline-info">
      <ResponsiveContainer width="100%" height={208}>
        <LineChart
          data={data}
          accessibilityLayer
          title={label}
          desc={keyboardHelp}
          onClick={announcePoint}
          onMouseEnter={announcePoint}
          onMouseMove={announcePoint}
          onMouseLeave={() => setActiveIndex(undefined)}
          margin={{ top: 8, right: 20, bottom: 0, left: 0 }}
        >
          <CartesianGrid strokeDasharray="3 3" stroke="var(--border-subtle)" vertical={false} />
          <XAxis
            dataKey="time"
            type="number"
            scale="utc"
            domain={['dataMin', 'dataMax']}
            tickCount={5}
            minTickGap={18}
            tickFormatter={(time: number) => tickDate.format(time)}
            tick={AXIS}
            tickLine={false}
            axisLine={false}
          />
          <YAxis width={64} tickCount={5} tickFormatter={tickFormatter(unit, language)} tick={AXIS} tickLine={false} axisLine={false} />
          <ReferenceLine y={0} stroke="var(--text-tertiary)" />
          <Tooltip
            trigger={tapToInspect ? 'click' : 'hover'}
            cursor={LINE_CURSOR}
            isAnimationActive={false}
            content={({ active, payload }) => {
              const point = payload?.[0]?.payload as CumulativeEffectPoint | undefined
              if (!active || !point) return null
              return (
                <div aria-hidden="true" style={{ ...TOOLTIP_SURFACE, padding: '6px 8px' }} className="text-ink">
                  <div>{fmtDateShort(point.date, language)}</div>
                  <div className="font-medium tabular-nums">{formatPoint(point)}</div>
                </div>
              )
            }}
          />
          <Line dataKey="total" name={label} type="linear" stroke="var(--accent-info)" strokeWidth={2} dot={false} isAnimationActive={false} />
        </LineChart>
      </ResponsiveContainer>
      <span role="status" className="sr-only">
        {activePoint && `${fmtDateShort(activePoint.date, language)}, ${formatPoint(activePoint)}`}
      </span>
    </div>
  )
}
