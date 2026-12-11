import { strict as assert } from 'node:assert'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'

import { contrastRatio, over, resolveColor, themeVariables } from '@/lib/contrast'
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
  const files = execFileSync('git', ['ls-files', 'styles/*.css'], { cwd: ROOT, encoding: 'utf8' })
    .split('\n')
    .filter((file) => file && !path.basename(file).startsWith('jhp-'))
  assert.ok(files.includes('styles/jp-theme.css') && files.includes('styles/globals.css'), `unexpected file list: ${files.join(', ')}`)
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
