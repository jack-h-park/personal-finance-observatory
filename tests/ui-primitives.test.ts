import { strict as assert } from 'node:assert'
import { readdirSync, readFileSync } from 'node:fs'
import { test } from 'node:test'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

import { CardRow, Columns, KpiBand, MiniStat, MiniStatGrid, Split, Stat, StatStrip, Total, TotalsStrip } from '@/components/layout'
import { ProgressBar, ShareBar } from '@/components/bars'
import { AccountCell, PositionCell } from '@/components/PositionCell'
import { maskAccountLabel } from '@/lib/account-label'
import { getUiCopy } from '@/lib/ui-copy'
import { Badge, Callout, Card, EmptyState, Label, LabeledValue, MetaItem, MetricHeroCard, FormError, HeroAside, MetricField, Note, Panel, SectionHeading } from '@/components/ui'
import { LinkChip, LinkChips } from '@/components/LinkChips'
import { Tabs } from '@/components/Tabs'
import { RankedBarList } from '@/components/RankedBars'
import { Table, Tr } from '@/components/table'
import { EmptyCell, HeroFigure, LegendItem, Swatch, Td, Th } from '@/components/ui'
import type { TableDensity } from '@/components/table'
import { CALLOUT_STRONG } from '@/components/card'
import { TEXT_LINK_ACTION, TextLink } from '@/components/controls'
import { BLOCK_SPACING } from '@/components/spacing'
import { EMPTY_VALUE } from '@/lib/format'
import { PageSkeleton } from '@/components/PageSkeleton'
import { OperatorDetails } from '@/components/OperatorDetails'
import { Disclosure } from '@/components/ui'
import { PageHeader } from '@/components/PageHeader'
import { routeName, routeSection } from '@/lib/page-names'
import { readCustomProperties } from '@/lib/contrast'
import { AllocationShares } from '@/components/AllocationShares'
import { AnnualTaxSummary } from '@/components/AnnualTaxSummary'
import { AssetCoverageNote } from '@/components/AssetCoverageNote'
import { getAnnualTaxSummary } from '@/lib/application/annual-tax-summary'
import { collectAssetCoverage } from '@/lib/application/asset-coverage'
import { summarizeNetWorth } from '@/lib/net-worth'
import { validateTaxHistory } from '@/lib/domain/taxes/history'
import taxExample from '@/examples/tax-history.synthetic.json'
import { AppRouterContext } from 'next/dist/shared/lib/app-router-context.shared-runtime'
import { Button, IconButton, SegmentedControl } from '@/components/controls'
import { Button as KitButton } from '@/components/studio-ui/ui'
import { Field, Input, Textarea } from '@/components/form'
import { squareClass } from '@/components/CoverageCalendar'
import { SidebarNav } from '@/components/SidebarNav'
import { HelpPopover, returnFocusOnClose } from '@/components/HelpPopover'
import { getPageCopy } from '@/lib/ui-copy'
import { COVERAGE_MONTH_STATUSES } from '@/lib/application/coverage-calendar'

// tsx compiles the component's JSX with the classic runtime, which reads a
// global React; Next supplies it in the app, so the test does here.
;(globalThis as { React?: typeof React }).React = React

const h = React.createElement

/** The class attribute of the element whose text is exactly `text`. */
function classOfText(html: string, text: string): string | undefined {
  const escaped = text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const match = html.match(new RegExp(`<div class="([^"]*)">${escaped}</div>`))
  return match?.[1]
}

const BASE = 'mt-1 font-medium leading-tight tabular-nums'

test('MetricField value defaults to the title size and neutral ink', () => {
  const html = renderToStaticMarkup(h(MetricField, { label: 'L', value: 'V' }))
  assert.equal(classOfText(html, 'V'), `${BASE} text-title text-ink`)
})

test('MetricField size="metric" emits text-metric', () => {
  const html = renderToStaticMarkup(h(MetricField, { label: 'L', value: 'V', size: 'metric' }))
  assert.equal(classOfText(html, 'V'), `${BASE} text-metric text-ink`)
})

test('MetricField size="caption" emits text-caption', () => {
  const html = renderToStaticMarkup(h(MetricField, { label: 'L', value: 'V', size: 'caption' }))
  assert.equal(classOfText(html, 'V'), `${BASE} text-caption text-ink`)
})

test('MetricField truncate adds truncate before the tone class', () => {
  const html = renderToStaticMarkup(h(MetricField, { label: 'L', value: 'V', truncate: true }))
  assert.equal(classOfText(html, 'V'), `${BASE} text-title truncate text-ink`)
})

test('MetricField tone="success" ends in text-success', () => {
  const html = renderToStaticMarkup(h(MetricField, { label: 'L', value: 'V', tone: 'success' }))
  assert.equal(classOfText(html, 'V'), `${BASE} text-title text-success`)
})

test('HeroAside joins two children with one divider and ends with the note', () => {
  const html = renderToStaticMarkup(
    h(HeroAside, {
      title: 'T',
      note: 'N',
      children: [
        h(MetricField, { key: 'a', label: 'A', value: 'VA', size: 'metric' }),
        h(MetricField, { key: 'b', label: 'B', value: 'VB' }),
      ],
    })
  )
  const outer = '<div class="flex min-h-[16rem] flex-col justify-between gap-4"><div class="space-y-4">'
  assert.ok(html.includes(outer), html)
  const dividers = html.match(/<div class="h-px bg-line-subtle"><\/div>/g) ?? []
  assert.equal(dividers.length, 1)
  const a = html.indexOf('>VA<')
  const divider = html.indexOf('<div class="h-px bg-line-subtle">')
  const b = html.indexOf('>VB<')
  assert.ok(a < divider && divider < b, 'divider sits between the two children')
  assert.ok(
    html.includes(
      '</div><div class="rounded-md bg-sunken px-3 py-2 text-label leading-relaxed text-ink-3">N</div></div>'
    ),
    html
  )
})

/** The class attribute of the outermost element. */
function outerClass(html: string): string | undefined {
  return html.match(/^<[a-z]+ class="([^"]*)"/)?.[1]
}

const STAT_STRIP = 'grid grid-cols-2 gap-px overflow-hidden rounded-md border border-line-subtle bg-line-subtle'

test('StatStrip columns="md-4" adds md:grid-cols-4', () => {
  const html = renderToStaticMarkup(h(StatStrip, { columns: 'md-4' , children: 'x' }))
  assert.equal(outerClass(html), `${STAT_STRIP} md:grid-cols-4`)
})

test('StatStrip columns="lg-4" adds lg:grid-cols-4', () => {
  const html = renderToStaticMarkup(h(StatStrip, { columns: 'lg-4' , children: 'x' }))
  assert.equal(outerClass(html), `${STAT_STRIP} lg:grid-cols-4`)
})

test('StatStrip columns="sm-5" adds sm:grid-cols-5', () => {
  const html = renderToStaticMarkup(h(StatStrip, { columns: 'sm-5' , children: 'x' }))
  assert.equal(outerClass(html), `${STAT_STRIP} sm:grid-cols-5`)
})

const MICRO_LABEL = 'font-medium uppercase text-ink-3 text-micro tracking-[0.08em] [&amp;:lang(ko)]:tracking-normal'

test('Stat defaults to py-3, the title size and neutral ink, with no sub', () => {
  const html = renderToStaticMarkup(h(Stat, { label: 'L', value: 'V' }))
  assert.equal(
    html,
    `<div class="bg-card px-3 py-3"><div class="${MICRO_LABEL}">L</div><div class="mt-1 font-medium tabular-nums text-title text-ink">V</div></div>`
  )
})

test('Stat sub renders the small line under the value', () => {
  const html = renderToStaticMarkup(h(Stat, { label: 'L', value: 'V', sub: 'S' }))
  assert.equal(classOfText(html, 'S'), 'mt-0.5 text-label tabular-nums text-ink-3')
})

test('Stat tone="warning" ends the value in text-warning', () => {
  const html = renderToStaticMarkup(h(Stat, { label: 'L', value: 'V', tone: 'warning' }))
  assert.equal(classOfText(html, 'V'), 'mt-1 font-medium tabular-nums text-title text-warning')
})

test('Stat dense size="body-lg" uses py-2.5 and text-body-lg', () => {
  const html = renderToStaticMarkup(h(Stat, { label: 'L', value: 'V', dense: true, size: 'body-lg', tone: 'success' }))
  assert.equal(outerClass(html), 'bg-card px-3 py-2.5')
  assert.equal(classOfText(html, 'V'), 'mt-1 font-medium tabular-nums text-body-lg text-success')
})

test('MiniStatGrid columns={3} spacing="mt-3"', () => {
  const html = renderToStaticMarkup(h(MiniStatGrid, { columns: 3, spacing: 'mt-3' , children: 'x' }))
  assert.equal(outerClass(html), 'mt-3 grid gap-3 text-caption grid-cols-3')
})

test('MiniStatGrid columns={2}', () => {
  const html = renderToStaticMarkup(h(MiniStatGrid, { columns: 2 , children: 'x' }))
  assert.equal(outerClass(html), 'grid gap-3 text-caption grid-cols-2')
})

test('MiniStatGrid columns="sm-4"', () => {
  const html = renderToStaticMarkup(h(MiniStatGrid, { columns: 'sm-4' , children: 'x' }))
  assert.equal(outerClass(html), 'grid gap-3 text-caption sm:grid-cols-4')
})

test('MiniStat is a bare div with a caption label and an unsized value', () => {
  const html = renderToStaticMarkup(h(MiniStat, { label: 'L', value: 'V', tone: 'danger' }))
  assert.equal(
    html,
    '<div><div class="text-caption text-ink-3">L</div><div class="font-medium tabular-nums text-danger">V</div></div>'
  )
})

test('MiniStat defaults to neutral ink', () => {
  const html = renderToStaticMarkup(h(MiniStat, { label: 'L', value: 'V' }))
  assert.equal(classOfText(html, 'V'), 'font-medium tabular-nums text-ink')
})

test('MetaItem is a span with an ink-3 label, a space, and the value inheriting', () => {
  const html = renderToStaticMarkup(h(MetaItem, { label: 'L', children: 'V' }))
  assert.equal(html, '<span><span class="text-ink-3">L </span>V</span>')
})

// --- LabeledValue: the one label+value atom MiniStat, Total and MetaItem wrap ---

test('LabeledValue stacks a caption label over a medium tabular value by default', () => {
  const html = renderToStaticMarkup(h(LabeledValue, { label: 'L', value: 'V' }))
  assert.equal(
    html,
    '<div><div class="text-caption text-ink-3">L</div><div class="font-medium tabular-nums text-ink">V</div></div>'
  )
})

test('LabeledValue labelStyle="caps" puts the Label recipe on the label', () => {
  const html = renderToStaticMarkup(h(LabeledValue, { label: 'L', value: 'V', labelStyle: 'caps' }))
  assert.equal(
    html,
    '<div><div class="font-medium uppercase text-ink-3 text-label tracking-[0.08em] [&amp;:lang(ko)]:tracking-normal">L</div><div class="font-medium tabular-nums text-ink">V</div></div>'
  )
})

test('LabeledValue tone colours the value', () => {
  const html = renderToStaticMarkup(h(LabeledValue, { label: 'L', value: 'V', tone: 'success' }))
  assert.equal(classOfText(html, 'V'), 'font-medium tabular-nums text-success')
})

test('LabeledValue as="dl" renders a dt/dd pair with the same classes', () => {
  assert.equal(
    renderToStaticMarkup(h(LabeledValue, { label: 'L', value: 'V', as: 'dl', tone: 'danger' })),
    '<div><dt class="text-caption text-ink-3">L</dt><dd class="font-medium tabular-nums text-danger">V</dd></div>'
  )
  assert.equal(
    renderToStaticMarkup(h(LabeledValue, { label: 'L', value: 'V', as: 'dl', labelStyle: 'caps' })),
    '<div><dt class="font-medium uppercase text-ink-3 text-label tracking-[0.08em] [&amp;:lang(ko)]:tracking-normal">L</dt><dd class="font-medium tabular-nums text-ink">V</dd></div>'
  )
})

test('LabeledValue layout="inline" is the MetaItem markup', () => {
  const html = renderToStaticMarkup(h(LabeledValue, { label: 'L', value: 'V', layout: 'inline' }))
  assert.equal(html, '<span><span class="text-ink-3">L </span>V</span>')
})

const TOTALS = 'grid gap-3 rounded-md border border-line-subtle bg-sunken px-3 py-2 text-caption'

test('TotalsStrip columns="sm-3"', () => {
  const html = renderToStaticMarkup(h(TotalsStrip, { columns: 'sm-3', children: 'x' }))
  assert.equal(outerClass(html), `${TOTALS} sm:grid-cols-3`)
})

test('TotalsStrip columns="sm-4"', () => {
  const html = renderToStaticMarkup(h(TotalsStrip, { columns: 'sm-4', children: 'x' }))
  assert.equal(outerClass(html), `${TOTALS} sm:grid-cols-4`)
})

test('TotalsStrip columns="sm-5"', () => {
  const html = renderToStaticMarkup(h(TotalsStrip, { columns: 'sm-5', children: 'x' }))
  assert.equal(outerClass(html), `${TOTALS} sm:grid-cols-5`)
})

/** The class set of the outermost element, order ignored. */
function outerClassSet(html: string): string[] {
  return (outerClass(html) ?? '').split(/\s+/).sort()
}

test('Columns writes grid, the recipe and the gap, then the call site classes', () => {
  const html = renderToStaticMarkup(h(Columns, { columns: 'sm-2', gap: 4, children: 'x' }))
  assert.match(html, /^<div /)
  assert.equal(outerClass(html), 'grid sm:grid-cols-2 gap-4')
})

test('Columns with a two-breakpoint recipe and no gap keeps the call site dividers', () => {
  const html = renderToStaticMarkup(
    h(Columns, { columns: '1-md-2', className: 'divide-y divide-line-subtle md:divide-x md:divide-y-0', children: 'x' })
  )
  assert.deepEqual(
    outerClassSet(html),
    'grid grid-cols-1 divide-y divide-line-subtle md:grid-cols-2 md:divide-x md:divide-y-0'.split(' ').sort()
  )
})

test('Columns as="dl" renders a definition list with the split gap', () => {
  const html = renderToStaticMarkup(h(Columns, { columns: 'sm-2-lg-4', gap: 'x-8-y-3', as: 'dl', className: 'text-caption', children: 'x' }))
  assert.match(html, /^<dl /)
  assert.deepEqual(outerClassSet(html), 'grid gap-x-8 gap-y-3 text-caption sm:grid-cols-2 lg:grid-cols-4'.split(' ').sort())
})

test('no Columns call site passes grid-cols or gap classes through className', () => {
  const offenders: string[] = []
  for (const dir of ['app', 'components']) {
    for (const entry of readdirSync(dir, { recursive: true, encoding: 'utf8' })) {
      if (!entry.endsWith('.tsx')) continue
      const source = readFileSync(`${dir}/${entry}`, 'utf8')
      for (const match of source.matchAll(/<Columns\b[^>]*?className="([^"]*)"/g)) {
        if (match[1].split(/\s+/).some((cls) => /(^|:)(grid-cols-|gap-)/.test(cls))) offenders.push(`${dir}/${entry}: ${match[1]}`)
      }
    }
  }
  assert.deepEqual(offenders, [])
})

test('Total is a bare div with the default Label and a neutral value', () => {
  const html = renderToStaticMarkup(h(Total, { label: 'L', value: 'V' }))
  assert.equal(
    html,
    '<div><div class="font-medium uppercase text-ink-3 text-label tracking-[0.08em] [&amp;:lang(ko)]:tracking-normal">L</div><div class="font-medium tabular-nums text-ink">V</div></div>'
  )
})

test('Total tone="danger" ends the value in text-danger', () => {
  const html = renderToStaticMarkup(h(Total, { label: 'L', value: 'V', tone: 'danger' }))
  assert.equal(classOfText(html, 'V'), 'font-medium tabular-nums text-danger')
})

// --- LinkChip / LinkChips / Tabs ---

/** The opening tag of the first <a> in the markup. */
function anchorTag(html: string): string {
  return html.match(/<a [^>]*>/)?.[0] ?? ''
}
function attr(tag: string, name: string): string | undefined {
  return tag.match(new RegExp(`\\s${name}="([^"]*)"`))?.[1]
}

const CHIP_INFO = 'rounded-sm border px-2 py-1 text-label font-medium'
const CHIP_INK = 'inline-flex min-h-8 items-center rounded-sm border px-2.5 text-label font-medium transition-colors'
/** A class string that draws its own focus: any ring utility or an outline-none. The kit's :focus-visible ring owns focus. */
const SELF_FOCUS = /(?:^|\s)(?:[\w-]+:)*(?:ring(?:-[\w/-]+)?|outline-none)(?=\s|$)/

const chipCases: [string, 'info' | 'ink' | undefined, boolean, string][] = [
  ['info (default) active', undefined, true, `${CHIP_INFO} border-line-selected bg-selected text-info-text`],
  ['info inactive', 'info', false, `${CHIP_INFO} border-line-control text-ink-2 hover:border-info hover:text-info`],
  ['ink active', 'ink', true, `${CHIP_INK} border-line-selected bg-selected text-ink`],
  ['ink inactive', 'ink', false, `${CHIP_INK} border-line-control bg-card text-ink-2 hover:border-line-strong hover:bg-hover hover:text-ink`],
]
for (const [name, variant, active, expected] of chipCases) {
  test(`LinkChip ${name}`, () => {
    const html = renderToStaticMarkup(h(LinkChip, { href: '/x', active, ...(variant ? { variant } : {}), children: 'C' }))
    assert.equal(attr(anchorTag(html), 'class'), expected)
    assert.doesNotMatch(expected, SELF_FOCUS)
  })
}

test('LinkChip ariaCurrent defaults to "true": aria-current only when active', () => {
  const on = anchorTag(renderToStaticMarkup(h(LinkChip, { href: '/x', active: true, children: 'C' })))
  const off = anchorTag(renderToStaticMarkup(h(LinkChip, { href: '/x', active: false, children: 'C' })))
  assert.equal(attr(on, 'aria-current'), 'true')
  assert.equal(attr(off, 'aria-current'), undefined)
})

test('LinkChip ariaCurrent="page" emits aria-current="page" when active', () => {
  const on = anchorTag(renderToStaticMarkup(h(LinkChip, { href: '/x', active: true, ariaCurrent: 'page', children: 'C' })))
  const off = anchorTag(renderToStaticMarkup(h(LinkChip, { href: '/x', active: false, ariaCurrent: 'page', children: 'C' })))
  assert.equal(attr(on, 'aria-current'), 'page')
  assert.equal(attr(off, 'aria-current'), undefined)
})

test('LinkChip ariaCurrent="none" emits no aria-current and no aria-pressed, and forwards aria-label and title', () => {
  const tag = anchorTag(renderToStaticMarkup(h(LinkChip, { href: '/x', active: true, ariaCurrent: 'none', title: 'T', 'aria-label': 'A', children: 'C' })))
  assert.equal(attr(tag, 'aria-current'), undefined)
  assert.equal(attr(tag, 'aria-pressed'), undefined)
  assert.equal(attr(tag, 'aria-label'), 'A')
  assert.equal(attr(tag, 'title'), 'T')
  assert.equal(attr(tag, 'href'), '/x')
})

const ITEMS = [
  { key: 'a', href: '/?k=a', label: 'A' },
  { key: 'b', href: '/?k=b', label: 'B', title: 'Bee' },
] as const

test('LinkChips as="fragment" (default) renders bare chips, keyed by the caller', () => {
  const html = renderToStaticMarkup(h(LinkChips, { items: [...ITEMS], current: 'b' }))
  assert.ok(html.startsWith('<a '))
  assert.equal((html.match(/<a /g) ?? []).length, 2)
  assert.ok(html.includes('aria-current="true"'))
  assert.ok(html.includes('title="Bee"'))
})

test('LinkChips ariaCurrent="page" variant="ink" marks the active chip with page and the ink classes', () => {
  const html = renderToStaticMarkup(h(LinkChips, { items: [...ITEMS], current: 'b', ariaCurrent: 'page', variant: 'ink' }))
  const tags = html.match(/<a [^>]*>/g) ?? []
  assert.equal(tags.length, 2)
  assert.equal(attr(tags[0], 'aria-current'), undefined)
  assert.equal(attr(tags[0], 'class'), `${CHIP_INK} border-line-control bg-card text-ink-2 hover:border-line-strong hover:bg-hover hover:text-ink`)
  assert.equal(attr(tags[1], 'aria-current'), 'page')
  assert.equal(attr(tags[1], 'class'), `${CHIP_INK} border-line-selected bg-selected text-ink`)
})

test('LinkChips as="nav" wraps in a labelled nav', () => {
  const html = renderToStaticMarkup(h(LinkChips, { items: [...ITEMS], current: 'a', as: 'nav', label: 'Years' }))
  assert.ok(html.startsWith('<nav aria-label="Years" class="flex flex-wrap items-center justify-end gap-1">'), html)
})

test('LinkChips as="group" wraps in a labelled role=group div', () => {
  const html = renderToStaticMarkup(h(LinkChips, { items: [...ITEMS], current: 'a', as: 'group', label: 'G' }))
  assert.ok(html.startsWith('<div role="group" aria-label="G" class="flex flex-wrap items-center justify-end gap-1">'), html)
})

const TAB_BASE = 'inline-flex min-h-11 shrink-0 items-center whitespace-nowrap border-b-[3px] px-4 text-role-panel font-semibold focus-visible:shadow-[inset_0_0_0_2px_var(--focus-ring-color)]'

test('Tabs nav and items', () => {
  const html = renderToStaticMarkup(h(Tabs, { label: 'P', items: [{ key: 's', href: '/p?tab=s', label: 'S' }, { key: 't', href: '/p?tab=t', label: 'T' }], current: 's' }))
  assert.ok(html.startsWith('<div class="mb-6"><nav aria-label="P" class="tab-scroll-hint flex gap-1 overflow-x-auto overflow-y-hidden border-b border-line-subtle">'), html)
  assert.ok(html.endsWith('</nav></div>'), html)
  const tags = html.match(/<a [^>]*>/g) ?? []
  assert.equal(tags.length, 2)
  assert.equal(attr(tags[0], 'class'), `${TAB_BASE} border-info text-ink`)
  assert.equal(attr(tags[0], 'aria-current'), 'page')
  assert.equal(attr(tags[1], 'class'), `${TAB_BASE} border-transparent text-ink-2 hover:text-ink`)
  assert.equal(attr(tags[1], 'aria-current'), undefined)
})

test("Tabs shows the selected item's description", () => {
  const html = renderToStaticMarkup(
    h(Tabs, {
      label: 'P',
      items: [
        { key: 's', href: '/p?tab=s', label: 'S', description: 'About S' },
        { key: 't', href: '/p?tab=t', label: 'T', description: 'About T' },
      ],
      current: 't',
    })
  )
  const p = html.match(/<p id="([^"]+)" class="mt-2 text-role-ui text-ink-2">About T<\/p>/)
  assert.ok(p, html)
  assert.ok(!html.includes('About S'), html)
  // The current tab names the line that says what it holds; the others do not.
  const tags = html.match(/<a [^>]*>/g) ?? []
  assert.equal(attr(tags[1], 'aria-describedby'), p[1])
  assert.equal(attr(tags[0] ?? '', 'aria-describedby'), undefined)
})

test('Tabs without descriptions set no aria-describedby', () => {
  const html = renderToStaticMarkup(h(Tabs, { label: 'P', items: [{ key: 's', href: '/p', label: 'S' }], current: 's' }))
  assert.ok(!html.includes('aria-describedby'), html)
})

test('the tab scroll hint is defined in the global stylesheet', () => {
  const css = readFileSync(new URL('../styles/globals.css', import.meta.url), 'utf8')
  assert.ok(css.includes('.tab-scroll-hint'), 'missing .tab-scroll-hint')
})

/** The outer element's tag and attributes, as rendered. */
function outer(html: string): { tag: string; attrs: string; className: string | undefined } {
  const match = html.match(/^<(\w+)([^>]*)>/)
  assert.ok(match, `no element in ${html}`)
  const className = match[2].match(/ class="([^"]*)"/)?.[1]
  return { tag: match[1], attrs: match[2], className }
}

const PANEL = 'rounded-md border border-line-subtle bg-sunken'

test('Panel defaults to a bordered div with px-3 py-2 and no text classes', () => {
  const el = outer(renderToStaticMarkup(h(Panel, { children: 'x' })))
  assert.equal(el.tag, 'div')
  assert.equal(el.className, `${PANEL} px-3 py-2`)
})

test('Panel spacing="mt-4" leads the class string', () => {
  assert.equal(outer(renderToStaticMarkup(h(Panel, { spacing: 'mt-4', children: 'x' }))).className, `mt-4 ${PANEL} px-3 py-2`)
})

test('Panel text values', () => {
  const cls = (text: 'caption' | 'caption-2' | 'caption-3' | 'caption-note' | 'label-note') =>
    outer(renderToStaticMarkup(h(Panel, { text, children: 'x' }))).className
  assert.equal(cls('caption'), `${PANEL} px-3 py-2 text-caption`)
  assert.equal(cls('caption-2'), `${PANEL} px-3 py-2 text-caption text-ink-2`)
  assert.equal(cls('caption-3'), `${PANEL} px-3 py-2 text-caption text-ink-3`)
  assert.equal(cls('caption-note'), `${PANEL} px-3 py-2 text-caption leading-relaxed text-ink-3`)
  assert.equal(cls('label-note'), `${PANEL} px-3 py-2 text-label leading-relaxed text-ink-3`)
})

test('Panel caption-2 note forwards role and id, with spacing="mb-4"', () => {
  const el = outer(renderToStaticMarkup(h(Panel, { text: 'caption-2', spacing: 'mb-4', role: 'note', id: 'n', children: 'x' })))
  assert.equal(el.className, `mb-4 ${PANEL} px-3 py-2 text-caption text-ink-2`)
  assert.match(el.attrs, / role="note"/)
  assert.match(el.attrs, / id="n"/)
})

test('Panel caption-note with spacing="mb-3"', () => {
  const el = outer(renderToStaticMarkup(h(Panel, { text: 'caption-note', spacing: 'mb-3', children: 'x' })))
  assert.equal(el.className, `mb-3 ${PANEL} px-3 py-2 text-caption leading-relaxed text-ink-3`)
})

test('Panel pad values', () => {
  assert.equal(outer(renderToStaticMarkup(h(Panel, { pad: 'md', children: 'x' }))).className, `${PANEL} p-3`)
  assert.equal(outer(renderToStaticMarkup(h(Panel, { pad: 'tall', children: 'x' }))).className, `${PANEL} px-3 py-3`)
})

test('Panel layout values', () => {
  assert.equal(outer(renderToStaticMarkup(h(Panel, { layout: 'stack-2', children: 'x' }))).className, `${PANEL} px-3 py-2 space-y-2`)
  assert.equal(
    outer(renderToStaticMarkup(h(Panel, { pad: 'tall', layout: 'tall', children: 'x' }))).className,
    `${PANEL} px-3 py-3 flex min-h-[15rem] flex-col`
  )
  assert.equal(
    outer(renderToStaticMarkup(h(Panel, { text: 'label-note', layout: 'span-2', children: 'x' }))).className,
    `${PANEL} px-3 py-2 text-label leading-relaxed text-ink-3 sm:col-span-2`
  )
})

test('Panel as="a" adds the hover border and forwards href, target and rel', () => {
  const el = outer(
    renderToStaticMarkup(h(Panel, { as: 'a', href: 'https://example.com/', target: '_blank', rel: 'noreferrer', children: 'x' }))
  )
  assert.equal(el.tag, 'a')
  assert.equal(el.className, `${PANEL} px-3 py-2 hover:border-info`)
  assert.match(el.attrs, / href="https:\/\/example.com\/"/)
  assert.match(el.attrs, / target="_blank"/)
  assert.match(el.attrs, / rel="noreferrer"/)
})

test('a suffixed Field draws focus on its wrapper, in forced-colors mode too', () => {
  const html = renderToStaticMarkup(h(Field, { label: 'L', name: 'n', defaultValue: 1, suffix: 'x' }))
  const wrapper = html.match(/<span class="(flex min-h-11 items-stretch overflow-hidden[^"]*)"/)?.[1] ?? ''
  const tokens = wrapper.split(' ')
  assert.ok(tokens.includes('has-[:focus-visible]:[box-shadow:var(--focus-ring)]'))
  assert.ok(tokens.includes('forced-colors:has-[:focus-visible]:outline'))
  assert.ok(tokens.includes('forced-colors:has-[:focus-visible]:outline-2'))
})

test('Panel as="form" pad="md" forwards action', () => {
  const el = outer(renderToStaticMarkup(h(Panel, { as: 'form', pad: 'md', action: '/save', children: 'x' })))
  assert.equal(el.tag, 'form')
  assert.equal(el.className, `${PANEL} p-3`)
  assert.match(el.attrs, / action="\/save"/)
})

test('Panel bordered={false} text="label-note" is the borderless soft note', () => {
  const soft = 'rounded-md bg-sunken px-3 py-2 text-label leading-relaxed text-ink-3'
  const cls = (spacing?: 'mt-3' | 'mb-3') =>
    outer(renderToStaticMarkup(h(Panel, { bordered: false, text: 'label-note', spacing, children: 'x' }))).className
  assert.equal(cls(), soft)
  assert.equal(cls('mt-3'), `mt-3 ${soft}`)
  assert.equal(cls('mb-3'), `mb-3 ${soft}`)
  const p = outer(renderToStaticMarkup(h(Panel, { as: 'p', bordered: false, text: 'label-note', spacing: 'mb-5', children: 'x' })))
  assert.equal(p.tag, 'p')
  assert.equal(p.className, `mb-5 ${soft}`)
})

test('Panel fill and edge: an unfilled box, the faint tint and the default edge (S3-5)', () => {
  assert.equal(outer(renderToStaticMarkup(h(Panel, { fill: 'none', children: 'x' }))).className, 'rounded-md border border-line-subtle px-3 py-2')
  assert.equal(outer(renderToStaticMarkup(h(Panel, { fill: 'faint', children: 'x' }))).className, 'rounded-md border border-line-subtle bg-sunken/60 px-3 py-2')
  assert.equal(outer(renderToStaticMarkup(h(Panel, { edge: 'default', children: 'x' }))).className, 'rounded-md border border-line bg-sunken px-3 py-2')
  assert.equal(outer(renderToStaticMarkup(h(Panel, { fill: 'sunken', edge: 'subtle', children: 'x' }))).className, `${PANEL} px-3 py-2`)
})

test('Panel S3-5 pads, text and layouts', () => {
  const cls = (props: Record<string, unknown>) => outer(renderToStaticMarkup(h(Panel, { ...props, children: 'x' } as never))).className
  assert.equal(cls({ pad: 'lg' }), `${PANEL} p-4`)
  assert.equal(cls({ pad: 'row' }), `${PANEL} px-3 py-1`)
  assert.equal(cls({ pad: 'responsive' }), `${PANEL} p-3 sm:p-4`)
  assert.equal(cls({ text: 'label' }), `${PANEL} px-3 py-2 text-label`)
  assert.equal(cls({ layout: 'stack-3' }), `${PANEL} px-3 py-2 space-y-3`)
  assert.equal(cls({ layout: 'row' }), `${PANEL} px-3 py-2 flex flex-wrap items-center justify-between gap-2`)
})

test('Panel as="section" forwards label as aria-label and live as aria-live', () => {
  const el = outer(renderToStaticMarkup(h(Panel, { as: 'section', label: 'Saved', live: 'polite', children: 'x' })))
  assert.equal(el.tag, 'section')
  assert.match(el.attrs, / aria-label="Saved"/)
  assert.match(el.attrs, / aria-live="polite"/)
  assert.doesNotMatch(renderToStaticMarkup(h(Panel, { children: 'x' })), /aria-/)
})

test('Panel takes label and live only as a section', () => {
  // @ts-expect-error an aria-label on a role-less div is prohibited, so label needs as="section"
  const labelled: React.ComponentProps<typeof Panel> = { label: 'Saved', children: 'x' }
  // @ts-expect-error a live region is announced as a named section, so live needs as="section"
  const live: React.ComponentProps<typeof Panel> = { as: 'div', live: 'polite', children: 'x' }
  // @ts-expect-error a link tile is not a section either
  const tile: React.ComponentProps<typeof Panel> = { as: 'a', href: '/x', label: 'Saved', children: 'x' }
  const section: React.ComponentProps<typeof Panel> = { as: 'section', label: 'Saved', live: 'polite', children: 'x' }
  assert.ok(labelled && live && tile && section)
})

/** The kit's status line, as `StatusLine` draws it: role and tone on the root, the text in its body. */
function statusLine(html: string) {
  const root = outer(html)
  return { ...root, text: /<span class="jhp-status__text">([\s\S]*)<\/span><\/span><\/div>$/.exec(html)?.[1] ?? null }
}

test('a Callout with role="status" is the kit status line in its tone, with spacing as its only class', () => {
  // The proposal banners: strong caption Callouts with role="status" before S5-5d.
  const props = { emphasis: 'strong', size: 'caption', role: 'status', spacing: 'mb-4' } as const
  for (const tone of ['success', 'warning'] as const) {
    const line = statusLine(renderToStaticMarkup(h(Callout, { ...props, tone, children: 'x' })))
    assert.equal(line.tag, 'div')
    assert.equal(line.className, 'jhp-status mb-4')
    assert.match(line.attrs, new RegExp(` data-tone="${tone}" role="status"`))
    assert.equal(line.text, 'x')
  }
  // No spacing: the kit class alone. Rich children stay as they are.
  const bare = statusLine(renderToStaticMarkup(h(Callout, { tone: 'info', role: 'status', children: h('a', { href: '/x' }, 'link') })))
  assert.equal(bare.className, 'jhp-status')
  assert.equal(bare.text, '<a href="/x">link</a>')
})

test('a Callout with role="alert" is the kit danger status line, announced as an alert', () => {
  const html = renderToStaticMarkup(h(Callout, { tone: 'danger', role: 'alert', size: 'caption', children: 'x' }))
  const line = statusLine(html)
  assert.equal(line.className, 'jhp-status')
  assert.match(line.attrs, / data-tone="danger" role="alert"/)
  // One live region: the kit root is the only element with a role.
  assert.equal((html.match(/ role="/g) ?? []).length, 1)
})

test('a Callout pairs its role with the tone the kit announces it as', () => {
  // @ts-expect-error the kit announces only danger as an alert
  const warningAlert: React.ComponentProps<typeof Callout> = { tone: 'warning', role: 'alert', children: 'x' }
  // @ts-expect-error the kit announces danger as an alert, never as a status
  const dangerStatus: React.ComponentProps<typeof Callout> = { tone: 'danger', role: 'status', children: 'x' }
  const note: React.ComponentProps<typeof Callout> = { tone: 'danger', role: 'note', children: 'x' }
  // @ts-expect-error a notice is the kit's status line: no landmark element and no accessible name
  const asideStatus: React.ComponentProps<typeof Callout> = { tone: 'info', role: 'status', as: 'aside', label: 'X', children: 'x' }
  // @ts-expect-error nor an `as` element alone
  const paragraphAlert: React.ComponentProps<typeof Callout> = { tone: 'danger', role: 'alert', as: 'p', children: 'x' }
  assert.ok(warningAlert && dangerStatus && note && asideStatus && paragraphAlert)
})

test('a role\'d Callout with the rule emphasis or the page layout stays a content box', () => {
  assert.equal(
    renderToStaticMarkup(h(Callout, { tone: 'warning', emphasis: 'rule', role: 'status', children: 'x' })),
    '<div class="border-l-2 border-warning px-3 py-1" role="status">x</div>'
  )
  assert.equal(
    renderToStaticMarkup(h(Callout, { tone: 'neutral', emphasis: 'soft', layout: 'page', role: 'status', children: 'x' })),
    '<div class="rounded-md border px-5 py-6 border-line bg-card text-ink-2 mx-auto max-w-xl shadow-card" role="status">x</div>'
  )
})

/** Role-less Callouts, captured on 8b6541e before the status-line branch: byte for byte. */
const CALLOUT_GOLDENS: [React.ComponentProps<typeof Callout>, string][] = [
  [{ tone: 'warning', size: 'label', spacing: 'mb-4', children: 'x' }, '<div class="mb-4 rounded-md border px-3 py-2 text-label border-warning/30 bg-warning/10 text-warning">x</div>'],
  [{ tone: 'warning', emphasis: 'strong', size: 'label', as: 'p', spacing: 'mb-3', children: 'x' }, '<p class="mb-3 rounded-md border px-3 py-2 text-label border-warning/30 bg-warning/10 text-warning">x</p>'],
  [{ tone: 'warning', emphasis: 'soft', size: 'label', relaxed: true, children: 'x' }, '<div class="rounded-md border px-3 py-2 text-label leading-relaxed border-warning/30 bg-warning/5 text-ink-2">x</div>'],
  [{ tone: 'warning', emphasis: 'soft', size: 'caption', children: 'x' }, '<div class="rounded-md border px-3 py-2 text-caption border-warning/30 bg-warning/5 text-ink-2">x</div>'],
  [{ tone: 'success', emphasis: 'soft', layout: 'aside', children: 'x' }, '<div class="rounded-md border px-3 py-2 border-success/30 bg-success/5 text-ink-2 shrink-0 lg:max-w-[19rem]">x</div>'],
  [{ tone: 'info', emphasis: 'rule', children: 'x' }, '<div class="border-l-2 border-info px-3 py-1">x</div>'],
  [{ tone: 'neutral', emphasis: 'soft', layout: 'page', children: 'x' }, '<div class="rounded-md border px-5 py-6 border-line bg-card text-ink-2 mx-auto max-w-xl shadow-card">x</div>'],
  [{ tone: 'neutral', emphasis: 'soft', as: 'aside', label: 'L', spacing: 'mb-5', size: 'body', children: 'x' }, '<aside aria-label="L" class="mb-5 rounded-md border px-3 py-2 text-body border-line bg-card text-ink-2">x</aside>'],
  [{ tone: 'info', spacing: 'mb-3', children: 'x' }, '<div class="mb-3 rounded-md border px-3 py-2 border-info/30 bg-info/10 text-info-text">x</div>'],
  [{ tone: 'danger', children: 'x' }, '<div class="rounded-md border px-3 py-2 border-danger/30 bg-danger/10 text-danger">x</div>'],
  [{ tone: 'info', role: 'note', children: 'x' }, '<div class="rounded-md border px-3 py-2 border-info/30 bg-info/10 text-info-text" role="note">x</div>'],
]

test('a Callout without a status or alert role renders as before, byte for byte', () => {
  for (const [props, golden] of CALLOUT_GOLDENS) assert.equal(renderToStaticMarkup(h(Callout, props)), golden)
})

test('Callout strong label, as a div and as a p', () => {
  const div = outer(renderToStaticMarkup(h(Callout, { tone: 'warning', size: 'label', spacing: 'mb-4', children: 'x' })))
  assert.equal(div.tag, 'div')
  assert.equal(div.className, 'mb-4 rounded-md border px-3 py-2 text-label border-warning/30 bg-warning/10 text-warning')
  assert.doesNotMatch(div.attrs, / role=/)
  const p = outer(
    renderToStaticMarkup(h(Callout, { tone: 'warning', emphasis: 'strong', size: 'label', as: 'p', spacing: 'mb-3', children: 'x' }))
  )
  assert.equal(p.tag, 'p')
  assert.equal(p.className, 'mb-3 rounded-md border px-3 py-2 text-label border-warning/30 bg-warning/10 text-warning')
})

test('Callout soft warning, label relaxed', () => {
  assert.equal(
    outer(renderToStaticMarkup(h(Callout, { tone: 'warning', emphasis: 'soft', size: 'label', relaxed: true, children: 'x' }))).className,
    'rounded-md border px-3 py-2 text-label leading-relaxed border-warning/30 bg-warning/5 text-ink-2'
  )
  // The caption relaxed role="status" form (tax planning's coverage warning) is a kit status line since S5-5d.
  const status = statusLine(
    renderToStaticMarkup(
      h(Callout, { tone: 'warning', emphasis: 'soft', size: 'caption', relaxed: true, role: 'status', spacing: 'mt-3', children: 'x' })
    )
  )
  assert.equal(status.className, 'jhp-status mt-3')
  assert.match(status.attrs, / data-tone="warning" role="status"/)
})

test('Callout soft success layout="aside" has no size and the aside width', () => {
  assert.equal(
    outer(renderToStaticMarkup(h(Callout, { tone: 'success', emphasis: 'soft', layout: 'aside', children: 'x' }))).className,
    'rounded-md border px-3 py-2 border-success/30 bg-success/5 text-ink-2 shrink-0 lg:max-w-[19rem]'
  )
})

test('Callout rule is a left rule in the tone colour', () => {
  for (const tone of ['info', 'success', 'warning'] as const) {
    assert.equal(
      outer(renderToStaticMarkup(h(Callout, { tone, emphasis: 'rule', children: 'x' }))).className,
      `border-l-2 border-${tone} px-3 py-1`
    )
  }
})

// — Note ——————————————————————————————————————————————————————————————————————
// One assertion per class combination the footnote inventory recorded.

const NOTE_CASES: [string, Record<string, unknown>, string][] = [
  ['label, no spacing', {}, 'text-label text-ink-3'],
  ['label above-2', { spacing: 'above-2' }, 'mt-2 text-label text-ink-3'],
  ['label above-3', { spacing: 'above-3' }, 'mt-3 text-label text-ink-3'],
  ['label above-1', { spacing: 'above-1' }, 'mt-1 text-label text-ink-3'],
  ['label above-0.5', { spacing: 'above-0.5' }, 'mt-0.5 text-label text-ink-3'],
  ['label below-3', { spacing: 'below-3' }, 'mb-3 text-label text-ink-3'],
  ['label relaxed below-2 (S3-5)', { relaxed: true, spacing: 'below-2' }, 'mb-2 text-label leading-relaxed text-ink-3'],
  ['label below-5', { spacing: 'below-5' }, 'mb-5 text-label text-ink-3'],
  ['label relaxed', { relaxed: true }, 'text-label leading-relaxed text-ink-3'],
  ['label relaxed above-3', { relaxed: true, spacing: 'above-3' }, 'mt-3 text-label leading-relaxed text-ink-3'],
  ['label relaxed above-2', { relaxed: true, spacing: 'above-2' }, 'mt-2 text-label leading-relaxed text-ink-3'],
  ['label relaxed above-1', { relaxed: true, spacing: 'above-1' }, 'mt-1 text-label leading-relaxed text-ink-3'],
  ['label relaxed below-3', { relaxed: true, spacing: 'below-3' }, 'mb-3 text-label leading-relaxed text-ink-3'],
  ['caption, no spacing', { size: 'caption' }, 'text-caption text-ink-3'],
  ['caption below-3', { size: 'caption', spacing: 'below-3' }, 'mb-3 text-caption text-ink-3'],
  ['caption below-4', { size: 'caption', spacing: 'below-4' }, 'mb-4 text-caption text-ink-3'],
  ['caption below-3 warning', { size: 'caption', spacing: 'below-3', tone: 'warning' }, 'mb-3 text-caption text-warning'],
  ['body', { size: 'body' }, 'text-body text-ink-3'],
  ['micro medium above-2', { size: 'micro', weight: 'medium', spacing: 'above-2' }, 'mt-2 text-micro font-medium text-ink-3'],
  ['inherit', { size: 'inherit' }, 'text-ink-3'],
  ['row above-3', { row: true, spacing: 'above-3' }, 'mt-3 flex flex-wrap items-center gap-2 text-label text-ink-3'],
  ['row below-4', { row: true, spacing: 'below-4' }, 'mb-4 flex flex-wrap items-center gap-2 text-label text-ink-3'],
  ['band top relaxed', { band: 'top', relaxed: true }, 'border-t border-line-subtle px-4 py-3 text-label leading-relaxed text-ink-3'],
  [
    'band bottom relaxed',
    { band: 'bottom', relaxed: true },
    'border-b border-line-subtle bg-sunken px-4 py-3 text-label leading-relaxed text-ink-3',
  ],
]

for (const [name, props, expected] of NOTE_CASES) {
  test(`Note ${name}`, () => {
    const el = outer(renderToStaticMarkup(h(Note, { ...props, children: 'x' } as never)))
    assert.equal(el.tag, 'p')
    assert.equal(el.className, expected)
  })
}

test('Note forwards title and keeps a Badge child inside the paragraph', () => {
  const html = renderToStaticMarkup(h(Note, { row: true, spacing: 'below-4', title: 'why', children: h(Badge, { tone: 'warning', children: 'b' }) }))
  assert.match(html, /^<p class="[^"]*" title="why"><span class="jhp-badge" data-tone="warning">b<\/span><\/p>$/)
})

// — SectionHeading ————————————————————————————————————————————————————————————

test('SectionHeading pension: page size with mb-1, bare h2', () => {
  const html = renderToStaticMarkup(h(SectionHeading, { size: 'page', spacing: 'mb-1', children: 'T' }))
  assert.equal(html, '<h2 class="mb-1 text-title font-medium text-ink">T</h2>')
})

test('SectionHeading band: the briefing band row with an inline subtitle', () => {
  const html = renderToStaticMarkup(h(SectionHeading, { size: 'section', tracking: true, layout: 'band', subtitle: 'S', children: 'T' }))
  assert.equal(
    html,
    '<div class="mb-3 mt-7 flex flex-wrap items-baseline gap-2.5 first:mt-0">' +
      '<h2 class="text-body-lg font-medium tracking-tight text-ink">T</h2>' +
      '<span class="text-label text-ink-3">S</span></div>'
  )
})

test('SectionHeading eyebrow: micro label above a tight page heading with mt-1', () => {
  const html = renderToStaticMarkup(h(SectionHeading, { size: 'page', tight: true, eyebrow: 'E', children: 'T' }))
  assert.equal(
    html,
    '<div><div class="font-medium uppercase text-ink-3 text-micro tracking-[0.08em] [&amp;:lang(ko)]:tracking-normal">E</div>' +
      '<h2 class="mt-1 text-title font-medium leading-tight text-ink">T</h2></div>'
  )
})

test('SectionHeading tight tracking page heading (opportunity analysis)', () => {
  const html = renderToStaticMarkup(h(SectionHeading, { size: 'page', tight: true, tracking: true, children: 'T' }))
  assert.equal(html, '<h2 class="text-title font-medium leading-tight tracking-tight text-ink">T</h2>')
})

test('SectionHeading action: h3 and the action in a flex row (timeline month)', () => {
  const html = renderToStaticMarkup(h(SectionHeading, { level: 3, size: 'page', action: h('span', null, 'B'), children: 'T' }))
  assert.equal(html, '<div class="flex items-center gap-2"><h3 class="text-title font-medium text-ink">T</h3><span>B</span></div>')
})

test('SectionHeading stacked subtitle (card header)', () => {
  const html = renderToStaticMarkup(h(SectionHeading, { size: 'section', subtitle: 'S', children: 'T' }))
  assert.equal(html, '<div><h2 class="text-body-lg font-medium text-ink">T</h2><p class="mt-0.5 text-label text-ink-3">S</p></div>')
})

test('SectionHeading minor h3 (proposal sub-headings)', () => {
  const html = renderToStaticMarkup(h(SectionHeading, { level: 3, size: 'minor', children: 'T' }))
  assert.equal(html, '<h3 class="text-label font-medium text-ink">T</h3>')
})

test('SectionHeading muted sub h3 with mb-2 (FBAR sub-section)', () => {
  const html = renderToStaticMarkup(h(SectionHeading, { level: 3, size: 'sub', tone: 'muted', spacing: 'mb-2', children: 'T' }))
  assert.equal(html, '<h3 class="mb-2 text-body font-medium text-ink-2">T</h3>')
})

test('SectionHeading caption size and the ink-3, inherit and danger tones (S3-5)', () => {
  assert.equal(renderToStaticMarkup(h(SectionHeading, { level: 3, size: 'caption', children: 'T' })), '<h3 class="text-caption font-medium text-ink">T</h3>')
  assert.equal(
    renderToStaticMarkup(h(SectionHeading, { level: 3, size: 'minor', tone: 'ink-3', spacing: 'mb-2', children: 'T' })),
    '<h3 class="mb-2 text-label font-medium text-ink-3">T</h3>'
  )
  assert.equal(renderToStaticMarkup(h(SectionHeading, { level: 3, size: 'caption', tone: 'inherit', children: 'T' })), '<h3 class="text-caption font-medium">T</h3>')
  assert.equal(
    renderToStaticMarkup(h(SectionHeading, { size: 'section', tracking: true, tone: 'danger', id: 'w', children: 'T' })),
    '<h2 id="w" class="text-body-lg font-medium tracking-tight text-danger">T</h2>'
  )
})

test('SectionHeading forwards id to the heading', () => {
  const html = renderToStaticMarkup(h(SectionHeading, { id: 'x', children: 'T' }))
  assert.equal(html, '<h2 id="x" class="text-body-lg font-medium text-ink">T</h2>')
})

// Bars

test('ShareBar defaults: a 12px sunken track with full-height segments (overview market bar)', () => {
  const html = renderToStaticMarkup(
    h(ShareBar, { segments: [{ key: 'a', pct: 60, title: 'A 60%', style: { backgroundImage: 'g' } }, { key: 'b', pct: 40 }] })
  )
  assert.equal(
    html,
    '<div class="flex overflow-hidden rounded-pill h-3 bg-sunken"><div class="h-full" style="width:60%;background-image:g" title="A 60%"></div><div class="h-full" style="width:40%"></div></div>'
  )
})

test('ShareBar md height with mt-5 and token fills (overview term mix)', () => {
  const html = renderToStaticMarkup(h(ShareBar, { height: 'md', spacing: 'mt-5', segments: [{ key: 'l', pct: 70, className: 'bg-success' }] }))
  assert.equal(html, '<div class="mt-5 flex overflow-hidden rounded-pill h-2 bg-sunken"><div class="h-full bg-success" style="width:70%"></div></div>')
})

test('ShareBar ariaHidden and a subtle sm track', () => {
  const html = renderToStaticMarkup(h(ShareBar, { ariaHidden: true, height: 'sm', track: 'subtle', segments: [] }))
  assert.equal(html, '<div class="flex overflow-hidden rounded-pill h-1.5 bg-line-subtle" aria-hidden="true"></div>')
})

test('ProgressBar defaults: md subtle track with a success fill', () => {
  const html = renderToStaticMarkup(h(ProgressBar, { pct: 40 }))
  assert.equal(html, '<div class="overflow-hidden rounded-pill h-2 bg-line-subtle"><div class="h-full bg-success" style="width:40%"></div></div>')
})

test('ProgressBar sm with mt-1.5 and a warning fill (tax comparison)', () => {
  const html = renderToStaticMarkup(h(ProgressBar, { pct: 40, tone: 'warning', height: 'sm', spacing: 'mt-1.5' }))
  assert.equal(html, '<div class="mt-1.5 overflow-hidden rounded-pill h-1.5 bg-line-subtle"><div class="h-full bg-warning" style="width:40%"></div></div>')
})

test('ProgressBar spacing mt-1 and mt-4', () => {
  assert.match(renderToStaticMarkup(h(ProgressBar, { pct: 1, height: 'sm', spacing: 'mt-1' })), /^<div class="mt-1 overflow-hidden rounded-pill h-1.5 bg-line-subtle">/)
  assert.match(renderToStaticMarkup(h(ProgressBar, { pct: 1, spacing: 'mt-4' })), /^<div class="mt-4 overflow-hidden rounded-pill h-2 bg-line-subtle">/)
})

test('ProgressBar roundedFill on a sunken track (review concentration)', () => {
  const html = renderToStaticMarkup(h(ProgressBar, { pct: 55, tone: 'info', track: 'sunken', roundedFill: true }))
  assert.equal(html, '<div class="overflow-hidden rounded-pill h-2 bg-sunken"><div class="h-full rounded-pill bg-info" style="width:55%"></div></div>')
})

test('ProgressBar clamps to [0, 100]', () => {
  assert.match(renderToStaticMarkup(h(ProgressBar, { pct: 150 })), /style="width:100%"/)
  assert.match(renderToStaticMarkup(h(ProgressBar, { pct: -5 })), /style="width:0%"/)
})

// Position cell

const TICKER_LINK = '<a class="font-mono text-caption font-medium text-info hover:underline" href="/positions/US/AAA">AAA</a>'

test('PositionCell stacked: market badge and ticker link over the name', () => {
  const html = renderToStaticMarkup(h(PositionCell, { market: 'US', ticker: 'AAA', name: 'Alpha' }))
  assert.match(
    html,
    new RegExp(
      '^<div class="min-w-\\[14rem\\]"><div class="flex items-center gap-2"><span class="jhp-badge" data-tone="info">US</span>' +
        TICKER_LINK.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') +
        '</div><div class="mt-1 max-w-\\[20rem\\] truncate text-caption font-medium text-ink">Alpha</div></div>$'
    )
  )
})

test('PositionCell stacked keeps the name line when the name is missing', () => {
  const html = renderToStaticMarkup(h(PositionCell, { market: 'US', ticker: 'AAA', name: null }))
  assert.ok(html.endsWith('<div class="mt-1 max-w-[20rem] truncate text-caption font-medium text-ink"></div></div>'))
})

test('PositionCell ticker layout is the link alone', () => {
  const html = renderToStaticMarkup(h(PositionCell, { market: 'US', ticker: 'AAA', layout: 'ticker', showMarket: false }))
  assert.equal(html, TICKER_LINK)
})

// Rows and splits

test('CardRow columns="main": main column and an 18-24rem side', () => {
  const html = renderToStaticMarkup(h(CardRow, { columns: 'main', children: 'x' }))
  assert.equal(html, '<div class="mb-5 grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(18rem,24rem)]">x</div>')
})

test('CardRow columns="side-main": the side column first', () => {
  const html = renderToStaticMarkup(h(CardRow, { columns: 'side-main', children: 'x' }))
  assert.equal(html, '<div class="mb-5 grid grid-cols-1 gap-5 xl:grid-cols-[minmax(18rem,24rem)_minmax(0,1fr)]">x</div>')
})

for (const [props, expected] of [
  [{ side: '20rem', at: 'lg', gap: 4 }, 'grid gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]'],
  [{ side: '18rem', at: 'lg', gap: 5 }, 'grid gap-5 lg:grid-cols-[minmax(0,1fr)_18rem]'],
  [{ side: '18rem', at: 'md', gap: 3 }, 'grid gap-3 md:grid-cols-[1fr_18rem]'],
  [{ side: '26rem', at: 'xl', gap: 4 }, 'grid gap-4 xl:grid-cols-[1fr_26rem]'],
  [{ side: '20rem', at: 'xl', gap: 5, sideFirst: true }, 'grid gap-5 xl:grid-cols-[20rem_minmax(0,1fr)]'],
] as const) {
  test(`Split ${JSON.stringify(props)}`, () => {
    const html = renderToStaticMarkup(h(Split, { ...props, children: 'x' }))
    assert.equal(html, `<div class="${expected}">x</div>`)
  })
}

test('Split throws on a combination not in its table', () => {
  assert.throws(() => renderToStaticMarkup(h(Split, { side: '26rem', at: 'md', gap: 3, children: 'x' })), /Split/)
})

// — Card issues ————————————————————————————————————————————————————————————————

/** The header of a rendered Card. */
function cardHeader(html: string): string {
  return html.match(/<header[^>]*>([\s\S]*)<\/header>/)?.[1] ?? ''
}

test('Card issues with a count shows a warning badge in the header', () => {
  const html = renderToStaticMarkup(h(Card, { title: 'T', issues: { count: 3 }, children: 'x' }))
  const header = cardHeader(html)
  assert.ok(header.includes('<span class="jhp-badge" data-tone="warning">3 to review</span>'), header)
})

test('Card issues with problem severity shows a danger badge', () => {
  const html = renderToStaticMarkup(h(Card, { title: 'T', issues: { count: 2, severity: 'problem' }, children: 'x' }))
  assert.ok(cardHeader(html).includes('<span class="jhp-badge" data-tone="danger">2 to review</span>'), html)
})

test('Card issues with a zero count renders no badge', () => {
  const withZero = renderToStaticMarkup(h(Card, { title: 'T', issues: { count: 0 }, children: 'x' }))
  const without = renderToStaticMarkup(h(Card, { title: 'T', children: 'x' }))
  assert.equal(withZero, without)
})

test('Card issues badge sits before the action', () => {
  const html = renderToStaticMarkup(
    h(Card, { title: 'T', issues: { count: 1 }, action: h('a', { href: '/x' }, 'act'), children: 'x' }),
  )
  const header = cardHeader(html)
  assert.ok(header.includes('1 to review'))
  assert.ok(header.indexOf('1 to review') < header.indexOf('act'))
})

test('Card with an action and no issues puts the action in one wrapping box', () => {
  const html = renderToStaticMarkup(h(Card, { title: 'T', action: h('a', { href: '/x' }, 'act'), children: 'x' }))
  assert.match(cardHeader(html), /<\/div><div class="flex flex-wrap items-center justify-end gap-1"><a href="\/x">act<\/a><\/div>$/)
})

test('Card header wraps, and a fragment action stays one header item', () => {
  // An action passed as a fragment of links. Unboxed, each link became a header
  // item, and on a phone the title shrank to one Hangul character per line.
  const chips = h(React.Fragment, null, h('a', { href: '/1' }, '1M'), h('a', { href: '/2' }, '3M'))
  const html = renderToStaticMarkup(h(Card, { title: 'T', action: chips, children: 'x' }))
  assert.match(html, /<header class="flex flex-wrap items-center justify-between /)
  assert.match(cardHeader(html), /^<div class="flex items-center">.*?<\/div><div class="[^"]*"><a href="\/1">1M<\/a><a href="\/2">3M<\/a><\/div>$/)
})

test('Callout takes a label only as an aside', () => {
  // @ts-expect-error an aria-label on a role-less div or p is prohibited, so label needs as="aside"
  const props: React.ComponentProps<typeof Callout> = { tone: 'info', label: 'Note', children: 'x' }
  assert.ok(props)
  assert.equal(renderToStaticMarkup(h(Callout, { tone: 'info', as: 'aside', label: 'Note', children: 'x' })).includes('aria-label="Note"'), true)
})

test('Card issues needs a title', () => {
  // @ts-expect-error a count badge renders only in the header, so it needs a title
  const props: React.ComponentProps<typeof Card> = { issues: { count: 1 }, children: 'x' }
  assert.ok(props)
})

const FORM_ERROR_OPEN = '<div class="jhp-status mb-4" data-tone="danger" role="alert">'

test('FormError with two messages is the kit danger status line with a two-item list', () => {
  const html = renderToStaticMarkup(h(FormError, { title: 'T', messages: ['first', 'second'] }))
  assert.ok(html.startsWith(FORM_ERROR_OPEN), html)
  assert.equal(
    statusLine(html).text,
    '<span class="block font-medium">T</span><ul class="list-disc space-y-1 pl-5"><li>first</li><li>second</li></ul>'
  )
  assert.equal((html.match(/ role="/g) ?? []).length, 1, 'one live region')
})

test('FormError with one message renders no list and needs no title', () => {
  const html = renderToStaticMarkup(h(FormError, { messages: ['only'] }))
  assert.ok(html.startsWith(FORM_ERROR_OPEN), html)
  assert.equal(statusLine(html).text, '<span class="block">only</span>')
})

test('FormError with no messages renders the title alone', () => {
  const html = renderToStaticMarkup(h(FormError, { title: 'T', messages: [] }))
  assert.ok(html.startsWith(FORM_ERROR_OPEN), html)
  assert.equal(statusLine(html).text, '<span class="block font-medium">T</span>')
})

// — PageHeader status and actions ————————————————————————————————————————————

/** A stand-in for the App Router, which AutoRefresh needs mounted to render. */
const ROUTER = { back() {}, forward() {}, refresh() {}, push() {}, replace() {}, prefetch() {} }

// Loose on purpose: Partial of the trail union would let route and parent mix, which the type forbids.
function renderHeader(props: Record<string, unknown>): string {
  return renderToStaticMarkup(
    h(AppRouterContext.Provider, { value: ROUTER as never }, h(PageHeader, { title: 'T', ...props } as React.ComponentProps<typeof PageHeader>))
  )
}

test('Badge is the kit badge', () => {
  for (const tone of ['neutral', 'info', 'success', 'warning', 'danger'] as const) {
    assert.equal(renderToStaticMarkup(h(Badge, { tone, children: 'x' })), `<span class="jhp-badge" data-tone="${tone}">x</span>`)
  }
  assert.equal(renderToStaticMarkup(h(Badge, { children: 'x' })), '<span class="jhp-badge" data-tone="neutral">x</span>')
})

test('the current sidebar item has a selected outline and no ring', () => {
  const sidebar = getPageCopy('sidebar', 'en')
  const html = renderToStaticMarkup(
    h(SidebarNav, {
      sections: sidebar.sections,
      pathname: '/holdings',
      showAllAssets: true,
      label: sidebar.navLabel,
    })
  )
  const current = html.match(/<a[^>]*aria-current="page"[^>]*>/)?.[0] ?? ''
  const cls = (attr(current, 'class') ?? '').split(' ')
  for (const c of [
    'bg-selected',
    'outline',
    'outline-1',
    '-outline-offset-1',
    'outline-line-selected',
    'forced-colors:focus-visible:outline-2',
    'forced-colors:focus-visible:outline-offset-2',
  ]) {
    assert.ok(cls.includes(c), `${c} missing from ${current}`)
  }
  assert.doesNotMatch(attr(current, 'class') ?? '', SELF_FOCUS)
  assert.doesNotMatch(attr(current, 'class') ?? '', /(?:^|\s)(?:[\w-]+:)*shadow(?:-[\w/-]+)?(?=\s|$)/)
})

test('HelpPopover renders its panel hidden with no aria-hidden and no tooltip role', () => {
  const html = renderToStaticMarkup(h(HelpPopover, { language: 'en', children: 'Body' }))
  assert.doesNotMatch(html, /aria-hidden/)
  assert.doesNotMatch(html, /role="tooltip"/)
  const button = html.match(/<button[^>]*>/)?.[0] ?? ''
  const panelId = attr(button, 'aria-controls')
  assert.ok(panelId, button)
  assert.equal(attr(button, 'aria-expanded'), 'false')
  assert.equal(attr(button, 'aria-describedby'), undefined)
  const panel = html.match(new RegExp(`<span[^>]*id="${panelId}"[^>]*>`))?.[0] ?? ''
  const cls = (attr(panel, 'class') ?? '').split(' ')
  assert.ok(cls.includes('hidden'), panel)
  assert.ok(cls.includes('[@media(hover:hover)]:group-hover/help:block'), panel)
  assert.ok(!cls.includes('group-hover/help:block'), panel)
  assert.ok(!cls.includes('block'), panel)
})

test('HelpPopover Escape returns focus to the button only when focus is inside the popover', () => {
  // No DOM in this suite, so the Escape handler's focus step is tested as the pure function it calls.
  const inside = {} as Element
  const outside = {} as Element
  const root = { contains: (n: Node | null) => n === (inside as unknown as Node) }
  let focused = 0
  const button = { focus: () => { focused += 1 } }
  returnFocusOnClose(root, button, outside)
  returnFocusOnClose(root, button, null)
  returnFocusOnClose(null, button, inside)
  assert.equal(focused, 0)
  returnFocusOnClose(root, button, inside)
  assert.equal(focused, 1)
})

/** The text a reader sees: tags (and so their attributes) removed. */
function visibleText(html: string): string {
  return html.replace(/<[^>]*>/g, ' ')
}

test('PageHeader status with href is a link around the severity badge', () => {
  const html = renderHeader({ status: { severity: 'attention', label: 'x', href: '#a' }, autoRefresh: false })
  const warning = renderToStaticMarkup(h(Badge, { tone: 'warning', children: 'x' }))
  const link = html.match(/<a [^>]*href="#a"[^>]*>(.*?)<\/a>/)
  assert.ok(link, html)
  assert.equal(link[1], warning)
  // Focus is the kit's :focus-visible ring; the link sets no ring and no outline-none of its own.
  assert.doesNotMatch(attr(link[0], 'class') ?? '', SELF_FOCUS)
})

test('PageHeader status without href renders the badge and no link', () => {
  const html = renderHeader({ status: { severity: 'problem', label: 'x' }, autoRefresh: false })
  assert.ok(!html.includes('<a '), html)
  assert.ok(html.includes(renderToStaticMarkup(h(Badge, { tone: 'danger', children: 'x' }))), html)
})

test('PageHeader renders status, then actions, then the clock', () => {
  const html = renderHeader({ status: { severity: 'ok', label: 'STATUS' }, actions: h('span', null, 'ACTIONS') })
  const status = html.indexOf('STATUS')
  const actions = html.indexOf('ACTIONS')
  const clock = html.indexOf('aria-pressed')
  assert.ok(status > 0 && status < actions && actions < clock, html)
})

test('PageHeader slot wraps between children and never inside one', () => {
  const html = renderHeader({ status: { severity: 'ok', label: 'S' }, actions: h('span', null, 'A') })
  // The kit's PageHeader renders the slot as .jhp-page-header__actions, which jhp-ui.css wraps.
  assert.match(html, /class="jhp-page-header__actions"/)
  assert.match(readFileSync('styles/jhp-ui.css', 'utf8'), /\.jhp-page-header__actions \{[^}]*flex-wrap: wrap;/)
  // Two wrappers (actions, clock); the badge carries whitespace-nowrap itself.
  assert.equal((html.match(/class="flex items-center whitespace-nowrap"/g) ?? []).length, 2, html)
})

test('PageHeader clock shows no refresh interval; the title still names it', () => {
  const html = renderHeader({})
  assert.ok(!/30/.test(visibleText(html)), visibleText(html))
  assert.match(html, /title="The page re-reads the stored data every 30s\./)
})

test('PageHeader no longer takes action', () => {
  // @ts-expect-error status and actions replaced it; tsc fails any caller left behind
  const props: React.ComponentProps<typeof PageHeader> = { title: 'T', action: 'x' }
  assert.ok(props)
})

test('PageHeader parent renders Section > Parent in a labelled nav, in the eyebrow place', () => {
  const html = renderHeader({ parent: '/holdings', language: 'en', autoRefresh: false })
  const nav = html.match(/<nav aria-label="Breadcrumb"[^>]*>(.*?)<\/nav>/)
  assert.ok(nav, html)
  const link = nav[1].match(/<a [^>]*href="\/holdings"[^>]*>(.*?)<\/a>/)
  assert.ok(link, nav[1])
  assert.equal(link[1], routeName('/holdings', 'en'))
  assert.ok(nav[1].includes(routeSection('/holdings', 'en').replace('&', '&amp;')), nav[1])
  assert.match(nav[1], /<span aria-hidden="true"[^>]*>\u203a<\/span>/)
  // The eyebrow class lives on the nav; no second eyebrow element outside it.
  assert.equal((html.match(/t-eyebrow/g) ?? []).length, 1, html)
  assert.match(nav[0], /t-eyebrow/)
})

test('PageHeader breadcrumb wraps between crumbs, never inside one', () => {
  const html = renderHeader({ parent: '/holdings', language: 'ko', autoRefresh: false })
  const nav = html.match(/<nav [^>]*>(.*?)<\/nav>/)
  assert.ok(nav, html)
  assert.match(nav[0], /flex-wrap/)
  const crumbs = [...nav[1].matchAll(/<(span|a)\b(?![^>]*aria-hidden)[^>]*>/g)]
  assert.equal(crumbs.length, 2, nav[1])
  for (const crumb of crumbs) assert.match(crumb[0], /whitespace-nowrap/, crumb[0])
})

test('PageHeader breadcrumb parent link has a 24px target', () => {
  const html = renderHeader({ parent: '/holdings', language: 'en', autoRefresh: false })
  const link = html.match(/<a [^>]*href="\/holdings"[^>]*>/)
  assert.ok(link, html)
  assert.match(link[0], /class="[^"]*\binline-flex\b[^"]*\bmin-h-6\b[^"]*\bitems-center\b/)
})

test('PageHeader parent names the nav in Korean', () => {
  const html = renderHeader({ parent: '/rebalance', language: 'ko', autoRefresh: false })
  assert.match(html, /<nav aria-label="현재 위치"/)
  assert.ok(html.includes(routeName('/rebalance', 'ko')), html)
})

test('PageHeader route and parent are exclusive, and there is no free-form eyebrow', () => {
  // @ts-expect-error a header names its route or its parent, not both
  const both: React.ComponentProps<typeof PageHeader> = { title: 'T', route: '/holdings', parent: '/holdings', language: 'en' }
  // @ts-expect-error the eyebrow is read from the sidebar, never passed
  const eyebrow: React.ComponentProps<typeof PageHeader> = { title: 'T', route: '/holdings', language: 'en', eyebrow: 'E' }
  assert.ok(both && eyebrow)
})

test('PageHeader route renders its section as the eyebrow, a tab route its page\'s section', () => {
  const html = renderHeader({ route: '/cash-flow/inflow', language: 'en', autoRefresh: false })
  assert.match(html, /<div class="t-eyebrow mb-1">Cash Flow<\/div>/)
  assert.ok(!html.includes('<nav'), html)
  const ko = renderHeader({ route: '/realized', language: 'ko', autoRefresh: false })
  assert.ok(ko.includes(`<div class="t-eyebrow mb-1">${routeSection('/lots', 'ko')}</div>`), ko)
})

/** The crumbs of a breadcrumb in order: plain text for a span, `text -> href` for a link. */
function crumbs(html: string): string[] {
  const nav = html.match(/<nav aria-label="Breadcrumb"[^>]*>(.*?)<\/nav>/)?.[1] ?? ''
  return [...nav.matchAll(/<(span|a)\b(?![^>]*aria-hidden)([^>]*)>([^<]*)<\/\1>/g)].map(([, tag, attrs, text]) =>
    tag === 'a' ? `${text} -> ${attr(`<a${attrs}>`, 'href')}` : text
  )
}

// D13: a parent that is a non-default tab reads Section › Page › Tab, the page
// linking to its default tab and the tab to itself.
test('PageHeader breadcrumb names the page and the tab when the parent is a tab', () => {
  assert.deepEqual(crumbs(renderHeader({ parent: '/realized', language: 'en', autoRefresh: false })), [
    'Taxes',
    'Tax Lots -> /lots',
    'Realized -> /realized',
  ])
  assert.deepEqual(crumbs(renderHeader({ parent: '/taxes/history', language: 'en', autoRefresh: false })), [
    'Taxes',
    'Tax Records -> /taxes',
    'By payment date -> /taxes/history',
  ])
  // A plain item keeps the two-part shape.
  assert.deepEqual(crumbs(renderHeader({ parent: '/holdings', language: 'en', autoRefresh: false })), ['Assets', 'Holdings -> /holdings'])
})

test('PageHeader three-part breadcrumb keeps a separator between crumbs and a 24px target on each link', () => {
  const html = renderHeader({ parent: '/realized', language: 'ko', autoRefresh: false })
  const nav = html.match(/<nav [^>]*>(.*?)<\/nav>/)
  assert.ok(nav, html)
  assert.match(nav[0], /flex-wrap/)
  assert.equal((nav[1].match(/<span aria-hidden="true"[^>]*>\u203a<\/span>/g) ?? []).length, 2, nav[1])
  const links = nav[1].match(/<a [^>]*>/g) ?? []
  assert.equal(links.length, 2, nav[1])
  for (const link of links) {
    assert.match(link, /class="[^"]*\binline-flex\b[^"]*\bmin-h-6\b[^"]*\bitems-center\b/)
    assert.match(link, /whitespace-nowrap/)
  }
})

test('Card forwards id to its section', () => {
  const html = renderToStaticMarkup(h(Card, { id: 'anchor', title: 'T', children: 'x' }))
  assert.ok(html.startsWith('<section id="anchor" '), html)
  // A linked card clears the phone's sticky top bar; one without an id is unchanged.
  assert.match(html, /class="[^"]*\bscroll-mt-24\b/)
  assert.ok(!renderToStaticMarkup(h(Card, { title: 'T', children: 'x' })).includes('scroll-mt'))
})

/** The source of the `status={...}` prop on a page's PageHeader, braces balanced. */
function statusBlock(source: string): string {
  const start = source.indexOf('status={')
  assert.ok(start >= 0, 'no status prop')
  let depth = 0
  for (let i = start + 'status='.length; i < source.length; i++) {
    if (source[i] === '{') depth++
    else if (source[i] === '}' && --depth === 0) return source.slice(start, i + 1)
  }
  throw new Error('unbalanced status prop')
}

/**
 * A header pill that reports a problem links to the card that lists it, and
 * both read one `*LinkedIssues` pair from lib/header-status.ts: the status
 * prop is the pair's `status`, the target Card's badge is the pair's `issues`.
 * Each row names the page, the pair's variable, the helper that builds it
 * (tests/linked-issues.test.ts pins its href, count and severity) and the Card
 * id it lands on. Each of these cards renders whenever the pill is linked (all
 * but tax-planning's unconditionally), so the target exists; matching `<Card id=` means
 * moving the id onto an element that does not always render fails here.
 */
const STATUS_ANCHORS: Array<{ page: string; pair: string; helper: string; id: string }> = [
  { page: 'app/data-ops/reconciliation/page.tsx', pair: 'breaks', helper: 'reconciliationLinkedIssues', id: 'reconciliation-breaks' },
  { page: 'app/health/page.tsx', pair: 'operationalIssues', helper: 'healthLinkedIssues', id: 'health-operational-status' },
  { page: 'app/cash-flow/dividends-interest/page.tsx', pair: 'tickerless', helper: 'incomeLinkedIssues', id: 'income-tickerless' },
  { page: 'app/data-ops/page.tsx', pair: 'priorityWork', helper: 'dataOpsLinkedIssues', id: 'data-ops-priority-work' },
  { page: 'app/rebalance/page.tsx', pair: 'holdWatch', helper: 'rebalanceLinkedIssues', id: 'rebalance-hold-watch' },
  { page: 'app/accounts/sources/page.tsx', pair: 'reviewQueue', helper: 'dataMapLinkedIssues', id: 'data-map-review-queue' },
  // Renders only when it has warnings, the same condition that links the pill.
  { page: 'app/tax-planning/page.tsx', pair: 'warnings', helper: 'taxPlanningLinkedIssues', id: 'tax-planning-warnings' },
]

for (const { page, pair, helper, id } of STATUS_ANCHORS) {
  test(`${page}: the header status links to the card #${id}, and both read one pair`, () => {
    const source = readFileSync(page, 'utf8')
    assert.ok(source.includes(`const ${pair} = ${helper}(`), `${pair} is not built by ${helper}`)
    assert.equal(statusBlock(source), `status={${pair}.status}`)
    assert.equal((source.match(new RegExp(`id="${id}"`, 'g')) ?? []).length, 1, `exactly one id="${id}"`)
    const card = source.indexOf(`<Card id="${id}"`)
    assert.ok(card >= 0, `id="${id}" is not on a Card`)
    const openTag = source.slice(card, source.indexOf('>', source.indexOf(`issues=`, card)) + 1)
    assert.ok(openTag.includes(`issues={${pair}.issues}`), `the card's badge is not ${pair}.issues`)
  })
}

// /review keeps its stale-input pill with no card to link to (the list lives
// on /health): the status still comes from its builder, which sets no href
// (tests/linked-issues.test.ts), and no card on the page carries its badge.
// The summary strip's plain wrapper id is not a card and is not a link target.
test('app/review/page.tsx: the header status is unlinked and no card reads its badge', () => {
  const source = readFileSync('app/review/page.tsx', 'utf8')
  assert.ok(source.includes('const readiness = reviewLinkedIssues('))
  assert.equal(statusBlock(source), 'status={readiness.status}')
  assert.ok(!source.includes('readiness.issues'))
  assert.ok(!source.includes('<Card id="review-'))
})

// The exception: cash-inflow's target is not an issues card and renders only
// under the unclassified filter. The pill's href is what switches that filter
// on (tests/header-status.test.ts pins the #cash-inflow-unclassified part).
test('app/cash-flow/inflow/page.tsx: the header status opens the filter that renders its target', () => {
  const source = readFileSync('app/cash-flow/inflow/page.tsx', 'utf8')
  assert.ok(statusBlock(source).includes("cashInflowHeaderStatus(copy, data.unclassifiedCount, data.undatedCount, href({ category: 'unclassified' }))"))
  const branch = source.indexOf("{filter === 'unclassified' ? (")
  const target = source.indexOf('id="cash-inflow-unclassified"')
  assert.ok(branch >= 0 && target > branch, 'the target sits inside the unclassified branch')
  assert.equal((source.match(/id="cash-inflow-unclassified"/g) ?? []).length, 1)
})

test('OperatorDetails renders a closed details with the operator summary', () => {
  const en = renderToStaticMarkup(h(OperatorDetails, { language: 'en', children: h('p', null, 'x') }))
  assert.ok(en.startsWith('<details'))
  assert.ok(!en.includes(' open'))
  assert.ok(en.includes('>Operator details</span></summary>'))
  const ko = renderToStaticMarkup(h(OperatorDetails, { language: 'ko', children: h('p', null, 'x') }))
  assert.ok(ko.includes('>운영 정보</span></summary>'))
})

test('OperatorDetails is a kit boxed disclosure with the label summary it inherited before', () => {
  assert.equal(
    renderToStaticMarkup(h(OperatorDetails, { language: 'en', children: h('p', null, 'x') })),
    '<details class="jhp-disclosure jhp-disclosure--boxed text-label text-ink-3"><summary class="jhp-disclosure__summary"><span class="min-w-0 flex-1 text-label font-medium text-ink-2">Operator details</span></summary><div class="mt-3 space-y-3"><p>x</p></div></details>'
  )
})

test('OperatorDetails summary keeps the 11px label size it inherited before the kit', () => {
  const html = renderToStaticMarkup(h(OperatorDetails, { language: 'en', children: h('p', null, 'x') }))
  const span = html.match(/<summary[^>]*><span class="([^"]*)"/)?.[1].split(' ') ?? []
  // The kit summary is 14px; the span restates text="label-3"'s size and ink.
  assert.ok(span.includes('text-label') && span.includes('text-ink-2'), span.join(' '))
  assert.match(readFileSync('tailwind.config.ts', 'utf8'), /\blabel: '11px'/)
})

const disclosureTags = (html: string) => ({
  details: html.match(/<details[^>]*>/)?.[0] ?? '',
  summary: html.match(/<summary[^>]*>/)?.[0] ?? '',
  span: html.match(/<summary[^>]*><span[^>]*>/)?.[0].replace(/^<summary[^>]*>/, '') ?? '',
})

test('Disclosure maps each app variant onto a kit variant', () => {
  const expected = {
    plain: 'jhp-disclosure jhp-disclosure--inline',
    link: 'jhp-disclosure jhp-disclosure--inline',
    boxed: 'jhp-disclosure jhp-disclosure--boxed',
    card: 'jhp-disclosure jhp-disclosure--boxed',
    row: 'jhp-disclosure',
  } as const
  for (const [variant, classes] of Object.entries(expected)) {
    const { details, summary } = disclosureTags(
      renderToStaticMarkup(h(Disclosure, { variant: variant as keyof typeof expected, summary: 'S', children: 'b' }))
    )
    assert.equal(details, `<details class="${classes}">`, variant)
    // The kit owns the summary: its class only, no app utility on it.
    assert.equal(summary, '<summary class="jhp-disclosure__summary">', variant)
  }
})

test('Disclosure row keeps the kit 44px summary and draws no chevron of its own', () => {
  const html = renderToStaticMarkup(h(Disclosure, { variant: 'row', summary: 'S', children: 'b' }))
  // Default kit variant: no modifier, so the 44px summary and the rule above apply.
  assert.doesNotMatch(html, /jhp-disclosure--/)
  assert.ok(!html.includes('›'), html)
  assert.ok(!html.includes('aria-hidden'), html)
  const css = readFileSync('styles/jhp-ui.css', 'utf8')
  assert.match(css, /\.jhp-disclosure__summary \{[^}]*min-block-size: 44px;/)
})

test('Disclosure puts size, tone and weight on a span around the summary', () => {
  const { span } = disclosureTags(
    renderToStaticMarkup(h(Disclosure, { variant: 'row', size: 'caption', tone: 'ink-2', weight: 'medium', summary: 'S', children: 'b' }))
  )
  assert.equal(span, '<span class="min-w-0 flex-1 text-caption font-medium text-ink-2">')
  // Nothing set: plain and row default to regular weight, boxed, link and card to medium.
  assert.equal(disclosureTags(renderToStaticMarkup(h(Disclosure, { summary: 'S', children: 'b' }))).span, '<span class="min-w-0 flex-1 font-normal">')
  for (const variant of ['boxed', 'link', 'card'] as const) {
    assert.match(disclosureTags(renderToStaticMarkup(h(Disclosure, { variant, summary: 'S', children: 'b' }))).span, /\bfont-medium\b/, variant)
  }
  const regular = disclosureTags(renderToStaticMarkup(h(Disclosure, { variant: 'boxed', weight: 'regular', summary: 'S', children: 'b' })))
  assert.equal(regular.span, '<span class="min-w-0 flex-1 font-normal">')
})

test('Disclosure link is always info ink, whatever tone says', () => {
  const { details, span } = disclosureTags(
    renderToStaticMarkup(h(Disclosure, { variant: 'link', size: 'label', tone: 'ink', summary: 'S', children: 'b' }))
  )
  assert.equal(details, '<details class="jhp-disclosure jhp-disclosure--inline">')
  assert.equal(span, '<span class="min-w-0 flex-1 text-label font-medium text-info">')
})

test('Disclosure text and spacing go on the details; the summary span restates the size and ink text gave it', () => {
  const { details, span } = disclosureTags(
    renderToStaticMarkup(h(Disclosure, { summary: 'S', text: 'caption-3', spacing: 'mt-4', children: 'b' }))
  )
  assert.equal(details, '<details class="jhp-disclosure jhp-disclosure--inline mt-4 text-caption text-ink-3">')
  assert.equal(span, '<span class="min-w-0 flex-1 text-caption font-normal text-ink-3">')
  // An explicit size or tone wins over the one text implies.
  const own = disclosureTags(
    renderToStaticMarkup(h(Disclosure, { summary: 'S', size: 'body', tone: 'ink', weight: 'medium', text: 'caption-3', children: 'b' }))
  )
  assert.equal(own.span, '<span class="min-w-0 flex-1 text-body font-medium text-ink">')
})

test('Disclosure tone covers the muted ink a parent can carry', () => {
  const { span } = disclosureTags(renderToStaticMarkup(h(Disclosure, { tone: 'ink-3', text: 'caption', summary: 'S', children: 'b' })))
  assert.equal(span, '<span class="min-w-0 flex-1 text-caption font-normal text-ink-3">')
})

// The props the cash-flow load-failure notice passes: no tone, so the summary
// span names no ink and the kit's default summary ink applies.
test('Disclosure with caption text and no tone leaves the summary in default ink', () => {
  const { details, span } = disclosureTags(
    renderToStaticMarkup(h(Disclosure, { spacing: 'mt-2', text: 'caption', summary: 'S', children: 'b' }))
  )
  assert.equal(details, '<details class="jhp-disclosure jhp-disclosure--inline mt-2 text-caption">')
  assert.equal(span, '<span class="min-w-0 flex-1 text-caption font-normal">')
})

// R6: the wrapper hands the kit placement and body text only, never a utility
// that would beat a kit property (padding, border, radius, fill, height).
test('Disclosure passes the kit only placement and body text', () => {
  const texts = [undefined, 'label-2', 'label-3', 'caption', 'caption-3'] as const
  const spacings = [undefined, 'mt-1', 'mt-2', 'mt-3', 'mt-4', 'mb-3', 'mb-5', 'inset'] as const
  for (const variant of ['plain', 'boxed', 'link', 'card', 'row'] as const) {
    for (const text of texts) {
      for (const spacing of spacings) {
        const { details } = disclosureTags(renderToStaticMarkup(h(Disclosure, { variant, text, spacing, summary: 'S', children: 'b' })))
        const classes = (details.match(/class="([^"]*)"/)?.[1] ?? '').split(' ').filter((c) => !c.startsWith('jhp-disclosure'))
        for (const c of classes) assert.match(c, /^(m[tbxy]?-\d|text-(label|caption|ink-2|ink-3)$)/, `${variant} ${text} ${spacing}: ${c}`)
      }
    }
  }
})

test('Disclosure defaultOpen sets the open attribute, and its absence emits none', () => {
  assert.match(disclosureTags(renderToStaticMarkup(h(Disclosure, { defaultOpen: true, summary: 'S', children: 'b' }))).details, /\sopen=""/)
  assert.doesNotMatch(renderToStaticMarkup(h(Disclosure, { summary: 'S', children: 'b' })), /\sopen/)
  assert.doesNotMatch(renderToStaticMarkup(h(Disclosure, { defaultOpen: false, summary: 'S', children: 'b' })), /\sopen/)
})

test('Disclosure puts id on the details, beside the inset spacing', () => {
  const { details } = disclosureTags(
    renderToStaticMarkup(h(Disclosure, { id: 'anchor', variant: 'boxed', spacing: 'inset', text: 'label-2', summary: 'S', children: 'b' }))
  )
  assert.equal(details, '<details id="anchor" class="jhp-disclosure jhp-disclosure--boxed mx-4 mb-3 text-label text-ink-2">')
})

test('Disclosure renders children directly after the summary with no wrapper', () => {
  const html = renderToStaticMarkup(h(Disclosure, { summary: 'S', children: [h('p', { key: 'a' }, 'one'), 'two'] }))
  assert.ok(html.endsWith('>S</span></summary><p>one</p>two</details>'), html)
})

const classOf = (html: string, tag: string) => html.match(new RegExp(`<${tag}[^>]*class="([^"]*)"`))?.[1] ?? ''

test('Textarea is the kit textarea at the mapped size', () => {
  for (const size of ['sm', 'md', 'lg'] as const) {
    const input = classOf(renderToStaticMarkup(h(Input, { size })), 'input')
    const area = classOf(renderToStaticMarkup(h(Textarea, { size })), 'textarea')
    assert.equal(area, input)
  }
  assert.equal(classOf(renderToStaticMarkup(h(Textarea, {})), 'textarea'), 'jhp-input placeholder:text-ink-3')
  assert.equal(classOf(renderToStaticMarkup(h(Textarea, { size: 'sm' })), 'textarea'), 'jhp-input jhp-input--sm placeholder:text-ink-3')
})

test('Textarea mono adds the mono face', () => {
  assert.match(classOf(renderToStaticMarkup(h(Textarea, { mono: true })), 'textarea'), / font-mono$/)
  assert.doesNotMatch(classOf(renderToStaticMarkup(h(Textarea, {})), 'textarea'), /font-mono/)
})

test('Textarea forwards native attributes', () => {
  const html = renderToStaticMarkup(h(Textarea, { rows: 4, name: 'notes', 'aria-label': 'Notes', defaultValue: 'hello' }))
  assert.match(html, /\srows="4"/)
  assert.match(html, /\sname="notes"/)
  assert.match(html, /\saria-label="Notes"/)
  assert.match(html, />hello<\/textarea>/)
})

test('Textarea sets no opacity and no ring of its own', () => {
  const area = classOf(renderToStaticMarkup(h(Textarea, { size: 'sm', mono: true })), 'textarea')
  assert.doesNotMatch(area, /opacity-/)
  assert.doesNotMatch(area, /(^| |:)ring-/)
})

// Every caller knows the reader's language; a default would let a new caller
// render English on a Korean page without a type error.
export function operatorDetailsNeedsLanguage() {
  // @ts-expect-error language is required
  return OperatorDetails({ children: null })
}

test('MetricHeroCard puts its id on the section so a page can name its lead', () => {
  const html = renderToStaticMarkup(h(MetricHeroCard, { id: 'x', title: 'Title', eyebrow: 'Eyebrow', value: '1' }))
  assert.match(html, /<section[^>]*\bid="x"/)
})

test('MetricHeroCard renders the hero at 36px on a phone and 42px from sm', () => {
  const html = renderToStaticMarkup(h(MetricHeroCard, { title: 't', eyebrow: 'e', value: '1' }))
  assert.match(html, /text-hero-sm/)
  assert.match(html, /sm:text-hero/)
  assert.doesNotMatch(html, /text-display/)
})

test('Label sets Korean solid', () => {
  assert.ok(renderToStaticMarkup(h(Label, { children: 'x' })).includes('[&amp;:lang(ko)]:tracking-normal'))
  assert.ok(renderToStaticMarkup(h(Label, { variant: 'eyebrow', children: 'x' })).includes('[&amp;:lang(ko)]:tracking-normal'))
})

test('Stat renders an info popover when given info', () => {
  const help = getUiCopy('en').common.help
  assert.ok(renderToStaticMarkup(h(Stat, { label: 'l', value: 'v', info: 'why' })).includes(help))
  assert.ok(!renderToStaticMarkup(h(Stat, { label: 'l', value: 'v' })).includes(help))
})

function relativeLuminance(hex: string) {
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
  const lin = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
}

function contrastRatio(a: string, b: string) {
  const [hi, lo] = [relativeLuminance(a), relativeLuminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

test('the warning token clears AA inside its own pill', () => {
  const css = readFileSync('styles/jhp-app-theme.css', 'utf8')
  const foregrounds = [...css.matchAll(/--accent-warning-text:\s*#([0-9A-Fa-f]{6})\b/g)]
  const surfaces = [...css.matchAll(/--bg-surface:\s*#([0-9A-Fa-f]{6})\b/g)]
  assert.equal(foregrounds.length, 3, 'warning text defines light, system dark, and explicit dark values')
  assert.equal(surfaces.length, foregrounds.length)
  const channels = (hex: string) => [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16))
  for (const [index, [, warning]] of foregrounds.entries()) {
    const surface = channels(surfaces[index][1])
    const blend = channels(warning).map((c, i) => Math.round(c * 0.1 + surface[i] * 0.9).toString(16).padStart(2, '0')).join('')
    const ratio = contrastRatio(warning, blend)
    assert.ok(ratio >= 4.5, `warning pill contrast is ${ratio.toFixed(2)}:1, need 4.5:1`)
  }
})

test('EmptyState hint is full-strength tertiary', () => {
  const html = renderToStaticMarkup(h(EmptyState, { hint: 'h', children: 'x' }))
  assert.match(html, /class="jhp-empty__hint">h</)
  const rule = readFileSync('styles/jhp-ui.css', 'utf8').match(/\.jhp-empty__hint \{([^}]*)\}/)?.[1] ?? ''
  assert.match(rule, /color: var\(--text-tertiary\);/)
  assert.doesNotMatch(rule, /opacity/)
})

test('AccountCell shows broker over the masked account on one line each', () => {
  const account = 'Sample Securities AB-12345678 long account label xx 98765432'.padEnd(40, 'x') + '9876543210'
  assert.ok(account.length >= 40)
  const html = renderToStaticMarkup(React.createElement(AccountCell, { brokerage: 'Sample Securities', account }))
  const masked = maskAccountLabel(account)
  assert.equal(html.match(/truncate/g)?.length, 2)
  assert.ok(html.includes('Sample Securities'))
  assert.ok(html.includes(masked))
  assert.ok(html.includes(`title="Sample Securities · ${masked}"`))
  assert.ok(!html.includes(account))
})

test('AccountCell with no broker shows the account alone', () => {
  const html = renderToStaticMarkup(React.createElement(AccountCell, { brokerage: null, account: 'Sample 1234' }))
  assert.equal(html.match(/truncate/g)?.length, 1)
  assert.ok(html.includes('title="Sample 1234"'))
  assert.ok(!html.includes('·'))
})

test('KpiBand is two across on a phone', () => {
  for (const columns of [3, 4] as const) {
    const html = renderToStaticMarkup(h(KpiBand, { columns, children: h('div', null, 'a') }))
    assert.ok(/class="[^"]*\bgrid-cols-2\b/.test(html), html)
  }
})

test('AnnualTaxSummary links have a 24px target', () => {
  const summary = getAnnualTaxSummary(validateTaxHistory(structuredClone(taxExample)))
  const html = renderToStaticMarkup(h(AnnualTaxSummary, { summary, language: 'en' }))
  const links = [...html.matchAll(/<a [^>]*href="\/taxes[^"]*"[^>]*>/g)].map((m) => m[0])
  assert.ok(links.length >= 3)
  for (const link of links) assert.ok(link.includes('min-h-6') && link.includes('inline-flex'), link)
})

test('AssetCoverageNote summaries and links have a 24px target', () => {
  const s = summarizeNetWorth({ stocksKrw: 100, cryptoKrw: 0, usdKrw: null, cash: [] })
  const review = {
    ...collectAssetCoverage(s, { cash: () => null } as never),
    statementEvidence: [{ account: 'Sample', state: 'unconfirmed', periodEnd: null, sources: [] }],
  } as never
  const html = renderToStaticMarkup(h(AssetCoverageNote, { summary: s, language: 'en', review }))
  const summaries = html.match(/<summary [^>]*>/g) ?? []
  assert.equal(summaries.length, 2)
  // The kit summary holds the target: 44px in the boxed note, 24px in the inline evidence fold.
  for (const tag of summaries) assert.equal(tag, '<summary class="jhp-disclosure__summary">')
  assert.match(html, /<details class="jhp-disclosure jhp-disclosure--boxed[^"]*"/)
  assert.match(html, /<details class="jhp-disclosure jhp-disclosure--inline[^"]*"/)
  const links = html.match(/<a [^>]*>/g) ?? []
  assert.equal(links.length, 4)
  for (const tag of links) assert.ok(tag.includes('min-h-6') && tag.includes('inline-flex'), tag)
})

test('PageSkeleton is one kit skeleton', () => {
  for (const language of ['en', 'ko'] as const) {
    const html = renderToStaticMarkup(h(PageSkeleton, { language }))
    // One status, named by the loading copy; no second status region inside it.
    assert.equal((html.match(/role="status"/g) ?? []).length, 1, html)
    const { tag, attrs, className } = outer(html)
    assert.equal(tag, 'div')
    assert.equal(className, 'jhp-skeleton')
    assert.ok(attrs.includes('role="status"'), attrs)
    assert.ok(attrs.includes(`aria-label="${getUiCopy(language).common.loading}"`), attrs)
    // Four shimmer lines, each hidden from assistive technology.
    const lines = html.match(/<span[^>]*>/g) ?? []
    assert.equal(lines.length, 4, html)
    for (const line of lines) assert.equal(line, '<span class="jhp-skeleton__line" aria-hidden="true">')
    // The kit draws the fill and the motion; no app utility does.
    assert.ok(!html.includes('animate-pulse'), html)
    assert.ok(!/class="[^"]*\bbg-/.test(html), html)
  }
})

const MENU_ICON = h('svg', { width: 20, height: 20, 'aria-hidden': true }, h('line', { x1: 3, y1: 6, x2: 21, y2: 6 }))

test('IconButton renders the kit icon button', () => {
  const html = renderToStaticMarkup(h(IconButton, { label: 'Open menu', className: '-ml-2', 'aria-controls': 'app-sidebar', children: MENU_ICON }))
  const { tag, attrs, className } = outer(html)
  assert.equal(tag, 'button')
  assert.ok(attrs.includes('type="button"'), attrs)
  assert.ok(attrs.includes('aria-label="Open menu"'), attrs)
  assert.ok(attrs.includes('aria-controls="app-sidebar"'), attrs)
  assert.equal(className, 'jhp-btn jhp-btn--icon jhp-btn--ghost -ml-2')
  assert.match(html, /^<button[^>]*><svg [^>]*aria-hidden="true"[^>]*>.*<\/svg><\/button>$/)

  const bordered = outer(renderToStaticMarkup(h(IconButton, { label: 'Close', variant: 'default', children: MENU_ICON })))
  assert.equal(bordered.className, 'jhp-btn jhp-btn--icon')
})

test('SegmentedControl is a kit radio group', () => {
  const html = renderToStaticMarkup(
    h(SegmentedControl<'krw' | 'usd' | 'both'>, {
      label: 'Currency',
      value: 'usd',
      options: [
        { value: 'krw', label: 'KRW' },
        { value: 'usd', label: 'USD' },
        { value: 'both', label: 'Both' },
      ],
      onChange: () => {},
    })
  )
  const { tag, attrs, className } = outer(html)
  assert.equal(tag, 'div')
  assert.equal(className, 'jhp-segmented')
  assert.ok(attrs.includes('role="radiogroup"'), attrs)
  assert.ok(attrs.includes('aria-label="Currency"'), attrs)
  const radios = html.match(/<input[^>]*>/g) ?? []
  assert.equal(radios.length, 3, html)
  for (const radio of radios) assert.ok(radio.includes('type="radio"'), radio)
  const names = new Set(radios.map((radio) => radio.match(/ name="([^"]+)"/)?.[1]))
  assert.equal(names.size, 1, `one shared name: ${[...names].join(', ')}`)
  assert.ok([...names][0], 'the shared name is set')
  assert.deepEqual(
    radios.filter((radio) => /\schecked=""/.test(radio)).map((radio) => radio.match(/ value="([^"]+)"/)?.[1]),
    ['usd']
  )
  assert.equal((html.match(/class="jhp-segmented__option"/g) ?? []).length, 3)
  assert.ok(!html.includes('aria-pressed'), html)
  assert.ok(!html.includes('<button'), html)
})

test('Tr hovers with the row-hover token', () => {
  const html = renderToStaticMarkup(h('table', null, h('tbody', null, h(Tr, { children: h('td', null, 'x') }))))
  assert.match(html, /<tr class="align-top hover:bg-row-hover">/)
  assert.ok(!html.includes('bg-surface'), html)
})

test('ProgressBar and ShareBar default to the sunken track', () => {
  // ShareBar's default track is sunken; ProgressBar defaults to the subtle
  // track and takes sunken by name. Neither offers a surface track any more.
  const share = renderToStaticMarkup(h(ShareBar, { segments: [] }))
  assert.match(share, /^<div class="flex overflow-hidden rounded-pill h-3 bg-sunken">/)
  const progress = renderToStaticMarkup(h(ProgressBar, { pct: 10, track: 'sunken' }))
  assert.match(progress, /^<div class="overflow-hidden rounded-pill h-2 bg-sunken">/)
  assert.ok(!readFileSync('components/bars.tsx', 'utf8').includes('bg-surface'))
})

test('the app colour tokens alias kit values in all three blocks', () => {
  const { light, dark, systemDark } = readCustomProperties(readFileSync('styles/jp-theme.css', 'utf8'))
  const css = readFileSync('styles/jp-theme.css', 'utf8')
  for (const token of ['--bg-sunken', '--bg-row-hover']) {
    const declarations = [...css.matchAll(new RegExp(`${token}:\\s*([^;]+);`, 'g'))].map((m) => m[1].trim())
    assert.equal(declarations.length, 3, `${token} is declared in light, system dark and explicit dark`)
    for (const value of declarations) assert.match(value, /^var\(--[\w-]+\)$/, `${token}: ${value} is not a var() alias`)
    assert.ok(light[token] && dark[token] && systemDark[token], `${token} is missing from a block`)
    assert.equal(systemDark[token], dark[token], `${token}: the two dark blocks differ`)
  }
})

// --- S1-2: disabled is a recipe, never a fade ---------------------------------

test('Button disabled uses the kit recipe, not opacity', () => {
  // sm and md are the kit's Button: the disabled look is .jhp-btn:disabled, with no disabled: utility on the element.
  for (const size of ['sm', 'md'] as const) {
    const disabled = outer(renderToStaticMarkup(h(Button, { size, disabled: true, children: 'B' })))
    const loading = outer(renderToStaticMarkup(h(Button, { size, loading: true, children: 'B' })))
    for (const { attrs, className } of [disabled, loading]) {
      assert.equal(className, size === 'sm' ? 'jhp-btn jhp-btn--sm' : 'jhp-btn', size)
      assert.match(attrs, /\sdisabled=""/)
      assert.doesNotMatch(attrs, /disabled:|opacity-/)
    }
    assert.match(loading.attrs, /\saria-busy="true"/)
    assert.doesNotMatch(disabled.attrs, /aria-busy/)
  }
})

// --- S3-3: Button variant="link" ---------------------------------------------

// --- S5-5a: Button sm and href are the kit's ----------------------------------

// The compact size (K1) is the kit's jhp-btn--sm; solid, outline, outline danger and ghost map as for md (R11).
const S55A_KIT_BUTTON_GOLDENS: [Record<string, unknown>, string][] = [
  [{}, '<button type="button" class="jhp-btn jhp-btn--sm">B</button>'],
  [{ size: 'sm' }, '<button type="button" class="jhp-btn jhp-btn--sm">B</button>'],
  [{ variant: 'solid' }, '<button type="button" class="jhp-btn jhp-btn--primary jhp-btn--sm">B</button>'],
  [{ tone: 'danger' }, '<button type="button" class="jhp-btn jhp-btn--danger jhp-btn--sm">B</button>'],
  [{ variant: 'ghost' }, '<button type="button" class="jhp-btn jhp-btn--ghost jhp-btn--sm">B</button>'],
  [{ type: 'submit' }, '<button type="submit" class="jhp-btn jhp-btn--sm">B</button>'],
  [{ disabled: true }, '<button disabled="" type="button" class="jhp-btn jhp-btn--sm">B</button>'],
  [{ variant: 'solid', type: 'submit', loading: true }, '<button disabled="" aria-busy="true" type="submit" class="jhp-btn jhp-btn--primary jhp-btn--sm">B</button>'],
  [{ variant: 'solid', className: 'mt-2 w-full' }, '<button type="button" class="jhp-btn jhp-btn--primary jhp-btn--sm mt-2 w-full">B</button>'],
  // Tone only colours an outline: a solid or ghost danger is still primary or ghost.
  [{ variant: 'solid', tone: 'danger' }, '<button type="button" class="jhp-btn jhp-btn--primary jhp-btn--sm">B</button>'],
  [{ variant: 'ghost', tone: 'danger' }, '<button type="button" class="jhp-btn jhp-btn--ghost jhp-btn--sm">B</button>'],
  // K3: a link that looks like a button carries the kit classes on next/link's Link.
  [{ href: '/' }, '<a class="jhp-btn jhp-btn--sm" href="/">B</a>'],
  [{ href: '/x', size: 'sm', className: 'ml-1' }, '<a class="jhp-btn jhp-btn--sm ml-1" href="/x">B</a>'],
  [{ href: '/x', size: 'md' }, '<a class="jhp-btn" href="/x">B</a>'],
  [{ href: '/x', variant: 'solid' }, '<a class="jhp-btn jhp-btn--primary jhp-btn--sm" href="/x">B</a>'],
  [{ href: '/x', tone: 'danger' }, '<a class="jhp-btn jhp-btn--danger jhp-btn--sm" href="/x">B</a>'],
  [{ href: '/x', variant: 'ghost', size: 'md' }, '<a class="jhp-btn jhp-btn--ghost" href="/x">B</a>'],
  // A disabled href button is a disabled kit button: a link cannot be disabled.
  [{ href: '/x', disabled: true }, '<button disabled="" type="button" class="jhp-btn jhp-btn--sm">B</button>'],
  [{ href: '/x', variant: 'solid', size: 'md', disabled: true }, '<button disabled="" type="button" class="jhp-btn jhp-btn--primary">B</button>'],
]

test('Button sm and href render the kit button classes with the mapped modifier', () => {
  for (const [props, golden] of S55A_KIT_BUTTON_GOLDENS) assert.equal(renderToStaticMarkup(h(Button, { ...props, children: 'B' })), golden, JSON.stringify(props))
})

// --- S5-4: Button md is the kit's Button -------------------------------------

// R11: solid is the kit's primary, outline its default, outline danger its danger, ghost its ghost.
const S54_KIT_BUTTON_GOLDENS: [Record<string, unknown>, string][] = [
  [{ variant: 'solid', size: 'md' }, '<button type="button" class="jhp-btn jhp-btn--primary">B</button>'],
  [{ size: 'md' }, '<button type="button" class="jhp-btn">B</button>'],
  [{ size: 'md', tone: 'danger' }, '<button type="button" class="jhp-btn jhp-btn--danger">B</button>'],
  [{ variant: 'ghost', size: 'md' }, '<button type="button" class="jhp-btn jhp-btn--ghost">B</button>'],
  [{ size: 'md', type: 'submit', loading: true }, '<button disabled="" aria-busy="true" type="submit" class="jhp-btn">B</button>'],
  [{ variant: 'solid', size: 'md', type: 'submit', className: 'mt-2 w-full' }, '<button type="submit" class="jhp-btn jhp-btn--primary mt-2 w-full">B</button>'],
  [{ size: 'md', type: 'submit', disabled: true, className: 'justify-self-start' }, '<button disabled="" type="submit" class="jhp-btn justify-self-start">B</button>'],
  // Tone only colours an outline: a solid or ghost danger is still primary or ghost.
  [{ variant: 'solid', size: 'md', tone: 'danger' }, '<button type="button" class="jhp-btn jhp-btn--primary">B</button>'],
  [{ variant: 'ghost', size: 'md', tone: 'danger' }, '<button type="button" class="jhp-btn jhp-btn--ghost">B</button>'],
]

test('Button md renders the kit button with the mapped modifier', () => {
  for (const [props, golden] of S54_KIT_BUTTON_GOLDENS) assert.equal(renderToStaticMarkup(h(Button, { ...props, children: 'B' })), golden, JSON.stringify(props))
})

test('Button md never passes the link-only or local props to the kit button', () => {
  const html = renderToStaticMarkup(h(Button, { size: 'md', linkSize: 'body', 'aria-label': 'Go', name: 'n', value: 'v', children: 'B' }))
  assert.equal(html, '<button aria-label="Go" value="v" type="button" class="jhp-btn" name="n">B</button>')
})

test('Button hands ref to the kit button for sm and md, and to the local button for link', () => {
  // K1: the kit Button takes ref. renderToStaticMarkup never attaches refs, so read the element Button returns instead.
  const ref = () => {}
  const element = (props: Record<string, unknown>) => Button({ ref, children: 'B', ...props }) as React.ReactElement<Record<string, unknown>>
  for (const props of [{ size: 'md' }, { size: 'sm' }, {}, { href: '/x', disabled: true }]) {
    const kit = element(props)
    assert.equal(kit.type, KitButton, JSON.stringify(props))
    assert.equal(kit.props.ref, ref, JSON.stringify(props))
  }
  const link = element({ variant: 'link' })
  assert.equal(link.type, 'button')
  assert.equal(link.props.ref, ref)
})

// The link variant's markup, captured on fe17806f before md moved to the kit. It stays local
// (R14), so it stays byte for byte.
const LINK_BUTTON_GOLDENS = (
  JSON.parse(readFileSync('tests/fixtures/button-link-goldens.json', 'utf8')) as { cases: [Record<string, unknown>, string][] }
).cases

test('Button variant="link" markup is byte-identical to before the kit button', () => {
  assert.equal(LINK_BUTTON_GOLDENS.length, 36, 'the golden list loaded')
  for (const [props, golden] of LINK_BUTTON_GOLDENS) {
    assert.equal(props.variant, 'link', JSON.stringify(props))
    const live = props.onClick === 'fn' ? { ...props, onClick: () => {} } : props
    assert.equal(renderToStaticMarkup(h(Button as never, { ...live, children: 'B' })), golden, JSON.stringify(props))
  }
})

test('Button tone takes only neutral and danger', () => {
  // @ts-expect-error -- R12: the kit button has no info, success or warning form.
  void h(Button, { tone: 'info', children: 'B' })
  // @ts-expect-error -- R12, as above.
  void h(Button, { tone: 'success', size: 'md', children: 'B' })
})

const S33_BUTTON_BASE =
  'inline-flex items-center justify-center gap-1.5 font-medium transition-colors disabled:cursor-not-allowed disabled:text-ink-3 disabled:no-underline'

test('Button variant="link" is the action link look, sized by linkSize', () => {
  for (const [linkSize, cls] of [[undefined, 'text-caption'], ['caption', 'text-caption'], ['label', 'text-label'], ['body', 'text-body']] as const) {
    const { tag, className } = outer(renderToStaticMarkup(h(Button, { variant: 'link', linkSize, children: 'B' })))
    assert.equal(tag, 'button')
    assert.equal(className, `${S33_BUTTON_BASE} ${TEXT_LINK_ACTION} ${cls}`, String(linkSize))
  }
})

test('Button variant="link" tone="danger" swaps the info blue for the danger ink', () => {
  const { className } = outer(renderToStaticMarkup(h(Button, { variant: 'link', tone: 'danger', linkSize: 'label', children: 'B' })))
  assert.equal(className, `${S33_BUTTON_BASE} inline-flex min-h-6 items-center font-medium text-danger hover:underline text-label`)
})

test('Button variant="link" disabled keeps the disabled recipe and no linkSize attribute', () => {
  const html = renderToStaticMarkup(h(Button, { variant: 'link', disabled: true, children: 'B' }))
  const { attrs, className } = outer(html)
  for (const c of ['disabled:text-ink-3', 'disabled:no-underline', 'disabled:cursor-not-allowed']) assert.ok((className ?? '').split(/\s+/).includes(c), c)
  assert.match(attrs, /\sdisabled=""/)
  assert.doesNotMatch(html, /linkSize|linksize/)
})

test('Input disabled has no opacity and no look of its own', () => {
  const { className } = outer(renderToStaticMarkup(h(Input, { disabled: true })))
  assert.doesNotMatch(className ?? '', /opacity-/)
  assert.equal(className, 'jhp-input placeholder:text-ink-3')
})

test('CoverageCalendar squares carry no opacity', () => {
  for (const status of COVERAGE_MONTH_STATUSES) assert.doesNotMatch(squareClass(status), /opacity-/, status)
  assert.match(squareClass('unavailable'), /\bborder-dashed border-line-control bg-transparent\b/)
  assert.match(squareClass('outside'), /\bborder border-line-control bg-line\b/)
})

// — S2-3: Swatch, HeroFigure, EmptyCell, Card spacing, neutral Callout, table densities ——

const S23_MHC_GOLDEN =
  '<section data-card="" class="relative rounded-md border border-line bg-card" style="border-radius:var(--radius-md)"><span aria-hidden="true" class="pointer-events-none absolute inset-x-0 top-0 h-[3px]" style="background:var(--accent-info);border-radius:var(--radius-md) var(--radius-md) 0 0"></span><header class="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-line-subtle px-4 py-2.5"><div class="flex items-center"><h2 class="text-body-lg font-medium tracking-tight text-ink">T</h2></div></header><div class="p-4"><div class="flex min-h-[16rem] flex-col justify-between gap-6"><div><div class="font-medium uppercase text-ink-3 text-label tracking-[0.1em] [&amp;:lang(ko)]:tracking-normal">E</div><div class="mt-2 text-hero-sm font-medium leading-none tracking-normal text-ink sm:text-hero">V</div><div class="mt-2 text-body text-ink-3">H</div></div><p>C</p></div></div></section>'

test('MetricHeroCard markup is unchanged by HeroFigure (golden captured before the change)', () => {
  const html = renderToStaticMarkup(h(MetricHeroCard, { title: 'T', eyebrow: 'E', value: 'V', hint: 'H', children: h('p', null, 'C') }))
  assert.equal(html, S23_MHC_GOLDEN)
})

test('HeroFigure renders the eyebrow, the hero value, an optional hint and children', () => {
  const eyebrow = '<div class="font-medium uppercase text-ink-3 text-label tracking-[0.1em] [&amp;:lang(ko)]:tracking-normal">E</div>'
  const value = '<div class="mt-2 text-hero-sm font-medium leading-none tracking-normal text-ink sm:text-hero">V</div>'
  assert.equal(renderToStaticMarkup(h(HeroFigure, { eyebrow: 'E', value: 'V' })), `<div>${eyebrow}${value}</div>`)
  assert.equal(
    renderToStaticMarkup(h(HeroFigure, { eyebrow: 'E', value: 'V', hint: 'H', children: h('p', null, 'C') })),
    `<div>${eyebrow}${value}<div class="mt-2 text-body text-ink-3">H</div><p>C</p></div>`
  )
})

test('Swatch sizes and the in-text placement', () => {
  assert.equal(
    renderToStaticMarkup(h(Swatch, { color: 'var(--x)' })),
    '<span aria-hidden="true" class="inline-block shrink-0 rounded-pill h-2 w-2" style="background-color:var(--x)"></span>'
  )
  assert.equal(
    renderToStaticMarkup(h(Swatch, { color: 'var(--x)', size: 'md' })),
    '<span aria-hidden="true" class="inline-block shrink-0 rounded-pill h-2.5 w-2.5" style="background-color:var(--x)"></span>'
  )
  assert.equal(
    renderToStaticMarkup(h(Swatch, { color: 'var(--x)', size: 'md', placement: 'text' })),
    '<span aria-hidden="true" class="inline-block shrink-0 rounded-pill h-2.5 w-2.5 mr-2 align-middle" style="background-color:var(--x)"></span>'
  )
})

test('LegendItem as li and div, with each tone', () => {
  const dot = '<span aria-hidden="true" class="inline-block shrink-0 rounded-pill h-2 w-2" style="background-color:var(--x)"></span>'
  assert.equal(renderToStaticMarkup(h(LegendItem, { color: 'var(--x)', children: 'A' })), `<span class="inline-flex items-center gap-1.5">${dot}A</span>`)
  assert.equal(renderToStaticMarkup(h(LegendItem, { color: 'var(--x)', as: 'li', children: 'A' })), `<li class="inline-flex items-center gap-1.5">${dot}A</li>`)
  assert.equal(
    renderToStaticMarkup(h(LegendItem, { color: 'var(--x)', as: 'div', tone: 'ink-3', children: 'A' })),
    `<div class="inline-flex items-center gap-1.5 text-ink-3">${dot}A</div>`
  )
  assert.equal(
    renderToStaticMarkup(h(LegendItem, { color: 'var(--x)', tone: 'ink-2', children: 'A' })),
    `<span class="inline-flex items-center gap-1.5 text-ink-2">${dot}A</span>`
  )
})

test('Card spacing leads the class list with the CardRow values; the default adds no margin', () => {
  const sectionClass = (spacing?: 'below' | 'above' | 'none') =>
    outer(renderToStaticMarkup(h(Card, { spacing, children: 'x' }))).className ?? ''
  assert.ok(sectionClass('below').startsWith('mb-5 relative rounded-md border border-line bg-card'))
  assert.ok(sectionClass('above').startsWith('mt-5 relative rounded-md border border-line bg-card'))
  assert.equal(sectionClass(), 'relative rounded-md border border-line bg-card')
  assert.equal(sectionClass('none'), 'relative rounded-md border border-line bg-card')
  for (const spacing of ['below', 'above'] as const) {
    const row = outer(renderToStaticMarkup(h(CardRow, { spacing, children: 'x' }))).className ?? ''
    assert.equal(row.split(' ')[0], BLOCK_SPACING[spacing])
    assert.equal(sectionClass(spacing).split(' ')[0], BLOCK_SPACING[spacing])
  }
})

test('Callout neutral: soft, strong (the strong neutral triplet) and rule', () => {
  assert.equal(
    outer(renderToStaticMarkup(h(Callout, { tone: 'neutral', emphasis: 'soft', children: 'x' }))).className,
    'rounded-md border px-3 py-2 border-line bg-card text-ink-2'
  )
  assert.equal(
    outer(renderToStaticMarkup(h(Callout, { tone: 'neutral', children: 'x' }))).className,
    `rounded-md border px-3 py-2 ${CALLOUT_STRONG.neutral}`
  )
  assert.equal(
    outer(renderToStaticMarkup(h(Callout, { tone: 'neutral', emphasis: 'rule', children: 'x' }))).className,
    'border-l-2 border-line px-3 py-1'
  )
})

test('Callout layout="page" is the boundary page box with one padding pair', () => {
  const cls = outer(renderToStaticMarkup(h(Callout, { tone: 'neutral', emphasis: 'soft', layout: 'page', children: 'x' }))).className ?? ''
  const tokens = cls.split(' ')
  assert.deepEqual(
    [...tokens].sort(),
    'mx-auto max-w-xl rounded-md border border-line bg-card px-5 py-6 shadow-card text-ink-2'.split(' ').sort()
  )
  assert.ok(!tokens.includes('px-3') && !tokens.includes('py-2'))
})

test('Callout as="aside" with a label, spacing="mb-5" and size="body"', () => {
  const box = outer(
    renderToStaticMarkup(h(Callout, { tone: 'neutral', emphasis: 'soft', as: 'aside', label: 'L', spacing: 'mb-5', size: 'body', children: 'x' }))
  )
  assert.equal(box.tag, 'aside')
  assert.match(box.attrs, / aria-label="L"/)
  assert.equal(box.className, 'mb-5 rounded-md border px-3 py-2 text-body border-line bg-card text-ink-2')
})

test('the boundary pages use the neutral page Callout, not a hand-built box', () => {
  for (const file of ['app/error.tsx', 'app/not-found.tsx']) {
    const source = readFileSync(file, 'utf8')
    assert.ok(source.includes('<Callout tone="neutral" emphasis="soft" layout="page">'), `${file} lacks the page Callout`)
    assert.ok(!source.includes('rounded-md border'), `${file} still builds its box by hand`)
  }
})

test('Th and Td densities: flush keeps today\'s classes, padded and spacious pad all sides', () => {
  const cell = (el: typeof Th | typeof Td, density?: TableDensity) => {
    const html = renderToStaticMarkup(h('table', null, h('tbody', null, h('tr', null, h(el, { density, children: 'x' })))))
    return html.match(/<t[hd] class="([^"]*)"/)?.[1] ?? ''
  }
  assert.equal(cell(Th), 'pb-2 pr-3 font-medium')
  assert.equal(cell(Td), 'py-2 pr-3')
  assert.equal(cell(Th, 'flush'), 'pb-2 pr-3 font-medium')
  assert.equal(cell(Th, 'padded'), 'p-2 font-medium')
  assert.equal(cell(Td, 'padded'), 'p-2')
  assert.equal(cell(Th, 'spacious'), 'p-3 font-medium')
  assert.equal(cell(Td, 'spacious'), 'p-3')
  assert.equal(cell(Th, 'grid'), 'p-2 align-top sm:px-4 font-medium')
  assert.equal(cell(Td, 'grid'), 'p-2 align-middle sm:px-4')
  for (const density of ['flush', 'padded', 'spacious', 'grid'] as const) {
    for (const el of [Th, Td]) {
      const tokens = cell(el, density).split(' ')
      const hasP = tokens.some((t) => /^p-/.test(t))
      const hasAxis = tokens.some((t) => /^p[xytrbl]-/.test(t))
      assert.ok(!(hasP && hasAxis), `${density}: ${tokens.join(' ')}`)
    }
  }
})

test('Th scope: col adds only the attribute, row pads like a Td and aligns left', () => {
  const cell = (props: Record<string, unknown>) =>
    renderToStaticMarkup(h('table', null, h('tbody', null, h('tr', null, h(Th, { ...props, children: 'x' })))))
  // The default stays byte-identical.
  assert.equal(cell({}), '<table><tbody><tr><th class="pb-2 pr-3 font-medium">x</th></tr></tbody></table>')
  assert.equal(cell({ scope: 'col' }), '<table><tbody><tr><th scope="col" class="pb-2 pr-3 font-medium">x</th></tr></tbody></table>')
  assert.equal(cell({ scope: 'col', density: 'spacious' }), '<table><tbody><tr><th scope="col" class="p-3 font-medium">x</th></tr></tbody></table>')
  const rowClass = (density?: TableDensity) => cell({ scope: 'row', density }).match(/<th scope="row" class="([^"]*)"/)?.[1]
  assert.equal(rowClass(), 'py-2 pr-3 font-medium text-left')
  assert.equal(rowClass('flush'), 'py-2 pr-3 font-medium text-left')
  assert.equal(rowClass('padded'), 'p-2 font-medium text-left')
  assert.equal(rowClass('spacious'), 'p-3 font-medium text-left')
  // A grid row header is a body cell: it centres like a grid Td.
  assert.equal(rowClass('grid'), 'p-2 align-middle sm:px-4 font-medium text-left')
  // An explicit alignment replaces the left default rather than joining it.
  assert.match(cell({ scope: 'row', align: 'right' }), /class="py-2 pr-3 font-medium text-right"/)
  for (const density of ['flush', 'padded', 'spacious', 'grid'] as const) {
    for (const scope of ['col', 'row'] as const) {
      const tokens = (cell({ scope, density }).match(/class="([^"]*)"/)?.[1] ?? '').split(' ')
      const hasP = tokens.some((t) => /^p-/.test(t))
      const hasAxis = tokens.some((t) => /^p[xytrbl]-/.test(t))
      assert.ok(!(hasP && hasAxis), `${scope} ${density}: ${tokens.join(' ')}`)
    }
  }
})

test('AllocationShares draws its rows through Thead, Th and Td, header text unchanged', () => {
  const html = renderToStaticMarkup(h(AllocationShares<'a' | 'b'>, {
    title: 'Split',
    shares: [{ key: 'a', valueKrw: 600, pct: 60 }, { key: 'b', valueKrw: 400, pct: 40 }],
    labels: { a: 'Alpha', b: 'Beta' },
    colors: { a: 'red', b: 'blue' },
    money: (krw: number) => `${krw} won`,
    columns: { name: 'Name', value: 'Value', pct: 'Share' },
  }))
  // Thead uppercases by CSS only; the header text stays as the copy gives it.
  assert.match(html, /<thead><tr class="border-b border-line text-left text-label uppercase[^"]*"><th scope="col" class="pb-2 pr-3 font-medium">Name<\/th><th scope="col" class="pb-2 pr-3 font-medium text-right">Value<\/th><th scope="col" class="pb-2 pr-3 font-medium text-right">Share<\/th><\/tr><\/thead>/)
  assert.match(html, /<tbody class="divide-y[^"]*"><tr class="align-top"><th scope="row" class="py-2 pr-3 font-medium text-left text-ink">/)
  assert.match(html, /<td class="py-2 pr-3 text-right tabular-nums">600 won<\/td><td class="py-2 pr-3 text-right font-medium tabular-nums text-ink">60\.0%<\/td>/)
  assert.ok(!html.includes('hover:bg-row-hover'))
})

test('Tr forwards an id so a row can be a link target', () => {
  const html = renderToStaticMarkup(h('table', null, h('tbody', null, h(Tr, { id: 'version-a', hover: false, children: h('td', null, 'x') }))))
  assert.match(html, /<tr id="version-a" class="align-top">/)
})

test('TextLink: the default call is unchanged and each variant has one exact look', () => {
  const link = (props: Record<string, unknown> = {}) => renderToStaticMarkup(h(TextLink, { href: '/x', children: 'x', ...props }))
  const cls = (props: Record<string, unknown> = {}) => link(props).match(/class="([^"]*)"/)?.[1]
  // The default is byte-identical to the action link every existing call renders.
  assert.equal(link(), '<a class="inline-flex min-h-6 items-center text-caption font-medium text-info hover:underline" href="/x">x</a>')
  assert.equal(cls({ variant: 'action' }), 'inline-flex min-h-6 items-center text-caption font-medium text-info hover:underline')
  assert.equal(cls({ variant: 'action', size: 'body' }), 'inline-flex min-h-6 items-center text-body font-medium text-info hover:underline')
  assert.equal(cls({ variant: 'action', size: 'inherit' }), TEXT_LINK_ACTION)
  assert.equal(TEXT_LINK_ACTION, 'inline-flex min-h-6 items-center font-medium text-info hover:underline')
  assert.equal(cls({ variant: 'underlined' }), 'inline-flex min-h-6 items-center underline underline-offset-4')
  assert.equal(cls({ variant: 'underlined', size: 'caption' }), 'inline-flex min-h-6 items-center text-caption underline underline-offset-4')
  assert.equal(cls({ variant: 'inline' }), 'text-info underline decoration-1 underline-offset-2 hover:decoration-2')
  assert.equal(cls({ variant: 'cell' }), 'inline-flex min-h-6 items-center rounded-sm font-medium text-info hover:underline')
  assert.equal(cls({ variant: 'cell', mono: true }), 'inline-flex min-h-6 items-center rounded-sm font-medium text-info hover:underline font-mono')
  assert.equal(cls({ variant: 'quiet' }), 'inline-flex min-h-6 items-center rounded-sm underline-offset-4 hover:underline')
  assert.equal(cls({ variant: 'quiet', tone: 'ink-3' }), 'inline-flex min-h-6 items-center rounded-sm underline-offset-4 hover:underline text-ink-3')
  assert.equal(cls({ className: 'whitespace-nowrap' }), 'inline-flex min-h-6 items-center text-caption font-medium text-info hover:underline whitespace-nowrap')
  // mono is a cell-only key.
  assert.ok(!cls({ variant: 'quiet', mono: true })!.includes('font-mono'))
})

test('TextLink current marks quiet and cell links and drops the ink-3 tone', () => {
  const link = (props: Record<string, unknown>) => renderToStaticMarkup(h(TextLink, { href: '/x', children: 'x', ...props }))
  const quiet = link({ variant: 'quiet', current: true, tone: 'ink-3' })
  assert.match(quiet, /aria-current="true"/)
  assert.match(quiet, /class="inline-flex min-h-6 items-center rounded-sm underline-offset-4 font-medium text-info underline"/)
  assert.ok(!quiet.includes('text-ink-3'))
  const cell = link({ variant: 'cell', current: true })
  assert.match(cell, /aria-current="true"/)
  assert.match(cell, /class="inline-flex min-h-6 items-center rounded-sm font-medium text-info underline"/)
  // Not a key of the other variants.
  assert.ok(!link({ variant: 'action', current: true }).includes('aria-current'))
  assert.ok(!link({ variant: 'quiet' }).includes('aria-current'))
})

test('TextLink forwards target, rel, scroll, title, id and aria-label', () => {
  const html = renderToStaticMarkup(
    h(TextLink, { href: '/x', target: '_blank', rel: 'noreferrer', scroll: false, title: 't', id: 'l', 'aria-label': 'Label', children: 'x' })
  )
  assert.match(html, /target="_blank"/)
  assert.match(html, /rel="noreferrer"/)
  assert.match(html, /title="t"/)
  assert.match(html, /id="l"/)
  assert.match(html, /aria-label="Label"/)
  // scroll is next/link's own prop: it reaches the Link and never the DOM.
  assert.ok(!html.includes('scroll'))
  const element = TextLink({ href: '/x', scroll: false, children: 'x' }) as React.ReactElement<{ scroll?: boolean }>
  assert.equal(element.props.scroll, false)
})

test('Tr hover={false} drops the row hover', () => {
  const html = renderToStaticMarkup(h('table', null, h('tbody', null, h(Tr, { hover: false, children: h('td', null, 'x') }))))
  assert.match(html, /<tr class="align-top">/)
})

test('EmptyCell renders the dash by default and its children otherwise', () => {
  assert.equal(renderToStaticMarkup(h(EmptyCell)), `<span class="text-ink-3">${EMPTY_VALUE}</span>`)
  assert.equal(renderToStaticMarkup(h(EmptyCell)), '<span class="text-ink-3">—</span>')
  assert.equal(renderToStaticMarkup(h(EmptyCell, { children: 'None' })), '<span class="text-ink-3">None</span>')
})

test('Table scroll without a label is the bare focusable scroller', () => {
  const html = renderToStaticMarkup(h(Table, { scroll: true, children: h('tbody') }))
  assert.equal(html, '<div tabindex="0" class="-mx-4 overflow-x-auto px-4"><table class="w-full text-body" style="min-width:48rem"><tbody></tbody></table></div>')
})

test('Table scroll with a label is a named, focusable region', () => {
  const html = renderToStaticMarkup(h(Table, { scroll: true, label: 'Versions', children: h('tbody') }))
  assert.equal(
    html,
    '<div tabindex="0" role="region" aria-label="Versions" class="-mx-4 overflow-x-auto px-4"><table class="w-full text-body" style="min-width:48rem"><tbody></tbody></table></div>'
  )
  // An empty label names nothing, so it drops both the role and the aria-label.
  assert.equal(
    renderToStaticMarkup(h(Table, { scroll: true, label: '', children: h('tbody') })),
    '<div tabindex="0" class="-mx-4 overflow-x-auto px-4"><table class="w-full text-body" style="min-width:48rem"><tbody></tbody></table></div>'
  )
  // Without scroll there is no wrapper to name.
  assert.equal(renderToStaticMarkup(h(Table, { label: 'Versions', children: h('tbody') })), '<table class="w-full text-body"><tbody></tbody></table>')
})

test('Link looks render the same class lists after the shared parts refactor (F2)', () => {
  // Literal pins, taken before the class constants were rebuilt from shared
  // parts, so the refactor is provably invisible. F3 then gave the cell and
  // quiet looks a 24px target and rounded focus corners, on purpose.
  const button = (props: Record<string, unknown>) => outer(renderToStaticMarkup(h(Button, { variant: 'link', children: 'B', ...props }))).className
  const link = (props: Record<string, unknown>) => outer(renderToStaticMarkup(h(TextLink, { href: '/x', children: 'x', ...props }))).className
  const base = 'inline-flex items-center justify-center gap-1.5 font-medium transition-colors disabled:cursor-not-allowed disabled:text-ink-3 disabled:no-underline'
  assert.equal(TEXT_LINK_ACTION, 'inline-flex min-h-6 items-center font-medium text-info hover:underline')
  assert.equal(button({}), `${base} inline-flex min-h-6 items-center font-medium text-info hover:underline text-caption`)
  assert.equal(button({ tone: 'info', linkSize: 'body' }), `${base} inline-flex min-h-6 items-center font-medium text-info hover:underline text-body`)
  assert.equal(button({ tone: 'danger' }), `${base} inline-flex min-h-6 items-center font-medium text-danger hover:underline text-caption`)
  assert.equal(button({ tone: 'danger', linkSize: 'label' }), `${base} inline-flex min-h-6 items-center font-medium text-danger hover:underline text-label`)
  assert.equal(link({}), 'inline-flex min-h-6 items-center text-caption font-medium text-info hover:underline')
  assert.equal(link({ variant: 'cell' }), 'inline-flex min-h-6 items-center rounded-sm font-medium text-info hover:underline')
  assert.equal(link({ variant: 'cell', current: true, mono: true }), 'inline-flex min-h-6 items-center rounded-sm font-medium text-info underline font-mono')
  assert.equal(link({ variant: 'quiet', current: true }), 'inline-flex min-h-6 items-center rounded-sm underline-offset-4 font-medium text-info underline')
  assert.equal(link({ variant: 'quiet', current: true, size: 'caption' }), 'inline-flex min-h-6 items-center rounded-sm underline-offset-4 font-medium text-info underline text-caption')
})

test('Cell and quiet links have a 24px rounded target in one display per layout (F3)', () => {
  const cls = (props: Record<string, unknown>) => outer(renderToStaticMarkup(h(TextLink, { href: '/x', children: 'x', ...props }))).className ?? ''
  const DISPLAY = /^(?:block|inline-block|inline|flex|inline-flex|grid|inline-grid|table|contents|hidden)$/
  for (const variant of ['cell', 'quiet']) {
    assert.equal(cls({ variant, layout: 'block' }).split(' ').filter((c: string) => DISPLAY.test(c)).join(' '), 'block')
    assert.equal(cls({ variant, layout: 'flex' }).split(' ').filter((c: string) => DISPLAY.test(c)).join(' '), 'flex')
    for (const layout of ['inline', 'block', 'flex']) {
      const classes = cls({ variant, layout }).split(' ')
      assert.ok(classes.includes('min-h-6') && classes.includes('rounded-sm'), `${variant} ${layout}`)
      assert.equal(classes.filter((c: string) => DISPLAY.test(c)).length, 1, `${variant} ${layout}`)
    }
  }
  // Block and flex leave alignment to the caller, so a caller's items-baseline never meets items-center.
  assert.ok(!cls({ variant: 'quiet', layout: 'flex' }).includes('items-'))
  // A caller picks the display with layout, never with className: a second
  // display utility on the same element is a silent cascade-order fight.
  const offenders: string[] = []
  for (const dir of ['app', 'components']) {
    for (const entry of readdirSync(dir, { recursive: true, encoding: 'utf8' })) {
      if (!entry.endsWith('.tsx')) continue
      const source = readFileSync(`${dir}/${entry}`, 'utf8')
      // A source scan, not a parser: the match ends at the first `>`, so a prop
      // holding an arrow function cuts it short, and it reads only a literal
      // variant="…" and className="…". A className={…} or variant={…} goes unchecked.
      for (const match of source.matchAll(/<TextLink\b([^>]*?)>/g)) {
        if (!/variant="(?:cell|quiet)"/.test(match[1])) continue
        const className = match[1].match(/className="([^"]*)"/)?.[1] ?? ''
        if (className.split(/\s+/).some((c) => DISPLAY.test(c) || c === 'min-h-6')) offenders.push(`${dir}/${entry}: ${className}`)
      }
    }
  }
  assert.deepEqual(offenders, [])
})

test('TextLink takes layout only on the cell and quiet variants (F6)', () => {
  // @ts-expect-error the default action link has no target box to lay out
  const action: React.ComponentProps<typeof TextLink> = { href: '/x', layout: 'block', children: 'x' }
  // @ts-expect-error an inline link sits inside a sentence and takes no layout
  const inline: React.ComponentProps<typeof TextLink> = { href: '/x', variant: 'inline', layout: 'flex', children: 'x' }
  // @ts-expect-error an underlined link takes no layout either
  const underlined: React.ComponentProps<typeof TextLink> = { href: '/x', variant: 'underlined', layout: 'inline', children: 'x' }
  const cell: React.ComponentProps<typeof TextLink> = { href: '/x', variant: 'cell', layout: 'block', children: 'x' }
  const quiet: React.ComponentProps<typeof TextLink> = { href: '/x', variant: 'quiet', layout: 'flex', children: 'x' }
  const plain: React.ComponentProps<typeof TextLink> = { href: '/x', variant: 'inline', children: 'x' }
  assert.ok(action && inline && underlined && cell && quiet && plain)
})

test('A RankedBars link centres its one line in the 24px target (F3)', () => {
  const html = renderToStaticMarkup(h(RankedBarList, { items: [{ key: 'a', label: 'A', href: '/a', value: 1, valueText: '1' }] }))
  const link = html.match(/<a class="([^"]*)"/)?.[1]
  // One display utility, the target, the ellipsis, and a line height equal to the target.
  assert.equal(link, 'block min-h-6 rounded-sm underline-offset-4 hover:underline text-caption min-w-0 truncate leading-6')
})
