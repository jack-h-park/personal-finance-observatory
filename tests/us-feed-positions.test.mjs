import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { checkPositions, readWaiting, writeWaiting } from '../scripts/us-feed/positions.mjs'

const lot = (ticker, quantity) => ({ ticker, quantity })
const check = (lots, positions, extra = {}) =>
  checkPositions({ key: 'c|a', lots, positions, rename: (t) => (t === 'OLD' ? 'NEW' : t), waiting: {}, today: '2026-03-06', ...extra })
const found = (r) => r.findings.map((f) => [f.code, f.ticker])

test('equal sums give nothing and clear the waiting entry, other accounts keep theirs', () => {
  const r = check([lot('AAA', 1), lot('AAA', 0.5)], [lot('AAA', '1.5')], { waiting: { 'c|a|AAA': '2026-03-02', 'c|b|AAA': '2026-03-02' } })
  assert.deepEqual([r.findings, r.waiting], [[], { 'c|b|AAA': '2026-03-02' }])
})

test('a ticker on one side only is a difference', () => {
  assert.deepEqual(found(check([lot('AAA', 1)], [])), [['quantity_waiting', 'AAA']])
  assert.deepEqual(found(check([], [lot('BBB', '1')])), [['quantity_waiting', 'BBB']])
})

test('core funds are not compared', () => {
  assert.deepEqual(check([lot('SPAXX', 5)], [lot('QACDS', '9')]).findings, [])
})

test('a renamed provider symbol is the same security', () => {
  assert.deepEqual(check([lot('NEW', 2)], [lot('OLD', '2')]).findings, [])
})

test('a difference waits three weekdays, then counts', () => {
  const since = { 'c|a|AAA': '2026-03-06' } // a Friday
  const on = (today) => check([lot('AAA', 1)], [], { waiting: since, today }).findings[0]
  assert.deepEqual([on('2026-03-11').code, on('2026-03-11').businessDays], ['quantity_waiting', 3])
  assert.deepEqual([on('2026-03-12').code, on('2026-03-12').since], ['quantity_differs', '2026-03-06'])
})

test('a missing or garbled state file reads as empty, and a written one reads back', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'us-feed-state-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const file = path.join(dir, 'state', 'us-feed-state.json')
  assert.deepEqual(readWaiting(file), {})
  writeWaiting(file, { 'c|a|AAA': '2026-03-06' })
  assert.deepEqual(readWaiting(file), { 'c|a|AAA': '2026-03-06' })
  assert.equal(fs.statSync(file).mode & 0o777, 0o600)
  fs.writeFileSync(file, '{')
  assert.deepEqual(readWaiting(file), {})
})
