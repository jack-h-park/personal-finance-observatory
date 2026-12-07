import { strict as assert } from 'node:assert'
import { test } from 'node:test'

import { fmtPct } from '@/lib/format'
import { fractionPct, isSecurityNotNamed } from '@/lib/cash-inflow-format'
import { cashInflow } from '@/lib/ui-copy/pages/cashInflow'

test('a share is shown as a percent, not a fraction', () => {
  assert.equal(fmtPct(fractionPct(6000000 / 6200000)), fmtPct(96.7741935483871))
  assert.match(fmtPct(fractionPct(0.971)), /^97\.1/)
})

test('a missing share stays null', () => {
  assert.equal(fractionPct(null), null)
  assert.equal(fractionPct(undefined), null)
})

test('the yearly partial-period note describes the completed-month comparison', () => {
  assert.match(cashInflow.en.partialNote('2026'), /The change and monthly averages above use completed months/)
  assert.match(cashInflow.ko.partialNote('2026'), /위 증감과 월평균은 완료된 달만 셉니다/)
})

test('a dividend the source names no security for is marked, and other blank rows are not', () => {
  const row = { source: 'dividend', category: 'dividend', label: '', ticker: '' } as const
  assert.equal(isSecurityNotNamed(row), true)
  assert.equal(isSecurityNotNamed({ ...row, ticker: null }), true)
  // Either one identifies the security.
  assert.equal(isSecurityNotNamed({ ...row, label: 'NAVER' }), false)
  assert.equal(isSecurityNotNamed({ ...row, ticker: '035420' }), false)
  // Deposit interest has no security to name, and a bank credit is not a dividend row.
  assert.equal(isSecurityNotNamed({ ...row, category: 'interest' }), false)
  assert.equal(isSecurityNotNamed({ ...row, source: 'bank' }), false)
})
