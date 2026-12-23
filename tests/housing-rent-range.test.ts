import assert from 'node:assert/strict'
import test from 'node:test'
import { rentCapacity, type CapacityMonth } from '../lib/housing/affordable'
import { incentiveSpread, rangePosition, rentRange, withAverageIncentive } from '../lib/housing/rent-range'

// Invented figures only.

const RULE = { pattern: 'year-end', month: 1 }
const bonus = (date: string, amount: number, label = 'EXAMPLE YEAR-END INCENTIVE', category = 'bonus') => ({ date, category, label, amount })
const PAID = [bonus('2023-01-31', 12_000_000), bonus('2024-01-31', 36_000_000), bonus('2025-01-24', 24_000_000)]

test('the spread is the average, lowest and highest incentive, a year’s deposits taken together', () => {
  assert.deepEqual(incentiveSpread(PAID, RULE), { payments: 3, averageKrw: 24_000_000, low: { year: 2023, krw: 12_000_000 }, high: { year: 2024, krw: 36_000_000 } })
  const split = [bonus('2023-01-10', 5_000_000), bonus('2023-01-31', 7_000_000), PAID[1]]
  assert.deepEqual(incentiveSpread(split, RULE)?.low, { year: 2023, krw: 12_000_000 })
})

test('only the rule’s bonus in the rule’s month counts, and one year alone is no spread', () => {
  const others = [bonus('2022-01-31', 1, 'EXAMPLE HOLIDAY'), bonus('2022-03-31', 1), bonus('2022-01-31', 1, 'EXAMPLE YEAR-END PAYROLL', 'salary')]
  assert.equal(incentiveSpread([...others, ...PAID], RULE)?.payments, 3)
  assert.equal(incentiveSpread([PAID[0]], RULE), null)
  assert.equal(incentiveSpread(PAID, null), null)
})

test('the average incentive takes the place of the year’s own, in the month it is paid', () => {
  const months = [{ month: '2023-01', earned: 41_000_000, salary: 5_000_000, payouts: 0 }, { month: '2023-02', earned: 5_000_000, salary: 5_000_000, payouts: 0 }]
  const out = withAverageIncentive(months, incentiveSpread(PAID, RULE)!, 36_000_000, 1)
  assert.deepEqual(out.map((m) => m.earned), [29_000_000, 5_000_000])
})

// A year on the average incentive: 5M salary a month, 2M a month of incentive, 1M financial, 4M spent.
const MONTHS: CapacityMonth[] = Array.from({ length: 12 }, (_, i) => ({
  month: `2023-${String(i + 1).padStart(2, '0')}`, earned: 5_000_000 + (i === 0 ? 24_000_000 : 0), salary: 5_000_000, payouts: 0, financial: 1_000_000, expenses: 4_000_000, counted: true,
}))
const capacity = rentCapacity(MONTHS, { ratioPct: 25, expectedSpendKrw: null })

test('each case moves the average by its own incentive, a month', () => {
  const r = rentRange(capacity, incentiveSpread(PAID, RULE))!
  assert.deepEqual(r.cases, [
    { key: 'ordinary', spentKrw: 2_000_000, reinvestedKrw: 1_000_000 },
    { key: 'low', spentKrw: 3_000_000, reinvestedKrw: 2_000_000 },
    { key: 'average', spentKrw: 4_000_000, reinvestedKrw: 3_000_000 },
    { key: 'high', spentKrw: 5_000_000, reinvestedKrw: 4_000_000 },
  ])
  // From the lowest incentive with financial income reinvested, to the average with it spent.
  assert.deepEqual([r.lowKrw, r.highKrw], [2_000_000, 4_000_000])
})

test('with no spread the range is financial income reinvested to spent', () => {
  const r = rentRange(capacity, null)!
  assert.deepEqual(r.cases.map((c) => c.key), ['ordinary', 'average'])
  assert.deepEqual([r.lowKrw, r.highKrw], [3_000_000, 4_000_000])
})

test('the low end is never below nothing, and with no rent covered there is no range', () => {
  const spend = (krw: number) => rentRange(rentCapacity(MONTHS, { ratioPct: 25, expectedSpendKrw: krw }), incentiveSpread(PAID, RULE))
  assert.deepEqual([spend(7_000_000)!.lowKrw, spend(7_000_000)!.highKrw], [0, 1_000_000])
  assert.equal(spend(9_000_000), null)
  assert.equal(rentRange(rentCapacity(MONTHS.map((m) => ({ ...m, expenses: null })), { ratioPct: 25, expectedSpendKrw: null }), null), null)
})

test('a cost is below, within or above the range, and says how far outside it is', () => {
  const range = { lowKrw: 2_000_000, highKrw: 4_000_000 }
  assert.deepEqual(rangePosition(1_500_000, range), { kind: 'below', gapKrw: 500_000 })
  for (const cost of [2_000_000, 3_000_000, 4_000_000]) assert.deepEqual(rangePosition(cost, range), { kind: 'within', gapKrw: 0 })
  assert.deepEqual(rangePosition(4_700_000, range), { kind: 'above', gapKrw: 700_000 })
})
