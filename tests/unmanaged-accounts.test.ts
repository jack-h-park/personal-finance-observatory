import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { readUnmanagedAccounts } from '../lib/domain/assets/unmanaged-accounts'
import { getUnmanagedAccounts } from '../lib/adapters/unmanaged-accounts'
import { UnmanagedAccountsNotice } from '../components/UnmanagedAccountsNotice'
;(globalThis as { React?: typeof React }).React = React

const today = '2027-01-15'
const entry = (over: Record<string, unknown> = {}) => ({ institution: 'Example Exchange', name: 'Example wallet', country: 'US', kind: 'crypto', ...over })

test('the country decides which filing may need the account', () => {
  const result = readUnmanagedAccounts([entry(), entry({ country: 'KR' }), entry({ country: 'JP' })], today)
  assert.deepEqual(result.accounts.map((a) => a.filings), [['kr_foreign_accounts'], ['fbar_8938'], ['kr_foreign_accounts', 'fbar_8938']])
  assert.equal(result.invalid, 0)
})

test('an account closed before the previous year is hidden; one a pending filing may need is kept', () => {
  const result = readUnmanagedAccounts([entry({ name: 'old', closedOn: '2025-12-31' }), entry({ name: 'recent', closedOn: '2026-01-01' })], today)
  assert.deepEqual(result.accounts.map((a) => a.name), ['recent'])
  assert.equal(result.invalid, 0)
})

test('an invalid entry or list is counted, never dropped in silence', () => {
  const bad = [entry({ country: 'usa' }), entry({ kind: 'bank' }), entry({ name: ' ' }), entry({ closedOn: '2026-13-01' }), 'text', null]
  assert.equal(readUnmanagedAccounts(bad, today).invalid, bad.length)
  assert.equal(readUnmanagedAccounts({ name: 'x' }, today).invalid, 1)
  assert.deepEqual(readUnmanagedAccounts(undefined, today), { accounts: [], invalid: 0 })
})

test('a missing map shows nothing and an unreadable one is flagged', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'unmanaged-'))
  const file = path.join(dir, 'accounts.local.json')
  assert.deepEqual(getUnmanagedAccounts({ mapPath: file, today }), { accounts: [], invalid: 0, unreadable: false })
  fs.writeFileSync(file, '{')
  assert.equal(getUnmanagedAccounts({ mapPath: file, today }).unreadable, true)
  fs.writeFileSync(file, JSON.stringify({ unmanagedAccounts: [entry()] }))
  assert.equal(getUnmanagedAccounts({ mapPath: file, today }).accounts.length, 1)
  fs.rmSync(dir, { recursive: true })
})

const render = (review: Parameters<typeof UnmanagedAccountsNotice>[0]['review'], language: 'en' | 'ko', filing?: 'fbar_8938') =>
  renderToStaticMarkup(React.createElement(UnmanagedAccountsNotice, { review, language, filing }))

test('the warning names each account and its filing in both languages, with long numbers masked', () => {
  const review = { ...readUnmanagedAccounts([entry({ name: 'Savings 123456789' })], today), unreadable: false }
  assert.match(render(review, 'en'), /Accounts outside this app/)
  assert.match(render(review, 'en'), /Korean foreign financial account report/)
  assert.match(render(review, 'ko'), /관리 범위 밖 계좌/)
  assert.match(render(review, 'ko'), /한국 해외금융계좌 신고/)
  assert.doesNotMatch(render(review, 'en'), /123456789/)
})

test('the FBAR page warns only about accounts its filing may need, and says they are not in its totals', () => {
  const review = { ...readUnmanagedAccounts([entry(), entry({ name: 'Korean deposit', country: 'KR', kind: 'cash' })], today), unreadable: false }
  const html = render(review, 'en', 'fbar_8938')
  assert.match(html, /Korean deposit/)
  assert.match(html, /not included in the totals/)
  assert.doesNotMatch(html, /Example wallet/)
  assert.equal(render({ ...readUnmanagedAccounts([entry()], today), unreadable: false }, 'en', 'fbar_8938'), '')
})

test('nothing to report renders nothing; a problem in the list renders a warning', () => {
  assert.equal(render({ accounts: [], invalid: 0, unreadable: false }, 'en'), '')
  assert.match(render({ accounts: [], invalid: 2, unreadable: false }, 'en'), /2 entries could not be read/)
  assert.match(render({ accounts: [], invalid: 0, unreadable: true }, 'en', 'fbar_8938'), /could not be read/)
})

test('a given year shows the accounts held during it, whatever today is', () => {
  const list = [entry({ name: 'ended', closedOn: '2025-06-30' }), entry({ name: 'later', openedOn: '2026-03-01' }), entry({ name: 'open' })]
  const names = (year: number) => readUnmanagedAccounts(list, '2027-01-15', year).accounts.map((a) => a.name)
  assert.deepEqual(names(2025), ['ended', 'open'])
  assert.deepEqual(names(2022), ['ended', 'open'])
  assert.deepEqual(names(2026), ['later', 'open'])
})
