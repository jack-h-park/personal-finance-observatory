import assert from 'node:assert/strict'
import test from 'node:test'
import {
  bridgeStartIndex,
  earnedFirst,
  resolveReading,
  monthlyBridge,
  periodMonths,
  propertyMonths,
  receivedMonths,
  saleFunding,
  sourceShares,
  summarizeBridge,
  yearlyBridges,
  type BridgeMonth,
  type MonthEnd,
  type MonthFlows,
  type GiftEntry,
  type PropertyEntry,
} from '../lib/domain/asset-sources'

// Every figure below is invented, in won.

const M = 1_000_000
const monthEnd = (month: string, total: number, pensions: number | null = null): MonthEnd => ({ month, date: `${month}-28`, total, pensions })
const flows = (earned: number, financial = 0, other = 0, expenses: number | null = 0, complete = true): MonthFlows => ({ earned, financial, other, expenses, complete })
const flat = (months: MonthEnd[]) => months.map((m) => ({ date: m.date, unrealized: 0, realized: 0 }))

/** Each month's bars add up to the month's change in assets less pensions. */
function assertBalances(month: BridgeMonth) {
  const sources = [...Object.values(month.sources), ...Object.values(month.moves)].reduce((sum, value) => sum + value, 0)
  assert.equal(sources - (month.expenses ?? 0) + month.notExplained, month.endTotal - month.startTotal, month.month)
}

test('a month is the change in assets less pensions, split into sources, expenses and a remainder', () => {
  const months = [monthEnd('2026-01', 1_000 * M, 50 * M), monthEnd('2026-02', 1_012 * M, 53 * M)]
  const investment = [
    { date: '2026-01-28', unrealized: 100 * M, realized: 10 * M },
    { date: '2026-02-28', unrealized: 104 * M, realized: 11 * M },
  ]
  const [feb] = monthlyBridge({ months, investment, flows: new Map([['2026-02', flows(8 * M, 1 * M, 0, 5 * M)]]), usd: [] })
  assert.equal(feb.month, '2026-02')
  assert.equal(feb.startTotal, 950 * M)
  assert.equal(feb.endTotal, 959 * M)
  assert.deepEqual(feb.sources, { earned: 8 * M, financial: 1 * M, investment: 5 * M, fx: 0, realEstate: 0, received: 0, other: 0 })
  assert.equal(feb.expenses, 5 * M)
  // 9M change, 14M of sources, 5M spent: nothing left over.
  assert.equal(feb.notExplained, 0)
  assert.equal(feb.combined, false)
  assert.deepEqual(feb.pensions, { start: 50 * M, end: 53 * M })
  assertBalances(feb)
})

test('the exchange-rate effect is the dollar exposure at the start of the month times the change in the rate', () => {
  const months = [monthEnd('2026-01', 1_000 * M), monthEnd('2026-02', 1_000 * M)]
  const usd = [
    { date: '2026-01-28', usd: 10_000, rate: 1_400 },
    { date: '2026-02-28', usd: 12_000, rate: 1_450 },
  ]
  const [feb] = monthlyBridge({ months, investment: flat(months), flows: new Map([['2026-02', flows(0)]]), usd })
  assert.equal(feb.sources.fx, 10_000 * 50)
  assert.equal(feb.notExplained, -500_000)
  assertBalances(feb)
})

test('the exchange-rate effect is zero when the rate does not move', () => {
  const months = [monthEnd('2026-01', 1_000 * M), monthEnd('2026-02', 1_000 * M)]
  const usd = [
    { date: '2026-01-28', usd: 10_000, rate: 1_400 },
    { date: '2026-02-28', usd: 50_000, rate: 1_400 },
  ]
  const [feb] = monthlyBridge({ months, investment: flat(months), flows: new Map([['2026-02', flows(0)]]), usd })
  assert.equal(feb.sources.fx, 0)
  assert.deepEqual(feb.missing, [])
})

test('an input that is unavailable counts as zero, is named, and its share lands in the remainder', () => {
  const months = [monthEnd('2026-01', 1_000 * M), monthEnd('2026-02', 1_020 * M)]
  const investment = [{ date: '2026-01-28', unrealized: null, realized: 0 }, { date: '2026-02-28', unrealized: 20 * M, realized: 0 }]
  const [feb] = monthlyBridge({ months, investment, flows: new Map(), usd: [] })
  assert.deepEqual(feb.missing.sort(), ['earned', 'financial', 'fx', 'investment', 'other'])
  assert.equal(feb.sources.investment, 0)
  assert.equal(feb.expenses, null)
  assert.equal(feb.combined, true)
  assert.equal(feb.notExplained, 20 * M)
  assertBalances(feb)
})

test('a month without complete spending data shows expenses and the remainder as one figure', () => {
  const months = [monthEnd('2026-01', 1_000 * M), monthEnd('2026-02', 1_003 * M)]
  const [feb] = monthlyBridge({ months, investment: flat(months), flows: new Map([['2026-02', flows(8 * M, 0, 0, 2 * M, false)]]), usd: [] })
  assert.equal(feb.expenses, null)
  assert.equal(feb.combined, true)
  assert.equal(feb.notExplained, -5 * M)
  assertBalances(feb)
})

test('a step over a gap in the month ends carries the flows of every month it spans', () => {
  const months = [monthEnd('2026-01', 1_000 * M), monthEnd('2026-04', 1_020 * M)]
  const all = new Map([['2026-02', flows(8 * M, 0, 0, 3 * M)], ['2026-03', flows(8 * M, 0, 0, 3 * M)], ['2026-04', flows(8 * M, 0, 0, 3 * M)]])
  const [step] = monthlyBridge({ months, investment: flat(months), flows: all, usd: [] })
  assert.equal(step.month, '2026-04')
  assert.equal(step.sources.earned, 24 * M)
  assert.equal(step.expenses, 9 * M)
  assert.equal(step.notExplained, 5 * M)
  assert.deepEqual(step.missing, ['fx'])
  assertBalances(step)
  // One month in the gap without flows: the step names the gap and leaves expenses out.
  const [gappy] = monthlyBridge({ months, investment: flat(months), flows: new Map([...all].filter(([m]) => m !== '2026-03')), usd: [] })
  assert.equal(gappy.sources.earned, 16 * M)
  assert.equal(gappy.expenses, null)
  assert.ok(gappy.missing.includes('earned'))
  assertBalances(gappy)
})

test('the start is the last month end before the first month every input reaches', () => {
  const months = ['2025-10', '2025-11', '2025-12', '2026-01', '2026-02'].map((m) => monthEnd(m, 1_000 * M))
  const investment = months.slice(1).map((m) => ({ date: m.date, unrealized: 0, realized: 0 }))
  // Income starts in December; investment reaches November: the base is November's end.
  assert.equal(bridgeStartIndex(months, investment, '2025-12'), 1)
  // Income from October: the base cannot be before the first investment point.
  assert.equal(bridgeStartIndex(months, investment, '2025-10'), 1)
  // No income at all: no start.
  assert.equal(bridgeStartIndex(months, investment, null), null)
})

test('a summary adds the months up and keeps the combined months apart', () => {
  const months = [monthEnd('2026-01', 1_000 * M), monthEnd('2026-02', 1_010 * M), monthEnd('2026-03', 1_016 * M)]
  const bridge = monthlyBridge({
    months,
    investment: flat(months),
    flows: new Map([['2026-02', flows(8 * M, 0, 0, 1 * M, false)], ['2026-03', flows(8 * M, 1 * M, 0, 2 * M)]]),
    usd: [],
  })
  const summary = summarizeBridge(bridge)!
  assert.equal(summary.from, '2026-01')
  assert.equal(summary.to, '2026-03')
  assert.equal(summary.start, 1_000 * M)
  assert.equal(summary.end, 1_016 * M)
  assert.equal(summary.sources.earned, 16 * M)
  assert.equal(summary.expenses, 2 * M)
  assert.equal(summary.notExplained, -1 * M)
  assert.equal(summary.combined, 2 * M)
  assert.deepEqual(summary.combinedMonths, ['2026-02'])
  const total = [...Object.values(summary.sources), ...Object.values(summary.moves)].reduce((a, b) => a + b, 0) - summary.expenses + summary.notExplained + summary.combined
  assert.equal(total, summary.end - summary.start)
  assert.equal(summarizeBridge([]), null)
})

test('the earned-income-first reading takes expenses out of earned income of the months that have them', () => {
  const months = [monthEnd('2026-01', 1_000 * M), monthEnd('2026-02', 1_010 * M), monthEnd('2026-03', 1_016 * M), monthEnd('2026-04', 1_020 * M)]
  const bridge = monthlyBridge({
    months,
    investment: flat(months),
    // February has no spending data; March and April do, and April spent more than it earned.
    flows: new Map([['2026-02', flows(8 * M, 0, 0, 1 * M, false)], ['2026-03', flows(8 * M, 1 * M, 0, 2 * M)], ['2026-04', flows(3 * M, 0, 0, 5 * M)]]),
    usd: [],
  })
  const summary = summarizeBridge(bridge)!
  const split = earnedFirst(summary)
  assert.equal(split.earnedMeasured, 11 * M)
  assert.equal(split.kept, 4 * M)
  assert.equal(split.earnedUnmatched, 8 * M)
  // The reading replaces earned income and expenses, so the bridge still balances.
  const others = Object.entries(summary.sources).filter(([key]) => key !== 'earned').reduce((sum, [, value]) => sum + value, 0)
  assert.equal(split.kept + split.earnedUnmatched + others + summary.notExplained + summary.combined, summary.end - summary.start)
  // A month that spent more than it earned keeps a negative amount.
  assert.equal(earnedFirst(summarizeBridge(bridge.slice(2))!).kept, -2 * M)
  assert.equal(resolveReading('earnedFirst'), 'earnedFirst')
  assert.equal(resolveReading('nonsense'), 'bridge')
  assert.equal(resolveReading(undefined), 'bridge')
})

test('periods pick calendar months, and years split the bridge', () => {
  const list = ['2024-11', '2024-12', '2025-01', '2025-12', '2026-01', '2026-02'].map((month) => ({ month }) as BridgeMonth)
  assert.deepEqual(periodMonths(list, 'all', '2026-02-10').map((m) => m.month), list.map((m) => m.month))
  assert.deepEqual(periodMonths(list, 'thisYear', '2026-02-10').map((m) => m.month), ['2026-01', '2026-02'])
  assert.deepEqual(periodMonths(list, 'lastYear', '2026-02-10').map((m) => m.month), ['2025-01', '2025-12'])
  assert.deepEqual(periodMonths(list, '3y', '2026-02-10').map((m) => m.month), list.map((m) => m.month))
  assert.deepEqual(periodMonths(list, '3y', '2027-12-10').map((m) => m.month), ['2025-01', '2025-12', '2026-01', '2026-02'])

  const months = [monthEnd('2025-11', 100 * M), monthEnd('2025-12', 101 * M), monthEnd('2026-01', 103 * M)]
  const bridge = monthlyBridge({ months, investment: flat(months), flows: new Map([['2025-12', flows(1 * M)], ['2026-01', flows(2 * M)]]), usd: [] })
  assert.deepEqual(yearlyBridges(bridge).map((year) => [year.year, year.summary.sources.earned]), [['2025', 1 * M], ['2026', 2 * M]])
})

test('shares are of the positive sources only; a negative source is listed apart', () => {
  const shares = sourceShares({ earned: 60, financial: 10, investment: -30, fx: 0, realEstate: 0, received: 0, other: 30 })
  assert.deepEqual(shares.positive, [
    { key: 'earned', value: 60, share: 0.6 },
    { key: 'other', value: 30, share: 0.3 },
    { key: 'financial', value: 10, share: 0.1 },
  ])
  assert.deepEqual(shares.negative, [{ key: 'investment', value: -30 }])
  assert.deepEqual(sourceShares({ earned: 0, financial: 0, investment: -5, fx: 0, realEstate: 0, received: 0, other: 0 }).positive, [])
})

const entry = (over: Partial<PropertyEntry>): PropertyEntry => ({
  id: 'flat-a',
  label: 'Flat A',
  acquired: '2018-04-01',
  acquisitionCostKrw: 500 * M,
  improvementsKrw: 20 * M,
  loanAtPurchaseKrw: 200 * M,
  sold: '2026-02-20',
  proceedsKrw: 800 * M,
  saleCostsKrw: 8 * M,
  taxPaidKrw: 30 * M,
  taxPaidFromProceeds: false,
  loanRepaidAtSaleKrw: 150 * M,
  ...over,
})

test('a sale splits what arrived into gain and principal, spread over the arrivals', () => {
  const arrivals = [
    { propertyId: 'flat-a', date: '2026-02-20', amountKrw: 64.2 * M },
    { propertyId: 'flat-a', date: '2026-03-05', amountKrw: 577.8 * M },
  ]
  const { byMonth, ignored } = propertyMonths([entry({})], arrivals, '2025-12-31')
  assert.deepEqual(ignored, [])
  // Gain 800 − 8 − 520 = 272; principal 520 − 150 = 370; together the 642 that arrived.
  const feb = byMonth.get('2026-02')!
  const mar = byMonth.get('2026-03')!
  assert.ok(Math.abs(feb.gain - 27.2 * M) < 1 && Math.abs(mar.gain - 244.8 * M) < 1)
  assert.ok(Math.abs(feb.principal + mar.principal - 370 * M) < 1)
  assert.equal(feb.purchase, 0)
})

test('tax paid out of the proceeds comes off the gain; without arrivals the sale month carries it', () => {
  const { byMonth } = propertyMonths([entry({ taxPaidFromProceeds: true })], [], '2025-12-31')
  assert.deepEqual(byMonth.get('2026-02'), { gain: 242 * M, principal: 370 * M, purchase: 0 })
})

test('a purchase after the start puts in its cost less the loan; a sale before the start is ignored', () => {
  const bought = entry({ id: 'flat-b', acquired: '2026-01-15', sold: null, proceedsKrw: null, saleCostsKrw: null, taxPaidKrw: null, loanRepaidAtSaleKrw: null })
  const early = entry({ id: 'flat-c', sold: '2024-06-01' })
  const { byMonth, ignored } = propertyMonths([bought, early], [], '2025-12-31')
  assert.deepEqual(byMonth.get('2026-01'), { gain: 0, principal: 0, purchase: -320 * M })
  assert.deepEqual(ignored, ['flat-c'])
})

test('real estate enters the bridge as a source and two moves, and the month still balances', () => {
  const months = [monthEnd('2026-01', 1_000 * M), monthEnd('2026-02', 1_650 * M)]
  const property = new Map([['2026-02', { gain: 272 * M, principal: 370 * M, purchase: 0 }]])
  const [feb] = monthlyBridge({ months, investment: flat(months), flows: new Map([['2026-02', flows(8 * M)]]), usd: [], property })
  assert.equal(feb.sources.realEstate, 272 * M)
  assert.deepEqual(feb.moves, { propertyPrincipal: 370 * M, propertyPurchase: 0 })
  assert.equal(feb.notExplained, 0)
  assertBalances(feb)
  const summary = summarizeBridge([feb])!
  assert.equal(summary.moves.propertyPrincipal, 370 * M)
  // The principal is old money: it is not a share of what was added.
  assert.deepEqual(sourceShares(summary.sources).positive.map((s) => s.key), ['realEstate', 'earned'])
})

test('money received counts as its own source, from the bank and from ledger entries after the start', () => {
  const ledger: GiftEntry[] = [
    { id: 'wedding', label: 'Wedding gift', date: '2015-05-01', amountKrw: 50 * M, kind: 'gift' },
    { id: 'cash', label: 'Cash gift', date: '2026-02-10', amountKrw: 10 * M, kind: 'gift' },
  ]
  const { byMonth, beforeStart } = receivedMonths(new Map([['2026-02', 100 * M]]), ledger, '2025-12-31')
  assert.equal(byMonth.get('2026-02'), 110 * M)
  assert.deepEqual(beforeStart.map((e) => e.id), ['wedding'])

  const months = [monthEnd('2026-01', 1_000 * M), monthEnd('2026-02', 1_118 * M)]
  const [feb] = monthlyBridge({ months, investment: flat(months), flows: new Map([['2026-02', flows(8 * M)]]), usd: [], received: byMonth })
  assert.equal(feb.sources.received, 110 * M)
  assert.equal(feb.notExplained, 0)
  assertBalances(feb)
})

const FUNDED_SALE: PropertyEntry = {
  id: 'flat-f', label: 'Flat F', acquired: '2018-04-01', acquisitionCostKrw: 300 * M, improvementsKrw: 0, loanAtPurchaseKrw: 0,
  sold: '2025-06-30', proceedsKrw: 500 * M, saleCostsKrw: 0, taxPaidKrw: 0, taxPaidFromProceeds: false, loanRepaidAtSaleKrw: 0,
}
const FUNDED_ARRIVALS = [
  { propertyId: 'flat-f', date: '2025-06-30', amountKrw: 450 * M },
  { propertyId: 'flat-f', date: '2025-05-10', amountKrw: 50 * M },
  { propertyId: 'someone-else', date: '2025-01-01', amountKrw: 900 * M },
]
const fund = (lots: Parameters<typeof saleFunding>[0]['lots'], cashKrw = 0, startDate = '2025-01-31') =>
  saleFunding({ entries: [FUNDED_SALE], arrivals: FUNDED_ARRIVALS, lots, cashKrw, startDate })

test('sale money is spread by cost over the stock lots bought since its first arrival', () => {
  const [sale] = fund(
    [
      { acquired: '2025-05-09', costKrw: 100 * M, valueKrw: 140 * M },
      { acquired: '2025-05-10', costKrw: 600 * M, valueKrw: 700 * M },
      { acquired: '2026-01-05', costKrw: 400 * M, valueKrw: 460 * M },
      { acquired: '2026-01-05', costKrw: 70 * M, valueKrw: null },
    ],
    100 * M
  )
  assert.equal(sale.from, '2025-05-10')
  assert.equal(sale.proceedsKrw, 500 * M)
  assert.equal(sale.costKrw, 1_000 * M)
  assert.equal(sale.gainKrw, 160 * M)
  assert.equal(sale.totalGainKrw, 200 * M)
  assert.equal(sale.unpriced, 1)
  assert.deepEqual(sale.allInvested, { ofCost: 0.5, gainKrw: 80 * M, ofTotal: 0.4 })
  assert.deepEqual(sale.cashUnspent, { ofCost: 0.4, gainKrw: 64 * M, ofTotal: 0.32 })
})

test('the sale part never passes the cost bought since, nor falls below zero when cash exceeds the proceeds', () => {
  const [sale] = fund([{ acquired: '2025-07-01', costKrw: 200 * M, valueKrw: 250 * M }], 600 * M)
  assert.equal(sale.allInvested.ofCost, 1)
  assert.equal(sale.allInvested.gainKrw, 50 * M)
  assert.equal(sale.cashUnspent.gainKrw, 0)
})

test('a share of the total is null when the stocks held now are not at a gain, and zero cost divides nothing', () => {
  const [loss] = fund([{ acquired: '2025-07-01', costKrw: 200 * M, valueKrw: 150 * M }])
  assert.equal(loss.allInvested.ofTotal, null)
  assert.equal(loss.allInvested.gainKrw, -50 * M)
  const [none] = fund([])
  assert.deepEqual(none.allInvested, { ofCost: 0, gainKrw: 0, ofTotal: null })
})

test('a sale on or before the start, or with no arrival on file, has no funding row', () => {
  assert.deepEqual(fund([], 0, '2025-06-30'), [])
  assert.deepEqual(saleFunding({ entries: [FUNDED_SALE], arrivals: [], lots: [], cashKrw: 0, startDate: '2025-01-31' }), [])
})
