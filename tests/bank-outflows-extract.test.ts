import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { PYTHON_BIN } from '../scripts/python-bin.mjs'

// The bank extractor keeps outgoing transactions in `outflows` beside `inflows`, with a
// positive amount, marking the ones that are only money moving between the holder's own
// accounts. Every name, number and amount here is invented.

const ROOT = path.resolve(import.meta.dirname, '..')
const PY = PYTHON_BIN
const HAVE_OPENPYXL = spawnSync(PY, ['-c', 'import openpyxl']).status === 0

const SALARY = '9999-0000-0000-1'
const MAP = {
  bankAccounts: [{ institution: 'mg', kind: 'deposit', currency: 'KRW', accountNumber: SALARY, alias: '새마을금고 자립예탁금' }],
}

const mgHead = (): string[][] => [
  ['', '거래내역조회', '', '', '', '', '', '', '', '', '', ''],
  ['', '요약정보', '', '', '', '', '', '', '', '', '', ''],
  ['', '예금주명', '', '홍길동', '', '', '통장(상품)명', '', '', '온라인자립예탁금', '', ''],
  ['', '계좌번호', '', SALARY, '', '', '상태', '', '', '정상', '', ''],
  ['', '조회기간 : 2023.01.01 ~ 2023.12.31', '', '', '', '', '', '', '', '', '', ''],
  ['', '거래일자', '거래시간', '', '거래구분', '거래내용/메모', '', '출금액', '', '', '입금액', '잔액'],
]
const mgRow = (date: string, time: string, memo: string, amount: number, balance: number) =>
  ['', date, time, '', '입금', memo, '', '0', '', '', String(amount), String(balance)]
const mgOut = (date: string, time: string, memo: string, amount: number, balance: number) =>
  ['', date, time, '', '출금', memo, '', String(amount), '', '', '0', String(balance)]

const MG_ROWS = [
  ...mgHead(),
  mgRow('2023.05.01', '09:00:00', '급여', 3000000, 3000000),
  mgOut('2023.05.10', '09:00:00', '관리비', 150000, 2850000),
]
const MG_WITH_TRANSFER_IN = [...mgHead(), mgRow('2023.04.04', '09:00:00', '이체', 700000, 700000)]

// A 토스뱅크 workbook, newest first: [stamp, 적요, 거래 기관, 거래 금액, 거래 후 잔액]
type TossRow = [string, string, string, number, number]
function writeToss(file: string, rows: TossRow[]) {
  const script = [
    'import json, sys, openpyxl',
    'file, rows = sys.argv[1], json.loads(sys.argv[2])',
    'wb = openpyxl.Workbook(); ws = wb.active',
    'ws.append([None, "토스뱅크 거래내역"]); ws.append([None, "계좌번호", "****-****-1234"])',
    'for _ in range(4): ws.append([])',
    'ws.append([None, "거래 일시", "적요", "거래 유형", "거래 기관", "계좌번호", "거래 금액", "거래 후 잔액", "메모"])',
    'for r in rows: ws.append([None, r[0], r[1], "입금", r[2], "", r[3], r[4], ""])',
    'wb.save(file)',
  ].join('\n')
  execFileSync(PY, ['-c', script, file, JSON.stringify(rows)])
}

const EXTRACT = `
import importlib.util, json, sys
spec = importlib.util.spec_from_file_location('bank', 'scripts/extract-bank-statements.py')
m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
fixtures = json.loads(sys.argv[1])
real = m._xls_rows
m._xls_rows = lambda path, findings: fixtures[path.name] if path.name in fixtures else real(path, findings)
m.MIN_ESTIMATE_KRW = 1
m.main()
`

function extract(xlsFixtures: Record<string, string[][]>, toss: TossRow[]) {
  const dir = mkdtempSync(path.join(tmpdir(), 'outflow-extract-'))
  mkdirSync(path.join(dir, 'bank-statements'))
  for (const name of Object.keys(xlsFixtures)) writeFileSync(path.join(dir, 'bank-statements', name), 'not read: _xls_rows is replaced')
  writeToss(path.join(dir, 'bank-statements', 'tossbank-1234-20230101-20231231.xlsx'), toss)
  const mapPath = path.join(dir, 'map.json')
  writeFileSync(mapPath, JSON.stringify(MAP))
  const out = path.join(dir, 'out.json')
  execFileSync(PY, ['-c', EXTRACT, JSON.stringify(xlsFixtures)], {
    cwd: ROOT,
    encoding: 'utf8',
    env: { ...process.env, STOCK_DATA_DIR: dir, STOCK_BANK_BALANCES_PATH: out, STOCK_ACCOUNT_MAP_PATH: mapPath, STOCK_PDF_PASSWORD: '' },
  })
  return JSON.parse(readFileSync(out, 'utf8'))
}

const TOSS: TossRow[] = [['2023.07.01 10:00:00', '파킹통장', '토스뱅크', 1000000, 1000000]]
const TOSS_WITH_TRANSFER_OUT: TossRow[] = [
  ['2023.04.03 10:00:00', '이체', 'MG새마을금고', -700000, 300000],
  ['2023.04.01 10:00:00', '입금', '', 1000000, 1000000],
]

test('debits become outflows with a positive amount', { skip: !HAVE_OPENPYXL }, () => {
  const doc = extract({ 'mg-deposit-20230101-20231231.xls': MG_ROWS }, TOSS)
  const mgOutflows = doc.outflows.filter((f: any) => f.institution === 'mg')
  assert.equal(mgOutflows.length, 1)
  const [row] = mgOutflows
  assert.equal(row.amount, 150000)
  assert.match(row.description, /관리비/)
  assert.equal(row.ownTransfer, false)
  assert.equal(row.date, '2023-05-10')
  assert.equal(row.currency, 'KRW')
  assert.ok(doc.outflows.every((f: any) => f.amount > 0))
  assert.ok(doc.outflows.every((f: any) => !('txn' in f)))
  assert.ok(doc.inflows.every((f: any) => f.amount > 0 && f.description !== '관리비'))
  assert.equal(doc.inflows.filter((f: any) => f.institution === 'mg').length, 1)
})

test('the debit leg of a paired own transfer is marked', { skip: !HAVE_OPENPYXL }, () => {
  const doc = extract({ 'mg-deposit-20230101-20231231.xls': MG_WITH_TRANSFER_IN }, TOSS_WITH_TRANSFER_OUT)
  const left = doc.outflows.find((f: any) => f.institution === 'tossbank' && f.amount === 700000)
  assert.ok(left, JSON.stringify(doc.outflows))
  assert.equal(left.ownTransfer, true)
})

// The inflow tests have no MG 인터넷신규 term-deposit fixture, so that case is not covered here.
