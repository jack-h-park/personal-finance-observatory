import assert from 'node:assert/strict'
import test from 'node:test'
import { investFirstFunding, pairRemittances, purchaseDates, resolveFundingReading, returnOn, shortAccountLabel, tracedFunding, traceSaleMoney, type PoolBalance, type SaleTraceInput, type TraceLot } from '../lib/domain/sale-trace'

// Every figure, ticker and account below is invented.

const M = 1_000_000
const near = (actual: number, expected: number) => assert.ok(Math.abs(actual - expected) < 1e-6 * Math.max(1, Math.abs(expected)), `${actual} is not ${expected}`)
const won = (date: string, balance: number, account = 'kr', region: 'KR' | 'US' = 'KR'): PoolBalance => ({ region, account, currency: 'KRW', date, balance })
const trace = (input: Partial<SaleTraceInput>) =>
  traceSaleMoney({
    arrivals: [{ date: '2025-05-10', amountKrw: 300 * M }], balances: [won('2025-05-01', 100 * M), won('2025-05-10', 400 * M)],
    inflows: [], sales: [], remittances: [], rateOn: () => 1_000, end: '2025-05-31', ...input,
  })

test('sale money mixes into the cash already there, and a purchase leaves the share as it was', () => {
  const t = trace({ balances: [won('2025-05-01', 100 * M), won('2025-05-10', 400 * M), won('2025-05-12', 200 * M)] })
  assert.equal(t.shareOn('KR', '2025-05-09'), 0)
  assert.equal(t.shareOn('KR', null), 0)
  near(t.shareOn('KR', '2025-05-10'), 0.75)
  near(t.shareOn('KR', '2025-05-20'), 0.75)
  assert.equal(t.shareOn('US', '2025-05-20'), 0)
  near(t.cashKrw, 150 * M)
})

test('other money dilutes the share from the day it arrives, and only in its own pool', () => {
  const balances = [won('2025-05-01', 100 * M), won('2025-05-10', 400 * M), won('2025-05-15', 600 * M)]
  const t = trace({ balances, inflows: [{ region: 'KR', date: '2025-05-15', amountKrw: 200 * M }, { region: 'US', date: '2025-05-12', amountKrw: 50 * M }] })
  near(t.shareOn('KR', '2025-05-14'), 0.75)
  near(t.shareOn('KR', '2025-05-15'), 0.5)
})

test('a second arrival raises the share on its own day, not from the first one', () => {
  const t = trace({
    arrivals: [{ date: '2025-05-10', amountKrw: 100 * M }, { date: '2025-05-20', amountKrw: 200 * M }],
    balances: [won('2025-05-01', 100 * M), won('2025-05-10', 200 * M), won('2025-05-20', 400 * M)],
  })
  near(t.shareOn('KR', '2025-05-19'), 0.5)
  near(t.shareOn('KR', '2025-05-20'), 0.75)
})

test('a sold lot brings back the share it was bought with', () => {
  const balances = [won('2025-05-01', 100 * M), won('2025-05-10', 400 * M), won('2025-05-12', 100 * M), won('2025-05-20', 200 * M)]
  const sold = (purchased: string | null) => trace({ balances, sales: [{ region: 'KR', date: '2025-05-20', purchased, proceedsKrw: 100 * M }] }).shareOn('KR', '2025-05-20')
  near(sold('2025-05-12'), 0.75)
  near(sold('2024-01-01'), 0.375)
  near(sold(null), 0.375)
})

test('a remittance carries the Korean share of the day it left into the US pool, the same day too', () => {
  const us: PoolBalance = { region: 'US', account: 'us', currency: 'USD', date: '2025-05-01', balance: 50_000 }
  const t = (arrived: string) => trace({ balances: [won('2025-05-01', 100 * M), won('2025-05-10', 400 * M), us], remittances: [{ sent: '2025-05-12', arrived, amountKrw: 50 * M }] })
  near(t('2025-05-14').shareOn('US', '2025-05-13'), 0)
  near(t('2025-05-14').shareOn('US', '2025-05-14'), 0.375)
  near(t('2025-05-12').shareOn('US', '2025-05-12'), 0.375)
})

test('no arrival, or one after the last day, traces nothing', () => {
  assert.equal(trace({ arrivals: [] }).shareOn('KR', '2025-05-20'), 0)
  assert.equal(trace({ arrivals: [{ date: '2025-07-01', amountKrw: M }] }).cashKrw, 0)
})

test('a lot moved between brokers is dated by its purchase: same price, then same quantity, then the latest', () => {
  const buy = (date: string, quantity: number, unitPrice: number, account = 'old') => ({ account, ticker: 'AAA', date, quantity, unitPrice })
  const dated = purchaseDates(
    [buy('2021-03-02', 7, 500), buy('2025-03-04', 11, 500), buy('2025-04-01', 3, 500), buy('2025-02-03', 2, 640), buy('2025-06-01', 4, 800, 'new')],
    [
      { account: 'new', ticker: 'AAA', date: '2025-06-01', quantity: 11, unitPrice: 500 },
      { account: 'new', ticker: 'AAA', date: '2025-06-01', quantity: 9, unitPrice: 640 },
      { account: 'new', ticker: 'AAA', date: '2025-06-01', quantity: 30, unitPrice: 470 },
    ]
  )
  const lot = (unitCost: number | null, acquired = '2025-06-01') => dated({ account: 'new', ticker: 'AAA', acquired, unitCost })
  assert.equal(lot(500), '2025-03-04')
  assert.equal(lot(640), '2025-02-03')
  // No purchase at that price: the shares came as pay, not for cash.
  assert.equal(lot(470), null)
  // Bought in the receiving account, or dated on another day: its own date stands.
  assert.equal(lot(800), '2025-06-01')
  assert.equal(lot(500, '2025-06-02'), '2025-06-02')
  assert.equal(lot(null), '2025-06-01')
})

test('a wire pairs with the same amount landing within a week, once', () => {
  assert.deepEqual(
    pairRemittances(
      [{ date: '2025-05-01', amount: 900 }, { date: '2025-05-02', amount: 900 }, { date: '2025-05-03', amount: 70 }],
      [{ date: '2025-05-05', amount: 900 }, { date: '2025-05-20', amount: 70 }, { date: '2025-04-30', amount: 900 }]
    ),
    [{ sent: '2025-05-01', arrived: '2025-05-05', amount: 900 }]
  )
})

test('the proceeds split into stocks, crypto, cash and the rest, and the gain by account and stock', () => {
  const lot = (over: Partial<TraceLot>): TraceLot => ({ region: 'KR', account: 'A', ticker: 'AAA', name: 'Invented A', purchased: '2025-05-12', costKrw: 40 * M, valueKrw: 60 * M, ...over })
  const funding = tracedFunding({
    proceedsKrw: 300 * M,
    trace: { shareOn: (region, date) => (region === 'KR' && date && date >= '2025-05-10' ? 0.75 : 0), cashKrw: 90 * M },
    stocks: [
      lot({}),
      lot({ account: 'B', ticker: 'BBB', name: 'Invented B', costKrw: 80 * M, valueKrw: 70 * M }),
      lot({ account: 'B', valueKrw: null, costKrw: 20 * M }),
      lot({ purchased: null, costKrw: 10 * M, valueKrw: 30 * M }),
      lot({ region: 'US', account: 'C', ticker: 'CCC', valueKrw: 50 * M }),
    ],
    crypto: [lot({ ticker: 'COIN', costKrw: 20 * M })],
    realized: [
      { region: 'KR', purchased: '2025-05-11', sold: '2025-06-01', costKrw: 10 * M, proceedsKrw: 18 * M, gainKrw: 8 * M },
      { region: 'KR', purchased: '2025-05-01', sold: '2025-06-01', costKrw: 10 * M, proceedsKrw: 110 * M, gainKrw: 100 * M },
      { region: 'US', purchased: '2025-05-11', sold: '2025-06-01', costKrw: 10 * M, proceedsKrw: 6 * M, gainKrw: -4 * M },
    ],
  })
  near(funding.stockKrw, 105 * M)
  near(funding.cryptoKrw, 15 * M)
  near(funding.restKrw, 90 * M)
  near(funding.gainKrw, 7.5 * M)
  near(funding.ofTotal!, 7.5 / 40)
  // Bought before the money arrived, or from the US pool here, a sold lot's gain is not the sale's.
  near(funding.realizedKrw, 6 * M)
  // The unpriced lot's 15M of sale money is in the invested cost but not in what the return is measured on.
  near(funding.pricedStockKrw, 90 * M)
  near(returnOn(funding.gainKrw, funding.pricedStockKrw)!, 7.5 / 90)
  assert.equal(returnOn(5, 0), null)
  near(funding.accounts.find((row) => row.key === 'B')!.salePricedCostKrw, 60 * M)
  assert.deepEqual(funding.accounts.map((row) => [row.key, Math.round(row.costKrw / M), Math.round(row.saleCostKrw / M)]), [['B', 100, 75], ['A', 50, 30]])
  assert.deepEqual(funding.stocks.map((row) => row.label), ['Invented B', 'Invented A'])
  near(funding.accounts.reduce((sum, row) => sum + row.saleGainKrw, 0), funding.gainKrw)
})

test('investment first: the sale money buys stocks before anything else, and a sold lot\'s proceeds buy again', () => {
  const lot = (over: Partial<TraceLot>): TraceLot => ({ region: 'KR', account: 'A', ticker: 'AAA', name: 'Invented A', purchased: '2025-05-02', costKrw: 40 * M, valueKrw: 50 * M, ...over })
  const funding = investFirstFunding({
    proceedsKrw: 150 * M,
    arrivals: [{ date: '2025-05-01', amountKrw: 100 * M }, { date: '2025-06-01', amountKrw: 50 * M }],
    remittances: [{ sent: '2025-05-05', arrived: '2025-05-07', amountKrw: 30 * M }],
    stocks: [
      lot({ ticker: 'OLD', name: 'Invented Old', purchased: '2025-04-01', costKrw: 20 * M, valueKrw: 90 * M }),
      lot({}),
      lot({ region: 'US', account: 'U', ticker: 'USA', name: 'Invented US', purchased: '2025-05-08', valueKrw: 44 * M }),
      lot({ ticker: 'DDD', name: 'Invented D', purchased: '2025-05-25', costKrw: 100 * M, valueKrw: 120 * M }),
      lot({ ticker: 'PAY', name: 'Invented Pay', purchased: null, costKrw: 10 * M, valueKrw: 30 * M }),
    ],
    crypto: [lot({ ticker: 'COIN', costKrw: 5 * M })],
    realized: [{ region: 'KR', purchased: '2025-05-03', sold: '2025-05-20', costKrw: 50 * M, proceedsKrw: 70 * M, gainKrw: 20 * M }],
  })
  // 100 arrives; 40 and 50 buy, 10 of the 30 wired goes with it and pays a quarter of the US lot;
  // the sold lot's 70 pays 70 of the 100 lot; 50 arrives last and waits.
  near(funding.stockKrw, (40 + 10 + 70) * M)
  near(funding.cashKrw, 50 * M)
  near(funding.cryptoKrw, 0)
  near(funding.realizedKrw, 20 * M)
  near(funding.gainKrw, (10 + 1 + 14) * M)
  // Nothing is lost: the proceeds and the realized gain are all in stocks or waiting.
  near(funding.stockKrw + funding.cashKrw, 150 * M + funding.realizedKrw)
  assert.deepEqual(funding.stocks.map((row) => row.label), ['Invented D', 'Invented A', 'Invented US'])
  assert.equal(resolveFundingReading('investFirst'), 'investFirst')
  assert.equal(resolveFundingReading('pooled'), 'pooled')
  assert.equal(resolveFundingReading('anything'), 'investFirst')
  assert.equal(resolveFundingReading(undefined), 'investFirst')
})

test('an account label drops an institution its own name repeats', () => {
  assert.equal(shortAccountLabel('Broker · Broker 1234'), 'Broker 1234')
  assert.equal(shortAccountLabel('브로커 · 브로커(ISA)'), '브로커(ISA)')
  assert.equal(shortAccountLabel('브로커 · 브로커'), '브로커')
  assert.equal(shortAccountLabel('Bank · Self-Directed 9999'), 'Bank · Self-Directed 9999')
  assert.equal(shortAccountLabel('Plain account'), 'Plain account')
})
