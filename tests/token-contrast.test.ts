import { strict as assert } from 'node:assert'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'

import {
  classColor,
  contrastRatio,
  fade,
  flatten,
  over,
  parseColor,
  readCustomProperties,
  resolveColor,
  resolvePaint,
  tailwindColorVars,
  themeVariables,
  type Rgba,
  type ThemeVars,
} from '@/lib/contrast'
import { CASH_INFLOW_CATEGORY_COLOR, CASH_INFLOW_SPLIT_COLOR, SPENDING_SHARE_COLORS } from '@/lib/palette'

// The token files, in the order app/layout.tsx imports them, read from its
// import lines so the order cannot drift from what the browser loads.
const ROOT = path.resolve(import.meta.dirname, '..')
const read = (file: string) => readFileSync(path.join(ROOT, file), 'utf8')
const layoutSource = read('app/layout.tsx')
const cssFiles = [...layoutSource.matchAll(/^import '@\/(styles\/[\w.-]+\.css)'/gm)].map((m) => m[1])
const themes = themeVariables(cssFiles.map((file) => read(file)))
const map = tailwindColorVars(read('tailwind.config.ts'))

type Theme = 'light' | 'dark'
const THEMES: Theme[] = ['light', 'dark']

/** WCAG 1.4.3 normal text. */
const TEXT = 4.5
/** WCAG 1.4.11: marks, focus indicators, control edges; also large text. */
const NON_TEXT = 3.0
/**
 * App floor, not WCAG: a fill that marks hover, an open row, an inset panel, a
 * bar track or a skeleton must differ from what it sits on at all. Light
 * `bg-surface/70` on white is about 1.06; identical colours are 1.00.
 */
const STEP = 1.04

type Backdrop = '--bg-card' | '--bg-surface' | '--bg-raised' | '--bg-control' | '--bg-selected'

/**
 * One foreground against what it is painted on.
 *
 * `fg` is a Tailwind colour class, a CSS colour expression or a lib/palette.ts
 * value. `bg` lists the element's own layers, bottom to top, above the
 * backdrop `on` (`--bg-surface` is the body). `opacity` fades the whole
 * element, fg and its layers, over `on`, as CSS `opacity` does. The ratio is
 * the fg composited on the flattened layers against the flattened layers; for
 * a fill with no layers that is the fill on the backdrop against the backdrop.
 * `against: 'outside'` compares instead with the backdrop around the element,
 * as WCAG 1.4.11 measures a control's edge against the adjacent colour.
 */
type Pair = {
  id: string
  spec: string
  fg: string
  bg: string[]
  on: Backdrop
  opacity?: number
  against?: 'outside'
  min: number
}

const PAIRS: Pair[] = [
  // Base text on the body (globals.css body background) and on cards.
  { id: 'base-ink-body', spec: 'primary text on the page', fg: 'text-ink', bg: [], on: '--bg-surface', min: TEXT },
  { id: 'base-ink2-body', spec: 'secondary text on the page', fg: 'text-ink-2', bg: [], on: '--bg-surface', min: TEXT },
  { id: 'base-ink3-body', spec: 'tertiary text on the page', fg: 'text-ink-3', bg: [], on: '--bg-surface', min: TEXT },
  { id: 'base-ink-card', spec: 'primary text on a card', fg: 'text-ink', bg: [], on: '--bg-card', min: TEXT },
  { id: 'base-ink2-card', spec: 'secondary text on a card', fg: 'text-ink-2', bg: [], on: '--bg-card', min: TEXT },
  { id: 'base-ink3-card', spec: 'tertiary text on a card', fg: 'text-ink-3', bg: [], on: '--bg-card', min: TEXT },
  { id: 'base-ink3-raised', spec: 'tertiary text in a popover', fg: 'text-ink-3', bg: [], on: '--bg-raised', min: TEXT },

  // controls.tsx, LinkChips.tsx, table.tsx, DataTable.tsx: focus-visible:ring-info/40
  { id: 'V1-focus-ring', spec: 'focus ring on a card', fg: 'ring-info/40', bg: [], on: '--bg-card', min: NON_TEXT },
  // TaxPlanTimeline.tsx:248,255
  { id: 'V2-ink3-selected', spec: 'tertiary text on a selected fill', fg: 'text-ink-3', bg: ['bg-selected'], on: '--bg-card', min: TEXT },
  // controls.tsx:171 disabled:opacity-50 (wins over opacity-60 while loading)
  { id: 'V3-button-disabled', spec: 'disabled button label', fg: 'text-ink', bg: ['bg-card'], on: '--bg-card', opacity: 0.5, min: TEXT },
  // form.tsx:22 disabled:opacity-60
  { id: 'V3-control-disabled', spec: 'disabled input text', fg: 'text-ink', bg: ['bg-control'], on: '--bg-card', opacity: 0.6, min: TEXT },
  // CoverageCalendar.tsx:28-29 opacity-30 on outside cells, bg-ink-3 (lib/tone.ts:86, neutral)
  { id: 'V3-calendar-faded', spec: 'faded outside-range coverage cell', fg: 'bg-ink-3', bg: [], on: '--bg-card', opacity: 0.3, min: NON_TEXT },
  // TaxPlanTimeline.tsx:260-262 opacity-60; PLAN_ROLE_TONE (lib/tone.ts:492-495) gain -> info, loss -> danger
  { id: 'V3-timeline-bar-faded', spec: 'faded gain bar on the timeline', fg: 'bg-info', bg: [], on: '--bg-card', opacity: 0.6, min: NON_TEXT },
  { id: 'V3-timeline-bar-faded-loss', spec: 'faded loss bar on the timeline', fg: 'bg-danger', bg: [], on: '--bg-card', opacity: 0.6, min: NON_TEXT },
  // DataTable.tsx:135 text-ink-3/50
  { id: 'V4-sort-arrow', spec: 'inactive sort arrow', fg: 'text-ink-3/50', bg: [], on: '--bg-card', min: NON_TEXT },
  // app/daily-briefing/page.tsx:167 text-ink-3/60 on bg-surface
  { id: 'V4-pager-disabled', spec: 'disabled pager label', fg: 'text-ink-3/60', bg: ['bg-surface'], on: '--bg-card', min: TEXT },
  // lib/palette.ts CASH_INFLOW_CATEGORY_COLOR
  { id: 'V6-bonus', spec: 'bonus band on a chart', fg: CASH_INFLOW_CATEGORY_COLOR.bonus, bg: [], on: '--bg-card', min: NON_TEXT },
  { id: 'V6-expense', spec: 'expense band on a chart', fg: CASH_INFLOW_CATEGORY_COLOR.expense, bg: [], on: '--bg-card', min: NON_TEXT },
  // lib/palette.ts SPENDING_SHARE_COLORS[4], [5]
  { id: 'V6-spend-5', spec: 'fifth spending share', fg: SPENDING_SHARE_COLORS[4], bg: [], on: '--bg-card', min: NON_TEXT },
  { id: 'V6-spend-6', spec: 'sixth spending share', fg: SPENDING_SHARE_COLORS[5], bg: [], on: '--bg-card', min: NON_TEXT },
  // lib/palette.ts CASH_INFLOW_SPLIT_COLOR
  { id: 'V6-div-us', spec: 'US dividend band', fg: CASH_INFLOW_SPLIT_COLOR.dividend.US, bg: [], on: '--bg-card', min: NON_TEXT },
  { id: 'V6-div-none', spec: 'no-country dividend band', fg: CASH_INFLOW_SPLIT_COLOR.dividend.none, bg: [], on: '--bg-card', min: NON_TEXT },
  { id: 'V6-int-us', spec: 'US interest band', fg: CASH_INFLOW_SPLIT_COLOR.interest.US, bg: [], on: '--bg-card', min: NON_TEXT },
  { id: 'V6-int-none', spec: 'no-country interest band', fg: CASH_INFLOW_SPLIT_COLOR.interest.none, bg: [], on: '--bg-card', min: NON_TEXT },
  // controls.tsx:81-87 border-<tone>/30 over bg-<tone>/10, measured against the card outside the button
  { id: 'V7-edge-info', spec: 'info notice edge', fg: 'border-info/30', bg: ['bg-info/10'], on: '--bg-card', against: 'outside', min: NON_TEXT },
  { id: 'V7-edge-success', spec: 'success notice edge', fg: 'border-success/30', bg: ['bg-success/10'], on: '--bg-card', against: 'outside', min: NON_TEXT },
  { id: 'V7-edge-warning', spec: 'warning notice edge', fg: 'border-warning/30', bg: ['bg-warning/10'], on: '--bg-card', against: 'outside', min: NON_TEXT },
  { id: 'V7-edge-danger', spec: 'danger notice edge', fg: 'border-danger/30', bg: ['bg-danger/10'], on: '--bg-card', against: 'outside', min: NON_TEXT },
  // PageSkeleton.tsx:10,16 bg-hover on the body
  { id: 'V8-skeleton', spec: 'skeleton block on the page', fg: 'bg-hover', bg: [], on: '--bg-surface', min: STEP },
  // app/spending/loading.tsx:12 bg-hover in a card
  { id: 'S1-skeleton-card', spec: 'skeleton block in a card', fg: 'bg-hover', bg: [], on: '--bg-card', min: STEP },

  // controls.tsx:32
  { id: 'D1-info-pill-card', spec: 'info pill on a card', fg: 'text-info', bg: ['bg-info/10'], on: '--bg-card', min: TEXT },
  // PageHeader.tsx:112
  { id: 'D1-info-pill-body', spec: 'info pill on the page', fg: 'text-info', bg: ['bg-info/10'], on: '--bg-surface', min: TEXT },
  // LinkChips.tsx:16
  { id: 'D2-info-on-selected', spec: 'selected chip label', fg: 'text-info', bg: ['bg-selected'], on: '--bg-card', min: TEXT },
  // DataTable.tsx:164 and table.tsx:76 hover:bg-row-hover; DataTable.tsx:164,186 bg-sunken/60
  { id: 'D3-row-hover', spec: 'hovered table row', fg: 'bg-row-hover', bg: [], on: '--bg-card', min: STEP },
  { id: 'D3-row-open', spec: 'open table row', fg: 'bg-sunken/60', bg: [], on: '--bg-card', min: STEP },
  // Sidebar.tsx:62,86, SidebarNav.tsx:77 hover:bg-hover
  { id: 'D3-sidebar-hover', spec: 'hovered sidebar item', fg: 'bg-hover', bg: [], on: '--bg-card', min: STEP },
  // card.tsx Panel, metric.tsx bottom band, controls.tsx wells and neutral badge: bg-sunken
  { id: 'D4-inset-panel', spec: 'inset panel in a card', fg: 'bg-sunken', bg: [], on: '--bg-card', min: STEP },
  // bars.tsx:11 TRACK.sunken, RangeBreakdownPanel.tsx:231
  { id: 'D5-bar-track', spec: 'bar track in a card', fg: 'bg-sunken', bg: [], on: '--bg-card', min: STEP },
  // charts.tsx:167,612,696 var(--bg-hover) cursor
  { id: 'D5-chart-cursor', spec: 'chart hover cursor', fg: 'var(--bg-hover)', bg: [], on: '--bg-card', min: STEP },
  // Text on the sunken fill, and on a hovered table row
  { id: 'S1-sunken-ink3', spec: 'tertiary text on an inset', fg: 'text-ink-3', bg: ['bg-sunken'], on: '--bg-card', min: TEXT },
  { id: 'S1-sunken-info', spec: 'info text on an inset', fg: 'text-info', bg: ['bg-sunken'], on: '--bg-card', min: TEXT },
  { id: 'S1-row-hover-info', spec: 'info text on a hovered row', fg: 'text-info', bg: ['bg-row-hover'], on: '--bg-card', min: TEXT },
  // app/tax-planning/components.tsx:234 ring-line-selected on bg-sunken
  { id: 'S1-scenario-selected', spec: 'selected scenario row edge', fg: 'ring-line-selected', bg: ['bg-sunken'], on: '--bg-card', min: NON_TEXT },
  // charts.tsx:43-45 tooltip on a card
  { id: 'D6-tooltip-edge', spec: 'chart tooltip edge', fg: 'var(--border-default)', bg: [], on: '--bg-card', min: NON_TEXT },
  // Brand purple and series colours used as tooltip text
  { id: 'D9-purple-text', spec: 'brand purple as text', fg: 'var(--brand-purple)', bg: [], on: '--bg-card', min: TEXT },
  { id: 'D9-series2-text', spec: 'series 2 as text', fg: 'var(--series-2)', bg: [], on: '--bg-card', min: TEXT },
  { id: 'D9-series5-text', spec: 'series 5 as text', fg: 'var(--series-5)', bg: [], on: '--bg-card', min: TEXT },

  // lib/palette.ts brand cyan swatches and bands
  { id: 'L1-cyan-mark', spec: 'brand cyan mark', fg: 'var(--brand-cyan)', bg: [], on: '--bg-card', min: NON_TEXT },
  // styles/globals.css --series-3..5 as marks
  { id: 'L2-series3', spec: 'series 3 mark', fg: 'var(--series-3)', bg: [], on: '--bg-card', min: NON_TEXT },
  { id: 'L2-series4', spec: 'series 4 mark', fg: 'var(--series-4)', bg: [], on: '--bg-card', min: NON_TEXT },
  { id: 'L2-series5', spec: 'series 5 mark', fg: 'var(--series-5)', bg: [], on: '--bg-card', min: NON_TEXT },
  // Tertiary text on a hovered table row (DataTable.tsx:164, table.tsx:76)
  { id: 'L3-ink3-hover', spec: 'tertiary text on hover', fg: 'text-ink-3', bg: ['bg-row-hover'], on: '--bg-card', min: TEXT },
  // SidebarNav.tsx:44-51 current item boundary (today the fill alone)
  { id: 'L4-sidebar-current', spec: 'current sidebar item fill', fg: 'bg-selected', bg: [], on: '--bg-card', min: NON_TEXT },
]

/**
 * Pairs that fail today, by theme, ratcheted: a new failure fails the test, and
 * a listed failure that starts passing fails it too until its entry goes. Each
 * comment gives the ratio measured at the commit that added this list and the
 * phase S1 PR expected to fix it. Delete entries as S1 lands; never add one to
 * get a regression through.
 */
const KNOWN_FAILURES: Record<string, { light?: true; dark?: true }> = {
  // S1-2, focus ring and disabled states. WCAG 1.4.3 exempts disabled
  // controls; the V3 pairs stay because S1-2 replaces opacity with disabled
  // tokens and the numbers should move.
  'V1-focus-ring': { light: true, dark: true }, // light 1.84, dark 1.93
  'V3-button-disabled': { light: true, dark: true }, // light 2.81, dark 4.47
  'V3-control-disabled': { light: true }, // light 3.65, dark 6.08
  'V3-calendar-faded': { light: true, dark: true }, // light 1.48, dark 1.68
  'V3-timeline-bar-faded': { light: true, dark: true }, // light 2.62, dark 2.73
  'V3-timeline-bar-faded-loss': { dark: true }, // light 3.04, dark 2.94
  'V4-sort-arrow': { light: true, dark: true }, // light 1.99, dark 2.42
  'V4-pager-disabled': { light: true, dark: true }, // light 2.25, dark 2.89
  'V7-edge-info': { light: true, dark: true }, // light 1.75, dark 1.83
  'V7-edge-success': { light: true, dark: true }, // light 1.76, dark 2.23
  'V7-edge-warning': { light: true, dark: true }, // light 1.73, dark 2.24
  'V7-edge-danger': { light: true, dark: true }, // light 1.91, dark 1.91

  // S1-3, info text and selected state.
  'V2-ink3-selected': { light: true, dark: true }, // light 4.24, dark 3.94
  'D1-info-pill-card': { dark: true }, // light 4.92, dark 4.39
  'D1-info-pill-body': { dark: true }, // light 4.57, dark 4.39
  'D2-info-on-selected': { dark: true }, // light 4.91, dark 3.68
  'L4-sidebar-current': { light: true, dark: true }, // light 1.15, dark 1.38

  // S1-4, chart palette and tooltip.
  'V6-bonus': { light: true, dark: true }, // light 1.83, dark 2.39
  'V6-expense': { light: true, dark: true }, // light 1.34, dark 1.53
  'V6-spend-5': { light: true, dark: true }, // light 1.72, dark 2.20
  'V6-spend-6': { light: true }, // light 1.37, dark 3.15
  'V6-div-us': { light: true }, // light 1.37, dark 3.15
  'V6-div-none': { light: true, dark: true }, // light 1.17, dark 1.74
  'V6-int-us': { light: true, dark: true }, // light 2.11, dark 1.73
  'V6-int-none': { light: true, dark: true }, // light 1.43, dark 1.27
  'D6-tooltip-edge': { light: true, dark: true }, // light 1.43, dark 1.60
  'D9-purple-text': { dark: true }, // light 4.57, dark 3.35
  'D9-series2-text': { light: true, dark: true }, // light 3.20, dark 3.95
  'D9-series5-text': { light: true, dark: true }, // light 2.69, dark 3.89
  'L1-cyan-mark': { light: true }, // light 1.84, dark 8.34
  'L2-series3': { light: true }, // light 2.82, dark 4.50
  'L2-series4': { light: true }, // light 2.17, dark 4.99
  'L2-series5': { light: true }, // light 2.69, dark 3.89
}

function measure(pair: Pair, vars: ThemeVars): number {
  const on = resolveColor(`var(${pair.on})`, vars)
  const layers = pair.bg.map((layer) => resolvePaint(layer, vars, map))
  const fg = resolvePaint(pair.fg, vars, map)
  if (pair.opacity === undefined) {
    const base = flatten([on, ...layers])
    return contrastRatio(over(fg, base), pair.against === 'outside' ? on : base)
  }
  const transparent: Rgba = { r: 0, g: 0, b: 0, a: 0 }
  const group = layers.reduce((below, layer) => over(layer, below), transparent)
  return contrastRatio(fade(over(fg, group), pair.opacity, on), fade(group, pair.opacity, on))
}

const results = PAIRS.flatMap((pair) =>
  THEMES.map((theme) => {
    let ratio = NaN
    let error: string | null = null
    try {
      ratio = measure(pair, themes[theme])
    } catch (e) {
      error = (e as Error).message
    }
    return { pair, theme, ratio, error }
  })
)

const fmt = (ratio: number) => ratio.toFixed(2)

test('the layout imports five stylesheets, the kit theme and globals.css among them', () => {
  assert.equal(cssFiles.length, 5, `expected five stylesheet imports in app/layout.tsx, found ${cssFiles.join(', ')}`)
  assert.ok(cssFiles.includes('styles/jhp-app-theme.css'))
  assert.ok(cssFiles.includes('styles/globals.css'))
})

test('pair ids are unique', () => {
  const ids = PAIRS.map((p) => p.id)
  assert.deepEqual(ids.filter((id, i) => ids.indexOf(id) !== i), [])
})

test("the kit's two dark blocks agree", () => {
  for (const file of ['styles/jhp-app-theme.css', 'styles/jp-theme.css', 'styles/globals.css']) {
    const { dark, systemDark } = readCustomProperties(read(file))
    assert.ok(Object.keys(dark).length > 0, `${file} has no dark declarations`)
    assert.deepEqual(systemDark, dark, `${file}: the prefers-color-scheme block and the [data-theme="dark"] block differ`)
  }
})

test('every pair resolves in both themes', () => {
  const broken = results
    .filter((r) => r.error !== null || !Number.isFinite(r.ratio) || r.ratio < 1 || r.ratio > 21)
    .map((r) => `${r.pair.id} ${r.theme}: ${r.error ?? r.ratio}`)
  assert.deepEqual(broken, [])
})

test('no pair fails outside KNOWN_FAILURES', () => {
  const fresh = results
    .filter((r) => r.ratio < r.pair.min && !KNOWN_FAILURES[r.pair.id]?.[r.theme])
    .map((r) => `${r.pair.id} ${r.theme} ${fmt(r.ratio)} < ${r.pair.min}`)
  assert.equal(fresh.length, 0, `new contrast failures:\n${fresh.join('\n')}`)
})

test('KNOWN_FAILURES holds only real failures', () => {
  const ids = new Set(PAIRS.map((p) => p.id))
  const unknown = Object.keys(KNOWN_FAILURES).filter((id) => !ids.has(id))
  assert.deepEqual(unknown, [], 'KNOWN_FAILURES names a pair that does not exist')
  const empty = Object.entries(KNOWN_FAILURES)
    .filter(([, themes]) => !themes.light && !themes.dark)
    .map(([id]) => id)
  assert.deepEqual(empty, [], 'every KNOWN_FAILURES entry names at least one theme')
  const stale = results
    .filter((r) => KNOWN_FAILURES[r.pair.id]?.[r.theme] && r.ratio >= r.pair.min)
    .map((r) => `${r.pair.id} ${r.theme} now passes at ${fmt(r.ratio)}; remove it from KNOWN_FAILURES`)
  assert.equal(stale.length, 0, stale.join('\n'))
})

// --- lib/contrast helpers ---------------------------------------------------

const close = (actual: number, expected: number, tolerance: number, label: string) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${label}: ${actual} is not within ${tolerance} of ${expected}`)

test('white on black is 21:1', () => {
  close(contrastRatio(parseColor('#fff'), parseColor('#000')), 21, 1e-9, 'ratio')
})

test('parseColor reads hex and rgba', () => {
  assert.deepEqual(parseColor('#0B6E99'), { r: 11, g: 110, b: 153, a: 1 })
  assert.deepEqual(parseColor('rgba(55, 53, 47, 0.12)'), { r: 55, g: 53, b: 47, a: 0.12 })
  assert.deepEqual(parseColor('rgb(1 2 3 / 50%)'), { r: 1, g: 2, b: 3, a: 0.5 })
  assert.deepEqual(parseColor('transparent'), { r: 0, g: 0, b: 0, a: 0 })
  assert.throws(() => parseColor('red'), /unsupported colour: red/)
})

test('color-mix halves black and white', () => {
  const mixed = resolveColor('color-mix(in srgb, #000 50%, #fff)', {})
  for (const k of ['r', 'g', 'b'] as const) close(mixed[k], 128, 1, k)
  assert.equal(mixed.a, 1)
})

test("Tailwind's themeColor alpha scales the variable's alpha", () => {
  const mixed = resolveColor('color-mix(in srgb, var(--x) calc(0.1 * 100%), transparent)', { '--x': '#0B6E99' })
  close(mixed.a, 0.1, 1e-9, 'alpha')
  assert.deepEqual([mixed.r, mixed.g, mixed.b], [11, 110, 153])
})

test('a 50% black layer over white is mid grey', () => {
  const grey = over({ r: 0, g: 0, b: 0, a: 0.5 }, parseColor('#fff'))
  for (const k of ['r', 'g', 'b'] as const) close(grey[k], 128, 1, k)
})

test('a var() cycle throws', () => {
  assert.throws(() => resolveColor('var(--a)', { '--a': 'var(--b)', '--b': 'var(--a)' }), /cycle/)
})

test('a gradient throws, naming the token', () => {
  assert.throws(() => resolveColor('var(--g)', { '--g': 'linear-gradient(90deg, #000, #fff)' }), /unsupported colour.*--g/)
})

test('classColor reads the Tailwind map', () => {
  assert.deepEqual(classColor('bg-info/10', map), { variable: '--accent-info', alpha: 0.1 })
  assert.equal(classColor('text-warning', map).variable, '--accent-warning-text')
  assert.throws(() => classColor('bg-nope', map), /unknown colour name/)
})
