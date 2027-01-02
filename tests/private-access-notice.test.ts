import assert from 'node:assert/strict'
import test from 'node:test'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { PrivateAccessNotice } from '../components/PrivateAccessNotice'

// tsx compiles JSX with the classic runtime, which reads a global React.
;(globalThis as { React?: typeof React }).React = React

function render(mode: string, notice?: string, language: 'en' | 'ko' = 'en') {
  return renderToStaticMarkup(React.createElement(PrivateAccessNotice, { mode, notice, language }))
}

test('does not claim deployment protection without a private operator opt-in', () => {
  assert.equal(render('sample', 'owner-devices'), '')
  assert.equal(render('private'), '')
  assert.equal(render('private', 'unrecognized'), '')
  assert.equal(render('unrecognized', 'owner-devices'), '')
})

test('explains the intended restriction and ordinary browser access in both languages', () => {
  const english = render('private', 'owner-devices')
  assert.match(english, /Private to approved accounts/)
  assert.match(english, /taxes and evidence/)
  assert.match(english, /every other change is the owner/)
  const korean = render('private', 'owner-devices', 'ko')
  assert.match(korean, /승인된 계정만 접근 가능/)
  assert.match(korean, /세금·증빙/)
  assert.match(korean, /그 외 변경은 소유자만/)
})

test('renders as the neutral soft Callout aside, on the type scale and the box radius', () => {
  const english = render('private', 'owner-devices')
  const match = english.match(/^<aside aria-label="Private to approved accounts[^"]*" class="([^"]*)">/)
  assert.ok(match, english)
  assert.equal(match[1], 'mb-3 rounded-md border px-3 py-2 text-body border-line bg-card text-ink-2')
  assert.match(english, /<summary[^>]*><span class="[^"]*font-medium">Private to approved accounts/)
  assert.match(english, /<p class="mt-1 leading-relaxed">/)
})
