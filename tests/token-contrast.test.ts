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
import { stylesheetOrder } from './helpers/stylesheets'

// The token files, in the order styles/app.css imports them, read from its
// @import lines so the order cannot drift from what the browser loads.
const ROOT = path.resolve(import.meta.dirname, '..')
const read = (file: string) => readFileSync(path.join(ROOT, file), 'utf8')
const cssFiles = stylesheetOrder()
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
/**
 * Studio guidelines D25: a panel edge (`--border-default`) separates a raised
 * surface that also carries a shadow, and its floor is 1.3:1, not 1.4.11's 3:1.
 * The kit's dialog and the app's HelpPopover use the same edge.
 */
const PANEL_EDGE = 1.3

type Backdrop = '--bg-page' | '--bg-card' | '--bg-surface' | '--bg-raised' | '--bg-control' | '--bg-selected' | '--bg-hover'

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

  // The kit's --focus-ring (jhp-app-theme.css): a 2px --bg-page band inside a 2px --focus-ring-color ring (kit
  // v4, D26). Every control uses it since S1-2. The ring's inner edge touches the band; its outer edge touches
  // whatever surrounds the control, so it is measured against every fill a focusable control sits on.
  { id: 'V1-focus-ring', spec: 'kit focus ring against its inner band', fg: 'var(--focus-ring-color)', bg: [], on: '--bg-page', min: NON_TEXT },
  { id: 'V1-focus-ring-card', spec: 'kit focus ring on a card', fg: 'var(--focus-ring-color)', bg: [], on: '--bg-card', min: NON_TEXT },
  { id: 'V1-focus-ring-surface', spec: 'kit focus ring on a surface', fg: 'var(--focus-ring-color)', bg: [], on: '--bg-surface', min: NON_TEXT },
  { id: 'V1-focus-ring-hover', spec: 'kit focus ring in a hovered row', fg: 'var(--focus-ring-color)', bg: [], on: '--bg-hover', min: NON_TEXT },
  { id: 'V1-focus-ring-selected', spec: 'kit focus ring in a selected row', fg: 'var(--focus-ring-color)', bg: [], on: '--bg-selected', min: NON_TEXT },
  // TaxPlanTimeline.tsx:248,255: the month count is ink-2 in every state (was ink-3)
  { id: 'V2-ink3-selected', spec: 'month count on a selected fill', fg: 'text-ink-2', bg: ['bg-selected'], on: '--bg-card', min: TEXT },
  // controls.tsx Button is the kit's: .jhp-btn:disabled (styles/jhp-ui.css) is --text-tertiary on --bg-card, no opacity
  { id: 'V3-button-disabled', spec: 'disabled button label', fg: 'var(--text-tertiary)', bg: ['var(--bg-card)'], on: '--bg-card', min: TEXT },
  // A disabled input's text, if one is ever drawn: the kit's controls (form.tsx since S5-5e) have no
  // disabled look of their own, and no call site disables one; ink-3 on the control fill is the floor
  { id: 'V3-control-disabled', spec: 'disabled input text', fg: 'text-ink-3', bg: ['bg-control'], on: '--bg-card', min: TEXT },
  // CoverageCalendar.tsx squareClass: outside and unavailable squares take a border-line-control edge, no opacity
  { id: 'V3-calendar-faded', spec: 'outside or unavailable coverage cell edge', fg: 'border-line-control', bg: [], on: '--bg-card', min: NON_TEXT },
  // TaxPlanTimeline.tsx bar: always full colour; PLAN_ROLE_TONE (lib/tone.ts) gain -> info, loss -> danger
  { id: 'V3-timeline-bar-faded', spec: 'gain bar on the timeline', fg: 'bg-info', bg: [], on: '--bg-card', min: NON_TEXT },
  { id: 'V3-timeline-bar-faded-loss', spec: 'loss bar on the timeline', fg: 'bg-danger', bg: [], on: '--bg-card', min: NON_TEXT },
  // DataTable.tsx unsorted arrow: text-ink-3
  { id: 'V4-sort-arrow', spec: 'inactive sort arrow', fg: 'text-ink-3', bg: [], on: '--bg-card', min: NON_TEXT },
  // app/daily-briefing/page.tsx disabled pager: the kit's disabled look, text-ink-3 on bg-card, on the body
  { id: 'V4-pager-disabled', spec: 'disabled pager label', fg: 'text-ink-3', bg: ['bg-card'], on: '--bg-surface', min: TEXT },
  // lib/palette.ts CASH_INFLOW_CATEGORY_COLOR: bonus --chart-blue-2, expense --chart-blue-3 (styles/jp-theme.css)
  { id: 'V6-bonus', spec: 'bonus band on a chart', fg: CASH_INFLOW_CATEGORY_COLOR.bonus, bg: [], on: '--bg-card', min: NON_TEXT },
  { id: 'V6-expense', spec: 'expense band on a chart', fg: CASH_INFLOW_CATEGORY_COLOR.expense, bg: [], on: '--bg-card', min: NON_TEXT },
  // lib/palette.ts SPENDING_SHARE_COLORS[4], [5]: --chart-blue-2, --chart-cyan-2
  { id: 'V6-spend-5', spec: 'fifth spending share', fg: SPENDING_SHARE_COLORS[4], bg: [], on: '--bg-card', min: NON_TEXT },
  { id: 'V6-spend-6', spec: 'sixth spending share', fg: SPENDING_SHARE_COLORS[5], bg: [], on: '--bg-card', min: NON_TEXT },
  // lib/palette.ts CASH_INFLOW_SPLIT_COLOR: US takes the -2 shade, no country the -3 shade
  { id: 'V6-div-us', spec: 'US dividend band', fg: CASH_INFLOW_SPLIT_COLOR.dividend.US, bg: [], on: '--bg-card', min: NON_TEXT },
  { id: 'V6-div-none', spec: 'no-country dividend band', fg: CASH_INFLOW_SPLIT_COLOR.dividend.none, bg: [], on: '--bg-card', min: NON_TEXT },
  { id: 'V6-int-us', spec: 'US interest band', fg: CASH_INFLOW_SPLIT_COLOR.interest.US, bg: [], on: '--bg-card', min: NON_TEXT },
  { id: 'V6-int-none', spec: 'no-country interest band', fg: CASH_INFLOW_SPLIT_COLOR.interest.none, bg: [], on: '--bg-card', min: NON_TEXT },
  // controls.tsx Button (every variant but link, both sizes) is the kit's .jhp-btn since S5-5a. The pairs below are
  // the kit's own declarations, pinned against styles/jhp-ui.css by 'the kit button pairs are the ones the kit
  // draws'. Fills are opaque, so a label is measured on its fill; edges against the card or body around them.
  // A ghost label is --text-primary straight on the card or body (base-ink-card, base-ink-body), and on hover
  // the default hover pair. The compact size only changes height, padding and font size (12px: normal text).
  { id: 'K1-btn-primary', spec: 'kit primary button label', fg: 'var(--brand-blue-ink)', bg: ['var(--brand-blue)'], on: '--bg-card', min: TEXT },
  { id: 'K1-btn-default', spec: 'kit default button label', fg: 'var(--text-primary)', bg: ['var(--bg-card)'], on: '--bg-surface', min: TEXT },
  { id: 'K1-btn-default-hover', spec: 'kit default or ghost button label on hover', fg: 'var(--text-primary)', bg: ['var(--bg-hover)'], on: '--bg-card', min: TEXT },
  { id: 'K1-btn-danger', spec: 'kit danger button label', fg: 'var(--accent-danger)', bg: ['var(--bg-card)'], on: '--bg-surface', min: TEXT },
  { id: 'K1-btn-danger-hover', spec: 'kit danger button label on hover', fg: 'var(--accent-danger)', bg: ['var(--bg-hover)'], on: '--bg-card', min: TEXT },
  { id: 'K1-btn-edge-card', spec: 'kit button edge on a card', fg: 'var(--border-control)', bg: [], on: '--bg-card', against: 'outside', min: NON_TEXT },
  { id: 'K1-btn-edge-body', spec: 'kit button edge on the page', fg: 'var(--border-control)', bg: [], on: '--bg-surface', against: 'outside', min: NON_TEXT },
  { id: 'K1-btn-danger-edge-card', spec: 'kit danger button edge on a card', fg: 'var(--accent-danger)', bg: [], on: '--bg-card', against: 'outside', min: NON_TEXT },
  { id: 'K1-btn-danger-edge-body', spec: 'kit danger button edge on the page', fg: 'var(--accent-danger)', bg: [], on: '--bg-surface', against: 'outside', min: NON_TEXT },
  // Sidebar.tsx below lg: the drawer (bg-raised) against the page dimmed by the bg-scrim overlay
  { id: 'D8-drawer-scrim', spec: 'mobile drawer against the scrimmed page', fg: 'bg-raised', bg: ['bg-scrim'], on: '--bg-surface', min: STEP },
  // A bg-hover skeleton block on the body (the route skeleton is the kit's since S5; kept as the floor for one)
  { id: 'V8-skeleton', spec: 'skeleton block on the page', fg: 'bg-hover', bg: [], on: '--bg-surface', min: STEP },
  // app/cash-flow/spending/loading.tsx:12 bg-hover in a card
  { id: 'S1-skeleton-card', spec: 'skeleton block in a card', fg: 'bg-hover', bg: [], on: '--bg-card', min: STEP },

  // card.tsx CALLOUT_STRONG.info (a strong info Callout; badges are the kit's since S5)
  { id: 'D1-info-pill-card', spec: 'info pill on a card', fg: 'text-info-text', bg: ['bg-info/10'], on: '--bg-card', min: TEXT },
  // CALLOUT_STRONG.info on the page body: no current user (its source, the page header's info
  // pill, became a kit badge); kept as the floor for a strong info Callout outside a card
  { id: 'D1-info-pill-body', spec: 'info pill on the page', fg: 'text-info-text', bg: ['bg-info/10'], on: '--bg-surface', min: TEXT },
  // LinkChips.tsx:16
  { id: 'D2-info-on-selected', spec: 'selected chip label', fg: 'text-info-text', bg: ['bg-selected'], on: '--bg-card', min: TEXT },
  // DataTable.tsx:164 and table.tsx:76 hover:bg-row-hover; DataTable.tsx:164,186 bg-sunken/60
  { id: 'D3-row-hover', spec: 'hovered table row', fg: 'bg-row-hover', bg: [], on: '--bg-card', min: STEP },
  { id: 'D3-row-open', spec: 'open table row', fg: 'bg-sunken/60', bg: [], on: '--bg-card', min: STEP },
  // SidebarNav.tsx hover:bg-hover; the drawer's kit ghost buttons hover to --bg-hover too
  { id: 'D3-sidebar-hover', spec: 'hovered sidebar item', fg: 'bg-hover', bg: [], on: '--bg-card', min: STEP },
  // card.tsx Panel and strong neutral Callout, metric.tsx bottom band, controls.tsx wells: bg-sunken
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
  // charts.tsx TOOLTIP_SURFACE: a --bg-raised panel with a --border-default edge and --shadow-popover,
  // on a card (O3: a D25 panel edge)
  { id: 'D6-tooltip-edge', spec: 'chart tooltip edge', fg: 'var(--border-default)', bg: [], on: '--bg-card', min: PANEL_EDGE },
  // charts.tsx TOOLTIP_ITEM: tooltip values in ink on the raised surface
  { id: 'D6-tooltip-text', spec: 'chart tooltip value', fg: 'var(--text-primary)', bg: [], on: '--bg-raised', min: TEXT },
  // Tooltip and legend names were painted in brand purple and the series colours. They now render in
  // ink-2 after a coloured SVG dot (charts.tsx SeriesName, legendName); tests/chart-colors.test.ts keeps
  // series colours out of chart text. These pairs measure what the names render as now.
  { id: 'D9-purple-text', spec: 'series name where brand purple was the text colour', fg: 'var(--text-secondary)', bg: [], on: '--bg-raised', min: TEXT },
  { id: 'D9-series2-text', spec: 'series name where series 2 was the text colour', fg: 'var(--text-secondary)', bg: [], on: '--bg-raised', min: TEXT },
  { id: 'D9-series5-text', spec: 'series name where series 5 was the text colour', fg: 'var(--text-secondary)', bg: [], on: '--bg-raised', min: TEXT },
  // charts.tsx LINE_CURSOR on a card
  { id: 'L5-line-cursor', spec: 'line chart hover cursor', fg: 'var(--text-tertiary)', bg: [], on: '--bg-card', min: NON_TEXT },

  // lib/palette.ts cyan swatches and bands: --chart-cyan replaces brand cyan as a mark (styles/jp-theme.css)
  { id: 'L1-cyan-mark', spec: 'cyan mark', fg: 'var(--chart-cyan)', bg: [], on: '--bg-card', min: NON_TEXT },
  // styles/jp-theme.css --series-3..5 as marks
  { id: 'L2-series3', spec: 'series 3 mark', fg: 'var(--series-3)', bg: [], on: '--bg-card', min: NON_TEXT },
  { id: 'L2-series4', spec: 'series 4 mark', fg: 'var(--series-4)', bg: [], on: '--bg-card', min: NON_TEXT },
  { id: 'L2-series5', spec: 'series 5 mark', fg: 'var(--series-5)', bg: [], on: '--bg-card', min: NON_TEXT },
  // Tertiary text on a hovered table row (DataTable.tsx:164, table.tsx:76)
  { id: 'L3-ink3-hover', spec: 'tertiary text on hover', fg: 'text-ink-3', bg: ['bg-row-hover'], on: '--bg-card', min: TEXT },
  // F1. The kit's checked checkbox: its fill is --brand-blue (.jhp-check :where(input) accent-color, and
  // form.tsx Checkbox's accent-[var(--brand-blue)]), measured against the backdrop each one sits on.
  // On the light sunken fill it is 2.99:1, so the panels that hold checkboxes have no fill (S5-5e):
  // form.tsx CheckField <Panel fill="none"> on /tax-settings, app/realized/page.tsx export Panel
  // fill="none", and app/rebalance/proposals/[id]/page.tsx skipped-list Panel fill="none", each inside a
  // Card. Every other checkbox sits on a card or the control fill. A hovered table row (bg-row-hover, the
  // light surface) still measures 2.99:1; the fix is a light-theme check colour in the kit, not here.
  { id: 'F1-check-card', spec: 'checked checkbox in an unfilled panel on a card', fg: 'var(--brand-blue)', bg: [], on: '--bg-card', min: NON_TEXT },
  { id: 'F1-check-panel-none', spec: 'checked checkbox in a fill="none" Panel', fg: 'var(--brand-blue)', bg: ['var(--bg-card)'], on: '--bg-card', min: NON_TEXT },
  // SidebarNav.tsx:44 current item edge: outline-line-selected, written as its variable because
  // neither classColor nor resolvePaint parses outline- (both would need it)
  { id: 'L4-sidebar-current', spec: 'current sidebar item outline', fg: 'var(--border-selected)', bg: [], on: '--bg-card', min: NON_TEXT },
]

/**
 * Pairs that fail today, by theme, ratcheted: a new failure fails the test, and
 * a listed failure that starts passing fails it too until its entry goes. Each
 * comment gives the ratio measured at the commit that added this list and the
 * phase S1 PR expected to fix it. Delete entries as S1 lands; never add one to
 * get a regression through.
 */
const KNOWN_FAILURES: Record<string, { light?: true; dark?: true }> = {}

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

test('the app entry imports six stylesheets, the kit theme and globals.css among them', () => {
  assert.equal(cssFiles.length, 6, `expected six @imports in styles/app.css, found ${cssFiles.join(', ')}`)
  assert.ok(cssFiles.includes('styles/jhp-app-theme.css'))
  assert.ok(cssFiles.includes('styles/globals.css'))
})

test('pair ids are unique', () => {
  const ids = PAIRS.map((p) => p.id)
  assert.deepEqual(ids.filter((id, i) => ids.indexOf(id) !== i), [])
})

test("the kit's two dark blocks agree", () => {
  for (const file of ['styles/jhp-app-theme.css', 'styles/jp-theme.css']) {
    const { dark, systemDark } = readCustomProperties(read(file))
    assert.ok(Object.keys(dark).length > 0, `${file} has no dark declarations`)
    assert.deepEqual(systemDark, dark, `${file}: the prefers-color-scheme block and the [data-theme="dark"] block differ`)
  }
})

test('every custom property declared in the light block is declared in each dark block, and the reverse', () => {
  const file = 'styles/jp-theme.css'
  const { light, dark, systemDark } = readCustomProperties(read(file))
  const names = (vars: ThemeVars) => Object.keys(vars).sort()
  assert.ok(names(light).length > 0, `${file} has no light declarations`)
  assert.deepEqual(names(dark), names(light), `${file}: the [data-theme="dark"] block and the light :root block declare different tokens`)
  assert.deepEqual(names(systemDark), names(light), `${file}: the prefers-color-scheme block and the light :root block declare different tokens`)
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

// --- kit button declarations ------------------------------------------------

/** The declarations of one rule in styles/jhp-ui.css, by its exact selector line. */
function kitRule(styles: string, selector: string): Record<string, string> {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const body = new RegExp(`^${escaped} \\{([^}]*)\\}`, 'm').exec(styles)?.[1]
  assert.ok(body !== undefined, `no rule ${selector} in styles/jhp-ui.css`)
  return Object.fromEntries(
    body
      .split(';')
      .map((d) => d.trim())
      .filter((d) => d && !d.startsWith('/*'))
      .map((d) => [d.slice(0, d.indexOf(':')).trim(), d.slice(d.indexOf(':') + 1).trim()])
  )
}

test('the kit button pairs are the ones the kit draws', () => {
  // A kit copy that changes a button colour, or the compact size, fails here before the K1 pairs go stale.
  const styles = read('styles/jhp-ui.css')
  const expect = (selector: string, declarations: Record<string, string>) => {
    const rule = kitRule(styles, selector)
    for (const [property, value] of Object.entries(declarations)) assert.equal(rule[property], value, `${selector} ${property}`)
  }
  expect('.jhp-btn', { color: 'var(--text-primary)', background: 'var(--bg-card)', border: '1px solid var(--border-control)' })
  expect('.jhp-btn:hover', { background: 'var(--bg-hover)' })
  expect('.jhp-btn--primary', { color: 'var(--brand-blue-ink)', background: 'var(--brand-blue)' })
  expect('.jhp-btn--primary:hover', { background: 'var(--brand-blue)' })
  expect('.jhp-btn--ghost:hover', { background: 'var(--bg-hover)' })
  expect('.jhp-btn--danger', { color: 'var(--accent-danger)', 'border-color': 'var(--accent-danger)' })
  expect('.jhp-btn--danger:hover', { color: 'var(--accent-danger)', background: 'var(--bg-hover)' })
  expect('.jhp-btn--danger[aria-disabled="true"]', { color: 'var(--text-tertiary)', background: 'var(--bg-card)' })
  // The compact button: 32px tall (over the 24px target floor) with 12px text, which is normal text (4.5:1).
  expect('.jhp-btn--sm', { 'min-block-size': '32px', 'font-size': 'var(--t-meta)' })
  assert.equal(themes.light['--t-meta'], '12px')
})

// --- kit badge text on every backdrop a badge sits on -----------------------

/**
 * Badges are the kit's since S5 (owner decision Q8): a transparent fill, so the
 * text sits straight on whatever is behind the badge. The text colours are the
 * kit's (`.jhp-badge` in styles/jhp-ui.css), and the backdrops are every place
 * a badge sits today: a card, the page body, the kit page, an inset Panel
 * (`bg-sunken`), an open table row (`bg-sunken/60`), a hovered table row
 * (`bg-row-hover`) and the wash-sale banner's 6% danger wash on the page body
 * (components/WashSaleBanner.tsx, `bg-danger/[0.06]`).
 *
 * A badge must not sit on a 10% tone tint (a strong Callout) or on
 * `--bg-selected` (a selected chip or row): dark info text (`--accent-info`)
 * falls below 4.5:1 on both (4.39 and 3.68 when this block was added), and
 * dark danger text falls below it on `--bg-selected` (4.17) (ruling R9;
 * docs/ui-guide.md records the rule). The tightest allowed pair is dark info
 * on a hovered row (4.51). The app's lighter `--accent-info-text` is not the
 * kit badge's colour.
 */
const BADGE_TEXT = {
  neutral: 'var(--text-secondary)',
  info: 'var(--accent-info)',
  success: 'var(--accent-success)',
  warning: 'var(--accent-warning-text)',
  danger: 'var(--accent-danger)',
} as const

const BADGE_BACKDROPS: { name: string; bg: string[]; on: Backdrop }[] = [
  { name: 'a card', bg: [], on: '--bg-card' },
  { name: 'the page body', bg: [], on: '--bg-surface' },
  { name: 'the kit page', bg: [], on: '--bg-page' },
  { name: 'an inset panel', bg: ['bg-sunken'], on: '--bg-card' },
  { name: 'an open table row', bg: ['bg-sunken/60'], on: '--bg-card' },
  { name: 'a hovered table row', bg: ['bg-row-hover'], on: '--bg-card' },
  { name: 'the wash-sale banner', bg: ['color-mix(in srgb, var(--accent-danger) 6%, transparent)'], on: '--bg-surface' },
]

test('kit badge text on every backdrop a badge sits on', () => {
  const styles = read('styles/jhp-ui.css')
  for (const [tone, fg] of Object.entries(BADGE_TEXT)) {
    // The pinned colour is the one the kit draws, so a kit copy that changes it fails here.
    const rule = tone === 'neutral' ? /\.jhp-badge \{[^}]*\bcolor: ([^;]+);/ : new RegExp(`\\.jhp-badge\\[data-tone="${tone}"\\][^}]*\\bcolor: ([^;]+);`)
    assert.equal(styles.match(rule)?.[1], fg, `kit badge text colour for ${tone}`)
  }
  const low: string[] = []
  for (const [tone, fg] of Object.entries(BADGE_TEXT)) {
    for (const backdrop of BADGE_BACKDROPS) {
      for (const theme of THEMES) {
        const ratio = measure({ id: `badge-${tone}`, spec: '', fg, bg: backdrop.bg, on: backdrop.on, min: TEXT }, themes[theme])
        if (!(ratio >= TEXT)) low.push(`${tone} badge on ${backdrop.name} ${theme}: ${fmt(ratio)} < ${TEXT}`)
      }
    }
  }
  assert.deepEqual(low, [])
})

// --- kit status lines --------------------------------------------------------

/**
 * Form errors and role'd Callouts are the kit's `StatusLine` since S5-5d:
 * `.jhp-status` in styles/jhp-ui.css, an opaque `--bg-card` fill with
 * `--text-primary` text (`--accent-warning-text` for warning), and a tone
 * accent drawn twice, as the 18px icon on the fill and as the 3px bar at the
 * start. The text and icon are measured on the fill; the bar is measured
 * against the fill inside it and against what surrounds the line outside it:
 * the page body (a form error, a load failure, the proposal banners) or a card
 * (the cash-flow, spending, cross-border and tax-planning notices). The
 * `INLINE` inks are what call sites put inside the text: an action link
 * (`TextLink`, info), a muted `Note` and a warning lead-in.
 */
const STATUS_ACCENT = {
  neutral: 'var(--text-tertiary)',
  info: 'var(--accent-info)',
  success: 'var(--accent-success)',
  warning: 'var(--accent-warning)',
  danger: 'var(--accent-danger)',
} as const

const STATUS_FILL = ['var(--bg-card)']
const STATUS_SURROUNDS: { name: string; on: Backdrop }[] = [
  { name: 'the page body', on: '--bg-surface' },
  { name: 'a card', on: '--bg-card' },
]
const STATUS_INLINE = { 'an action link': 'text-info', 'a muted note': 'text-ink-3', 'a warning lead-in': 'text-warning' } as const

test('kit status line accents and text', () => {
  const styles = read('styles/jhp-ui.css')
  const status = kitRule(styles, '.jhp-status')
  assert.equal(status.background, 'var(--bg-card)')
  assert.equal(status.color, 'var(--text-primary)')
  assert.equal(status['border-inline-start'], '3px solid var(--jhp-status-accent)')
  assert.equal(kitRule(styles, '.jhp-status > svg').color, 'var(--jhp-status-accent)')
  for (const [tone, accent] of Object.entries(STATUS_ACCENT)) {
    // The pinned accent is the one the kit draws, so a kit copy that changes it fails here.
    const rule = new RegExp(`\\.jhp-status\\[data-tone="${tone}"\\] \\{[^}]*--jhp-status-accent: ([^;]+);`)
    assert.equal(styles.match(rule)?.[1], accent, `kit status accent for ${tone}`)
  }
  assert.equal(kitRule(styles, '.jhp-status[data-tone="warning"]').color, 'var(--accent-warning-text)')
  assert.equal(themes.light['--t-meta'], '12px', 'status text is 12px: normal text, 4.5:1')

  const low: string[] = []
  const check = (label: string, pair: Omit<Pair, 'id' | 'spec'>) => {
    for (const theme of THEMES) {
      const ratio = measure({ id: label, spec: '', ...pair }, themes[theme])
      if (!(ratio >= pair.min)) low.push(`${label} ${theme}: ${fmt(ratio)} < ${pair.min}`)
    }
  }
  check('status text', { fg: 'var(--text-primary)', bg: STATUS_FILL, on: '--bg-surface', min: TEXT })
  check('warning status text', { fg: 'var(--accent-warning-text)', bg: STATUS_FILL, on: '--bg-surface', min: TEXT })
  for (const [name, fg] of Object.entries(STATUS_INLINE)) check(`${name} in a status line`, { fg, bg: STATUS_FILL, on: '--bg-surface', min: TEXT })
  for (const [tone, accent] of Object.entries(STATUS_ACCENT)) {
    check(`${tone} icon on the fill`, { fg: accent, bg: STATUS_FILL, on: '--bg-surface', min: NON_TEXT })
    for (const surround of STATUS_SURROUNDS) {
      check(`${tone} bar against ${surround.name}`, { fg: accent, bg: [], on: surround.on, against: 'outside', min: NON_TEXT })
    }
  }
  assert.deepEqual(low, [])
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
