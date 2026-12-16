import { strict as assert } from 'node:assert'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

import { BRAND_BARS, MARKET_BARS, SeriesTooltip, barCellPaint } from '@/components/charts'
import { tooltipValue } from '@/lib/chart-format'
import { contrastRatio, fade, over, resolveColor, themeVariables } from '@/lib/contrast'
import {
  ASSET_CLASS_COLOR,
  CASH_FLOW_COLOR,
  CASH_INFLOW_CATEGORY_COLOR,
  CASH_INFLOW_SPLIT_COLOR,
  CHILDREN_COLOR,
  SERIES_COLORS,
  SPENDING_SHARE_COLORS,
  TONE_VAR,
  WRAPPER_COLOR,
} from '@/lib/palette'

// components/charts.tsx compiles JSX to React.createElement (tsconfig jsx: preserve).
;(globalThis as { React?: typeof React }).React = React

// Series colours are marks: lines, bars, dots, swatches. Chart text is ink, with
// an SVG dot carrying the colour, because several series hues fall under 4.5:1
// as text in one theme or the other (tests/token-contrast.test.ts, D9).

const ROOT = path.resolve(import.meta.dirname, '..')
const read = (file: string) => readFileSync(path.join(ROOT, file), 'utf8')
const charts = read('components/charts.tsx')

/** The text of the JSX element opening at `start` (`<Name …>` or `<Name … />`), braces balanced. */
function openTag(source: string, start: number): string {
  let depth = 0
  for (let i = start + 1; i < source.length; i++) {
    const ch = source[i]
    if (ch === '{') depth++
    else if (ch === '}') depth--
    else if (depth === 0 && ch === '>') return source.slice(start, i + 1)
  }
  throw new Error(`unterminated tag at ${start}`)
}

/** Every opening tag of `<name` in `source`. */
function tags(source: string, name: string): string[] {
  return [...source.matchAll(new RegExp(`<${name}\\b`, 'g'))].map((m) => openTag(source, m.index!))
}

/** The text inside the braces of each `prop={…}` in `source`. */
function propValues(source: string, prop: RegExp): string[] {
  const out: string[] = []
  for (const m of source.matchAll(prop)) {
    const open = m.index! + m[0].length - 1
    let depth = 0
    for (let i = open; i < source.length; i++) {
      if (source[i] === '{') depth++
      else if (source[i] === '}' && --depth === 0) {
        out.push(source.slice(open + 1, i))
        break
      }
    }
  }
  return out
}

const lineOf = (text: string) => charts.slice(0, charts.indexOf(text)).split('\n').length

test('chart text never takes a series colour', () => {
  for (const pattern of [/color:\s*(s\.color|CHILDREN_COLOR|item\.color|entry\.color)/, /fill:\s*rightSeries/]) {
    assert.doesNotMatch(charts, pattern, `components/charts.tsx paints text in a series colour (${pattern})`)
  }
  const tooltips = tags(charts, 'Tooltip')
  assert.ok(tooltips.length > 0, 'no <Tooltip found in components/charts.tsx')
  for (const tag of tooltips.filter((t) => !t.includes('content='))) {
    assert.match(tag, /itemStyle=/, `the default tooltip at line ${lineOf(tag)} paints item names in the series colour; pass itemStyle`)
  }
  const legends = tags(charts, 'Legend')
  assert.ok(legends.length > 0, 'no <Legend found in components/charts.tsx')
  for (const tag of legends) {
    assert.match(tag, /formatter=/, `the legend at line ${lineOf(tag)} paints names in the series colour; pass a formatter`)
  }
})

test('a tooltip formatter never returns JSX as the series name', () => {
  // Recharts' default tooltip content prints an item's name only when the
  // formatter returns a string or number; a JSX name silently drops it, leaving
  // bare values. A coloured name needs a custom `content` (SeriesTooltip).
  // Legend formatters may return JSX: Recharts renders a legend name as a node.
  for (const tag of tags(charts, 'Tooltip')) {
    for (const value of propValues(tag, /\bformatter=\{/g)) {
      assert.doesNotMatch(value, /</, `a tooltip formatter returns JSX: formatter={${value}}`)
    }
  }
  for (const match of charts.matchAll(/const (\w*[fF]ormatter)\s*=([\s\S]*?)\n\n/g)) {
    assert.doesNotMatch(match[2], /<SeriesName/, `${match[1]} returns a SeriesName, which Recharts' default content drops`)
  }
})

test('the series tooltip names every series beside its value', () => {
  const unit = { kind: 'money', currency: 'KRW' } as const
  const payload = [
    { name: 'Series A', value: 1200000, color: 'var(--series-1)', dataKey: 'a', payload: { month: '2026-01' } },
    { name: 'Series B', value: 34000, color: 'var(--series-2)', dataKey: 'b', payload: { month: '2026-01' } },
    { name: 'Series C', value: null, color: 'var(--series-3)', dataKey: 'c', payload: { month: '2026-01' } },
  ]
  const html = renderToStaticMarkup(
    React.createElement(SeriesTooltip, { active: true, label: 'Jan', payload, unit, language: 'en' })
  )
  for (const item of payload.slice(0, 2)) {
    assert.ok(html.includes(item.name), `missing name ${item.name}: ${html}`)
    assert.ok(html.includes(tooltipValue(item.value!, unit, 'en')), `missing value of ${item.name}: ${html}`)
    assert.ok(html.includes(`background-color:${item.color}`), `missing dot for ${item.name}: ${html}`)
  }
  assert.ok(html.indexOf('Series A') < html.indexOf('Series B'), 'rows keep the payload order')
  assert.ok(!html.includes('Series C'), 'an item with no value is skipped, as the default content does')
  assert.ok(html.includes('Jan'), 'the label is shown')
  const partial = renderToStaticMarkup(
    React.createElement(SeriesTooltip, {
      active: true,
      label: 'Jan',
      payload: payload.map((item) => ({ ...item, payload: { inProgress: true } })),
      unit,
      language: 'en',
      partial: { key: 'inProgress', label: 'so far' },
    })
  )
  assert.match(partial, /Jan · so far/)
  assert.equal(renderToStaticMarkup(React.createElement(SeriesTooltip, { active: false, payload, unit, language: 'en' })), '')
})

test('line dots and cursors are explicit', () => {
  // Recharts fills a dot and strokes an active dot in white, which glares on a dark card.
  for (const value of propValues(charts, /\bdot=\{/g).filter((v) => v.includes('{'))) {
    assert.match(value, /fill:/, `a line dot takes Recharts' white fill: dot={${value}}`)
  }
  const activeDots = propValues(charts, /\bactiveDot=\{/g)
  assert.ok(activeDots.length > 0, 'no activeDot found in components/charts.tsx')
  for (const value of activeDots) {
    assert.match(value, /stroke:/, `an active dot takes Recharts' white stroke: activeDot={${value}}`)
  }
  // Recharts draws a line chart's cursor in #ccc, near invisible on a light card.
  const lineCharts = [...charts.matchAll(/<LineChart\b[\s\S]*?<\/LineChart>/g)].map((m) => m[0])
  assert.ok(lineCharts.length > 0, 'no <LineChart found in components/charts.tsx')
  for (const chart of lineCharts) {
    for (const tag of tags(chart, 'Tooltip')) {
      assert.match(tag, /cursor=/, `a line chart tooltip at line ${lineOf(tag)} has no cursor`)
    }
  }
})

// The token files, in the order app/layout.tsx imports them.
const cssFiles = [...read('app/layout.tsx').matchAll(/^import '@\/(styles\/[\w.-]+\.css)'/gm)].map((m) => m[1])
const themes = themeVariables(cssFiles.map((file) => read(file)))

/** Every string in a palette export, keyed by its path. */
function entries(name: string, value: unknown): [string, string][] {
  if (typeof value === 'string') return [[name, value]]
  if (value && typeof value === 'object') {
    return Object.entries(value).flatMap(([key, inner]) => entries(`${name}.${key}`, inner))
  }
  return []
}

const PALETTE: [string, string][] = [
  ...entries('ASSET_CLASS_COLOR', ASSET_CLASS_COLOR),
  ...entries('WRAPPER_COLOR', WRAPPER_COLOR),
  ...entries('CHILDREN_COLOR', CHILDREN_COLOR),
  ...entries('SPENDING_SHARE_COLORS', SPENDING_SHARE_COLORS),
  ...entries('CASH_INFLOW_CATEGORY_COLOR', CASH_INFLOW_CATEGORY_COLOR),
  ...entries('CASH_FLOW_COLOR', CASH_FLOW_COLOR),
  ...entries('CASH_INFLOW_SPLIT_COLOR', CASH_INFLOW_SPLIT_COLOR),
  ...entries('SERIES_COLORS', SERIES_COLORS),
  // Neutral is grey on purpose: "rest", "other", "unclassified" recede.
  ...entries('TONE_VAR', TONE_VAR).filter(([key]) => key !== 'TONE_VAR.neutral'),
]

test('palette marks clear 3:1 on the card in both themes', () => {
  assert.ok(PALETTE.length > 30, `only ${PALETTE.length} palette values found`)
  const failures: string[] = []
  for (const theme of ['light', 'dark'] as const) {
    const vars = themes[theme]
    const card = resolveColor('var(--bg-card)', vars)
    for (const [key, value] of PALETTE) {
      const ratio = contrastRatio(over(resolveColor(value, vars), card), card)
      if (ratio < 3) failures.push(`${key} ${theme}: ${ratio.toFixed(2)} < 3 (${value})`)
    }
  }
  assert.deepEqual(failures, [])
})

test('a dimmed bar keeps 3:1 on the card in both themes', () => {
  // TrendBarChart fades the bars around a selected one. Every colour a bar can
  // take (its `color`, the multicolour cycle, a `barColorMap`) must still read
  // as a mark: the faded fill or the bar's edge clears 3:1 on the card.
  const colours = [...new Set([...PALETTE.map(([, value]) => value), ...BRAND_BARS, ...Object.values(MARKET_BARS)])]
  assert.ok(colours.length > 20, `only ${colours.length} bar colours found`)
  const failures: string[] = []
  for (const theme of ['light', 'dark'] as const) {
    const vars = themes[theme]
    const card = resolveColor('var(--bg-card)', vars)
    for (const colour of colours) {
      const paint = barCellPaint(colour, 'dimmed')
      const fill = contrastRatio(fade(resolveColor(paint.fill, vars), paint.fillOpacity, card), card)
      const edge = paint.stroke && paint.strokeWidth > 0 ? contrastRatio(over(resolveColor(paint.stroke, vars), card), card) : 0
      const ratio = Math.max(fill, edge)
      if (ratio < 3) failures.push(`${colour} ${theme}: ${ratio.toFixed(2)} < 3 (fill ${fill.toFixed(2)}, edge ${edge.toFixed(2)})`)
    }
  }
  assert.deepEqual(failures, [])
})

test('the selected bar is full colour with an ink outline, distinct from a dimmed one', () => {
  const colour = 'var(--brand-blue)'
  const selected = barCellPaint(colour, 'selected')
  assert.deepEqual(selected, { fill: colour, fillOpacity: 1, stroke: 'var(--text-primary)', strokeWidth: 1.5 })
  const dimmed = barCellPaint(colour, 'dimmed')
  assert.ok(dimmed.fillOpacity < 1, 'a dimmed bar fades its fill')
  assert.notEqual(dimmed.stroke, selected.stroke, 'only the selected bar takes the ink outline')
  assert.deepEqual(barCellPaint(colour, 'plain'), { fill: colour, fillOpacity: 1, stroke: undefined, strokeWidth: 0 })
  // The trend chart paints its cells through barCellPaint, not inline opacities.
  const trend = charts.slice(charts.indexOf('export function TrendBarChart'), charts.indexOf('export function PortfolioTrendChart'))
  assert.match(trend, /<Cell\b[^>]*\{\.\.\.barCellPaint\(/)
  assert.doesNotMatch(trend, /fillOpacity=/)
})

test('no palette value mixes colours', () => {
  // A color-mix shade toward the card fades below 3:1; shades are --chart-* tokens.
  const mixed = PALETTE.filter(([, value]) => value.includes('color-mix')).map(([key]) => key)
  assert.deepEqual(mixed, [])
})

/** Each declaration of a CSS text, as [property, value], comments stripped. */
function declarations(css: string): [string, string][] {
  const out: [string, string][] = []
  let start = 0
  const text = css.replace(/\/\*[\s\S]*?\*\//g, '')
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (ch !== '{' && ch !== '}' && ch !== ';') continue
    const segment = text.slice(start, i).trim()
    start = i + 1
    // A segment closed by `{` is a selector or an at-rule prelude, not a declaration.
    if (ch === '{' || !segment) continue
    const colon = segment.indexOf(':')
    if (colon > 0) out.push([segment.slice(0, colon).trim(), segment.slice(colon + 1).trim()])
  }
  return out
}

test("the app's CSS holds hex only in the token file", () => {
  // Mirrors the governance conformance `hex` check: styles/jp-theme.css is the
  // app's token file, and a hex value is accepted only there, as a custom
  // property. jhp-*.css files are kit copies and are not checked here.
  const files = execFileSync('git', ['ls-files', '*.css'], { cwd: ROOT, encoding: 'utf8' })
    .split('\n')
    .filter((file) => file && !path.basename(file).startsWith('jhp-'))
  assert.ok(
    files.includes('styles/jp-theme.css') && files.includes('styles/globals.css'),
    `unexpected file list: ${files.join(', ')}`)
  const found: string[] = []
  for (const file of files) {
    for (const [property, value] of declarations(read(file))) {
      if (!/#[0-9a-fA-F]{3,8}\b/.test(value)) continue
      if (file === 'styles/jp-theme.css' && property.startsWith('--')) continue
      found.push(`${file}: ${property}: ${value}`)
    }
  }
  assert.deepEqual(found, [])
})
