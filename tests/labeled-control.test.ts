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
