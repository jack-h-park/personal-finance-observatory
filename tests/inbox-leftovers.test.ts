// What the filer does with the documents that used to pile up in the inbox, and
// how one it cannot place becomes a failing check. Every name, number, date and
// amount here is invented; the repository is public.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import Database from 'better-sqlite3'
import { PYTHON_BIN } from '../scripts/python-bin.mjs'
import { runIngest } from './ingest-harness'
import { writeSheetPayloads } from './sheet-payloads'

const ROOT = path.resolve(import.meta.dirname, '..')

/** Run a detector over a stand-in document, so no test needs a real PDF or workbook. */
function detect(detector: string, doc: { suffix?: string; name?: string; pages?: string[]; cells?: [number, number, string][] }) {
  const code = `
import importlib.util, json, sys
from pathlib import Path
spec = importlib.util.spec_from_file_location("filer", "scripts/file-downloads.py")
filer = importlib.util.module_from_spec(spec); sys.path.insert(0, "scripts"); spec.loader.exec_module(filer)
given = json.loads(sys.argv[2])
class Doc:
    suffix = given.get("suffix", ".pdf")
    path = Path(given.get("name", "download" + suffix))
    lines = []
    cells = {(r, c): v for r, c, v in given.get("cells", [])}
    def page_text(self, index=0):
        pages = given.get("pages", [])
        return pages[index] if index < len(pages) else ""
    def page_texts(self): return given.get("pages", [])
    def cell(self, row, col=1): return self.cells.get((row, col), "")
verdict = getattr(filer, sys.argv[1])(Doc())
print(json.dumps(None if verdict is None else {"kind": type(verdict).__name__, **{k: v for k, v in vars(verdict).items() if k in ("subdir", "name", "what", "reason", "remedy")}}))
`
  const run = spawnSync(PYTHON_BIN, ['-c', code, detector, JSON.stringify(doc)], { cwd: ROOT, encoding: 'utf8' })
  assert.equal(run.status, 0, run.stderr)
  return JSON.parse(run.stdout)
}

const boa = (product: string) => [
  'P.O. Box 00000 Customer service information',
  'EXAMPLE HOLDER Bank of America, N.A.',
  product,
  'for May 30, 2024 to June 26, 2024 Account number: 0000 1111 2222',
  'EXAMPLE HOLDER',
  'Account summary',
  'Beginning balance on May 30, 2024 $10.00',
].join('\n')

test('a Bank of America checking statement is filed by its printed period and account', () => {
  assert.deepEqual(detect('detect_boa_statement', { pages: [boa('Your Adv Plus Banking')] }), {
    kind: 'Plan', subdir: 'bank-statements', name: 'boa-checking-2222-statement-20240530-20240626.pdf',
  })
})

test('a Bank of America savings statement is refused, and a card statement is not claimed', () => {
  assert.match(detect('detect_boa_statement', { pages: [boa('Your Advantage Savings')] }).reason, /checking/)
  assert.equal(detect('detect_boa_statement', { pages: ['Bank of America, N.A.\nAccount summary\nAccount# 0000 1111 2222 3333'] }), null)
})

test('a Robinhood bank statement takes its kind and account from the cover and its period from page 2', () => {
  const pages = (kind: string) => [
    `Personal ${kind} 0042\nStatement\nOctober, 2026\nRobinhood Banking services provided by Example Bank, Member FDIC`,
    `Personal ${kind} 0042\nStatement Period\n$2.00 Beginning Balance (Oct 1, 2026) $1.00\nInterest Earned (Oct 2026) $1.00\nTotal Ending Balance (Oct 31, 2026) $2.00`,
  ]
  assert.equal(detect('detect_robinhood_bank_statement', { pages: pages('Checking') }).name, 'robinhood-bank-checking-0042-statement-20261001-20261031.pdf')
  assert.equal(detect('detect_robinhood_bank_statement', { pages: pages('Savings') }).name, 'robinhood-bank-savings-0042-statement-20261001-20261031.pdf')
  assert.match(detect('detect_robinhood_bank_statement', { pages: [pages('Checking')[0], ''] }).reason, /page 2/)
})

test('KB PDFs are named as evidence, and the KB certificate is no longer taken for a 미래에셋 one', () => {
  const certificate = { pages: ['잔액·잔고증명서 (예금·신탁·집합투자증권)\n귀하의 예금·신탁 잔액이 2026년 3월 5일 현재 위와 같음을 증명합니다.\n주식회사 국민은행 은행장'] }
  assert.equal(detect('detect_mirae_balance', certificate), null)
  assert.match(detect('detect_kb_evidence', certificate).remedy, /kb-bank\/kb-<product>-<last4>-balance-20260305\.pdf/)
  const history = { pages: ['계좌 거래내역 조회\n조회기간: 2026.01.01 ~ 2026.03.31\n거래일시 적요', '* 관련 문의사항이 있는 경우 KB국민은행 홈페이지'] }
  assert.match(detect('detect_kb_evidence', history).remedy, /transactions-20260101-20260331\.pdf/)
  assert.equal(detect('detect_kb_evidence', { pages: ['계좌 거래내역 조회\n조회기간: 2026.01.01 ~ 2026.03.31', '다른은행'] }), null)
})

test('card statements keep their download name; spending exports are pointed at their own drop folder', () => {
  const samsung = { suffix: '.xlsx', name: 'samsungcard_20260113.xlsx', cells: [[1, 1, '청구요약'], [3, 1, '이용자'], [3, 2, '카드번호/대출번호']] as [number, number, string][] }
  assert.deepEqual(detect('detect_card_statement', samsung), { kind: 'Plan', subdir: 'spending/card-statements', name: 'samsungcard_20260113.xlsx' })
  assert.equal(detect('detect_card_statement', { name: 'x.pdf', pages: ['이용기간 일시불및할부:2026.03.01~2026.03.31\n하나카드(주)'] }).subdir, 'spending/card-statements')
  assert.equal(detect('detect_card_statement', { suffix: '.xlsx', cells: [[1, 1, '청구요약']] }), null)
  assert.match(detect('detect_spending_export', { suffix: '.xlsx', cells: [[3, 2, '1.고객정보'], [5, 4, '신용점수\n(KCB)']] }).remedy, /spending\/exports/)
  assert.match(detect('detect_spending_export', { suffix: '.xlsx', cells: [[1, 1, '조회기간'], [1, 2, '이용지역'], [1, 3, '이용구분']] }).remedy, /card-activity/)
})

function runFiler(dataDir: string, ...args: string[]) {
  const run = spawnSync(PYTHON_BIN, ['scripts/file-downloads.py', ...args], {
    cwd: ROOT, encoding: 'utf8',
    env: { ...process.env, STOCK_DATA_DIR: dataDir, STOCK_ACCOUNT_MAP_PATH: path.join(dataDir, 'no-map.json') },
  })
  assert.equal(run.status, 0, run.stderr)
  return run.stdout
}

test('the filer reports what is left without naming files, and keeps the day each was first seen', () => {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'inbox-left-'))
  const report = path.join(dataDir, '.inbox-leftovers.json')
  mkdirSync(path.join(dataDir, 'inbox'))
  writeFileSync(path.join(dataDir, 'inbox', 'private-name-0000.csv'), 'nothing,known\n')

  runFiler(dataDir, '--dry-run')
  assert.equal(existsSync(report), false, 'a dry run writes nothing')

  runFiler(dataDir)
  const first = JSON.parse(readFileSync(report, 'utf8'))
  assert.equal(first.files.length, 1)
  assert.equal(first.files[0].label, 'unidentified .csv')
  assert.doesNotMatch(readFileSync(report, 'utf8'), /private-name/)

  first.files[0].firstSeen = '2026-01-02T00:00:00Z'
  writeFileSync(report, JSON.stringify(first))
  writeFileSync(path.join(dataDir, 'inbox', 'second.csv'), 'another,one\n')
  runFiler(dataDir)
  const seen = JSON.parse(readFileSync(report, 'utf8')).files.map((f: { firstSeen: string }) => f.firstSeen)
  assert.equal(seen.filter((s: string) => s === '2026-01-02T00:00:00Z').length, 1)
  assert.equal(seen.length, 2)
  assert.deepEqual(readdirSync(dataDir).filter((n) => n.endsWith('.part')), [])
})

test('an emptied inbox clears the report', () => {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'inbox-left-'))
  mkdirSync(path.join(dataDir, 'inbox'))
  writeFileSync(path.join(dataDir, '.inbox-leftovers.json'), JSON.stringify({ files: [{ sha256: 'x', label: 'old', firstSeen: '2026-01-02T00:00:00Z' }] }))
  runFiler(dataDir)
  assert.deepEqual(JSON.parse(readFileSync(path.join(dataDir, '.inbox-leftovers.json'), 'utf8')).files, [])
})

const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString()

/** Ingest an otherwise empty data directory holding this report, and return the check. */
function leftoverCheck(report?: unknown) {
  const dir = mkdtempSync(path.join(tmpdir(), 'inbox-check-'))
  writeSheetPayloads(dir)
  if (report !== undefined) writeFileSync(path.join(dir, '.inbox-leftovers.json'), typeof report === 'string' ? report : JSON.stringify(report))
  const db = new Database(runIngest(dir, { allowFailure: true }), { readonly: true })
  try {
    return db.prepare("select status, severity, scope, detail from validation_checks where name = 'inbox_leftovers_handled'").get() as { status: string; severity: string; scope: string; detail: string }
  } finally {
    db.close()
  }
}

test('the ingest check fails only for a file that has waited more than a week', () => {
  assert.equal(leftoverCheck().status, 'pass')
  assert.equal(leftoverCheck({ files: [{ label: 'KB', firstSeen: daysAgo(6) }] }).status, 'pass')
  const stale = leftoverCheck({ files: [{ label: 'KB', firstSeen: daysAgo(9) }, { label: 'KB', firstSeen: daysAgo(8) }, { label: 'new', firstSeen: daysAgo(1) }] })
  assert.equal(stale.status, 'fail')
  assert.equal(stale.severity, 'warning')
  assert.equal(stale.scope, 'supplementary')
  assert.match(stale.detail, /^2 file\(s\)/)
  assert.match(stale.detail, /2 × KB/)
  assert.doesNotMatch(stale.detail, /new/)
})

test('a damaged report fails the check instead of reading as an empty inbox', () => {
  assert.equal(leftoverCheck('{').status, 'fail')
  assert.equal(leftoverCheck({ files: [{ label: 'x' }] }).status, 'fail')
})
