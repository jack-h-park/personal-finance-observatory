import assert from 'node:assert/strict'
import test from 'node:test'
import { buildReturnsTable, listingMarket, periodStart, type PensionInput, type ReturnsInput, type RowKey } from '@/lib/investment-returns'

// Invented figures; the repository is public.

const TODAY = '2026-10-08'
const empty: ReturnsInput = { asOf: TODAY, now: [], base: null, sales: [], income: [], gold: null, pensions: [], missingDisposalMarkets: [] }
const row = (table: ReturnType<typeof buildReturnsTable>, key: RowKey) => {
  const found = table.rows.find((r) => r.key === key)
  assert.ok(found, `no ${key} row`)
  return found
}
const pension = (over: Partial<PensionInput> = {}): PensionInput => ({
  wrapper: 'irp',
  confirmed: true,
  valueKrw: 1300,
  costKrw: 1100,
  holdingWithoutCost: false,
  asOf: TODAY,
  flows: [{ date: '2024-01-02', kind: 'contribution', amountKrw: 1000 }],
  points: [{ date: '2024-12-31', valueKrw: 1050 }],
  ...over,
})
const sale = (market: 'KR' | 'US' | 'CRYPTO', soldDate: string, costKrw: number, realizedKrw: number, ticker = '000000') => ({
  market, ticker, currency: 'KRW', soldDate, costKrw, realizedKrw,
})

test('listing market: Korean codes carry digits, a lettered ticker filed under KR is US', () => {
  assert.equal(listingMarket('KR', 'AAA'), 'US')
  assert.equal(listingMarket('KR', 'BRK.B'), 'US')
  assert.equal(listingMarket('KR', '005930'), 'KR')
  assert.equal(listingMarket('KR', '0000D0'), 'KR')
  assert.equal(listingMarket('CRYPTO', 'BTC'), 'CRYPTO')
  assert.equal(listingMarket('KR', null, 'USD'), 'US')
  assert.equal(listingMarket('KR', null, 'KRW'), 'KR')
})

test('period starts are month ends', () => {
  assert.equal(periodStart('ytd', TODAY), '2025-12-31')
  assert.equal(periodStart('1y', TODAY), '2025-10-31')
  assert.equal(periodStart('3y', TODAY), '2023-10-31')
  assert.equal(periodStart('all', TODAY), null)
})

test('a US ticker filed under KR lands in US stocks in every column', () => {
  const table = buildReturnsTable({
    ...empty,
    now: [{ market: 'KR', ticker: 'AAA', costKrw: 100, marketValueKrw: 130 }],
    sales: [sale('KR', '2025-02-01', 50, 10, 'AAA')],
    income: [{ market: 'KR', ticker: 'AAA', currency: 'USD', date: '2025-03-01', amountKrw: 5 }],
  }, 'all', TODAY)
  const us = row(table, 'US')
  assert.deepEqual([us.unrealized, us.realized, us.income, us.principal, us.value, us.total, us.returnPct], [30, 10, 5, 150, 130, 45, 30])
  assert.equal(row(table, 'KR').total, null)
  assert.equal(row(table, 'KR').reason, 'no_data')
})

test('a sold-out class keeps its realized gain and income', () => {
  const table = buildReturnsTable({
    ...empty,
    sales: [sale('CRYPTO', '2025-02-01', 100, -20, 'BTC')],
    income: [{ market: 'CRYPTO', ticker: 'BTC', currency: 'KRW', date: '2025-03-01', amountKrw: 5 }],
  }, 'all', TODAY)
  const crypto = row(table, 'CRYPTO')
  assert.deepEqual([crypto.unrealized, crypto.total, crypto.principal, crypto.value], [0, -15, 100, 0])
})

test('a period before history is unavailable, not a lifetime gain', () => {
  const table = buildReturnsTable({ ...empty, now: [{ market: 'KR', ticker: '000000', costKrw: 100, marketValueKrw: 130 }] }, '3y', TODAY)
  const kr = row(table, 'KR')
  assert.deepEqual([kr.unrealized, kr.total, kr.reason], [null, null, 'no_history'])
  assert.ok(table.total.omitted.includes('KR'))
})

test('a period takes the change in unrealized and flows after its start through asOf', () => {
  const table = buildReturnsTable({
    ...empty,
    now: [{ market: 'KR', ticker: '000000', costKrw: 100, marketValueKrw: 130 }],
    base: [{ market: 'KR', ticker: '000000', costKrw: 100, marketValueKrw: 120 }],
    sales: [sale('KR', '2025-12-31', 10, 1000), sale('KR', '2026-01-01', 10, 3), sale('KR', TODAY, 10, 4), sale('KR', '2026-10-09', 10, 1000)],
  }, 'ytd', TODAY)
  const kr = row(table, 'KR')
  assert.deepEqual([kr.unrealized, kr.realized, kr.total, kr.principal, kr.returnPct], [10, 7, 17, null, null])
})

test('an unpriced position marks the row partial and leaves it out of the principal', () => {
  const table = buildReturnsTable({
    ...empty,
    now: [
      { market: 'KR', ticker: '000000', costKrw: 100, marketValueKrw: 130 },
      { market: 'KR', ticker: '000001', costKrw: 900, marketValueKrw: null },
    ],
    missingDisposalMarkets: ['KR'],
  }, 'all', TODAY)
  const kr = row(table, 'KR')
  assert.deepEqual([kr.unrealized, kr.principal, kr.gaps], [30, 100, ['unpriced', 'missing_disposal']])
  assert.deepEqual(table.total.gaps, ['unpriced', 'missing_disposal'])
})

test('physical gold is its own row', () => {
  const table = buildReturnsTable({
    ...empty,
    gold: { now: { cost: 100, pricedCost: 100, marketValue: 140 }, base: null, sales: [sale('KR', '2025-01-01', 50, 10, 'GOLD')] },
  }, 'all', TODAY)
  const gold = row(table, 'GOLD')
  assert.deepEqual([gold.unrealized, gold.realized, gold.principal, gold.total], [40, 10, 150, 50])
})

test('pension all time splits unrealized from what happened inside the account', () => {
  const irp = row(buildReturnsTable({ ...empty, pensions: [pension()] }, 'all', TODAY), 'IRP')
  assert.deepEqual([irp.value, irp.principal, irp.total, irp.unrealized, irp.insideAccount, irp.realized, irp.returnPct], [1300, 1000, 300, 200, 100, null, 30])
})

test('an unconfirmed pension account keeps value and unrealized only', () => {
  const irp = row(buildReturnsTable({ ...empty, pensions: [pension({ confirmed: false })] }, 'all', TODAY), 'IRP')
  assert.deepEqual([irp.value, irp.unrealized, irp.total, irp.insideAccount, irp.principal, irp.returnPct, irp.reason], [1300, 200, null, null, null, null, 'contributions_incomplete'])
})

test('records that start after the first value point are incomplete even when confirmed', () => {
  const late = pension({ flows: [{ date: '2025-01-02', kind: 'contribution', amountKrw: 1000 }] })
  assert.equal(row(buildReturnsTable({ ...empty, pensions: [late] }, 'all', TODAY), 'IRP').reason, 'contributions_incomplete')
})

test('a holding with no cost makes pension unrealized unavailable', () => {
  const irp = row(buildReturnsTable({ ...empty, pensions: [pension({ holdingWithoutCost: true })] }, 'all', TODAY), 'IRP')
  assert.deepEqual([irp.unrealized, irp.total, irp.insideAccount, irp.gaps], [null, 300, 300, ['no_cost']])
})

test('flows after the holdings snapshot are not counted, and withdrawals reduce money in', () => {
  const account = pension({
    asOf: '2026-06-30',
    flows: [
      { date: '2024-01-02', kind: 'contribution', amountKrw: 1000 },
      { date: '2025-01-02', kind: 'withdrawal', amountKrw: 100 },
      { date: '2026-07-01', kind: 'contribution', amountKrw: 500 },
    ],
  })
  assert.equal(row(buildReturnsTable({ ...empty, pensions: [account] }, 'all', TODAY), 'IRP').principal, 900)
})

test('a pension period has only a total, from the start value', () => {
  const account = pension({
    flows: [
      { date: '2024-01-02', kind: 'contribution', amountKrw: 1000 },
      { date: '2026-03-02', kind: 'contribution', amountKrw: 100 },
    ],
    points: [{ date: '2024-12-31', valueKrw: 1050 }, { date: '2025-12-31', valueKrw: 1150 }],
  })
  const irp = row(buildReturnsTable({ ...empty, pensions: [account] }, 'ytd', TODAY), 'IRP')
  assert.deepEqual([irp.total, irp.insideAccount, irp.unrealized, irp.returnPct], [50, 50, null, null])
})

test('a pension start value older than 13 months before the start is no history', () => {
  const irp = row(buildReturnsTable({ ...empty, pensions: [pension({ points: [{ date: '2023-12-31', valueKrw: 900 }], flows: [{ date: '2023-01-02', kind: 'contribution', amountKrw: 800 }] })] }, 'ytd', TODAY), 'IRP')
  assert.deepEqual([irp.total, irp.reason], [null, 'no_history'])
})

test('one incomplete account makes its whole wrapper row incomplete', () => {
  const irp = row(buildReturnsTable({ ...empty, pensions: [pension(), pension({ confirmed: false })] }, 'all', TODAY), 'IRP')
  assert.deepEqual([irp.value, irp.total], [2600, null])
})

test('rows come in order, headline parts add up and omitted rows are named', () => {
  const table = buildReturnsTable({
    ...empty,
    now: [{ market: 'KR', ticker: '000000', costKrw: 100, marketValueKrw: 130 }],
    sales: [sale('KR', '2025-02-01', 50, 10)],
    income: [{ market: 'KR', ticker: '000000', currency: 'KRW', date: '2025-03-01', amountKrw: 5 }],
    pensions: [pension(), pension({ wrapper: 'pension_savings', confirmed: false })],
  }, 'all', TODAY)
  assert.deepEqual(table.rows.map((r) => r.key), ['KR', 'US', 'CRYPTO', 'GOLD', 'PENSION_SAVINGS', 'IRP'])
  const { headline } = table
  assert.deepEqual(headline, { realized: 10, unrealized: 230, income: 5, insideAccounts: 100, total: 345 })
  assert.deepEqual(table.total.omitted, ['PENSION_SAVINGS'])
  assert.equal(table.total.total, 345)
  assert.equal(table.total.principal, 1150)
  assert.equal(table.total.returnPct, (345 / 1150) * 100)
})

const pos = (ticker: string, costKrw: number, marketValueKrw: number | null) => ({ market: 'KR' as const, ticker, costKrw, marketValueKrw })

test('a security with no price at the start is left out of the period change, not counted as all gain', () => {
  const table = buildReturnsTable({ ...empty, now: [pos('000000', 100, 500), pos('111111', 100, 130)], base: [pos('000000', 100, null), pos('111111', 100, 110)] }, 'ytd', TODAY)
  const kr = row(table, 'KR')
  assert.deepEqual([kr.unrealized, kr.value, kr.gaps], [20, 630, ['unpriced']])
})

test('selling a security that had no price at the start leaves the period total unavailable', () => {
  const table = buildReturnsTable({ ...empty, base: [pos('000000', 100, null)], sales: [sale('KR', '2026-03-01', 100, 400)] }, 'ytd', TODAY)
  const kr = row(table, 'KR')
  assert.deepEqual([kr.total, kr.unrealized, kr.reason], [null, null, 'no_history'])
})

test('gold with no price at the start has no period change', () => {
  const table = buildReturnsTable({ ...empty, gold: { now: { cost: 100, pricedCost: 100, marketValue: 500 }, base: { cost: 100, pricedCost: 0, marketValue: 0 }, sales: [] } }, 'ytd', TODAY)
  assert.deepEqual([row(table, 'GOLD').total, row(table, 'GOLD').reason], [null, 'no_history'])
})

test('a holding with no cost is named, and its value is not counted as gain', () => {
  const table = buildReturnsTable({ ...empty, now: [pos('000000', 0, 500), pos('111111', 100, 130)] }, 'all', TODAY)
  const kr = row(table, 'KR')
  assert.deepEqual([kr.unrealized, kr.value, kr.principal, kr.gaps], [30, 630, 100, ['no_cost']])
})

test('a pension account closed before the period, or opened inside it, does not block the row', () => {
  const closed = pension({ valueKrw: 0, costKrw: 0, points: [], flows: [{ date: '2021-01-02', kind: 'contribution', amountKrw: 1000 }, { date: '2022-01-02', kind: 'transfer_out', amountKrw: 1200 }] })
  const opened = pension({ valueKrw: 520, flows: [{ date: '2026-02-02', kind: 'contribution', amountKrw: 500 }], points: [{ date: '2026-02-28', valueKrw: 505 }] })
  const table = buildReturnsTable({ ...empty, pensions: [pension({ points: [{ date: '2025-12-31', valueKrw: 1200 }] }), closed, opened] }, 'ytd', TODAY)
  assert.deepEqual([row(table, 'IRP').total, row(table, 'IRP').reason], [120, null])
  assert.equal(row(buildReturnsTable({ ...empty, pensions: [closed] }, 'all', TODAY), 'IRP').total, 200)
})

test('a pension period row says which earlier value it started from', () => {
  const table = buildReturnsTable({ ...empty, pensions: [pension({ points: [{ date: '2025-06-30', valueKrw: 1200 }] })] }, 'ytd', TODAY)
  assert.equal(row(table, 'IRP').since, '2025-06-30')
})

test('a period starting before a row’s position history is unavailable, not the whole gain', () => {
  const held = [{ market: 'CRYPTO' as const, ticker: 'BTC', costKrw: 100, marketValueKrw: 500 }]
  const table = buildReturnsTable({ ...empty, now: held, base: [], historyFrom: { CRYPTO: '2026-01-31' } }, 'ytd', TODAY)
  assert.deepEqual([row(table, 'CRYPTO').total, row(table, 'CRYPTO').unrealized, row(table, 'CRYPTO').reason], [null, null, 'no_history'])
  assert.equal(row(buildReturnsTable({ ...empty, now: held, base: [], historyFrom: { CRYPTO: '2025-12-31' } }, 'ytd', TODAY), 'CRYPTO').total, 400)
  assert.equal(row(buildReturnsTable({ ...empty, now: held, historyFrom: { CRYPTO: '2026-01-31' } }, 'all', TODAY), 'CRYPTO').total, 400)
})
