import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { PYTHON_BIN } from '../scripts/python-bin.mjs'

// The monthly 뱅크샐러드 workbook lists a pension account's funds and cash, so the
// filer writes that account's holdings snapshot from it. The layout is the real
// export's; every name and amount is invented.

const REPO_ROOT = path.resolve(import.meta.dirname, '..')
const HAVE_OPENPYXL = spawnSync(PYTHON_BIN, ['-c', 'import openpyxl']).status === 0
const HEADER = 'type,name,ticker,quantity,cost_krw,value_krw'
const INBOX_NAME = '2026-10-01~2026-12-20.xlsx'

type Cell = string | number | null
type Book = { created?: string; cash?: Cell[][]; investments?: Cell[][] }

const FUND: Cell[] = ['펀드', '삼성증권', '예시 인덱스 증권자(주식)(H)-Ce', null, 2000000, 2100000]
const CASH: Cell[] = ['연금저축', null, 30000]

/** The export's first sheet: 3.재무현황 names products only, 5.투자현황 names the institution too. */
function workbook({ created = '2026-12-22T20:00:00', cash = [CASH], investments = [FUND] }: Book = {}): Buffer {
  const rows: Cell[][] = [
    [null, '1.고객정보'], [],
    [null, '3.재무현황'], [],
    [null, '항목', '상품명', null, '금액', '항목', '상품명', null, '금액'],
    [null, '자유입출금 자산', '예시 통장', null, 500],
    ...cash.map((row) => [null, null, ...row]),
    [null, '총자산', null, null, 0], [],
    [null, '5.투자현황'], [],
    [null, '투자상품종류', '금융사', '상품명', null, '투자원금', '평가금액', '수익률'],
    ...investments.map((row) => [null, ...row]),
    // Another broker's share whose NAME is the pension's institution.
    [null, '주식', '예시증권', '삼성증권', null, 900, 800],
    [null, '총계', null, '보유상품개수', null, '총 투자 원금', '총 평가 금액'],
    [null, null, null, '총 2개', null, 0, 0], [],
    [null, '6.대출현황'],
  ]
  const out = path.join(mkdtempSync(path.join(tmpdir(), 'banksalad-')), 'book.xlsx')
  const made = spawnSync(PYTHON_BIN, ['-c', [
    'import sys, json, datetime, openpyxl',
    'spec = json.load(sys.stdin)',
    'wb = openpyxl.Workbook(); ws = wb.active; ws.title = "뱅샐현황"; wb.create_sheet("가계부 내역")',
    'for row in spec["rows"]: ws.append(row)',
    'wb.properties.created = datetime.datetime.fromisoformat(spec["created"])',
    'wb.save(sys.argv[1])',
  ].join('\n'), out], { input: JSON.stringify({ rows, created }), encoding: 'utf8' })
  assert.equal(made.status, 0, made.stderr)
  return readFileSync(out)
}

const entry = (extra: object = {}) => ({
  token: 'pension-savings', account: '삼성증권(연금저축)', wrapper: 'pension_savings', institution: '삼성증권', bankSaladCash: '연금저축', ...extra,
})
const IRP = { token: 'irp', account: '미래에셋증권(IRP)', wrapper: 'irp', institution: '미래에셋증권' }

function run(book: Buffer, { accounts = [IRP, entry()] as object[], dryRun = false, existing = {} as Record<string, string> } = {}) {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'banksalad-inbox-'))
  const pension = path.join(dataDir, 'pension')
  for (const dir of ['inbox', 'pension']) mkdirSync(path.join(dataDir, dir))
  writeFileSync(path.join(dataDir, 'inbox', INBOX_NAME), book)
  for (const [name, body] of Object.entries(existing)) writeFileSync(path.join(pension, name), body)
  const mapPath = path.join(dataDir, 'map.json')
  writeFileSync(mapPath, JSON.stringify({ pensionAccounts: accounts }))
  const filer = () => {
    const result = spawnSync(PYTHON_BIN, ['scripts/file-downloads.py', ...(dryRun ? ['--dry-run'] : [])], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
      env: { ...process.env, TZ: 'America/Los_Angeles', STOCK_DATA_DIR: dataDir, STOCK_ACCOUNT_MAP_PATH: mapPath, STOCK_PDF_PASSWORD: '' },
    })
    assert.equal(result.status, 0, result.stderr)
    return result.stdout
  }
  const out = filer()
  return {
    out,
    filer,
    files: () => readdirSync(pension).sort(),
    read: (name: string) => readFileSync(path.join(pension, name), 'utf8'),
    inInbox: existsSync(path.join(dataDir, 'inbox', INBOX_NAME)),
  }
}

const SNAPSHOT = 'pension-savings-holdings-20261222.csv'
const EXPECTED = `${HEADER}\nFUND,예시 인덱스 증권자(주식)(H)-Ce,,,2000000,2100000\nCASH,원화현금,,,30000,30000\n`
const options = { skip: !HAVE_OPENPYXL && 'openpyxl is not installed' }

test("a 뱅크샐러드 workbook writes the marked pension account's snapshot, dated by the export, and stays in the inbox", options, () => {
  const { out, files, read, inInbox } = run(workbook())
  assert.deepEqual(files(), [SNAPSHOT], out)
  assert.equal(read(SNAPSHOT), EXPECTED)
  assert.match(out, /pension\/pension-savings-holdings-20261222\.csv/)
  assert.equal(inInbox, true)
})

test('the snapshot is dated by the local day of the export, not the UTC one', options, () => {
  assert.deepEqual(run(workbook({ created: '2026-12-23T02:00:00' })).files(), [SNAPSHOT])
})

test('a second run changes nothing, and a dry run writes nothing', options, () => {
  const first = run(workbook())
  first.filer()
  assert.deepEqual(first.files(), [SNAPSHOT])
  assert.equal(first.read(SNAPSHOT), EXPECTED)
  const dry = run(workbook(), { dryRun: true })
  assert.deepEqual(dry.files(), [])
  assert.match(dry.out, /pension-savings-holdings-20261222\.csv/)
})

test('a snapshot already filed for that day is never overwritten', options, () => {
  const mine = `${HEADER}\nCASH,mine,,,1,1\n`
  const { out, read } = run(workbook(), { existing: { [SNAPSHOT]: mine } })
  assert.equal(read(SNAPSHOT), mine)
  assert.match(out, /already has a snapshot/)
})

test('an account the map does not mark, or has retired, gets no snapshot', options, () => {
  assert.deepEqual(run(workbook(), { accounts: [IRP, entry({ bankSaladCash: undefined })] }).files(), [])
  assert.deepEqual(run(workbook(), { accounts: [entry({ retiredOn: '2026-01-01' })] }).files(), [])
})

test('figures identical to the newest earlier snapshot are not written again under a new date', options, () => {
  const old = 'pension-savings-holdings-20261203.csv'
  const { out, files } = run(workbook(), { existing: { [old]: EXPECTED } })
  assert.deepEqual(files(), [old])
  assert.match(out, /not refreshed/)
})

const REFUSED: [string, Book, RegExp][] = [
  ['no fund row', { investments: [] }, /no 펀드 row/],
  ['no cash row', { cash: [] }, /연금저축/],
  ['two cash rows', { cash: [CASH, CASH] }, /연금저축/],
  ['a product that is not a fund', { investments: [FUND, ['주식', '삼성증권', '예시 주식', null, 10, 20]] }, /not a 펀드/],
  ['a missing amount', { investments: [['펀드', '삼성증권', '예시 펀드', null, null, 20]] }, /amount/],
]
for (const [why, book, reason] of REFUSED) {
  test(`${why}: no snapshot is written, and the run says why`, options, () => {
    const { out, files } = run(workbook(book))
    assert.deepEqual(files(), [])
    assert.match(out, /snapshot NOT written/)
    assert.match(out, reason)
  })
}
