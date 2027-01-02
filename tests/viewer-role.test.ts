import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { ConfirmSubmitButton } from '../components/ConfirmSubmitButton'
import { SubmitButton } from '../components/SubmitButton'
import { ViewerAccess, ViewerNotice } from '../components/ViewerAccess'
import { mayChange, TRUSTED_CHANGES, viewerFrom, type Viewer } from '../lib/viewer-role'

// tsx compiles JSX with the classic runtime, which reads a global React.
;(globalThis as { React?: typeof React }).React = React

const render = (viewer: Viewer, child: React.ReactNode) =>
  renderToStaticMarkup(React.createElement(ViewerAccess, { viewer, children: child }))

test('only the exact roles the gateway sends count, and no header is the operator on the host', () => {
  const viewer = (value?: string) => viewerFrom(new Headers(value === undefined ? {} : { 'X-Studio-Role': value }))
  assert.equal(viewer(), 'owner')
  assert.equal(viewer('owner'), 'owner')
  assert.equal(viewer('trusted'), 'trusted')
  for (const other of ['family', 'unknown', '', 'Owner', 'owner, trusted']) assert.equal(viewer(other), 'reader', other)
})

test('a trusted viewer may make the named changes and no others', () => {
  assert.deepEqual([...TRUSTED_CHANGES], ['spending-budget', 'spending-review', 'spending-category'])
  for (const change of TRUSTED_CHANGES) {
    assert.equal(mayChange('owner', change), true)
    assert.equal(mayChange('trusted', change), true)
    assert.equal(mayChange('reader', change), false)
  }
  assert.equal(mayChange('owner'), true)
  assert.equal(mayChange('trusted'), false)
  assert.equal(mayChange('reader'), false)
})

test('a save button is off for a viewer who may not make its change', () => {
  const save = React.createElement(SubmitButton, null, 'Save')
  const approve = React.createElement(ConfirmSubmitButton, { question: 'Approve?', children: 'Approve' })
  const budget = React.createElement(SubmitButton, { change: 'spending-budget', children: 'Save' })
  const off = (viewer: Viewer, button: React.ReactNode) => / disabled=""/.test(render(viewer, button))
  for (const button of [save, approve]) {
    assert.deepEqual([off('owner', button), off('trusted', button), off('reader', button)], [false, true, true])
  }
  assert.deepEqual([off('owner', budget), off('trusted', budget), off('reader', budget)], [false, false, true])
})

test('the notice says what the viewer may change, and the owner sees none', () => {
  const notice = React.createElement(ViewerNotice)
  assert.match(render('trusted', notice), /Some changes only/)
  assert.match(render('reader', notice), /Read only/)
  assert.equal(render('owner', notice), '')
})

const sources = ['app', 'components', 'lib'].flatMap((dir) =>
  (fs.readdirSync(dir, { recursive: true }) as string[]).filter((f) => /\.tsx?$/.test(f)).map((f) => path.join(dir, f)))

test('every server action asks who is looking first, and only the named ones are open to a trusted viewer', () => {
  const open: string[] = []
  let actions = 0
  for (const file of sources) {
    const source = fs.readFileSync(file, 'utf8')
    if (!/^\s*['"]use server['"]/m.test(source)) continue
    // An action written any other way would escape the check below.
    assert.match(source, /^['"]use server['"]/, `${file}: keep actions in a file of their own`)
    assert.equal(source.match(/^export (?!type )/gm)?.length, source.match(/^export async function /gm)?.length, file)
    for (const [, name, first] of source.matchAll(/^export async function (\w+)\([^)]*\) \{\n(.*)$/gm)) {
      actions++
      const check = /^ {2}await assertMayChange\((.*)\)$/.exec(first)
      assert.ok(check, `${file}: ${name} must start with assertMayChange`)
      if (check[1]) open.push(`${name} ${check[1]}`)
    }
    assert.equal(source.match(/^ {2}await assertMayChange\(/gm)?.length, source.match(/^export async function /gm)?.length, file)
  }
  assert.ok(actions >= 26, `found ${actions} actions`)
  assert.deepEqual(open.sort(), [
    "saveAllocationAction 'spending-category'", "saveSpendingBudgetAction 'spending-budget'", "undoAllocationAction 'spending-category'",
  ])
})

test('no route handler accepts a change except the two that check it themselves', () => {
  const writers = sources.filter((file) => path.basename(file) === 'route.ts' &&
    /export (async function|const) (POST|PUT|PATCH|DELETE)\b/.test(fs.readFileSync(file, 'utf8')))
  // /mcp asks for its own token, and the gateway keeps it for the owner.
  assert.deepEqual(writers.sort(), ['app/api/spending-review/route.ts', 'app/mcp/route.ts'])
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

test('every form that changes something submits only through a button that knows the viewer', () => {
  const forms = writeForms()
  assert.ok(forms.length >= 25, `found ${forms.length} write forms`)
  for (const { file, form } of forms) {
    assert.match(form, /<(Confirm)?SubmitButton\b/, file)
    assert.doesNotMatch(form, /type="submit"/, file)
  }
})
