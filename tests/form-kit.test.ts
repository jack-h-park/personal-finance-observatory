import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import test from 'node:test'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import ts from 'typescript'
import { CheckField, Checkbox, CompactCheck, Field, Input, Select, Textarea } from '../components/form'
import { Check as KitCheck, Field as KitField, Input as KitInput, Select as KitSelect, Textarea as KitTextarea } from '../components/studio-ui/ui'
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

// The kit draws a select's chevron as a background image over its inline-end
// padding (guidelines §11), and utilities load after the kit, so a background,
// padding, height or appearance utility here would remove the chevron, run the
// text under it or change the control's size.
test('no Select call site passes a class that reaches the chevron or the size the kit draws', () => {
  const sized = /^(?:[^\s\[\]]*:)?!?(?:bg-|p[xytrblse]?-|(?:min-|max-)?h-|size-|appearance-)/
  let selects = 0
  for (const root of ['app', 'components']) {
    for (const entry of readdirSync(root, { recursive: true, encoding: 'utf8' })) {
      if (!entry.endsWith('.tsx') || entry.startsWith('studio-ui')) continue
      const file = `${root}/${entry}`
      const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
      const visit = (node: ts.Node): void => {
        if ((ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) && node.tagName.getText() === 'Select') {
          selects += 1
          const className = node.attributes.properties.find((p) => ts.isJsxAttribute(p) && p.name.getText() === 'className')
          for (const token of className?.getText().replace(/^className=/, '').split(/[\s'"`{}(),]+/) ?? []) {
            assert.doesNotMatch(token, sized, `${file}: ${token}`)
          }
        }
        ts.forEachChild(node, visit)
      }
      visit(source)
    }
  }
  assert.ok(selects > 0, 'the scan found no Select')
})

const KIT_CSS = readFileSync('styles/jhp-ui.css', 'utf8')
/** The declarations of one rule in the kit stylesheet, by its exact selector line. */
const kitRule = (selector: string) => {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const body = new RegExp(`^${escaped} \\{([^}]*)\\}`, 'm').exec(KIT_CSS)?.[1] ?? ''
  return Object.fromEntries(body.split(';').map((d) => d.trim()).filter(Boolean).map((d) => [d.slice(0, d.indexOf(':')).trim(), d.slice(d.indexOf(':') + 1).trim()]))
}

test("the bare Checkbox's utilities restate the kit check input rule, which does not reach a bare checkbox", () => {
  // The kit sizes a checkbox only inside .jhp-check (or .jhp-field), so a
  // table-cell Checkbox carries the same values itself. If the kit changes
  // them, this fails and the utilities move with it.
  assert.deepEqual(kitRule('.jhp-check :where(input)'), { 'inline-size': '18px', 'block-size': '18px', margin: '0' })
  assert.match(KIT_CSS, /\.jhp-check :where\(input\[type="checkbox"\], input\[type="radio"\]\) \{\s*accent-color: var\(--brand-blue\);\s*\}/)
  assert.doesNotMatch(KIT_CSS, /^input\[type="checkbox"\]|^\.jhp-check-input/m)
})

test('Checkbox is a bare checkbox drawn as the kit check input', () => {
  const tag = tagOf(html(h(Checkbox, { name: 'skip', value: 'x', 'aria-label': 'Skip X' })), 'input')
  assert.equal(attr(tag, 'type'), 'checkbox')
  assert.equal(attr(tag, 'class'), 'm-0 h-[18px] w-[18px] shrink-0 accent-[var(--brand-blue)]')
  assert.equal(attr(tag, 'name'), 'skip')
  assert.equal(attr(tag, 'aria-label'), 'Skip X')
})

test('CheckField is the kit Check, its input named, inside an outlined row panel with no fill', () => {
  const markup = html(h(CheckField, { label: 'Major shareholder', name: 'krDomesticMajorShareholder', defaultChecked: true }))
  const kit = html(h(KitCheck, { label: 'Major shareholder', name: 'krDomesticMajorShareholder', defaultChecked: true, className: 'w-full' }))
  // No fill: the kit's checked box is under 3:1 on the light sunken fill (token-contrast F1).
  assert.ok(markup.startsWith('<div class="rounded-md border border-line-subtle px-3 py-1">'), markup)
  assert.doesNotMatch(markup, /bg-sunken/)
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

// The app Field against the kit's own Field with the same raw input: identical
// without a unit, and identical around the control with one.
const normalizeIds = (markup: string) => {
  const seen = new Map<string, string>()
  const name = (id: string) => {
    if (!seen.has(id)) seen.set(id, `id${seen.size}`)
    return seen.get(id) as string
  }
  return markup.replace(/\s(id|for|aria-describedby)="([^"]*)"/g, (_, key: string, value: string) => ` ${key}="${value.split(' ').map(name).join(' ')}"`)
}
type KitFieldProps = Parameters<typeof KitField>[0]
const kitField = (hint: string | undefined, input: Record<string, unknown>) =>
  html(h(KitField, { label: 'Rate', ...(hint ? { hint } : {}) } as KitFieldProps, h('input', input)))

test('Field without a suffix renders the kit Field markup, with and without a hint', () => {
  for (const hint of [undefined, 'How far ahead']) {
    for (const [type, value] of [['number', 5], ['text', 'USD']] as const) {
      const ours = html(h(Field, { label: 'Rate', name: 'rate', defaultValue: value, type, ...(hint ? { hint } : {}) }))
      const kit = kitField(hint, { name: 'rate', type, step: type === 'number' ? 'any' : undefined, defaultValue: value })
      assert.equal(normalizeIds(ours), normalizeIds(kit), `${type} ${hint ?? 'no hint'}`)
    }
  }
})

test('Field with a suffix shares the kit Field markup around its unit box', () => {
  for (const hint of [undefined, 'How far ahead']) {
    const ours = normalizeIds(html(h(Field, { label: 'Rate', name: 'rate', defaultValue: 5, suffix: '%', ...(hint ? { hint } : {}) })))
    const kit = normalizeIds(kitField(hint, { name: 'rate', type: 'number', step: 'any', defaultValue: 5 }))
    const box = /<span class="flex min-h-11 [\s\S]*<\/span><\/span>(?=<\/div>$)/
    const input = /<input [^>]*\/>(?=<\/div>$)/
    assert.match(ours, box)
    assert.equal(ours.replace(box, '<control/>').replace(/ aria-describedby="[^"]*"/g, ''), kit.replace(input, '<control/>').replace(/ aria-describedby="[^"]*"/g, ''), hint ?? 'no hint')
  }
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
    '{`usWrapperTreatment_${wrapper}`}',
  ],
  'app/rebalance/settings/page.tsx': [
    '{`min_${r.sleeve}`}', '{`max_${r.sleeve}`}', '{`target_${r.sleeve}`}', '{`band_${r.sleeve}`}', '{name}',
    '"investor_usTaxPerson"', '"scope_includeIsa"', '{`buy_${sleeve}`}', '{`acct_key_${r.index}`}',
    '{`acct_lot_${r.index}`}', '{`acct_fractional_${r.index}`}', '{`acct_managedBy_${r.index}`}',
    '{`acct_excluded_${r.index}`}', '{`class_${r.key}`}',
  ],
  'app/net-worth/settings/page.tsx': ['{name}', '"account"'],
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
