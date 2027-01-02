import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import RouteError from '../app/error'
import { CompactNotice } from '../components/CompactNotice'
import { PrivateAccessNotice } from '../components/PrivateAccessNotice'
import { SpendingTransactionTitle } from '../components/SpendingTransactionTitle'

// tsx compiles JSX with the classic runtime, which reads a global React.
;(globalThis as { React?: typeof React }).React = React

const html = <Props extends object>(component: React.FunctionComponent<Props>, props: Props) =>
  renderToStaticMarkup(React.createElement(component, props))

test('a notice takes one line until opened, and can be closed', () => {
  const out = html(CompactNotice, { id: 'sample', title: 'Title line', description: 'Long explanation', closeLabel: 'Close this notice' })
  assert.match(out, /<details(?![^>]*\sopen=)[^>]*><summary[^>]*>.*Title line.*<\/summary>/)
  assert.match(out, /Long explanation<\/p><\/details>/)
  assert.match(out, /<button[^>]*aria-label="Close this notice"/)
})

test('a notice the viewer closed is not drawn', () => {
  assert.equal(html(CompactNotice, { id: 'sample', title: 'T', description: 'D', closeLabel: 'C', dismissed: true }), '')
  assert.equal(html(PrivateAccessNotice, { mode: 'private', notice: 'owner-devices', language: 'en', dismissed: true }), '')
})

test('on a phone a transaction carries its date and category under the description', () => {
  const out = html(SpendingTransactionTitle, { title: 'Sample Store', date: '2026-12-24', category: 'Groceries', language: 'en', href: '/x' })
  assert.match(out, /<a[^>]*>Sample Store<\/a><span class="[^"]*md:hidden[^"]*">Dec 24 · Groceries<\/span>/)
  const ko = html(SpendingTransactionTitle, { title: 'Sample Store', date: '2026-12-24', category: '미분류', language: 'ko' })
  assert.match(ko, /Sample Store<span class="[^"]*md:hidden[^"]*">12월 24일 · 미분류<\/span>/)
})

test('the error page shows what failed in the browser, and nothing extra for a server error', () => {
  const reset = () => {}
  const client = html(RouteError, { error: new TypeError('Connection closed.'), reset })
  assert.match(client, /TypeError: Connection closed\./)
  const server = html(RouteError, { error: Object.assign(new Error('An error occurred in the Server Components render.'), { digest: '123' }), reset })
  assert.match(server, />123</)
  assert.doesNotMatch(server, /Server Components render/)
})

// A browser translator replaces React's text nodes, and the next navigation then throws
// "removeChild ... not a child of this node". The app ships its own Korean instead.
test('the document tells browser translators to leave it alone', () => {
  const layout = readFileSync('app/layout.tsx', 'utf8')
  assert.match(layout, /<html[^>]*?\stranslate="no"/s)
  assert.match(layout, /google: 'notranslate'/)
})
