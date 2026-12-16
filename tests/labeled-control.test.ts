import assert from 'node:assert/strict'
import test from 'node:test'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { Checkbox, Input, LabeledControl, Select, Textarea } from '../components/form'
// Match the existing standalone JSX render harness for shared UI components.
;(globalThis as { React?: typeof React }).React = React

const h = React.createElement
type Props = Parameters<typeof LabeledControl>[0]
const render = (props: Omit<Props, 'children'>, child: React.ReactElement) =>
  renderToStaticMarkup(h(LabeledControl, props as Props, child))

const CAPS = 'font-medium uppercase text-ink-3 text-label tracking-[0.08em] [&amp;:lang(ko)]:tracking-normal'
const forOf = (html: string) => html.match(/<label[^>]*\sfor="([^"]+)"/)?.[1] ?? ''
const controlTag = (html: string, tag: string) => html.match(new RegExp(`<${tag}(?=[\\s>])[^>]*>`))?.[0] ?? ''
const attr = (tagHtml: string, name: string) => tagHtml.match(new RegExp(`\\s${name}="([^"]*)"`))?.[1]
const labelBody = (html: string) => html.match(/<label[^>]*>([\s\S]*?)<\/label>/)?.[1] ?? ''

test('stacked caps puts a caps label tied by for/id above the control', () => {
  const html = render({ label: 'Amount' }, h(Input, { name: 'amount' }))
  const id = forOf(html)
  assert.ok(id)
  assert.ok(html.startsWith(`<div class="block"><label for="${id}" class="${CAPS} mb-1 block">Amount</label>`), html)
  assert.equal(attr(controlTag(html, 'input'), 'id'), id)
})

test('stacked caps-micro and muted label styles', () => {
  const micro = render({ label: 'A', labelStyle: 'caps-micro' }, h(Input, {}))
  assert.match(micro, /<label for="[^"]+" class="font-medium uppercase text-ink-3 text-micro tracking-\[0\.08em\] \[&amp;:lang\(ko\)\]:tracking-normal mb-1 block">/)
  const muted = render({ label: 'A', labelStyle: 'muted' }, h(Input, {}))
  assert.match(muted, /^<div class="block"><label for="[^"]+" class="block text-label text-ink-3">A<\/label><input /)
})

test('stacked plain is the calculators\' sentence-case label: no colour, no weight', () => {
  const html = render({ label: 'Sale price', labelStyle: 'plain' }, h(Input, { id: 'price' }))
  assert.ok(html.startsWith('<div class="block"><label for="price" class="mb-1 block text-label">Sale price</label><input '), html)
})

test('stacked takes placement classes on the root', () => {
  assert.ok(render({ label: 'A', className: 'basis-40' }, h(Input, {})).startsWith('<div class="block basis-40">'))
})

test('a false error and an empty hint count as absent', () => {
  const html = render({ label: 'A', error: false, hint: '' }, h(Input, {}))
  const input = controlTag(html, 'input')
  assert.equal(attr(input, 'aria-invalid'), undefined)
  assert.equal(attr(input, 'aria-describedby'), undefined)
  assert.doesNotMatch(html, /-hint"|-error"/)
})

test('a child with its own id keeps it', () => {
  const html = render({ label: 'A' }, h(Input, { id: 'mine' }))
  assert.equal(forOf(html), 'mine')
  assert.equal(attr(controlTag(html, 'input'), 'id'), 'mine')
})

test('a hint describes the control from outside the label', () => {
  const html = render({ label: 'A', hint: 'In dollars' }, h(Input, { id: 'amt' }))
  const input = controlTag(html, 'input')
  assert.equal(attr(input, 'aria-describedby'), 'amt-hint')
  assert.equal(attr(input, 'aria-invalid'), undefined)
  assert.match(html, /<span id="amt-hint" class="mt-1 block text-label leading-snug text-ink-3">In dollars<\/span>/)
  assert.doesNotMatch(labelBody(html), /In dollars/)
})

test('hint and error both describe the control, in order, and mark it invalid', () => {
  const html = render({ label: 'A', hint: 'H', error: 'E' }, h(Input, { id: 'amt' }))
  const input = controlTag(html, 'input')
  assert.equal(attr(input, 'aria-describedby'), 'amt-hint amt-error')
  assert.equal(attr(input, 'aria-invalid'), 'true')
  assert.match(html, /<span id="amt-error" class="mt-1 block text-label leading-snug text-danger">E<\/span>/)
  assert.ok(html.indexOf('id="amt-hint"') < html.indexOf('id="amt-error"'))
})

test('an existing aria-describedby on the child is kept first', () => {
  const html = render({ label: 'A', hint: 'H', error: 'E' }, h(Input, { id: 'amt', 'aria-describedby': 'outside' }))
  assert.equal(attr(controlTag(html, 'input'), 'aria-describedby'), 'outside amt-hint amt-error')
})

test('without messages the child keeps its own aria-invalid and gets no describedby', () => {
  const html = render({ label: 'A' }, h(Input, { 'aria-invalid': true }))
  const input = controlTag(html, 'input')
  assert.equal(attr(input, 'aria-describedby'), undefined)
  assert.equal(attr(input, 'aria-invalid'), 'true')
})

const CHILDREN: [string, () => React.ReactElement][] = [
  ['select', () => h(Select, { name: 's' }, h('option', { value: 'a' }, 'a'))],
  ['input', () => h(Checkbox, { name: 'c' })],
  ['textarea', () => h(Textarea, { name: 't' })],
  ['input', () => h('input', { name: 'raw' })],
]

for (const layout of ['stacked', 'inline', 'checkbox'] as const) {
  test(`${layout} layout links a Select, a Checkbox, a Textarea and a raw input`, () => {
    for (const [tag, make] of CHILDREN) {
      const html = render({ label: 'Pick', layout, hint: 'H' }, make())
      const control = controlTag(html, tag)
      const id = attr(control, 'id')
      assert.ok(id, `${layout} ${tag}: ${html}`)
      assert.equal(attr(control, 'aria-describedby'), `${id}-hint`)
      if (layout === 'stacked') assert.equal(forOf(html), id)
      else assert.ok(labelBody(html).includes(control), `${layout} ${tag} wraps its control`)
    }
  })
}

test('inline without messages is a root label, text before the control', () => {
  const html = render({ label: 'Year', layout: 'inline', className: 'ml-2' }, h(Select, { size: 'sm' }))
  assert.match(html, /^<label class="flex items-center gap-1\.5 text-label ml-2">Year<select /)
})

test('checkbox without messages is a root label, control before the text', () => {
  const html = render({ label: 'Include', layout: 'checkbox', size: 'caption' }, h(Checkbox, {}))
  assert.match(html, /^<label class="flex gap-2 min-h-6 items-center text-caption"><input [^>]*type="checkbox"[^>]*>Include<\/label>$/)
})

test('checkbox align start drops min-h-6 for a wrapping description', () => {
  const html = render({ label: 'Long text', layout: 'checkbox', align: 'start' }, h(Checkbox, {}))
  assert.match(html, /^<label class="flex gap-2 items-start text-label">/)
  assert.doesNotMatch(html, /min-h-6/)
})

test('inline and checkbox with messages root a div that takes className, messages outside the label', () => {
  const inline = render({ label: 'A', layout: 'inline', className: 'flex-1', error: 'E' }, h(Input, { id: 'x' }))
  assert.match(inline, /^<div class="flex-1"><label class="flex items-center gap-1\.5 text-label">A<input [^>]*><\/label><span id="x-error" class="mt-1 block text-label leading-snug text-danger">E<\/span><\/div>$/)
  const check = render({ label: 'A', layout: 'checkbox', hint: 'H', error: 'E' }, h(Checkbox, { id: 'c' }))
  assert.match(check, /^<div><label class="flex gap-2 min-h-6 items-center text-label">/)
  assert.match(check, /<span id="c-hint" class="mt-1 block text-label leading-snug text-ink-3 pl-6">H<\/span>/)
  assert.match(check, /<span id="c-error" class="mt-1 block text-label leading-snug text-danger pl-6">E<\/span>/)
})

test('info renders a help popover after the label, outside it', () => {
  const html = render({ label: 'Rate', info: 'Explains the rate' }, h(Input, { id: 'rate' }))
  assert.match(html, /^<div class="block"><div class="mb-1\.5 flex items-center"><label for="rate" class="font-medium uppercase text-ink-3 text-micro [^"]*">Rate<\/label><span/)
  assert.doesNotMatch(labelBody(html), /Explains the rate|<button/)
  assert.match(html, /Explains the rate/)
})

test('LabeledControl takes exactly one control', () => {
  assert.throws(() => renderToStaticMarkup(h(LabeledControl, { label: 'A' } as Props, h(Input, {}), h(Input, {}))))
})

// --- S3-3: one case per ported label family, with a real call site's props (invented values) ---

test('family plain (calculator field): placement on the root, a sentence-case label above', () => {
  // SavedSaleComparisons' amount field.
  const html = render(
    { label: 'Ordinary income', labelStyle: 'plain', className: 'min-w-0 flex-1 basis-52' },
    h(Input, { className: 'w-full tabular-nums', size: 'md', maxLength: 18, inputMode: 'decimal', value: '1200', readOnly: true })
  )
  const id = forOf(html)
  assert.ok(html.startsWith(`<div class="block min-w-0 flex-1 basis-52"><label for="${id}" class="mb-1 block text-label">Ordinary income</label><input `), html)
  assert.equal(attr(controlTag(html, 'input'), 'id'), id)
})

test('family plain with a labelling span: the span id stays for aria-labelledby', () => {
  // CrossBorderSaleTax's filing status select.
  const html = render(
    { label: h('span', { id: 'sale-tax-filing' }, 'Filing status'), labelStyle: 'plain', className: 'min-w-0 flex-1 basis-56' },
    h(Select, { className: 'w-full', 'aria-labelledby': 'sale-tax-filing', defaultValue: '' }, h('option', { value: '' }, 'Choose'))
  )
  assert.match(labelBody(html), /^<span id="sale-tax-filing">Filing status<\/span>$/)
  assert.equal(attr(controlTag(html, 'select'), 'aria-labelledby'), 'sale-tax-filing')
  assert.equal(attr(controlTag(html, 'select'), 'id'), forOf(html))
})

test('family checkbox align start (scope confirmation): control first, body text, existing describedby kept', () => {
  // CrossBorderSaleTax's scope confirmation.
  const html = render(
    { label: h('span', null, 'I confirm the scope'), layout: 'checkbox', align: 'start', size: 'body' },
    h(Checkbox, { defaultChecked: false, 'aria-describedby': 'sale-tax-scope' })
  )
  assert.match(html, /^<label class="flex gap-2 items-start text-body"><input [^>]*type="checkbox"[^>]*><span>I confirm the scope<\/span><\/label>$/)
  assert.equal(attr(controlTag(html, 'input'), 'aria-describedby'), 'sale-tax-scope')
  assert.ok(attr(controlTag(html, 'input'), 'id'))
})

test('family checkbox row with placement (saved comparison pick)', () => {
  // SavedSaleComparisons' saved-combination checkbox.
  const html = render(
    { label: h('span', { className: 'break-all' }, 'Plan A'), layout: 'checkbox', size: 'body', className: 'min-w-0' },
    h(Checkbox, { defaultChecked: true })
  )
  assert.match(html, /^<label class="flex gap-2 min-h-6 items-center text-body min-w-0"><input [^>]*type="checkbox"[^>]*><span class="break-all">Plan A<\/span><\/label>$/)
})

test('family caps (cash-raise field): the input keeps its own id and the label points at it', () => {
  const html = render({ label: 'Target' }, h(Input, { id: 'cash-raise-target', name: 'target', inputMode: 'numeric', className: 'w-44' }))
  assert.ok(html.startsWith(`<div class="block"><label for="cash-raise-target" class="${CAPS} mb-1 block">Target</label><input `), html)
  assert.equal(attr(controlTag(html, 'input'), 'id'), 'cash-raise-target')
})

test('family caps-micro with info (tax-planning setting): help popover outside the label', () => {
  const html = render(
    { label: 'Scheduling rule', labelStyle: 'caps-micro', info: h(React.Fragment, null, 'First part', ' ', 'second part') },
    h(Select, { name: 'master', defaultValue: 'STAGED' }, h('option', { value: 'STAGED' }, 'Staged'))
  )
  const id = attr(controlTag(html, 'select'), 'id')
  assert.match(html, new RegExp(`^<div class="block"><div class="mb-1\\.5 flex items-center"><label for="${id}" class="[^"]*text-micro[^"]*">Scheduling rule</label>`))
  assert.doesNotMatch(labelBody(html), /First part/)
})

test('family caps-micro (saved plan status): a micro caps label above the select', () => {
  const html = render({ label: 'Plan status', labelStyle: 'caps-micro' }, h(Select, { id: 'plan-status', name: 'status', className: 'w-full' }, h('option', { value: 'draft' }, 'Draft')))
  assert.ok(html.startsWith('<div class="block"><label for="plan-status" class="font-medium uppercase text-ink-3 text-micro tracking-[0.08em] [&amp;:lang(ko)]:tracking-normal mb-1 block">Plan status</label><select '), html)
})

test('family muted (fill form field): placement on the root, the input keeps its aria-label', () => {
  const html = render(
    { label: 'Note', labelStyle: 'muted', className: 'min-w-[12rem] flex-1' },
    h(Input, { size: 'sm', type: 'text', name: 'note', 'aria-label': 'Note', maxLength: 500, className: 'w-full' })
  )
  const id = forOf(html)
  assert.ok(html.startsWith(`<div class="block min-w-[12rem] flex-1"><label for="${id}" class="block text-label text-ink-3">Note</label><input `), html)
  assert.equal(attr(controlTag(html, 'input'), 'aria-label'), 'Note')
})

test('family muted (range select): an existing hint id stays in aria-describedby', () => {
  const html = render({ label: 'From', labelStyle: 'muted' }, h(Select, { name: 'from', size: 'md', className: 'w-full', 'aria-describedby': 'range-hint' }, h('option', { value: '2020-01-01' }, 'Jan 1')))
  const select = controlTag(html, 'select')
  assert.equal(attr(select, 'aria-describedby'), 'range-hint')
  assert.equal(attr(select, 'id'), forOf(html))
})

test('family checkbox caption (cash-raise ISA, realized audit): a 24px row, control first', () => {
  const html = render({ label: 'Include ISA', layout: 'checkbox', size: 'caption' }, h(Checkbox, { id: 'cash-raise-isa', name: 'isa', value: '1', defaultChecked: true }))
  assert.match(html, /^<label class="flex gap-2 min-h-6 items-center text-caption"><input [^>]*id="cash-raise-isa"[^>]*>Include ISA<\/label>$/)
})

test('family checkbox start caption (rebalance limits): a two-line description after the control', () => {
  const text = h('span', null, h('span', { className: 'font-medium text-ink' }, 'US tax person'), h('span', { className: 'block text-label text-ink-3' }, 'Help'))
  const html = render({ label: text, layout: 'checkbox', align: 'start', size: 'caption' }, h(Checkbox, { name: 'investor_usTaxPerson', defaultChecked: false }))
  assert.match(html, /^<label class="flex gap-2 items-start text-caption"><input [^>]*><span><span class="font-medium text-ink">US tax person<\/span>/)
})

test('family inline caption (realized export year): label text, then the select', () => {
  const html = render({ label: 'Year', layout: 'inline', size: 'caption' }, h(Select, { name: 'exportYear', size: 'sm', className: 'min-h-8', defaultValue: '2020' }, h('option', { value: '2020' }, '2020')))
  assert.match(html, /^<label class="flex items-center gap-1\.5 text-caption">Year<select [^>]*name="exportYear"/)
  assert.ok(attr(controlTag(html, 'select'), 'id'))
})

test('family caps with placement (table search): the search input fills the column', () => {
  const html = render({ label: 'Search', className: 'min-w-0 flex-1 sm:max-w-sm' }, h(Input, { type: 'search', className: 'min-h-11 w-full', value: '', readOnly: true }))
  const id = forOf(html)
  assert.ok(html.startsWith(`<div class="block min-w-0 flex-1 sm:max-w-sm"><label for="${id}" class="${CAPS} mb-1 block">Search</label><input `), html)
  assert.equal(attr(controlTag(html, 'input'), 'id'), id)
})

test('family caps (owner review note): a textarea with its own id', () => {
  const html = render({ label: 'Note' }, h(Textarea, { size: 'md', id: 'hold-1', name: 'note', rows: 2, required: true }))
  assert.equal(forOf(html), 'hold-1')
  assert.equal(attr(controlTag(html, 'textarea'), 'id'), 'hold-1')
})
