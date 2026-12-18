import assert from 'node:assert/strict'
import test from 'node:test'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { Checkbox, Input, LabeledControl, Select, Textarea } from '../components/form'
import { Field as KitField } from '../components/studio-ui/ui'
// Match the existing standalone JSX render harness for shared UI components.
;(globalThis as { React?: typeof React }).React = React

const h = React.createElement
type Props = Parameters<typeof LabeledControl>[0]
const render = (props: Omit<Props, 'children'>, child: React.ReactElement) =>
  renderToStaticMarkup(h(LabeledControl, props as Props, child))

const forOf = (html: string) => html.match(/<label[^>]*\sfor="([^"]+)"/)?.[1] ?? ''
const controlTag = (html: string, tag: string) => html.match(new RegExp(`<${tag}(?=[\\s>])[^>]*>`))?.[0] ?? ''
const attr = (tagHtml: string, name: string) => tagHtml.match(new RegExp(`\\s${name}="([^"]*)"`))?.[1]
const labelBody = (html: string) => html.match(/<label[^>]*>([\s\S]*?)<\/label>/)?.[1] ?? ''
/** Every id the markup names, in order of first appearance, replaced by its position. */
const normalizeIds = (html: string) => {
  const seen = new Map<string, string>()
  const name = (id: string) => {
    if (!seen.has(id)) seen.set(id, `id${seen.size}`)
    return seen.get(id) as string
  }
  return html.replace(/\s(id|for|aria-describedby)="([^"]*)"/g, (_, key: string, value: string) => ` ${key}="${value.split(' ').map(name).join(' ')}"`)
}

// --- Stacked: the kit's field (owner ruling QB) ---

test('stacked is the kit field: label tied by for/id, then the control', () => {
  const html = render({ label: 'Amount' }, h(Input, { name: 'amount' }))
  const id = forOf(html)
  assert.ok(id)
  assert.ok(html.startsWith(`<div class="jhp-field"><label class="jhp-field__label" for="${id}">Amount</label><input `), html)
  assert.equal(attr(controlTag(html, 'input'), 'id'), id)
})

// The kit's own Field, rendered with the same child and messages, against
// LabeledControl. Ids differ only in how they are made (the kit's useId, ours
// from the control's id), so they are normalised by order of appearance.
type KitProps = Parameters<typeof KitField>[0]
const KIT_PARITY: [string, { hint?: string; error?: string }][] = [
  ['no hint and no error', {}],
  ['hint only', { hint: 'H' }],
  ['error only', { error: 'E' }],
  ['hint plus error', { hint: 'H', error: 'E' }],
]
for (const [name, messages] of KIT_PARITY) {
  for (const [childName, child] of [
    ['an id\'d input', () => h('input', { id: 'amt', name: 'n' })],
    ['an input without an id', () => h('input', { name: 'n', type: 'text' })],
    ['a select', () => h('select', { name: 's' }, h('option', { value: 'a' }, 'a'))],
  ] as const) {
    test(`stacked renders the kit Field markup: ${name}, ${childName}`, () => {
      const kit = renderToStaticMarkup(h(KitField, { label: 'A', ...messages } as KitProps, child()))
      const ours = render({ label: 'A', ...messages }, child())
      assert.equal(normalizeIds(ours), normalizeIds(kit))
    })
  }
}

test('stacked keeps the kit order: label, hint, control, error', () => {
  const ours = render({ label: 'A', hint: 'H', error: 'E' }, h('input', { id: 'amt', name: 'n' }))
  assert.ok(ours.indexOf('jhp-field__hint') < ours.indexOf('<input'))
  assert.ok(ours.indexOf('<input') < ours.indexOf('jhp-field__error'))
})

test('stacked with placement matches the kit Field given the same className', () => {
  const kit = renderToStaticMarkup(h(KitField, { label: 'A', hint: 'H', className: 'basis-40' } as KitProps, h('input', { id: 'x' })))
  assert.equal(normalizeIds(render({ label: 'A', hint: 'H', className: 'basis-40' }, h('input', { id: 'x' }))), normalizeIds(kit))
})

test('every labelStyle renders the kit label: the prop is accepted and ignored', () => {
  const base = render({ label: 'A' }, h(Input, { id: 'x' }))
  for (const labelStyle of ['caps', 'caps-micro', 'muted', 'plain'] as const) {
    assert.equal(render({ label: 'A', labelStyle }, h(Input, { id: 'x' })), base, labelStyle)
  }
})

test('stacked takes placement classes on the root', () => {
  assert.ok(render({ label: 'A', className: 'basis-40' }, h(Input, {})).startsWith('<div class="jhp-field basis-40">'))
})

test('a false error and an empty hint count as absent', () => {
  const html = render({ label: 'A', error: false, hint: '' }, h(Input, {}))
  const input = controlTag(html, 'input')
  assert.equal(attr(input, 'aria-invalid'), undefined)
  assert.equal(attr(input, 'aria-describedby'), undefined)
  assert.doesNotMatch(html, /-hint"|-error"|jhp-field__hint|jhp-field__error/)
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
  assert.match(html, /<span class="jhp-field__hint" id="amt-hint">In dollars<\/span>/)
  assert.doesNotMatch(labelBody(html), /In dollars/)
})

test('hint and error both describe the control, in order, and mark it invalid', () => {
  const html = render({ label: 'A', hint: 'H', error: 'E' }, h(Input, { id: 'amt' }))
  const input = controlTag(html, 'input')
  assert.equal(attr(input, 'aria-describedby'), 'amt-hint amt-error')
  assert.equal(attr(input, 'aria-invalid'), 'true')
  assert.match(html, /<span class="jhp-field__error" id="amt-error">E<\/span>/)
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

// --- Inline and checkbox: the kit label text and the kit check ---

test('inline without messages is a root label: the kit label text, then the control', () => {
  const html = render({ label: 'Year', layout: 'inline', className: 'ml-2' }, h(Select, { size: 'sm' }))
  assert.match(html, /^<label class="flex items-center gap-2 ml-2"><span class="jhp-field__label">Year<\/span><select /)
})

test('checkbox without messages is the kit check: a root label, control before the text', () => {
  const html = render({ label: 'Include', layout: 'checkbox', size: 'caption' }, h(Checkbox, {}))
  assert.match(html, /^<label class="jhp-check"><input [^>]*type="checkbox"[^>]*>Include<\/label>$/)
})

test('size is accepted and ignored: the row text is the kit label', () => {
  for (const layout of ['inline', 'checkbox'] as const) {
    const base = render({ label: 'A', layout }, h(Checkbox, { id: 'c' }))
    for (const size of ['label', 'caption', 'body'] as const) assert.equal(render({ label: 'A', layout, size }, h(Checkbox, { id: 'c' })), base, `${layout} ${size}`)
  }
})

test('checkbox align start keeps the box on the first line with self-start on the control, not on the kit row', () => {
  const html = render({ label: 'Long text', layout: 'checkbox', align: 'start' }, h(Checkbox, { className: 'mt-px' }))
  assert.match(html, /^<label class="jhp-check">/)
  assert.match(attr(controlTag(html, 'input'), 'class') ?? '', /(?:^| )mt-px self-start$/)
  // Centre alignment leaves the control alone.
  assert.doesNotMatch(render({ label: 'Short', layout: 'checkbox' }, h(Checkbox, {})), /self-start/)
  // A stacked or inline control never gets it.
  assert.doesNotMatch(render({ label: 'A', layout: 'inline', align: 'start' }, h(Input, {})), /self-start/)
})

test('inline and checkbox mark the control invalid on error and keep its own aria-invalid otherwise', () => {
  for (const layout of ['inline', 'checkbox'] as const) {
    const make = () => (layout === 'inline' ? h(Input, { id: 'x' }) : h(Checkbox, { id: 'x' }))
    const invalid = controlTag(render({ label: 'A', layout, error: 'E' }, make()), 'input')
    assert.equal(attr(invalid, 'aria-invalid'), 'true', layout)
    assert.equal(attr(invalid, 'aria-describedby'), 'x-error', layout)
    const hinted = controlTag(render({ label: 'A', layout, hint: 'H' }, make()), 'input')
    assert.equal(attr(hinted, 'aria-invalid'), undefined, layout)
    const plain = controlTag(render({ label: 'A', layout }, layout === 'inline' ? h(Input, { 'aria-invalid': true }) : h(Checkbox, { 'aria-invalid': true })), 'input')
    assert.equal(attr(plain, 'aria-invalid'), 'true', layout)
    for (const falsy of [false, ''] as const) assert.equal(attr(controlTag(render({ label: 'A', layout, error: falsy }, make()), 'input'), 'aria-invalid'), undefined, `${layout} ${String(falsy)}`)
  }
})

test('inline and checkbox with messages root a div that takes className, messages outside the label', () => {
  const inline = render({ label: 'A', layout: 'inline', className: 'flex-1', error: 'E' }, h(Input, { id: 'x' }))
  assert.match(inline, /^<div class="flex-1"><label class="flex items-center gap-2"><span class="jhp-field__label">A<\/span><input [^>]*><\/label><span class="jhp-field__error" id="x-error">E<\/span><\/div>$/)
  const check = render({ label: 'A', layout: 'checkbox', hint: 'H', error: 'E' }, h(Checkbox, { id: 'c' }))
  assert.match(check, /^<div><label class="jhp-check">/)
  // Indented under the label text: the kit's 18px box and its 8px gap.
  assert.match(check, /<span class="jhp-field__hint pl-\[26px\]" id="c-hint">H<\/span>/)
  assert.match(check, /<span class="jhp-field__error pl-\[26px\]" id="c-error">E<\/span>/)
})

test('info renders a help popover after the kit label, outside it', () => {
  const html = render({ label: 'Rate', info: 'Explains the rate' }, h(Input, { id: 'rate' }))
  assert.match(html, /^<div class="jhp-field"><div class="flex items-center"><label class="jhp-field__label" for="rate">Rate<\/label><span/)
  assert.doesNotMatch(labelBody(html), /Explains the rate|<button/)
  assert.match(html, /Explains the rate/)
})

test('LabeledControl takes exactly one control', () => {
  assert.throws(() => renderToStaticMarkup(h(LabeledControl, { label: 'A' } as Props, h(Input, {}), h(Input, {}))))
})

// --- One case per label family, with a real call site's props (invented values) ---

test('family plain (calculator field): placement on the root, the kit label above', () => {
  // SavedSaleComparisons' amount field.
  const html = render(
    { label: 'Ordinary income', labelStyle: 'plain', className: 'min-w-0 flex-1 basis-52' },
    h(Input, { className: 'w-full tabular-nums', size: 'md', maxLength: 18, inputMode: 'decimal', value: '1200', readOnly: true })
  )
  const id = forOf(html)
  assert.ok(html.startsWith(`<div class="jhp-field min-w-0 flex-1 basis-52"><label class="jhp-field__label" for="${id}">Ordinary income</label><input `), html)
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
  assert.match(html, /^<label class="jhp-check"><input [^>]*type="checkbox"[^>]*><span>I confirm the scope<\/span><\/label>$/)
  assert.match(attr(controlTag(html, 'input'), 'class') ?? '', / self-start$/)
  assert.equal(attr(controlTag(html, 'input'), 'aria-describedby'), 'sale-tax-scope')
  assert.ok(attr(controlTag(html, 'input'), 'id'))
})

test('family checkbox row with placement (saved comparison pick)', () => {
  // SavedSaleComparisons' saved-combination checkbox.
  const html = render(
    { label: h('span', { className: 'break-all' }, 'Plan A'), layout: 'checkbox', size: 'body', className: 'min-w-0' },
    h(Checkbox, { defaultChecked: true })
  )
  assert.match(html, /^<label class="jhp-check min-w-0"><input [^>]*type="checkbox"[^>]*><span class="break-all">Plan A<\/span><\/label>$/)
})

test('family caps (cash-raise field): the input keeps its own id and the label points at it', () => {
  const html = render({ label: 'Target' }, h(Input, { id: 'cash-raise-target', name: 'target', inputMode: 'numeric', className: 'w-44' }))
  assert.ok(html.startsWith('<div class="jhp-field"><label class="jhp-field__label" for="cash-raise-target">Target</label><input '), html)
  assert.equal(attr(controlTag(html, 'input'), 'id'), 'cash-raise-target')
})

test('family caps-micro with info (tax-planning setting): help popover outside the label', () => {
  const html = render(
    { label: 'Scheduling rule', labelStyle: 'caps-micro', info: h(React.Fragment, null, 'First part', ' ', 'second part') },
    h(Select, { name: 'master', defaultValue: 'STAGED' }, h('option', { value: 'STAGED' }, 'Staged'))
  )
  const id = attr(controlTag(html, 'select'), 'id')
  assert.match(html, new RegExp(`^<div class="jhp-field"><div class="flex items-center"><label class="jhp-field__label" for="${id}">Scheduling rule</label>`))
  assert.doesNotMatch(labelBody(html), /First part/)
})

test('family muted (fill form field): placement on the root, the input keeps its aria-label', () => {
  const html = render(
    { label: 'Note', labelStyle: 'muted', className: 'min-w-[12rem] flex-1' },
    h(Input, { size: 'sm', type: 'text', name: 'note', 'aria-label': 'Note', maxLength: 500, className: 'w-full' })
  )
  const id = forOf(html)
  assert.ok(html.startsWith(`<div class="jhp-field min-w-[12rem] flex-1"><label class="jhp-field__label" for="${id}">Note</label><input `), html)
  assert.equal(attr(controlTag(html, 'input'), 'aria-label'), 'Note')
})

test('family muted (range select): an existing hint id stays in aria-describedby', () => {
  const html = render({ label: 'From', labelStyle: 'muted' }, h(Select, { name: 'from', size: 'md', className: 'w-full', 'aria-describedby': 'range-hint' }, h('option', { value: '2020-01-01' }, 'Jan 1')))
  const select = controlTag(html, 'select')
  assert.equal(attr(select, 'aria-describedby'), 'range-hint')
  assert.equal(attr(select, 'id'), forOf(html))
})

test('family checkbox caption (cash-raise ISA, realized audit): the kit check, control first', () => {
  const html = render({ label: 'Include ISA', layout: 'checkbox', size: 'caption' }, h(Checkbox, { id: 'cash-raise-isa', name: 'isa', value: '1', defaultChecked: true }))
  assert.match(html, /^<label class="jhp-check"><input [^>]*id="cash-raise-isa"[^>]*>Include ISA<\/label>$/)
})

test('family checkbox start caption (rebalance limits): a two-line description after the control', () => {
  const text = h('span', null, h('span', { className: 'font-medium text-ink' }, 'US tax person'), h('span', { className: 'block text-label text-ink-3' }, 'Help'))
  const html = render({ label: text, layout: 'checkbox', align: 'start', size: 'caption' }, h(Checkbox, { name: 'investor_usTaxPerson', defaultChecked: false }))
  assert.match(html, /^<label class="jhp-check"><input [^>]*class="[^"]* self-start"[^>]*><span><span class="font-medium text-ink">US tax person<\/span>/)
})

test('family inline caption (realized export year): the kit label text, then a content-width select', () => {
  const html = render({ label: 'Year', layout: 'inline', size: 'caption' }, h(Select, { name: 'exportYear', size: 'sm', className: 'w-auto', defaultValue: '2020' }, h('option', { value: '2020' }, '2020')))
  assert.match(html, /^<label class="flex items-center gap-2"><span class="jhp-field__label">Year<\/span><select [^>]*name="exportYear"/)
  const select = controlTag(html, 'select')
  assert.ok(attr(select, 'id'))
  assert.equal(attr(select, 'class'), 'jhp-input jhp-input--sm w-auto')
})

test('family caps with placement (table search): the search input fills the column at the kit height', () => {
  const html = render({ label: 'Search', className: 'min-w-0 flex-1 sm:max-w-sm' }, h(Input, { type: 'search', className: 'w-full', value: '', readOnly: true }))
  const id = forOf(html)
  assert.ok(html.startsWith(`<div class="jhp-field min-w-0 flex-1 sm:max-w-sm"><label class="jhp-field__label" for="${id}">Search</label><input `), html)
  const input = controlTag(html, 'input')
  assert.equal(attr(input, 'id'), id)
  // The default size is the kit's 44px control, so no min-height utility restates it.
  assert.equal(attr(input, 'class'), 'jhp-input placeholder:text-ink-3 w-full')
})

test('family caps (owner review note): a textarea with its own id', () => {
  const html = render({ label: 'Note' }, h(Textarea, { size: 'md', id: 'hold-1', name: 'note', rows: 2, required: true }))
  assert.equal(forOf(html), 'hold-1')
  assert.equal(attr(controlTag(html, 'textarea'), 'id'), 'hold-1')
})
