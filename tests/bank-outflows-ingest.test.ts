import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import Database from 'better-sqlite3'
import { runIngest } from './ingest-harness'
import { writeSheetPayloads } from './sheet-payloads'

function flow(institution: string, account: string, currency: string, date: string, amount: number, description: string, counterparty = '', ownTransfer = false) {
  return { institution, account, currency, date, amount, description, counterparty, ownTransfer }
}

const BANK = {
  accounts: [], estimatedAccounts: [], findings: [], notes: [], inflows: [],
  outflows: [
    flow('mg', 'Checking', 'KRW', '2025-03-01', 100000, 'savings move', '', true),
    flow('mg', 'Checking', 'KRW', '2025-03-02', 200000, 'send', '홍길순'),
    flow('mg', 'Checking', 'KRW', '2025-03-03', 300000, '관리비 3월'),
    flow('mg', 'Checking', 'KRW', '2025-03-04', 400000, '국세 납부'),
    flow('mg', 'Checking', 'KRW', '2025-03-05', 500000, 'SECRET PAYEE'),
  ],
}
const MAPPINGS = {
  version: 1, incomeRules: [], dividendOverrides: [],
  bankOutflowRules: [
    { id: 'tax-kr', match: { descriptionIncludes: '국세' }, category: 'tax' },
    { id: 'living-kr', match: { descriptionIncludes: '관리비' }, category: 'living' },
  ],
}

function ingestBank(bank: unknown, mappings: unknown, needles: string[] = ['홍길순'], extra: { fxEvents?: unknown[]; moves?: unknown[] } = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), 'bank-outflows-'))
  writeSheetPayloads(dir)
  writeFileSync(path.join(dir, 'bank-balances.json'), JSON.stringify(bank))
  writeFileSync(path.join(dir, 'manual-mappings.json'), JSON.stringify(mappings))
  writeFileSync(path.join(dir, 'accounts.local.json'), JSON.stringify({ householdTransit: { counterpartyMatch: needles, moves: extra.moves ?? [] } }))
  const env: Record<string, string> = {}
  if (extra.fxEvents) {
    writeFileSync(path.join(dir, 'fx-ledger.json'), JSON.stringify({ events: extra.fxEvents, sources: [], findings: [], balances: [] }))
    env.STOCK_FX_LEDGER_PATH = path.join(dir, 'fx-ledger.json')
  }
  return new Database(runIngest(dir, {
    allowFailure: true,
    env: {
      ...env,
      STOCK_BANK_BALANCES_PATH: path.join(dir, 'bank-balances.json'),
      STOCK_MANUAL_MAPPINGS_PATH: path.join(dir, 'manual-mappings.json'),
      STOCK_ACCOUNT_MAP_PATH: path.join(dir, 'accounts.local.json'),
    },
  }), { readonly: true })
}

const checkOf = (db: Database.Database, name: string) =>
  db.prepare('select status, severity, detail from validation_checks where name = ?').get(name) as any

test('outflows are classified: own transfer, household, rules, the rest unclassified', () => {
  const db = ingestBank(BANK, MAPPINGS)
  const rows = db.prepare('select category, rule from bank_outflows order by date').all() as any[]
  assert.deepEqual(rows.map((r) => r.category), ['transfer', 'household', 'living', 'tax', 'unclassified'])
  assert.deepEqual(rows.map((r) => r.rule), [null, null, 'living-kr', 'tax-kr', null])
})

test('household wins over a rule', () => {
  const db = ingestBank(
    { ...BANK, outflows: [flow('mg', 'Checking', 'KRW', '2025-03-03', 300000, '관리비 3월', '홍길순')] },
    MAPPINGS,
  )
  const row = db.prepare('select category, rule from bank_outflows').get() as any
  assert.equal(row.category, 'household')
  assert.equal(row.rule, null)
})

test('a needle differing only in letter case does not file a row as household', () => {
  const db = ingestBank(
    { ...BANK, outflows: [flow('mg', 'Checking', 'KRW', '2025-03-03', 300000, 'send to Hong Gilsoon')] },
    MAPPINGS,
    ['HONG GILSOON'],
  )
  assert.equal((db.prepare('select category from bank_outflows').get() as any).category, 'unclassified')
})

test('a spouse credit is household on bank_inflows', () => {
  const db = ingestBank(
    { ...BANK, outflows: [], inflows: [flow('mg', 'Checking', 'KRW', '2025-03-03', 300000, 'received', '홍길순')] },
    MAPPINGS,
  )
  assert.equal((db.prepare('select category from bank_inflows').get() as any).category, 'household')
})

test('bad outflow rules are skipped and reported', () => {
  const db = ingestBank(BANK, { ...MAPPINGS, bankOutflowRules: [{ match: { descriptionIncludes: '관리비' }, category: 'gift' }, ...MAPPINGS.bankOutflowRules] })
  const check = checkOf(db, 'bank_outflow_rules_valid')
  assert.equal(check.status, 'fail')
  assert.equal(check.severity, 'warning')
  assert.match(check.detail, /bankOutflowRules\[0\]/)
  assert.equal((db.prepare("select category from bank_outflows where description = '관리비 3월'").get() as any).category, 'living')
})

test('unclassified outflows are a warning with sums only', () => {
  const db = ingestBank(BANK, MAPPINGS)
  const check = checkOf(db, 'bank_outflows_classified')
  assert.equal(check.status, 'fail')
  assert.equal(check.severity, 'warning')
  assert.match(check.detail, /1 bank outflow\(s\) match no rule: KRW /)
  assert.doesNotMatch(check.detail, /SECRET/)
})

test('missing outflows key reads as none', () => {
  const { outflows: _omit, ...older } = BANK
  const db = ingestBank(older, MAPPINGS)
  assert.equal((db.prepare('select count(*) n from bank_outflows').get() as any).n, 0)
  assert.equal(checkOf(db, 'bank_outflows_classified').status, 'pass')
})

function hanaEvent(date: string, direction: 'IN' | 'OUT', usd: number, note: string) {
  return {
    institution: 'Hana Bank', account: 'USD Account', date, time: '10:00', event_type: 'TRANSFER', direction, usd_amount: usd,
    krw_amount: null, applied_rate: null, rate_status: 'none', counterparty: '', match_status: 'unmatched', confidence: 'high', method: 'test', note, source: 'invented.pdf',
  }
}

test('household flows gather hana, declared and bank rows', () => {
  const db = ingestBank(
    {
      ...BANK,
      outflows: [flow('mg', 'Checking', 'KRW', '2025-03-02', 200000, 'send', '홍길순'), flow('mg', 'Checking', 'KRW', '2025-03-05', 500000, 'other payee')],
      inflows: [flow('mg', 'Checking', 'KRW', '2025-03-08', 150000, 'received', '홍길순')],
    },
    MAPPINGS,
    ['홍길순'],
    { fxEvents: [hanaEvent('2025-03-03', 'OUT', 700, 'to 홍길순'), hanaEvent('2025-03-04', 'OUT', 50, 'unrelated')], moves: [{ date: '2025-03-06', usdAmount: 300 }] },
  )
  const rows = db.prepare('select currency, date, direction, amount, source from household_flows order by date').all()
  assert.deepEqual(rows, [
    { currency: 'KRW', date: '2025-03-02', direction: 'out', amount: 200000, source: 'bank' },
    { currency: 'USD', date: '2025-03-03', direction: 'out', amount: 700, source: 'hana' },
    { currency: 'USD', date: '2025-03-06', direction: 'out', amount: 300, source: 'declared' },
    { currency: 'KRW', date: '2025-03-08', direction: 'in', amount: 150000, source: 'bank' },
  ])
})

test('a hana event coming in from the spouse is an in flow', () => {
  const db = ingestBank({ ...BANK, outflows: [] }, MAPPINGS, ['홍길순'], { fxEvents: [hanaEvent('2025-03-09', 'IN', 120, 'from 홍길순')] })
  assert.deepEqual(db.prepare('select direction, source, amount from household_flows').all(), [{ direction: 'in', source: 'hana', amount: 120 }])
})

test('a declared move that a USD household bank outflow already shows enters the pool once', () => {
  const db = ingestBank(
    {
      ...BANK,
      outflows: [
        flow('hana', 'USD', 'USD', '2025-03-05', 300, 'send', '홍길순'),
        flow('hana', 'USD', 'USD', '2025-03-20', 300, 'send', '홍길순'),
      ],
    },
    MAPPINGS,
    ['홍길순'],
    // The first move sits a day after the first outflow; the second has no outflow left within three days.
    { moves: [{ date: '2025-03-06', usdAmount: 300 }, { date: '2025-03-07', usdAmount: 300 }] },
  )
  const rows = db.prepare('select date, amount, source from household_flows order by date, source').all()
  assert.deepEqual(rows, [
    { date: '2025-03-05', amount: 300, source: 'bank' },
    { date: '2025-03-07', amount: 300, source: 'declared' },
    { date: '2025-03-20', amount: 300, source: 'bank' },
  ])
})

test('a declared move with no matching USD household outflow is kept', () => {
  const db = ingestBank(
    {
      ...BANK,
      outflows: [
        flow('hana', 'USD', 'USD', '2025-03-01', 300, 'send', '홍길순'),   // four days away
        flow('hana', 'USD', 'USD', '2025-03-05', 301, 'send', '홍길순'),   // another amount
        flow('mg', 'Checking', 'KRW', '2025-03-05', 300, 'send', '홍길순'), // another currency
      ],
    },
    MAPPINGS,
    ['홍길순'],
    { moves: [{ date: '2025-03-05', usdAmount: 300 }] },
  )
  const declared = db.prepare("select date, amount from household_flows where source = 'declared'").all()
  assert.deepEqual(declared, [{ date: '2025-03-05', amount: 300 }])
})
