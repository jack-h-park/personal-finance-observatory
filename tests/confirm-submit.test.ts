import assert from 'node:assert/strict'
import test from 'node:test'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import fs from 'node:fs'
import { ConfirmSubmitButton, guardForm, isArmedConfirm, isImplicitClick } from '../components/ConfirmSubmitButton'
import { getPageCopy, getUiCopy } from '../lib/ui-copy'

// tsx compiles the component's JSX with the classic runtime, which reads a
// global React; Next supplies it in the app, so the test does here.
;(globalThis as { React?: typeof React }).React = React

// The armed group (question, confirm, cancel), Escape and Cancel with focus
// return, the 400 ms guard and the pending latch are the kit's ConfirmButton,
// tested in governance tests/ux/react/ui.test.tsx with a DOM. This repository
// has no DOM test environment, so these tests cover the wrapper: its resting
// markup, its form guards and its call sites.

const render = (props: Partial<React.ComponentProps<typeof ConfirmSubmitButton>> = {}) =>
  renderToStaticMarkup(React.createElement(ConfirmSubmitButton, { question: 'Approve this?', children: 'Approve', ...props }))

test('at rest ConfirmSubmitButton is the kit button, type="button", so Enter in a field cannot reach it', () => {
  const html = render()
  assert.equal(html, '<span class="inline-flex max-w-full"><button type="button" class="jhp-btn jhp-btn--sm">Approve</button></span>')
  assert.doesNotMatch(html, /type="submit"/)
  // The question appears only once armed.
  assert.doesNotMatch(html, /Approve this\?/)
})

test('ConfirmSubmitButton is compact by default and takes md from its prop', () => {
  assert.match(render({ size: 'sm' }), /class="jhp-btn jhp-btn--sm"/)
  assert.match(render({ size: 'md' }), /class="jhp-btn"/)
})

test('ConfirmSubmitButton needs a question and no longer takes a variant', () => {
  // @ts-expect-error -- question is required: the kit's armed group is named by it.
  void React.createElement(ConfirmSubmitButton, { children: 'Go' })
  // @ts-expect-error -- the kit decides the look; tone picks the confirm button.
  void React.createElement(ConfirmSubmitButton, { question: 'q', variant: 'solid', children: 'Go' })
  void React.createElement(ConfirmSubmitButton, { question: 'q', tone: 'danger', size: 'md', children: 'Go' })
})

/** A form stand-in: a real EventTarget, with a later listener standing for the kit's latch and React's action. */
function guardedForm(allows: (submitter: unknown) => boolean) {
  const form = new EventTarget()
  const remove = guardForm(form, allows)
  const reached: unknown[] = []
  form.addEventListener('submit', (event) => reached.push((event as SubmitEvent).submitter))
  const submit = (submitter: unknown) => {
    const event = new Event('submit', { cancelable: true })
    Object.defineProperty(event, 'submitter', { value: submitter })
    form.dispatchEvent(event)
    return event.defaultPrevented
  }
  return { submit, reached, remove }
}

test('the form guard cancels a submitter-less submission before the kit or the action sees it', () => {
  const confirm = { type: 'submit' }
  const { submit, reached } = guardedForm((s) => s === confirm)
  assert.equal(submit(null), true)
  assert.deepEqual(reached, [])
})

test('the form guard cancels a submission from any other button', () => {
  const confirm = { type: 'submit' }
  const { submit, reached } = guardedForm((s) => s === confirm)
  assert.equal(submit({ type: 'submit' }), true)
  assert.deepEqual(reached, [])
})

test('the form guard lets the armed confirm through exactly once per submission', () => {
  const confirm = { type: 'submit' }
  const { submit, reached, remove } = guardedForm((s) => s === confirm)
  assert.equal(submit(confirm), false)
  assert.deepEqual(reached, [confirm])
  remove()
  // Removed on unmount: nothing is cancelled any more.
  assert.equal(submit(null), false)
})

test('isArmedConfirm accepts only a submit-type button inside the wrapper', () => {
  const inside = { type: 'submit' }
  const restingOrCancel = { type: 'button' }
  const outside = { type: 'submit' }
  const wrapper = { contains: (node: Node | null) => node === (inside as unknown) || node === (restingOrCancel as unknown) }
  assert.equal(isArmedConfirm(wrapper, inside), true)
  assert.equal(isArmedConfirm(wrapper, restingOrCancel), false)
  assert.equal(isArmedConfirm(wrapper, outside), false)
  assert.equal(isArmedConfirm(wrapper, null), false)
  assert.equal(isArmedConfirm(null, inside), false)
})

test('isImplicitClick tells Enter in a field from a press on the confirm button', () => {
  const button = {}
  const field = {}
  // Enter in a text field: a synthetic click at the default button, focus still in the field.
  assert.equal(isImplicitClick(0, button, field), true)
  // Enter or Space on the focused confirm button.
  assert.equal(isImplicitClick(0, button, button), false)
  // A pointer click, wherever focus is (Safari does not focus a clicked button).
  assert.equal(isImplicitClick(1, button, field), false)
})

test('the proposal page confirms exactly the five policy actions, each with its question, and leaves saves one-click', () => {
  const source = fs.readFileSync('app/rebalance/proposals/[id]/page.tsx', 'utf8')
  const buttons = [...source.matchAll(/<(ConfirmSubmitButton|SubmitButton)\b([^>]*)>\{(copy\.[\w.]+)\}/g)].map((m) => ({ kind: m[1], attrs: m[2], label: m[3] }))
  const byLabel = Object.fromEntries(buttons.map((b) => [b.label, b]))
  assert.equal(buttons.length, Object.keys(byLabel).length, 'each label appears once')
  const confirmed = buttons.filter((b) => b.kind === 'ConfirmSubmitButton')
  const expected: Record<string, [string, 'danger' | 'info']> = {
    'copy.targets.approve': ['copy.targets.approveQuestion', 'info'],
    'copy.plan.approve': ['copy.plan.approveQuestion', 'info'],
    'copy.plan.closeNoTrades': ['copy.plan.closeNoTradesQuestion', 'danger'],
    'copy.statusCard.close': ['copy.statusCard.closeQuestion', 'danger'],
    'copy.statusCard.reject': ['copy.statusCard.rejectQuestion', 'danger'],
  }
  assert.deepEqual(confirmed.map((b) => b.label).sort(), Object.keys(expected).sort())
  for (const { label, attrs } of confirmed) {
    const [question, tone] = expected[label]
    assert.match(attrs, new RegExp(`question=\\{${question.replace(/\./g, '\\.')}\\}`), label)
    assert.equal(/tone="danger"/.test(attrs), tone === 'danger', label)
    assert.doesNotMatch(attrs, /variant=/, label)
  }
  assert.equal(byLabel['copy.targets.save'].kind, 'SubmitButton')
  assert.equal(byLabel['copy.plan.recompute'].kind, 'SubmitButton')
})

test('the confirm copy exists in both languages', () => {
  const en = getUiCopy('en')
  const ko = getUiCopy('ko')
  assert.equal(en.form.confirm, 'Confirm')
  assert.equal(ko.form.confirm, '확정')
  assert.equal(en.form.cancel, 'Cancel')
  assert.equal(ko.form.cancel, '취소')
})

test('each confirmed proposal action has its question in both languages', () => {
  const en = getPageCopy('rebalanceProposal', 'en')
  const ko = getPageCopy('rebalanceProposal', 'ko')
  assert.equal(en.targets.approveQuestion, 'Write these targets to the allocation policy?')
  assert.equal(en.plan.approveQuestion, 'Fix this plan? It cannot be edited after approval.')
  assert.equal(en.plan.closeNoTradesQuestion, 'Close this proposal with nothing to trade?')
  assert.equal(en.statusCard.closeQuestion, 'Close this proposal?')
  assert.equal(en.statusCard.rejectQuestion, 'Reject this proposal?')
  assert.equal(ko.targets.approveQuestion, '이 목표를 자산 배분 정책에 저장할까요?')
  assert.equal(ko.plan.approveQuestion, '이 매매안을 고정할까요? 승인 후에는 바꿀 수 없습니다.')
  assert.equal(ko.plan.closeNoTradesQuestion, '매매 없이 이 제안을 종료할까요?')
  assert.equal(ko.statusCard.closeQuestion, '이 제안을 종료할까요?')
  assert.equal(ko.statusCard.rejectQuestion, '이 제안을 거부할까요?')
})
