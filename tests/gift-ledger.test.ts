import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import Database from 'better-sqlite3'
import { giftDuplicates, validGiftEntries } from '../scripts/gift-ledger.mjs'
import { runIngest } from './ingest-harness'
import { writeSheetPayloads } from './sheet-payloads'

// Every figure and name below is invented.

const M = 1_000_000
const WEDDING = { id: 'wedding', label: 'Wedding funds', date: '2012-05-01', amountKrw: 50 * M, kind: 'gift' }

test('a valid gift ledger keeps every entry', () => {
  const { entries, problems } = validGiftEntries({ gifts: [WEDDING, { ...WEDDING, id: 'estate', kind: 'inheritance' }] })
  assert.deepEqual(problems, [])
  assert.deepEqual(entries.map((e) => [e.id, e.kind]), [['wedding', 'gift'], ['estate', 'inheritance']])
})

test('an invalid gift entry is skipped with a problem that names it and never an amount', () => {
  const { entries, problems } = validGiftEntries({
    gifts: [{ ...WEDDING, date: '2012-05' }, { ...WEDDING, id: 'zero', amountKrw: 0 }, { ...WEDDING, id: 'odd', kind: 'loan' }, WEDDING, WEDDING],
  })
  assert.equal(entries.length, 1)
  assert.deepEqual(problems, [
    'wedding: date must be YYYY-MM-DD',
    'zero: amountKrw must be a positive number',
    'odd: kind must be one of gift, inheritance',
    'wedding: id is used twice',
  ])
})

test('a ledger entry close to a gift bank inflow in date and amount is reported as counted twice', () => {
  const entries = validGiftEntries({ gifts: [WEDDING, { ...WEDDING, id: 'later', date: '2013-01-01' }] }).entries
  const twice = giftDuplicates(entries, [{ date: '2012-05-06', amountKrw: 50.2 * M }])
  assert.deepEqual(twice.map((e: { id: string }) => e.id), ['wedding'])
  assert.deepEqual(giftDuplicates(entries, [{ date: '2012-05-20', amountKrw: 50 * M }]), [])
})

test('the ingest stores the gift ledger, files gift bank inflows, and keeps them out of nothing else', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'gift-ledger-'))
  writeSheetPayloads(dir)
  const bank = {
    accounts: [], estimatedAccounts: [], findings: [], notes: [], outflows: [], externalInflows: [],
    inflows: [{ institution: 'mg', account: 'Checking', currency: 'KRW', date: '2025-03-10', amount: 80 * M, description: 'estate', counterparty: 'Example Estate', ownTransfer: false }],
  }
  writeFileSync(path.join(dir, 'bank-balances.json'), JSON.stringify(bank))
  writeFileSync(
    path.join(dir, 'manual-mappings.json'),
    JSON.stringify({ version: 1, incomeRules: [], dividendOverrides: [], bankInflowRules: [{ id: 'estate', match: { counterpartyIncludes: 'Example Estate' }, category: 'gift' }] })
  )
  writeFileSync(path.join(dir, 'gift-ledger.local.json'), JSON.stringify({ gifts: [WEDDING] }))
  const db = new Database(
    runIngest(dir, {
      allowFailure: true,
      env: {
        STOCK_BANK_BALANCES_PATH: path.join(dir, 'bank-balances.json'),
        STOCK_MANUAL_MAPPINGS_PATH: path.join(dir, 'manual-mappings.json'),
        STOCK_GIFT_LEDGER_PATH: path.join(dir, 'gift-ledger.local.json'),
      },
    }),
    { readonly: true }
  )
  assert.deepEqual(db.prepare('select id, date, amount_krw, kind from gift_ledger').all(), [{ id: 'wedding', date: '2012-05-01', amount_krw: 50 * M, kind: 'gift' }])
  assert.equal((db.prepare('select category from bank_inflows').get() as { category: string }).category, 'gift')
  const status = (name: string) => (db.prepare('select status from validation_checks where name = ?').get(name) as { status: string }).status
  assert.equal(status('gift_ledger_valid'), 'pass')
  assert.equal(status('gift_ledger_not_in_bank'), 'pass')
})
