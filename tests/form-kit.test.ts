import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import ts from 'typescript'
import { CheckField, Checkbox, CompactCheck, Field, Input, Select, Textarea } from '../components/form'
import { Check as KitCheck, Input as KitInput, Select as KitSelect, Textarea as KitTextarea } from '../components/studio-ui/ui'
// Match the existing standalone JSX render harness for shared UI components.
;(globalThis as { React?: typeof React }).React = React

// S5-5e: the form controls are the kit's. Owner ruling QB took the kit label
// and the kit heights, so the app's three sizes land on the kit's two.

const h = React.createElement
const html = (el: React.ReactElement) => renderToStaticMarkup(el)
const tagOf = (markup: string, tag: string) => markup.match(new RegExp(`<${tag}(?=[\\s>])[^>]*>`))?.[0] ?? ''
const attr = (tagHtml: string, name: string) => tagHtml.match(new RegExp(`\\s${name}="([^"]*)"`))?.[1]

test('Input, Select and Textarea map sm and md to the kit compact control, lg (the default) to the kit default', () => {
  const cases: [string, (size?: 'sm' | 'md' | 'lg') => React.ReactElement][] = [
    ['input', (size) => h(Input, { size })],
    ['select', (size) => h(Select, { size })],
    ['textarea', (size) => h(Textarea, { size })],
  ]
  for (const [tag, make] of cases) {
    for (const size of ['sm', 'md'] as const) assert.match(attr(tagOf(html(make(size)), tag), 'class') ?? '', /^jhp-input jhp-input--sm(?: |$)/, `${tag} ${size}`)
    for (const size of ['lg', undefined] as const) {
      const cls = attr(tagOf(html(make(size)), tag), 'class') ?? ''
      assert.match(cls, /^jhp-input(?: |$)/, `${tag} ${size}`)
      assert.doesNotMatch(cls, /jhp-input--sm/, `${tag} ${size}`)
    }
  }
})

test('the wrappers render the kit controls: same markup as the kit with the same props', () => {
  const props = { name: 'n', defaultValue: 'v', 'aria-label': 'A', className: 'w-24' }
  assert.equal(html(h(Input, { ...props, size: 'sm' })), html(h(KitInput, { ...props, size: 'sm', className: 'placeholder:text-ink-3 w-24' })))
  assert.equal(
    html(h(Select, { ...props }, h('option', { value: 'v' }, 'V'))),
    html(h(KitSelect, { ...props }, h('option', { value: 'v' }, 'V')))
  )
  assert.equal(html(h(Textarea, { ...props, rows: 2 })), html(h(KitTextarea, { ...props, rows: 2, className: 'placeholder:text-ink-3 w-24' })))
})

test('a control passes placement through and adds nothing the kit sizes', () => {
  const cls = attr(tagOf(html(h(Input, { size: 'sm', className: 'w-20 text-right' })), 'input'), 'class') ?? ''
  assert.equal(cls, 'jhp-input jhp-input--sm placeholder:text-ink-3 w-20 text-right')
  for (const token of cls.split(' ')) assert.doesNotMatch(token, /^(?:min-)?h-|^p[xytrbl]?-|^text-(?:label|caption|body)|^border|^rounded|^ring|^opacity/, token)
})

test('Checkbox is a bare checkbox drawn as the kit check input', () => {
  const tag = tagOf(html(h(Checkbox, { name: 'skip', value: 'x', 'aria-label': 'Skip X' })), 'input')
  assert.equal(attr(tag, 'type'), 'checkbox')
  assert.equal(attr(tag, 'class'), 'm-0 h-[18px] w-[18px] shrink-0 accent-[var(--brand-blue)]')
  assert.equal(attr(tag, 'name'), 'skip')
  assert.equal(attr(tag, 'aria-label'), 'Skip X')
})

test('CheckField is the kit Check, its input named, inside the sunken row panel', () => {
  const markup = html(h(CheckField, { label: 'Major shareholder', name: 'krDomesticMajorShareholder', defaultChecked: true }))
  const kit = html(h(KitCheck, { label: 'Major shareholder', name: 'krDomesticMajorShareholder', defaultChecked: true, className: 'w-full' }))
  assert.ok(markup.startsWith('<div class="rounded-md border border-line-subtle bg-sunken px-3 py-1">'), markup)
  assert.ok(markup.includes(kit), markup)
  assert.match(markup, /<label class="jhp-check w-full"><input [^>]*type="checkbox"[^>]*>Major shareholder<\/label>/)
})

test('CompactCheck is the kit Check with a visually hidden label', () => {
  const markup = html(h(CompactCheck, { label: '2025 US filing required', name: 'usFilingRequired_2025', defaultChecked: false }))
  assert.match(markup, /^<label class="jhp-check"><input type="checkbox" name="usFilingRequired_2025"\/><span class="sr-only">2025 US filing required<\/span><\/label>$/)
})

test('Field without a suffix is the kit field with its own input', () => {
  const markup = html(h(Field, { label: 'Base currency', name: 'baseCurrency', defaultValue: 'USD', type: 'text' }))
  const input = tagOf(markup, 'input')
  const id = attr(input, 'id')
  assert.ok(id)
  assert.ok(markup.startsWith(`<div class="jhp-field"><label class="jhp-field__label" for="${id}">Base currency</label><input `), markup)
  assert.equal(attr(input, 'name'), 'baseCurrency')
  assert.equal(attr(input, 'class'), undefined)
  assert.equal(attr(input, 'aria-describedby'), undefined)
})

test('Field with a suffix keeps the unit inside the 44px box and reads it after the value', () => {
  const markup = html(h(Field, { label: 'Horizon', name: 'planningHorizonYears', defaultValue: 5, suffix: 'years', hint: 'How far ahead', className: 'basis-40' }))
  const input = tagOf(markup, 'input')
  const id = attr(input, 'id') ?? ''
  assert.ok(markup.startsWith(`<div class="jhp-field basis-40"><label class="jhp-field__label" for="${id}">Horizon</label><span class="jhp-field__hint" id="${id}-hint">How far ahead</span><span class="flex min-h-11 `), markup)
  assert.equal(attr(input, 'aria-describedby'), `${id}-suffix ${id}-hint`)
  assert.match(markup, new RegExp(`<span id="${id}-suffix" class="[^"]*">years</span>`))
  assert.equal(attr(input, 'class'), 'min-h-0 min-w-0 flex-1 border-0 bg-transparent focus-visible:shadow-none')
  assert.equal(attr(input, 'name'), 'planningHorizonYears')
  assert.equal(attr(input, 'step'), 'any')
})

test('Field hint describes the input from outside the label', () => {
  const markup = html(h(Field, { label: 'L', name: 'n', defaultValue: 1, hint: 'H' }))
  const id = attr(tagOf(markup, 'input'), 'id')
  assert.equal(attr(tagOf(markup, 'input'), 'aria-describedby'), `${id}-hint`)
  assert.doesNotMatch(markup.match(/<label[^>]*>([\s\S]*?)<\/label>/)?.[1] ?? '', /H/)
})

// The settings forms post the same field names: every `name` attribute in the
// three settings pages, read from their source, as it stood before S5-5e.
const SETTINGS_FORM_NAMES: Record<string, string[]> = {
  'app/tax-settings/page.tsx': [
    '"activeScenario"', '"baseCurrency"', '"planningHorizonYears"', '"profileYear"',
    '{`filingScenario_${p.year}`}', '{`usFilingRequired_${p.year}`}', '{`usTaxCalculationEnabled_${p.year}`}',
    '{`krFilingRequired_${p.year}`}', '{`krTaxCalculationEnabled_${p.year}`}', '{`status_${p.year}`}',
    '"usFederalShortTermRatePct"', '"usFederalLongTermRatePct"', '"usStateRatePct"', '"usNiitRatePct"',
    '"usFilingStatus"', '"usStateCode"', '"usWageBaseYear"', '"usWageBaseUsd"', '"usAnnualIncomeGrowthPct"',
    '"usFederalBracketInflationPct"', '"usCaliforniaBracketInflationPct"', '"usPlanningUsdKrwRate"',
    '"usTaxInputYear"', '"usLossDeductionLimitUsd"', '"usYtdRealizedShortGainLossUsd"',
    '"usYtdRealizedLongGainLossUsd"', '"usYtdRealizedUsSourceShortGainLossUsd"',
    '"usYtdRealizedUsSourceLongGainLossUsd"', '"usShortTermCapitalLossCarryoverUsd"',
    '"usLongTermCapitalLossCarryoverUsd"', '"usForeignTaxCreditCarryoverUsd"', '"usFtcForeignSourceGainPct"',
    '"usBrokerCommissionPct"', '"usWashSaleBefore"', '"usWashSaleAfter"', '"krStockBasicDeductionKrw"',
    '"krYtdRealizedTaxableGainKrw"', '"krForeignStockFlatRatePct"', '"krSecuritiesTransactionTaxPct"',
    '"krBrokerCommissionPct"', '"krForeignStockTaxableResidenceYearsThreshold"', '"krResidentThroughYear"',
    '"krForeignTaxCreditMode"', '"krDomesticMajorShareholder"', '"krDomesticListedOffMarketSale"',
  ],
  'app/rebalance/settings/page.tsx': [
    '{`min_${r.sleeve}`}', '{`max_${r.sleeve}`}', '{`target_${r.sleeve}`}', '{`band_${r.sleeve}`}', '{name}',
    '"investor_usTaxPerson"', '"scope_includeIsa"', '{`buy_${sleeve}`}', '{`acct_key_${r.index}`}',
    '{`acct_lot_${r.index}`}', '{`acct_fractional_${r.index}`}', '{`acct_managedBy_${r.index}`}',
    '{`acct_excluded_${r.index}`}', '{`class_${r.key}`}',
  ],
  'app/net-worth/settings/page.tsx': ['{name}'],
}

test('the settings forms post the same field names', () => {
  for (const [file, expected] of Object.entries(SETTINGS_FORM_NAMES)) {
    const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
    const names: string[] = []
    const visit = (node: ts.Node) => {
      if (ts.isJsxAttribute(node) && node.name.getText(source) === 'name' && node.initializer) names.push(node.initializer.getText(source))
      ts.forEachChild(node, visit)
    }
    visit(source)
    assert.deepEqual(names, expected, file)
  }
})
