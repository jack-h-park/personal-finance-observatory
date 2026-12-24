import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { applyKindCorrections, loadSpendingPilot } from '../lib/adapters/spending-view'
import { countsAsSpending, SPENDING_KINDS } from '../lib/domain/spending-import'
import { analyzeSpending, compareSpendingPeriods, projectSpending, type SpendingViewRow } from '../lib/domain/spending-view'
import { sumSpendingWindow } from '../lib/domain/spending-window'
import { batchKinds } from '../lib/adapters/spending-batch-review'
import { reviewOutcomes } from '../lib/adapters/spending-owner-review'
import { spendingBatchReviewCopy } from '../lib/ui-copy/spending-batch-review'
import { spendingOwnerReviewCopy } from '../lib/ui-copy/spending-owner-review'
import { getPageCopy } from '../lib/ui-copy'

// Synthetic rows only.
let seq = 0
const row = (activityDate: string, amountMinor: number, kind: SpendingViewRow['kind'], currency: 'USD' | 'KRW' = 'USD'): SpendingViewRow => ({
  id: `k${++seq}`, accountId: 'a', postedDate: activityDate, activityDate, currency, amountMinor, kind, description: 'x',
})

test('a card fee counts as spending and its refund offsets it; tax and other stay out', () => {
  assert.deepEqual(SPENDING_KINDS.filter(countsAsSpending), ['purchase', 'refund', 'fee'])
  const rows = [row('2026-07-02', -9500, 'fee'), row('2026-07-20', 9500, 'refund'), row('2026-06-02', -2000, 'purchase'),
    row('2026-06-10', -6100, 'tax'), row('2026-06-11', -2400, 'tax'), row('2026-05-01', 1000, 'tax'), row('2026-06-12', 5000, 'other')]
  const result = analyzeSpending(rows, { today: '2026-08-10', period: 12 })
  assert.equal(result.totals.USD.net, 2000)
  assert.deepEqual(result.taxes, { USD: 7500, KRW: 0 }, 'paid less refunded, outside spending')
  assert.equal(result.USD.merchants.reduce((sum, item) => sum + item.amountMinor, 0), 11500, 'the fee is ranked with purchases')
  assert.equal(projectSpending({ rows, coverage: [], holds: [], reviewIncomplete: false }, {}).totals.USD.purchase, 11500)
  const window = sumSpendingWindow({ rows, window: { start: '2026-01', end: '2026-08' }, today: '2026-08-10', display: 'USD', rates: new Map() })
  assert.equal(window.native.USD.netMinor, 2000)
  assert.equal(compareSpendingPeriods([row('2026-07-02', -9500, 'fee', 'KRW')], { today: '2026-08-10', period: 12 }).monthlyAverage! * 12, 9500)
})

test('taxes outside the period are not shown for it', () => {
  const result = analyzeSpending([row('2024-04-15', -9900, 'tax')], { today: '2026-08-10', period: 12 })
  assert.deepEqual(result.taxes, { USD: 0, KRW: 0 })
})

test('kind corrections change the kind of named ledger rows and refuse anything doubtful', () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'kind-corrections-'))
  const file = path.join(folder, 'kind-corrections.json')
  const fresh = () => [{ ...row('2026-07-02', 1317, 'other'), id: 'credit' }, { ...row('2026-07-03', -6100, 'purchase'), id: 'irs' }]
  try {
    assert.equal(applyKindCorrections(fresh(), file), 0, 'no file corrects nothing')
    fs.writeFileSync(file, JSON.stringify({ version: 1, rows: { credit: { kind: 'refund', note: 'statement credit' }, irs: { kind: 'tax' } } }))
    const rows = fresh()
    assert.equal(applyKindCorrections(rows, file), 2)
    assert.deepEqual(rows.map(item => item.kind), ['refund', 'tax'])
    for (const bad of [{ missing: { kind: 'tax' } }, { credit: { kind: 'purchase' } }, { irs: { kind: 'refund' } },
      { irs: { kind: 'gift' } }, { irs: { kind: 'tax', extra: 1 } }]) {
      fs.writeFileSync(file, JSON.stringify({ version: 1, rows: bad }))
      assert.throws(() => applyKindCorrections(fresh(), file), /invalid_kind_corrections/)
    }
    fs.writeFileSync(file, '{')
    assert.throws(() => applyKindCorrections(fresh(), file))
  } finally {
    fs.rmSync(folder, { recursive: true, force: true })
  }
})

test('every review list offers tax and every catalog names it', () => {
  assert.ok(batchKinds.includes('tax') && reviewOutcomes.includes('tax'))
  for (const language of ['en', 'ko'] as const) {
    assert.ok(spendingBatchReviewCopy[language].kinds.tax)
    assert.ok(spendingOwnerReviewCopy[language].outcomes.tax)
    const copy = getPageCopy('spending', language)
    assert.ok(copy.kinds.tax && copy.taxesApart('$75.00').includes('$75.00'))
  }
})

test('the page applies corrections beside the publication and leaves the published kinds alone', () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'kind-published-'))
  const published = path.join(folder, 'spending-readonly')
  fs.mkdirSync(published)
  const snapshot = path.join(published, 'snapshot.json')
  const bytes = JSON.stringify({ version: 1, asOf: '2026-08-10', accounts: {}, snapshot: {
    rows: [{ ...row('2026-07-02', 1317, 'other'), id: 'credit' }, { ...row('2026-07-03', -6100, 'purchase'), id: 'irs' }],
    coverage: [], holds: [], reviewIncomplete: false } })
  fs.writeFileSync(snapshot, bytes)
  const saved = { ...process.env }
  Object.assign(process.env, { NODE_ENV: 'production', FINANCE_MODE: 'private', FINANCE_RECORDS_DIR: folder, FINANCE_STATE_DIR: folder })
  try {
    const kinds = () => {
      const pilot = loadSpendingPilot()
      return pilot.status === 'available' ? pilot.snapshot.rows.map(item => item.kind) : pilot.status
    }
    assert.deepEqual(kinds(), ['other', 'purchase'], 'no file corrects nothing')
    fs.writeFileSync(path.join(published, 'kind-corrections.json'), JSON.stringify({ version: 1, rows: { credit: { kind: 'refund' }, irs: { kind: 'tax' } } }))
    assert.deepEqual(kinds(), ['refund', 'tax'])
    assert.equal(fs.readFileSync(snapshot, 'utf8'), bytes, 'the publication keeps the ledger kinds')
    fs.writeFileSync(path.join(published, 'kind-corrections.json'), JSON.stringify({ version: 1, rows: { gone: { kind: 'tax' } } }))
    assert.equal(kinds(), 'unavailable', 'a doubtful correction shows nothing rather than half of it')
  } finally {
    for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key]
    Object.assign(process.env, saved)
    fs.rmSync(folder, { recursive: true, force: true })
  }
})
