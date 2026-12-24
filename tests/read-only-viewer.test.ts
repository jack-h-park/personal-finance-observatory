import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { ConfirmSubmitButton } from '../components/ConfirmSubmitButton'
import { ReadOnlyNotice, ReadOnlyViewer } from '../components/ReadOnlyViewer'
import { SubmitButton } from '../components/SubmitButton'
import { isReadOnlyViewer } from '../lib/viewer-role'

// tsx compiles JSX with the classic runtime, which reads a global React.
;(globalThis as { React?: typeof React }).React = React

const render = (readOnly: boolean, child: React.ReactNode) =>
  renderToStaticMarkup(React.createElement(ReadOnlyViewer, { readOnly, children: child }))

test('only a gateway role other than owner makes the page read-only', () => {
  const role = (value?: string) => isReadOnlyViewer(new Headers(value === undefined ? {} : { 'X-Studio-Role': value }))
  assert.equal(role(), false)
  assert.equal(role('owner'), false)
  assert.equal(role('trusted'), true)
  assert.equal(role('family'), true)
  assert.equal(role(''), true)
})

test('both save buttons are disabled for a read-only viewer and work for the owner', () => {
  const save = React.createElement(SubmitButton, null, 'Save')
  const approve = React.createElement(ConfirmSubmitButton, { question: 'Approve?', children: 'Approve' })
  for (const button of [save, approve]) {
    assert.match(render(true, button), /<button[^>]* disabled=""/)
    assert.doesNotMatch(render(false, button), / disabled=""/)
  }
})

test('the notice appears only for a read-only viewer', () => {
  assert.match(render(true, React.createElement(ReadOnlyNotice)), /Read only/)
  assert.equal(render(false, React.createElement(ReadOnlyNotice)), '')
})

/** Every `<form …>…</form>` in the pages that posts to a server action or a route handler. */
function writeForms(): { file: string; form: string }[] {
  const files = ['app', 'components'].flatMap((dir) =>
    (fs.readdirSync(dir, { recursive: true }) as string[]).filter((f) => f.endsWith('.tsx')).map((f) => path.join(dir, f)))
  return files.flatMap((file) => {
    const source = fs.readFileSync(file, 'utf8')
    const forms = [
      ...(source.match(/<form\b[\s\S]*?<\/form>/g) ?? []),
      ...(source.match(/<Panel as="form"[\s\S]*?<\/Panel>/g) ?? []),
    ]
    return forms
      .filter((form) => /method="post"/.test(form) || (/ action=\{/.test(form.split('\n')[0]) && !/method="get"/.test(form)))
      .map((form) => ({ file, form }))
  })
}

test('every form that changes something submits only through a button that respects read-only', () => {
  const forms = writeForms()
  assert.ok(forms.length >= 25, `found ${forms.length} write forms`)
  for (const { file, form } of forms) {
    assert.match(form, /<(Confirm)?SubmitButton\b/, file)
    assert.doesNotMatch(form, /type="submit"/, file)
  }
})
