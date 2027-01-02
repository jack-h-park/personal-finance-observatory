import assert from 'node:assert/strict'
import { applyAllocations, type AllocationPart } from '../lib/domain/spending-allocation'
import test from 'node:test'
import {
  BANK_OUTFLOW_COUNTED,
  cashFlow,
  cashFlowWindow,
  resolveCashFlowPeriod,
  type BankOutflow,
  type IncomeMonth,
  type StatementReach,
} from '../lib/domain/cash-flow'
import type { HouseholdMonth } from '../lib/domain/household-pool'
import type { SpendingFxRate, SpendingViewRow } from '../lib/domain/spending-view'

let seq = 0
const ledger = (date: string, amountMinor: number, kind: SpendingViewRow['kind'] = 'purchase', currency: 'KRW' | 'USD' = 'KRW', postedDate = date): SpendingViewRow => ({
  id: `l${++seq}`, accountId: 'a', postedDate, activityDate: date, currency, amountMinor, kind, description: 'x',
})
const outflow = (date: string, amount: number, category: string, currency: 'KRW' | 'USD' = 'KRW', converted: number | null = amount): BankOutflow => ({
  date, currency, amount, category, converted,
})
const income = (month: string, parts: Partial<IncomeMonth> = {}): IncomeMonth => ({
  month, earned: 0, financial: 0, other: 0, reimbursement: 0, ...parts,
})
const noRates = new Map<string, SpendingFxRate>()

const oneMonth = { start: '2026-03', end: '2026-03', months: ['2026-03'] }
function run(overrides: Partial<Parameters<typeof cashFlow>[0]> = {}) {
  return cashFlow({
    window: oneMonth,
    today: '2026-12-07',
    display: 'KRW',
    income: [],
    outflows: [],
    spending: { rows: [], rates: noRates, asOf: null },
    household: [],
    householdRate: () => null,
    statements: [],
    ...overrides,
  })
}
const spending = (rows: SpendingViewRow[], asOf: string | null = null) => ({ rows, rates: noRates, asOf })

test('windows', () => {
  const today = '2026-12-07'
  assert.deepEqual(cashFlowWindow('thisMonth', today).months, ['2026-12'])
  assert.deepEqual(cashFlowWindow('lastMonth', today).months, ['2026-11'])
  assert.deepEqual(cashFlowWindow('3m', today), { start: '2026-10', end: '2026-12', months: ['2026-10', '2026-11', '2026-12'] })
  const twelve = cashFlowWindow('12m', today)
  assert.equal(twelve.start, '2026-01')
  assert.equal(twelve.end, '2026-12')
  assert.equal(twelve.months.length, 12)
  const ytd = cashFlowWindow('ytd', today)
  assert.deepEqual([ytd.start, ytd.end, ytd.months.length], ['2026-01', '2026-12', 12])
  const lastYear = cashFlowWindow('lastYear', today)
  assert.deepEqual([lastYear.start, lastYear.end, lastYear.months.length], ['2025-01', '2025-12', 12])
  assert.deepEqual(cashFlowWindow('lastMonth', '2026-01-15').months, ['2025-12'])
  assert.deepEqual(cashFlowWindow('ytd', '2026-01-15').months, ['2026-01'])
  assert.deepEqual(cashFlowWindow('12m', '2026-01-15').months[0], '2025-02')
})

test('resolveCashFlowPeriod', () => {
  assert.equal(resolveCashFlowPeriod(undefined), '12m')
  assert.equal(resolveCashFlowPeriod('bogus'), '12m')
  assert.equal(resolveCashFlowPeriod('lastMonth'), 'lastMonth')
})

test('BANK_OUTFLOW_COUNTED matches the ingest script', async () => {
  const shape = await import('../scripts/bank-inflow-rules.mjs')
  assert.deepEqual([...BANK_OUTFLOW_COUNTED], shape.BANK_OUTFLOW_COUNTED)
})

test('left over is income minus expenses, signed', () => {
  const base = { income: [income('2026-03', { earned: 5000 })], spending: spending([ledger('2026-03-10', -2000)]) }
  const positive = run({ ...base, outflows: [outflow('2026-03-01', 1500, 'rent')] })
  assert.equal(positive.months[0].leftOver, 1500)
  assert.equal(positive.totals.leftOver, 1500)
  assert.equal(positive.totals.income, 5000)
  assert.equal(positive.totals.expenses, 3500)
  const negative = run({ ...base, outflows: [outflow('2026-03-01', 4000, 'rent')] })
  assert.equal(negative.months[0].leftOver, -1000)
  assert.equal(negative.totals.leftOver, -1000)
})

test('a card bill counts, a card payment does not', () => {
  const result = run({
    spending: spending([ledger('2026-03-10', -300)]),
    outflows: [outflow('2026-03-15', 300, 'card_payment'), outflow('2026-03-16', 200, 'card_bill')],
  })
  assert.equal(result.months[0].expenseParts.consumption, 500)
  assert.equal(result.totals.expenses, 500)
  assert.equal(result.droppedOverlaps, 0)
})

test('living counts as consumption; purchase, transfer and household outflows add nothing', () => {
  const result = run({
    outflows: [
      outflow('2026-03-02', 80, 'living'),
      outflow('2026-03-03', 1000, 'purchase'),
      outflow('2026-03-04', 2000, 'transfer'),
      outflow('2026-03-05', 3000, 'household'),
    ],
  })
  assert.equal(result.totals.expenseParts.consumption, 80)
  assert.equal(result.totals.expenses, 80)
})

test('refunds net against purchases and fees by activity month, and later rows are ignored', () => {
  const result = run({
    today: '2026-03-20',
    spending: spending([ledger('2026-03-10', -1000), ledger('2026-03-11', 250, 'refund'), ledger('2026-03-12', -50, 'fee'), ledger('2026-03-21', -999)]),
  })
  // A card fee is spending; the row after today is not.
  assert.equal(result.totals.expenseParts.consumption, 800)
})

test('reimbursement reduces consumption', () => {
  const result = run({
    income: [income('2026-03', { reimbursement: 400 })],
    spending: spending([ledger('2026-03-10', -1000)]),
  })
  assert.equal(result.months[0].expenseParts.consumption, 600)
  assert.equal(result.months[0].income, 0)
  assert.equal(result.totals.income, 0)
})

test('the reimbursement offset is its own figure, per month and in total; consumption stays net of it', () => {
  const window = { start: '2026-02', end: '2026-03', months: ['2026-02', '2026-03'] }
  const result = run({
    window,
    display: 'USD',
    income: [income('2026-02', { reimbursement: 0.1 }), income('2026-03', { reimbursement: 0.2 })],
    spending: spending([ledger('2026-03-10', -100, 'purchase', 'USD')]),
  })
  assert.deepEqual(result.months.map((m) => m.reimbursement), [0.1, 0.2])
  assert.equal(result.totals.reimbursement, 0.3)
  assert.equal(result.totals.expenseParts.consumption, 0.7)
  assert.equal(result.totals.expenses, 0.7)
})

test('an overlapping ledger purchase is dropped once', () => {
  const insurance = outflow('2026-03-03', 120, 'insurance', 'USD', 120)
  const usd = (postedDate: string) => ledger(postedDate, -12000, 'purchase', 'USD', postedDate)
  const once = run({ display: 'USD', outflows: [insurance], spending: spending([usd('2026-03-05')]) })
  assert.equal(once.totals.expenseParts.insurance, 120)
  assert.equal(once.totals.expenseParts.consumption, 0)
  assert.equal(once.droppedOverlaps, 1)

  const twice = run({ display: 'USD', outflows: [insurance], spending: spending([usd('2026-03-05'), usd('2026-03-05')]) })
  assert.equal(twice.totals.expenseParts.consumption, 120)
  assert.equal(twice.droppedOverlaps, 1)
})

test('a purchase with part of it excluded still pairs with the bank outflow that paid it', () => {
  const insurance = outflow('2026-03-03', 120, 'insurance', 'USD', 120)
  const edited = { ...ledger('2026-03-05', -9000, 'purchase', 'USD', '2026-03-05'), ledgerAmountMinor: -12000 }
  const result = run({ display: 'USD', outflows: [insurance], spending: spending([edited]) })
  assert.equal(result.totals.expenseParts.consumption, 0)
  assert.equal(result.totals.expenseParts.insurance, 90)
  assert.equal(result.droppedOverlaps, 1)
})

test('overlap pairs the nearest date first and ignores other currencies, amounts and distant dates', () => {
  const rent = outflow('2026-03-10', 500, 'rent')
  const result = run({
    outflows: [rent],
    spending: spending([
      ledger('2026-03-07', -500),                       // three days before: a candidate
      ledger('2026-03-11', -500),                       // one day after: nearest, dropped
      ledger('2026-03-14', -500),                       // four days after: out of reach
      ledger('2026-03-10', -501),                       // different amount
      ledger('2026-03-10', 500, 'refund'),              // a refund, never paired
    ]),
  })
  assert.equal(result.droppedOverlaps, 1)
  // kept: -500 (03-07), -500 (03-14), -501, refund +500 → 500 + 500 + 501 - 500
  assert.equal(result.totals.expenseParts.consumption, 1001)
  assert.equal(result.totals.expenseParts.rent, 500)
})

test('a non-counted outflow never drops a ledger purchase', () => {
  const result = run({
    outflows: [outflow('2026-03-10', 500, 'card_payment'), outflow('2026-03-10', 500, 'unclassified')],
    spending: spending([ledger('2026-03-10', -500)]),
  })
  assert.equal(result.droppedOverlaps, 0)
  assert.equal(result.totals.expenseParts.consumption, 500)
})

test('an outflow without a rate never drops its ledger purchase, which counts at its own rate', () => {
  const result = run({
    outflows: [outflow('2026-03-10', 500, 'rent', 'KRW', null)],
    spending: spending([ledger('2026-03-10', -500)]),
  })
  assert.equal(result.droppedOverlaps, 0)
  assert.equal(result.totals.expenseParts.consumption, 500)
  assert.equal(result.totals.expenseParts.rent, 0)
  assert.equal(result.missingFx, 1)
})

test('household parts', () => {
  const household: HouseholdMonth[] = [{ month: '2026-03', currency: 'KRW', unreturned: 700, excessIncome: 50, pending: 30 }]
  const result = run({ household })
  assert.equal(result.months[0].expenseParts.household, 700)
  assert.equal(result.months[0].incomeParts.householdExcess, 50)
  assert.equal(result.months[0].income, 50)
  assert.equal(result.pendingHousehold, 30)
  assert.equal(result.totals.expenses, 700)
})

test('household in another currency converts with householdRate, and is counted when it cannot', () => {
  const household: HouseholdMonth[] = [{ month: '2026-03', currency: 'USD', unreturned: 10, excessIncome: 0, pending: 0 }]
  const converted = run({ household, householdRate: (currency, month) => (currency === 'USD' && month === '2026-03' ? 1400 : null) })
  assert.equal(converted.totals.expenseParts.household, 14000)
  assert.equal(converted.missingFx, 0)
  const missing = run({ household })
  assert.equal(missing.totals.expenseParts.household, 0)
  assert.equal(missing.missingFx, 1)
})

test('unclassified is a gap, not an expense', () => {
  const result = run({ outflows: [outflow('2026-03-05', 900, 'unclassified')] })
  assert.equal(result.totals.expenses, 0)
  assert.deepEqual(result.unclassified, { count: 1, amount: 900 })
})

test('rows outside the window are left out', () => {
  const result = run({
    income: [income('2026-02', { earned: 100 })],
    outflows: [outflow('2026-04-01', 900, 'unclassified'), outflow('2026-02-28', 50, 'tax')],
    spending: spending([ledger('2026-04-01', -10)]),
  })
  assert.equal(result.totals.income, 0)
  assert.equal(result.totals.expenses, 0)
  assert.deepEqual(result.unclassified, { count: 0, amount: 0 })
})

test('a quiet account does not hold back the date', () => {
  const statements: StatementReach[] = [
    { account: 'a', reach: '2026-11-30' },
    { account: 'b', reach: '2026-11-20' },
    { account: 'c', reach: '2026-06-30' },
  ]
  const window = { start: '2026-10', end: '2026-12', months: ['2026-10', '2026-11', '2026-12'] }
  const result = run({ window, statements, spending: spending([], '2026-11-25') })
  assert.equal(result.completeThrough, '2026-11-20')
  assert.deepEqual(result.quietAccounts, [{ account: 'c', reach: '2026-06-30' }])
  const complete = Object.fromEntries(result.months.map((m) => [m.month, m.complete]))
  assert.deepEqual(complete, { '2026-10': true, '2026-11': false, '2026-12': false })
})

test('spending asOf can be the earliest reach; nothing known means no date', () => {
  const statements: StatementReach[] = [{ account: 'a', reach: '2026-11-30' }]
  assert.equal(run({ statements, spending: spending([], '2026-10-31') }).completeThrough, '2026-10-31')
  assert.equal(run({ statements, spending: null }).completeThrough, '2026-11-30')
  const none = run()
  assert.equal(none.completeThrough, null)
  assert.equal(none.months[0].complete, false)
})

test('months that end before the ledger starts are incomplete', () => {
  const window = { start: '2026-01', end: '2026-04', months: ['2026-01', '2026-02', '2026-03', '2026-04'] }
  const result = run({ window, spending: { rows: [], rates: noRates, asOf: '2026-11-30', firstDate: '2026-02-15' } })
  const complete = Object.fromEntries(result.months.map((m) => [m.month, m.complete]))
  assert.deepEqual(complete, { '2026-01': false, '2026-02': true, '2026-03': true, '2026-04': true })
  const noFirst = run({ window, spending: spending([], '2026-11-30') })
  assert.ok(noFirst.months.every((m) => m.complete))
})

test('spending unavailable', () => {
  const result = run({
    spending: null,
    income: [income('2026-03', { earned: 1000 })],
    outflows: [outflow('2026-03-01', 300, 'rent')],
  })
  assert.equal(result.totals.expenses, null)
  assert.equal(result.totals.leftOver, null)
  assert.equal(result.totals.expenseParts.consumption, null)
  assert.equal(result.months[0].expenses, null)
  assert.equal(result.months[0].leftOver, null)
  assert.equal(result.months[0].expenseParts.consumption, null)
  assert.equal(result.totals.expenseParts.rent, 300)
  assert.equal(result.totals.income, 1000)
})

test('a row without a rate is left out and counted', () => {
  const result = run({ outflows: [outflow('2026-03-01', 50, 'tax', 'USD', null), outflow('2026-03-01', 70, 'unclassified', 'USD', null)] })
  assert.equal(result.totals.expenseParts.tax, 0)
  assert.equal(result.totals.expenses, 0)
  assert.equal(result.missingFx, 2)
  assert.deepEqual(result.unclassified, { count: 1, amount: 0 })
})

test('a ledger row without a rate is left out and counted, as in sumSpendingWindow', () => {
  const result = run({ spending: spending([ledger('2026-03-10', -1000, 'purchase', 'USD')]) })
  assert.equal(result.totals.expenseParts.consumption, 0)
  assert.equal(result.missingFx, 1)
})

test('USD view sums without float residue', () => {
  const rows = [ledger('2026-03-01', -10, 'purchase', 'USD'), ledger('2026-03-02', -20, 'purchase', 'USD')]
  const result = run({ display: 'USD', spending: spending(rows), income: [income('2026-03', { earned: 0.3 })] })
  assert.equal(result.totals.expenseParts.consumption, 0.3)
  assert.equal(result.totals.leftOver, 0)
  assert.ok(!Object.is(result.totals.leftOver, -0))
})

test('totals add the months, ascending', () => {
  const window = { start: '2026-02', end: '2026-03', months: ['2026-02', '2026-03'] }
  const result = run({
    window,
    income: [income('2026-03', { earned: 10, financial: 2, other: 1 }), income('2026-02', { earned: 20 })],
    outflows: [outflow('2026-02-10', 5, 'loan'), outflow('2026-03-10', 7, 'loan')],
  })
  assert.deepEqual(result.months.map((m) => m.month), ['2026-02', '2026-03'])
  assert.deepEqual(result.totals.incomeParts, { earned: 30, financial: 2, other: 1, householdExcess: 0 })
  assert.equal(result.totals.income, 33)
  assert.equal(result.totals.expenseParts.loan, 12)
  assert.equal(result.totals.leftOver, 21)
})

test('an excluded amount also leaves the bank outflow that paid the purchase', () => {
  const insurance = outflow('2026-03-01', 120, 'insurance', 'USD', 120)
  const paid = (parts: AllocationPart[], date = '2026-03-02') => {
    const rows = [ledger(date, -12000, 'purchase', 'USD', date)]
    applyAllocations(rows, [{ transactionId: rows[0].id, ledgerAmountMinor: -12000, actor: 'owner', parts }])
    return run({ display: 'USD', outflows: [insurance], spending: spending(rows) })
  }
  const some: AllocationPart[] = [{ category: 'food', amountMinor: -9000 }, { category: 'excluded', amountMinor: -3000 }]
  const all: AllocationPart[] = [{ category: 'excluded', amountMinor: -12000 }]

  assert.equal(paid(some).totals.expenses, 90)
  assert.equal(paid(some).totals.expenseParts.insurance, 90)
  assert.equal(paid(all).totals.expenses, 0)
  assert.equal(paid(all).droppedOverlaps, 0)
  // The purchase date may fall outside the window its debit is counted in.
  assert.equal(paid(some, '2026-02-28').totals.expenses, 90)
  assert.equal(paid(all, '2026-02-28').totals.expenses, 0)
})
