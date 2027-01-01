import assert from 'node:assert/strict'
import test from 'node:test'
import { feedRows, isCoreSweepTrade } from '../scripts/us-feed/activities.mjs'

let nextId = 0
function act(type, fields = {}) {
  const { symbol, ...rest } = fields
  return {
    id: `id-${(nextId += 1)}`,
    type,
    trade_date: '2026-03-02T00:00:00Z',
    symbol: symbol ? { symbol } : null,
    description: '',
    units: 0,
    price: 0,
    amount: 0,
    ...rest,
  }
}
const run = (brokerage, list) => feedRows(list, { brokerage, account: `${brokerage} Test` })
const brief = (r) => [r.type, r.ticker, r.quantity, r.native_amount]

test('core sweep trades make no row, core dividends stay', () => {
  const { rows, findings } = run('Fidelity', [
    act('BUY', { symbol: 'SPAXX', units: 5, amount: -5 }),
    act('REI', { symbol: 'SPAXX', units: 1, amount: -1 }),
    act('SWEEP_OUT', { symbol: 'QACDS', units: -2, amount: 2 }),
    act('DIVIDEND', { symbol: 'SPAXX', amount: 1 }),
  ])
  assert.deepEqual(rows.map(brief), [['DIVIDEND', 'SPAXX', null, 1]])
  assert.deepEqual(findings, [])
})

test('a Merrill reinvestment pair becomes one REINVEST row', () => {
  const { rows, findings } = run('Merrill', [
    act('REI', { symbol: 'AAA', units: 0.5, price: 20, amount: -10 }),
    act('REI', { symbol: 'AAA', amount: -10 }),
  ])
  assert.deepEqual(rows.map(brief), [['REINVEST', 'AAA', 0.5, -10]])
  assert.deepEqual(findings, [])
})

test('two equal Merrill reinvestments on one day stay two rows', () => {
  const pair = () => [
    act('REI', { symbol: 'AAA', units: 0.5, price: 20, amount: -10 }),
    act('REI', { symbol: 'AAA', amount: -10 }),
  ]
  const { rows, findings } = run('Merrill', [...pair(), ...pair()])
  assert.equal(rows.length, 2)
  assert.deepEqual(findings, [])
})

test('a lone Merrill reinvestment row is a finding, not a lot', () => {
  for (const units of [0.5, 0]) {
    const { rows, findings } = run('Merrill', [act('REI', { symbol: 'AAA', units, amount: -10 })])
    assert.deepEqual(rows, [])
    assert.equal(findings[0].code, 'unpaired_reinvestment')
  }
})

test('Merrill takes trade_date and keeps a zero-price fractional sale amount', () => {
  const { rows } = run('Merrill', [
    act('SELL', { symbol: 'AAA', units: -0.25, amount: 7.77, settlement_date: '2026-03-04T00:00:00Z' }),
  ])
  assert.equal(rows[0].date, '2026-03-02')
  assert.deepEqual([rows[0].native_amount, rows[0].native_unit_price], [7.77, null])
})

test('types map the way each broker file reads', () => {
  const cash = (b, type, amount) => run(b, [act(type, { amount })]).rows[0].type
  assert.equal(cash('Chase', 'CONTRIBUTION', 100), 'CASH_SWEEP')
  assert.equal(cash('Chase', 'WITHDRAWAL', -100), 'CASH_SWEEP')
  assert.equal(cash('Fidelity', 'CONTRIBUTION', 100), 'TRANSFER_IN')
  assert.equal(cash('Fidelity', 'WITHDRAWAL', -100), 'TRANSFER_OUT')
  assert.equal(cash('Merrill', 'DEPOSIT', 100), 'TRANSFER_IN')
  assert.equal(cash('Merrill', 'INCOME', 100), 'OTHER_INCOME')
  assert.equal(cash('Fidelity', 'FEE', -1), 'FEE')
  assert.equal(cash('Chase', 'TRANSFER', 100), 'JOURNAL')
  const units = (type, description, n) =>
    run('Chase', [act(type, { symbol: 'AAA', units: n, description, amount: type === 'BUY' ? -10 : 0 })]).rows[0].type
  assert.equal(units('TRANSFER', 'X STK SPLIT ON 2 SHS', 2), 'STOCK_SPLIT')
  assert.equal(units('TRANSFER', 'X', 2), 'TRANSFER_IN')
  assert.equal(units('TRANSFER', 'X', -2), 'TRANSFER_OUT')
  assert.equal(units('CONTRIBUTION', 'X', 3), 'TRANSFER_IN')
  // The files call a Chase dividend reinvestment a buy, so the feed does too.
  assert.equal(units('BUY', 'X REINVEST @ 1.0', 1), 'BUY')
})

test('Chase sweep interest has no ticker', () => {
  const { rows } = run('Chase', [
    act('INTEREST', { symbol: '1234567', description: 'CHASE DEPOSIT SWEEP MONTHLY INTEREST', amount: 0.01 }),
  ])
  assert.equal(rows[0].ticker, '')
})

test('unknown type and missing date are findings', () => {
  const { rows, findings } = run('Chase', [
    act('OPTIONEXPIRATION'),
    act('BUY', { trade_date: null, symbol: 'AAA', units: 1 }),
  ])
  assert.deepEqual(rows, [])
  assert.deepEqual(findings.map((f) => f.code), ['unmapped_type', 'missing_trade_date'])
})

test('renames apply to feed tickers', () => {
  const { rows } = feedRows([act('BUY', { symbol: 'OLD', units: 1, amount: -1 })], {
    brokerage: 'Chase',
    account: 'Chase Test',
    rename: (t) => (t === 'OLD' ? 'NEW' : t),
  })
  assert.equal(rows[0].ticker, 'NEW')
})

test('a withdrawal or deposit that carries shares is a finding, not a guess', () => {
  for (const [brokerage, type] of [['Fidelity', 'WITHDRAWAL'], ['Chase', 'WITHDRAWAL'], ['Merrill', 'DEPOSIT']]) {
    const { rows, findings } = run(brokerage, [act(type, { symbol: 'AAA', units: -10 })])
    assert.deepEqual([rows, findings.map((f) => f.code)], [[], ['unmapped_type']])
  }
})

test('a trade without shares, amount or ticker is a finding', () => {
  const whole = { symbol: 'AAA', units: 3, price: 10, amount: -30 }
  for (const missing of [{ units: 0 }, { amount: null }, { symbol: null }]) {
    const { rows, findings } = run('Chase', [act('BUY', { ...whole, ...missing })])
    assert.deepEqual([rows, findings.map((f) => f.code)], [[], ['incomplete_trade']])
  }
})

test('a ledger row moving money into the core sweep is not a trade', () => {
  assert.equal(isCoreSweepTrade({ ticker: 'QACDS', type: 'TRANSFER_IN' }), true)
  assert.equal(isCoreSweepTrade({ ticker: 'SPAXX', type: 'DIVIDEND' }), false)
  assert.equal(isCoreSweepTrade({ ticker: 'AAA', type: 'BUY' }), false)
})
