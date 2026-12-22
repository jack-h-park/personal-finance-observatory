import assert from 'node:assert/strict'
import test from 'node:test'
import type { SellablePosition } from '../lib/adapters/cash-raise-input'
import { selectForYear, type YearSelection } from '../lib/cash-raise/select'
import type { TaxPlanCandidate, TaxPlanningLot } from '../lib/tax-planning'

const lot = (id: number, ticker: string, qty: number, cost: number, price = 100, acquired = '2024-01-02'): TaxPlanningLot => ({
  id, market: 'KR', currency: 'KRW', brokerage: 'Invented Broker', account: 'T-1', ticker, name: ticker,
  acquired_date: acquired, open_quantity: qty, native_cost_basis: qty * cost, native_market_value: qty * price,
  native_unrealized_gl: qty * (price - cost), cost_basis_krw: qty * cost, holding_days: null, tax_term: null,
})
const position = (ticker: string, lots: TaxPlanningLot[], id = ticker): SellablePosition => ({
  id, brokerage: 'Invented Broker', account: 'T-1', accountLabel: 'Sample', ticker, name: ticker, market: 'KR', currency: 'KRW',
  quantity: lots.reduce((n, l) => n + l.open_quantity, 0), valueKrw: null, lots,
  rule: { lotMethod: 'fifo', fractional: false, managedBy: null, excludedCash: false },
})
const withRule = (p: SellablePosition, rule: Partial<SellablePosition['rule']>): SellablePosition => ({ ...p, rule: { ...p.rule, ...rule } })
const taxKrw = (rows: TaxPlanCandidate[]) => Math.max(rows.reduce((n, r) => n + Number(r.gainKrw), 0), 0) * 0.2
const run = (positions: SellablePosition[], needKrw: number, extra = {}) => selectForYear({
  positions, needKrw, saleDate: '2026-12-06', usdKrwRate: 1400, recentBuys: [], sellFirst: new Set(), excluded: new Set(),
  remaining: new Map(positions.flatMap((p) => p.lots.map((l) => [l.id, l.open_quantity] as [number, number]))), taxKrw, ...extra,
})
const gain = () => position('GAIN', [lot(1, 'GAIN', 10, 50)])
const loss = () => position('LOSS', [lot(2, 'LOSS', 10, 150)])
const ids = (s: YearSelection) => s.picks.map((p) => p.lotId)
const quantities = (s: YearSelection) => s.picks.map((p) => p.quantity)
const washed = { recentBuys: [{ ticker: 'LOSS', date: '2026-11-26' }] }

test('nets a gain against a loss', () => {
  const out = run([gain(), loss()], 2000)
  assert.deepEqual(ids(out), [2, 1])
  assert.equal(taxKrw(out.picks.map((p) => p.candidate)), 0)
})

test('never sells past the need to harvest', () => {
  assert.deepEqual(ids(run([gain(), loss()], 1000)), [2])
})

test('judges a fifo gain lot together with the loss lot behind it', () => {
  const a = position('A', [lot(1, 'A', 10, 90), lot(2, 'A', 10, 200)])
  const b = position('B', [lot(3, 'B', 10, 99)])
  assert.deepEqual(ids(run([a, b], 2000)), [1, 2])
})

test('does not realize a washed loss', () => {
  const out = run([gain(), loss()], 1000, washed)
  assert.deepEqual(ids(out), [1])
  assert.deepEqual(out.blocked, [{ positionId: 'LOSS', reason: 'wash_sale', date: '2026-11-26', quantity: 10 }])
})

test('the wash window covers day 30 and not day 31', () => {
  const on = (date: string) => ids(run([loss()], 1000, { recentBuys: [{ ticker: 'LOSS', date }] }))
  assert.deepEqual(on('2026-11-06'), [])
  assert.deepEqual(on('2026-11-05'), [2])
})

test('sell first does not override the wash-sale block', () => {
  assert.deepEqual(ids(run([loss()], 1000, { ...washed, sellFirst: new Set(['LOSS']) })), [])
})

test('rounds up to a whole share', () => {
  assert.deepEqual(quantities(run([gain()], 250)), [3])
})

test('rounds up to six decimals where the account allows fractions', () => {
  assert.deepEqual(quantities(run([withRule(gain(), { fractional: true })], 100.00001 + 150)), [2.500001])
})

const waiting = { waitUntil: '2027-12-30' } // a later year follows

test('with a later year to sell in, holds a lot about to turn long-term unless sold first', () => {
  const soon = () => position('SOON', [lot(1, 'SOON', 10, 50, 100, '2025-12-20')]) // long-term from 2026-12-21
  const held = run([soon()], 1000, waiting)
  assert.deepEqual(ids(held), [])
  assert.equal(held.unmetKrw, 1000)
  assert.deepEqual(held.blocked, [])
  assert.deepEqual(ids(run([soon()], 1000, { ...waiting, sellFirst: new Set(['SOON']) })), [1])
})

test('with no later year, a lot about to turn long-term is sold short-term when it costs less', () => {
  const soon = position('SOON', [lot(1, 'SOON', 10, 50, 100, '2025-12-20')])
  const other = position('OTHR', [lot(2, 'OTHR', 10, 10)]) // a larger gain
  const out = run([soon, other], 1000)
  assert.deepEqual(ids(out), [1])
  assert.equal(out.picks[0].longTermOn, '2026-12-21')
})

test('does not hold for a long-term date the later year cannot reach', () => {
  const soon = () => position('SOON', [lot(1, 'SOON', 10, 50, 100, '2025-12-20')]) // long-term from 2026-12-21
  assert.deepEqual(ids(run([soon()], 1000, { waitUntil: '2026-12-20' })), [1])
  assert.deepEqual(ids(run([soon()], 1000, { waitUntil: '2026-12-21' })), [])
})

test('sell first wins over tax', () => {
  assert.deepEqual(ids(run([gain(), loss()], 1000, { sellFirst: new Set(['GAIN']) })), [1])
})

test('excluding one account leaves the other', () => {
  const a = position('LOSS', [lot(1, 'LOSS', 10, 150)], 'acct-a')
  const b = position('LOSS', [lot(2, 'LOSS', 10, 150)], 'acct-b')
  const out = run([a, b], 2000, { excluded: new Set(['acct-a']) })
  assert.deepEqual(ids(out), [2])
  assert.equal(out.picks[0].positionId, 'acct-b')
})

test('reports what it cannot raise', () => {
  assert.equal(run([gain()], 5000).unmetKrw, 4000)
})

test('a fifo queue stops at a blocked lot', () => {
  const p = position('LOSS', [lot(1, 'LOSS', 10, 50), lot(2, 'LOSS', 10, 150), lot(3, 'LOSS', 10, 50)])
  const out = run([p], 3000, washed)
  assert.deepEqual(ids(out), [1])
  assert.equal(out.unmetKrw, 2000)
})

test('a specific-lot account reaches any unblocked lot', () => {
  const p = withRule(position('LOSS', [lot(1, 'LOSS', 10, 50), lot(2, 'LOSS', 10, 150), lot(3, 'LOSS', 10, 90)]), { lotMethod: 'specific' })
  assert.deepEqual(ids(run([p], 1000)), [2])
  assert.deepEqual(ids(run([p], 1000, washed)), [3])
})

test('an average-cost account sells every lot pro rata, a whole number of shares in total', () => {
  const p = withRule(position('AVG', [lot(1, 'AVG', 10, 50), lot(2, 'AVG', 30, 90)]), { lotMethod: 'average' })
  const out = run([p], 250)
  assert.deepEqual(quantities(out), [0.75, 2.25])
  assert.equal(out.proceedsKrw, 300)
  assert.equal(out.picks.reduce((n, x) => n + Number(x.candidate.gainKrw), 0), 3 * (100 - 80))
})

test('an average-cost account with one blocked lot sells nothing', () => {
  const p = withRule(position('LOSS', [lot(1, 'LOSS', 10, 50), lot(2, 'LOSS', 10, 150)]), { lotMethod: 'average' })
  assert.deepEqual(ids(run([p], 500, washed)), [])
})

test('sells only what is left of a lot, without changing the map given', () => {
  const remaining = new Map([[1, 4]])
  const out = run([gain()], 1000, { remaining })
  assert.deepEqual(quantities(out), [4])
  assert.equal(out.unmetKrw, 600)
  assert.deepEqual([...remaining], [[1, 4]])
})

test('with no stored rate, sells won lots and leaves dollar lots', () => {
  const usd = { ...position('USD', [{ ...lot(3, 'USD', 10, 150), currency: 'USD', market: 'US' }]), currency: 'USD', market: 'US' as const }
  const won = position('WON', [{ ...lot(1, 'WON', 10, 50), acquisition_cost_usd: 1 }])
  const out = run([usd, won], 2000, { usdKrwRate: 0 })
  assert.deepEqual(ids(out), [1])
  assert.equal(out.proceedsKrw, 1000)
  assert.equal(out.unmetKrw, 1000)
})

test('with no stored rate, a recently bought won lot with a dollar cost is held: its US gain is unknown', () => {
  const p = position('LOSS', [{ ...lot(1, 'LOSS', 10, 50), acquisition_cost_usd: 1 }])
  assert.deepEqual(ids(run([p], 500, { ...washed, usdKrwRate: 0 })), [])
})

test('a won lot that is a loss only in dollars is washed too', () => {
  const p = position('LOSS', [{ ...lot(1, 'LOSS', 10, 50), acquisition_cost_usd: 10 }])
  assert.deepEqual(ids(run([p], 500, washed)), [])
})

test('a long fifo queue that gets dearer lot by lot is not scored prefix by prefix', () => {
  const p = position('LONG', Array.from({ length: 500 }, (_, i) => lot(i + 1, 'LONG', 1, 160 - i * 0.2)))
  let calls = 0
  const out = run([p], 40_000, { taxKrw: (rows: TaxPlanCandidate[]) => (calls++, taxKrw(rows)) })
  assert.deepEqual(ids(out), Array.from({ length: 400 }, (_, i) => i + 1))
  assert.ok(calls < 2000, `${calls} tax runs`)
})

test('scores every fifo prefix, whatever the shape of the tax', () => {
  // A loss already booked: gains below it give back an ordinary-income deduction at 33%, gains above cost 15%.
  const booked = 4200
  const kinked = (rows: TaxPlanCandidate[]) => {
    const net = rows.reduce((n, r) => n + Number(r.gainKrw), -booked)
    return net < 0 ? 0.33 * Math.max(net, -booked) : 0.15 * net
  }
  // A's second lot gains more per won than its first, yet selling both scores best.
  const a = position('A', [lot(1, 'A', 1, 467, 4667), lot(2, 'A', 1000, 0)])
  const c = position('C', [lot(3, 'C', 2000, 0)])
  assert.deepEqual(ids(run([a, c], 104_667, { taxKrw: kinked })), [1, 2])
})

test('a long fifo queue can still stop where its losses turn to gains', () => {
  const a = position('A', Array.from({ length: 200 }, (_, i) => lot(i + 1, 'A', 1, i < 31 ? 150 : 10)))
  const b = position('B', [lot(1000, 'B', 100, 90)])
  assert.deepEqual(ids(run([a, b], 5000)), [...Array.from({ length: 31 }, (_, i) => i + 1), 1000])
})

test('a whole-share account never sells a fraction, even when its lots hold fractions', () => {
  const crumbs = position('CRUMB', [lot(1, 'CRUMB', 0.4, 50), lot(2, 'CRUMB', 0.3, 50)])
  const none = run([crumbs], 1000)
  assert.deepEqual(ids(none), [])
  assert.equal(none.unmetKrw, 1000)
  const more = position('CRUMB', [lot(1, 'CRUMB', 0.4, 50), lot(2, 'CRUMB', 0.3, 50), lot(3, 'CRUMB', 5, 50)])
  const all = run([more], 10_000)
  assert.equal(all.picks.reduce((n, p) => n + p.quantity, 0), 5)
  const cut = run([more], 150)
  assert.equal(cut.picks.reduce((n, p) => n + p.quantity, 0), 2)
  assert.equal(run([withRule(crumbs, { fractional: true })], 1000).picks.reduce((n, p) => n + p.quantity, 0), 0.7)
})

const sold = (s: YearSelection) => s.picks.reduce((n, p) => n + p.quantity, 0)
const lots = (ticker: string, quantities: number[], firstId = 1) =>
  quantities.map((q, i) => lot(firstId + i, ticker, q, 50))

test('a whole-share fifo queue reaches past a fractional front lot to cover the need', () => {
  for (const [quantities, need, shares] of [[[0.5, 10], 40, 1], [[0.5, 10, 10], 40, 1], [[1.5, 5], 140, 2]] as const) {
    const out = run([position('FRAC', lots('FRAC', [...quantities]))], need)
    assert.equal(sold(out), shares, `${quantities} for ${need}`)
    assert.equal(out.unmetKrw, 0, `${quantities} for ${need}`)
  }
})

test('a whole-share average-cost account covers the need with whole shares of fractional lots', () => {
  for (const [quantities, need, shares] of [[[0.5, 10], 40, 1], [[1.5, 5], 140, 2], [[0.5, 0.5, 3], 400, 4]] as const) {
    const out = run([withRule(position('AVG', lots('AVG', [...quantities])), { lotMethod: 'average' })], need)
    assert.equal(sold(out), shares, `${quantities} for ${need}`)
    assert.equal(out.unmetKrw, 0, `${quantities} for ${need}`)
  }
})

test('a whole-share specific-lot account combines fractional lots into whole shares, and never sells a fraction', () => {
  const p = withRule(position('SPEC', lots('SPEC', [0.5, 0.5, 3])), { lotMethod: 'specific' })
  const all = run([p], 400)
  assert.equal(sold(all), 4)
  assert.equal(all.unmetKrw, 0)
  assert.equal(sold(run([p], 50)), 1)
  const half = run([withRule(position('SPEC', lots('SPEC', [0.5])), { lotMethod: 'specific' })], 40)
  assert.deepEqual(ids(half), [])
  assert.equal(half.unmetKrw, 40)
})

test('random fractional lots: whole shares per position, sale order kept, no shortfall the whole shares could cover', () => {
  let seed = 3
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  const methods = ['fifo', 'specific', 'average'] as const
  for (let round = 0; round < 400; round++) {
    let nextId = 1
    const positions = Array.from({ length: 1 + Math.floor(random() * 3) }, (_, p) => {
      const ticker = `R${p}`
      const price = 50 + Math.floor(random() * 100)
      const quantities = Array.from({ length: 1 + Math.floor(random() * 5) }, () => Math.round((0.1 + random() * 3) * 10) / 10)
      const lotList = quantities.map((q) => lot(nextId++, ticker, q, 20 + Math.floor(random() * 200), price, '2023-03-01'))
      return withRule(position(ticker, lotList), { lotMethod: methods[Math.floor(random() * 3)], fractional: random() < 0.2 })
    })
    const wholeValue = positions.reduce((n, p) => {
      const total = p.lots.reduce((m, l) => m + l.open_quantity, 0)
      const unit = Number(p.lots[0].native_market_value) / p.lots[0].open_quantity
      return n + (p.rule.fractional ? total : Math.floor(total + 1e-9)) * unit
    }, 0)
    const need = Math.round(random() * wholeValue * 1.2) + 1
    const out = run(positions, need)
    const label = `round ${round}: ${JSON.stringify(positions.map((p) => [p.rule.lotMethod, p.rule.fractional, p.lots.map((l) => l.open_quantity)]))} need ${need}`
    for (const p of positions) {
      const byLot = p.lots.map((l) => out.picks.filter((x) => x.lotId === l.id).reduce((n, x) => n + x.quantity, 0))
      const total = byLot.reduce((n, q) => n + q, 0)
      if (!p.rule.fractional) assert.ok(Math.abs(total - Math.round(total)) < 1e-6, `${label}: ${p.id} sells ${total}`)
      p.lots.forEach((l, i) => assert.ok(byLot[i] <= l.open_quantity + 1e-9, `${label}: lot ${l.id} oversold`))
      if (p.rule.lotMethod === 'fifo') {
        byLot.forEach((q, i) => {
          if (q > 1e-9) p.lots.slice(0, i).forEach((l, k) => assert.ok(Math.abs(byLot[k] - l.open_quantity) < 1e-6, `${label}: fifo order`))
        })
      }
      if (p.rule.lotMethod === 'average' && total > 0) {
        const share = total / p.lots.reduce((n, l) => n + l.open_quantity, 0)
        p.lots.forEach((l, i) => assert.ok(Math.abs(byLot[i] - l.open_quantity * share) < 1e-6, `${label}: average pro rata`))
      }
    }
    if (wholeValue >= need) assert.equal(out.unmetKrw, 0, label)
  }
})

test('a blocked row counts what the lot method keeps back, not only the blocked lot', () => {
  // Lot 2 is a loss washed by a recent buy.
  const queue = () => position('SOON', [lot(1, 'SOON', 4, 50), lot(2, 'SOON', 3, 150), lot(3, 'SOON', 2, 50)])
  const kept = (rule: Partial<SellablePosition['rule']>) => run([withRule(queue(), rule)], 100_000, { recentBuys: [{ ticker: 'SOON', date: '2026-11-26' }] }).blocked.map((b) => b.quantity)
  assert.deepEqual(kept({}), [5]) // fifo: the lot behind it cannot be reached
  assert.deepEqual(kept({ lotMethod: 'specific' }), [3])
  assert.deepEqual(kept({ lotMethod: 'average' }), [9])
})

test('a pick says the first day of the window it can be sold with the same tax', () => {
  const window = { windowStart: '2026-12-07', saleDate: '2027-01-29', recentBuys: [{ ticker: 'LOSS', date: '2026-11-26' }] }
  const turning = position('TURN', [lot(5, 'TURN', 10, 50, 100, '2026-01-10')]) // long-term from 2027-01-11
  const out = run([gain(), loss(), turning], 100_000, window)
  const earliest = new Map(out.picks.map((p) => [p.lotId, p.earliest]))
  assert.equal(earliest.get(1), '2026-12-07')
  assert.equal(earliest.get(2), '2026-12-27') // 31 days after the buy
  assert.equal(earliest.get(5), '2027-01-11')
  assert.ok(out.picks.every((p) => p.longTermOn == null))
  const waits = new Map(out.picks.map((p) => [p.lotId, p.waitsFor]))
  assert.deepEqual([waits.get(1), waits.get(2), waits.get(5)], [undefined, 'wash_sale', 'long_term'])
  assert.deepEqual(out.picks.map((p) => [p.lotId, p.washClear]).filter(([, date]) => date), [[2, '2026-12-27']])
})

test('a loss that turns long-term inside the window keeps that date', () => {
  const turning = position('TURN', [lot(1, 'TURN', 10, 150, 100, '2026-01-10')]) // long-term from 2027-01-11
  const [only] = run([turning], 1000, { windowStart: '2026-12-07', saleDate: '2027-01-29' }).picks
  assert.deepEqual([only.earliest, only.waitsFor], ['2027-01-11', 'long_term'])
})


test('a loss about to turn long-term is sold without waiting', () => {
  const soon = () => position('SOON', [lot(1, 'SOON', 10, 150, 100, '2025-12-20')]) // long-term from 2026-12-21
  const out = run([soon(), gain()], 1000, waiting)
  assert.deepEqual(ids(out), [1])
  assert.deepEqual(out.blocked, [])
  assert.equal(out.picks[0].longTermOn, undefined)
})

test('the long-term hold goes by the gain on the US return', () => {
  // Bought for won at a rate far from today's 1400, so the won and dollar results have opposite signs.
  const soon = (cost: number, costUsd: number) =>
    position('SOON', [{ ...lot(1, 'SOON', 10, cost, 100, '2025-12-20'), acquisition_cost_usd: costUsd }])
  assert.deepEqual(ids(run([soon(50, 1)], 1000, waiting)), [1]) // won gain, dollar loss
  const held = run([soon(150, 0.5)], 1000, waiting) // won loss, dollar gain
  assert.deepEqual(ids(held), [])
  assert.equal(held.unmetKrw, 1000)
})
