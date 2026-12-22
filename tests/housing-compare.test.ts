import assert from 'node:assert/strict'
import test from 'node:test'
import type { CashRaisePlan, CashRaiseResult } from '../lib/cash-raise/plan'
import { compareHousing, fundingFrom, GLANCE_DEPOSITS_KRW, GLANCE_RETURNS_PCT, glanceLoanKrw, glanceKrw, glancePartial, glanceVerdict, jeonseAtAGlance, type Funding } from '../lib/housing/compare'
import { parseCompareParams, type CompareParams } from '../lib/housing/params'
import { DEFAULT_HOUSING_SETTINGS } from '../lib/housing/settings'

// Invented figures only.

const base = parseCompareParams({}, DEFAULT_HOUSING_SETTINGS, '2026-12-18')
const P: CompareParams = {
  ...base,
  depositKrw: 500_000_000, wolseDepositKrw: 50_000_000, rentKrw: 1_500_000,
  loanKrw: 250_000_000, loanRatePct: 2.0, loanTax: true, officialRatePct: 4.6, taxableBaseKrw: 180_000_000,
  returnPct: 6, cashRatePct: 3, years: 2, insuranceRatePct: 0, lossAllowancePct: 0, conversionRatePct: 0,
}
const J: Funding = { targetKrw: 200_000_000, cashKrw: 100_000_000, soldKrw: 100_000_000, saleTaxKrw: 2_400_000, unfundedKrw: 0, incomplete: false }
const W: Funding = { targetKrw: 50_000_000, cashKrw: 50_000_000, soldKrw: 0, saleTaxKrw: 0, unfundedKrw: 0, incomplete: false }
const near = (actual: number, expected: number) => assert.ok(Math.abs(actual - expected) < 0.01, `${actual} is not ${expected}`)
const gapAt = (p: CompareParams, j = J, w = W) => compareHousing(p, j, w).sensitivity[1].gapKrw

test('each option is the sum of its monthly lines', () => {
  const r = compareHousing(P, J, W)
  // loan interest, loan tax, cash forgone, sold forgone, sale tax spread over 24 months
  near(r.jeonse.monthlyKrw, (250_000_000 * 0.02) / 12 + 2_717_000 / 12 + 211_500 + 500_000 + 100_000)
  near(r.wolse.monthlyKrw, 1_500_000 + 105_750)
  assert.equal(r.jeonse.partial, false)
  assert.deepEqual(r.jeonse.lines.map((l) => l.key), ['loanInterest', 'loanTax', 'cashForgone', 'soldForgone', 'saleTax', 'insurance', 'lossAllowance'])
  assert.deepEqual(r.wolse.lines.map((l) => l.key), ['rent', 'cashForgone', 'soldForgone', 'saleTax'])
})

test('insurance and the loss allowance are a share of the deposit a year', () => {
  const r = compareHousing({ ...P, insuranceRatePct: 0.12, lossAllowancePct: 0.24 }, J, W)
  near(r.jeonse.lines.find((l) => l.key === 'insurance')!.monthlyKrw!, 50_000)
  near(r.jeonse.lines.find((l) => l.key === 'lossAllowance')!.monthlyKrw!, 100_000)
})

test('the loan tax is left out when it is turned off', () => {
  const r = compareHousing({ ...P, loanTax: false }, J, W)
  assert.equal(r.jeonse.lines.find((l) => l.key === 'loanTax')!.monthlyKrw, 0)
  assert.equal(r.jeonse.partial, false)
})

test('break-even rent and return agree with each other', () => {
  const r = compareHousing(P, J, W)
  assert.equal(r.direction, 'rent_cheaper_above')
  assert.equal(r.breakEvenRentKrw, P.rentKrw + r.sensitivity[1].gapKrw)
  assert.ok(Math.abs(gapAt({ ...P, returnPct: r.breakEvenReturnPct! })) < 1)
  assert.ok(Math.abs(gapAt({ ...P, rentKrw: r.breakEvenRentKrw })) < 1)
})

test('the sensitivity strip is the gap at the return less and more 2 points', () => {
  const r = compareHousing(P, J, W)
  assert.deepEqual(r.sensitivity.map((s) => s.returnPct), [4, 6, 8])
  // Selling 100M more for jeonse: each point of return moves the gap by 100M × 1% / 12.
  assert.ok(Math.abs(r.sensitivity[2].gapKrw - r.sensitivity[1].gapKrw - 2 * 83_333.33) < 1)
})

test('equal sales mean the answer does not depend on the return', () => {
  const r = compareHousing(P, { ...J, soldKrw: 0 }, W)
  assert.equal(r.direction, 'no_flip')
  assert.equal(r.breakEvenReturnPct, null)
})

test('selling more for monthly rent flips the direction', () => {
  assert.equal(compareHousing(P, { ...J, soldKrw: 0 }, { ...W, soldKrw: 50_000_000 }).direction, 'rent_cheaper_below')
})

test('a missing taxable base leaves the loan tax uncomputed and the cost partial', () => {
  const r = compareHousing({ ...P, taxableBaseKrw: null }, J, W)
  assert.equal(r.jeonse.lines.find((l) => l.key === 'loanTax')!.monthlyKrw, null)
  assert.equal(r.jeonse.partial, true)
})

test('short funding or an uncomputed sale tax marks the cost partial', () => {
  assert.equal(compareHousing(P, { ...J, unfundedKrw: 30_000_000 }, W).jeonse.partial, true)
  const r = compareHousing(P, { ...J, saleTaxKrw: null, incomplete: true }, W)
  assert.equal(r.jeonse.partial, true)
  assert.equal(r.jeonse.lines.find((l) => l.key === 'saleTax')!.monthlyKrw, null)
})

test('the legal conversion rate gives a reference rent when it is entered', () => {
  assert.equal(compareHousing(P, J, W).legalRentKrw, null)
  near(compareHousing({ ...P, conversionRatePct: 4.8 }, J, W).legalRentKrw!, 1_800_000) // 450M × 4.8% / 12
})

const plan = (over: Partial<CashRaisePlan>): CashRaisePlan => ({
  kind: 'this_year', years: [], taxKrw: 0, netGainKrw: 0, lossCarried: { shortUsd: 0, longUsd: 0 }, lossCarriedInto: 2027,
  deductionSavingKrw: 0, costsKrw: 0, costsTaxEffectKrw: 0, unmetKrw: 0, incomplete: false, blocked: [], moves: [], ...over,
})
const year = (proceedsKrw: number) => ({ proceedsKrw }) as CashRaisePlan['years'][number]

test('fundingFrom takes cash first, then the best plan, and reports what is unmet', () => {
  const result: CashRaiseResult = {
    countedCashKrw: 120_000_000, needKrw: 100_000_000, best: 'split',
    plans: [plan({ kind: 'this_year', taxKrw: 9_000_000, years: [year(100_000_000)] }), plan({ kind: 'split', taxKrw: 2_400_000, years: [year(60_000_000), year(45_000_000)] })],
  }
  assert.deepEqual(fundingFrom(result, 200_000_000, 20_000_000), {
    targetKrw: 200_000_000, cashKrw: 100_000_000, soldKrw: 100_000_000, saleTaxKrw: 2_400_000, unfundedKrw: 0, incomplete: false,
  })
})

test('fundingFrom reports short funding and an uncomputed tax', () => {
  const result: CashRaiseResult = { countedCashKrw: 10_000_000, needKrw: 90_000_000, best: 'this_year', plans: [plan({ unmetKrw: 40_000_000, incomplete: true, years: [year(50_000_000)] })] }
  const f = fundingFrom(result, 100_000_000, 0)
  assert.deepEqual([f.cashKrw, f.soldKrw, f.saleTaxKrw, f.unfundedKrw, f.incomplete], [10_000_000, 50_000_000, null, 40_000_000, true])
})

test('nothing to fund is all zeros, and no plan is read', () => {
  assert.deepEqual(fundingFrom(null, 0, 0), { targetKrw: 0, cashKrw: 0, soldKrw: 0, saleTaxKrw: 0, unfundedKrw: 0, incomplete: false })
})

test('with no loan, a missing taxable base costs nothing and leaves the cost whole', () => {
  const r = compareHousing({ ...P, loanKrw: 0, taxableBaseKrw: null }, J, W)
  assert.equal(r.jeonse.lines.find((l) => l.key === 'loanTax')!.monthlyKrw, 0)
  assert.equal(r.jeonse.partial, false)
})

test('the comparison as a whole is partial when either option is', () => {
  assert.equal(compareHousing(P, J, W).partial, false)
  assert.equal(compareHousing({ ...P, taxableBaseKrw: null }, J, W).partial, true)
  assert.equal(compareHousing(P, J, { ...W, unfundedKrw: 1 }).partial, true)
})

// The table at a glance: invented funding for each deposit, all from cash and holdings.
const NONE: Funding = fundingFrom(null, 0, 0)
const funded = (targetKrw: number, cashKrw = Math.min(targetKrw, 100_000_000)): Funding =>
  ({ targetKrw, cashKrw, soldKrw: targetKrw - cashKrw, saleTaxKrw: (targetKrw - cashKrw) * 0.01, unfundedKrw: 0, incomplete: false })
const G: CompareParams = { ...P, loanKrw: 0, loanTax: false }
const FUNDING = new Map(GLANCE_DEPOSITS_KRW.map((d) => [d, funded(d)]))

test('the table has a row per deposit and a cell per return', () => {
  const rows = jeonseAtAGlance(G, FUNDING, null)
  assert.deepEqual(rows.map((r) => r.depositKrw), [...GLANCE_DEPOSITS_KRW])
  assert.ok(rows.every((r) => r.cells.map((c) => c.returnPct).join() === GLANCE_RETURNS_PCT.join()))
})

test('a cell is the jeonse cost with nothing to compare against', () => {
  const [row] = jeonseAtAGlance(G, FUNDING, null)
  const d = row.depositKrw
  for (const cell of row.cells) {
    const expected = compareHousing({ ...G, depositKrw: d, rentKrw: 0, wolseDepositKrw: 0, returnPct: cell.returnPct }, funded(d), NONE).jeonse.monthlyKrw
    near(cell.monthlyKrw, expected)
  }
})

test('the table does not depend on the listing entered', () => {
  const listing = { ...G, depositKrw: 123_000_000, wolseDepositKrw: 45_000_000, rentKrw: 999_000, returnPct: 11 }
  assert.deepEqual(jeonseAtAGlance(listing, FUNDING, null), jeonseAtAGlance(G, FUNDING, null))
})

test('a higher return costs more when holdings are sold', () => {
  const [row] = jeonseAtAGlance(G, FUNDING, null)
  assert.ok(row.cells[0].monthlyKrw < row.cells[1].monthlyKrw && row.cells[1].monthlyKrw < row.cells[2].monthlyKrw)
})

test('the saved loan is capped at the deposit, and a deposit within it is loan cost only', () => {
  const loaned = { ...G, loanKrw: 400_000_000, loanRatePct: 2 }
  assert.equal(glanceLoanKrw(loaned, 300_000_000), 300_000_000)
  assert.equal(glanceLoanKrw(loaned, 500_000_000), 400_000_000)
  const [row] = jeonseAtAGlance(loaned, new Map([[300_000_000, NONE]]), null)
  near(row.cells[0].monthlyKrw, (300_000_000 * 0.02) / 12)
  assert.equal(row.cells[0].partial, false)
})

test('money cash and sales cannot raise is priced at the return, like sold holdings, and marked', () => {
  // 300M: 100M cash, 150M sold, 50M that cannot be raised.
  const short: Funding = { targetKrw: 300_000_000, cashKrw: 100_000_000, soldKrw: 150_000_000, saleTaxKrw: 1_500_000, unfundedKrw: 50_000_000, incomplete: false }
  const rows = jeonseAtAGlance(G, new Map([[300_000_000, short]]), null)
  assert.equal(rows[0].unfundedKrw, 50_000_000)
  const asSold = compareHousing({ ...G, depositKrw: 300_000_000, rentKrw: 0, wolseDepositKrw: 0, returnPct: 5 }, { ...short, soldKrw: 200_000_000, unfundedKrw: 0 }, NONE).jeonse.monthlyKrw
  near(rows[0].cells[1].monthlyKrw, asSold)
  assert.ok(rows[0].cells.every((c) => c.partial))
  // 500M: no funding in the map, so all of it is priced at the return.
  assert.equal(rows[1].unfundedKrw, 500_000_000)
  near(rows[1].cells[1].monthlyKrw, (500_000_000 * 0.05) / 12)
  assert.equal(jeonseAtAGlance(G, FUNDING, null)[0].unfundedKrw, 0)
})

test('an uncomputed sale tax marks the cells partial without a shortfall', () => {
  const [row] = jeonseAtAGlance(G, new Map([[300_000_000, { ...funded(300_000_000), saleTaxKrw: null, incomplete: true }]]), null)
  assert.equal(row.unfundedKrw, 0)
  assert.ok(row.cells.every((c) => c.partial))
})

test('a cell says how far its cost is from the rent the cash flow covers, and nothing without one', () => {
  const cells = jeonseAtAGlance(G, FUNDING, 1_500_000).flatMap((r) => r.cells)
  assert.ok(cells.some((c) => c.overCeilingKrw! > 0) && cells.some((c) => c.overCeilingKrw! < 0))
  for (const c of cells) near(c.overCeilingKrw!, c.monthlyKrw - 1_500_000)
  // With no rent covered, "any rent you can cover is cheaper" would be empty, so there is no gap to state.
  for (const ceiling of [null, 0, -200_000]) {
    assert.ok(jeonseAtAGlance(G, FUNDING, ceiling).flatMap((r) => r.cells).every((c) => c.overCeilingKrw === null))
  }
})

test('the table tells why it is partial: an uncomputed sale tax, or the loan tax without a taxable base', () => {
  const taxless = new Map(FUNDING); taxless.set(500_000_000, { ...funded(500_000_000), saleTaxKrw: null, incomplete: true })
  assert.deepEqual(glancePartial(G, taxless), { saleTax: true, baseMissing: false })
  assert.deepEqual(glancePartial(G, FUNDING), { saleTax: false, baseMissing: false })
  const loaned = { ...G, loanKrw: 100_000_000, loanRatePct: 2, loanTax: true, officialRatePct: 4.6, taxableBaseKrw: null }
  assert.deepEqual(glancePartial(loaned, FUNDING), { saleTax: false, baseMissing: true })
  assert.equal(glancePartial({ ...loaned, loanRatePct: 5 }, FUNDING).baseMissing, false) // at or above the official rate there is no benefit
})

test('the table reads deposits in 억 and costs in whole 만, in Korean', () => {
  assert.equal(glanceKrw(300_000_000, 'ko'), '3억')
  assert.equal(glanceKrw(1_000_000_000, 'ko'), '10억')
  assert.equal(glanceKrw(230_427, 'ko'), '23만')
  assert.equal(glanceKrw(3_315_057, 'ko'), '332만')
  assert.equal(glanceKrw(26_948_524, 'ko'), '2,695만')
  assert.equal(glanceKrw(300_000_000, 'en'), '₩300M')
})

test('an amount under 10,000 won keeps its unit, so it never reads as a bare number', () => {
  assert.equal(glanceKrw(158, 'ko'), '₩158')
  assert.equal(glanceKrw(9_999, 'ko'), '₩9,999')
  assert.equal(glanceKrw(10_000, 'ko'), '1만')
})

test('a row says how its deposit is raised: loan, cash, sales and what they cannot raise', () => {
  const loaned = { ...G, loanKrw: 100_000_000, loanRatePct: 2 }
  const short: Funding = { targetKrw: 200_000_000, cashKrw: 50_000_000, soldKrw: 120_000_000, saleTaxKrw: 1_200_000, unfundedKrw: 30_000_000, incomplete: false }
  const [row] = jeonseAtAGlance(loaned, new Map([[300_000_000, short]]), null)
  assert.deepEqual({ loan: row.loanKrw, cash: row.cashKrw, sold: row.soldKrw, unfunded: row.unfundedKrw }, { loan: 100_000_000, cash: 50_000_000, sold: 120_000_000, unfunded: 30_000_000 })
  assert.equal(row.loanKrw + row.cashKrw + row.soldKrw + row.unfundedKrw, row.depositKrw)
})

test('a cell carries the cost lines it is the sum of', () => {
  const [row] = jeonseAtAGlance(G, FUNDING, null)
  for (const cell of row.cells) {
    near(cell.lines.reduce((sum, l) => sum + (l.monthlyKrw ?? 0), 0), cell.monthlyKrw)
    assert.ok(cell.lines.some((l) => l.key === 'soldForgone'))
  }
})

test('the verdict says up to which deposit the cash flow covers, at the chosen return', () => {
  const rows = jeonseAtAGlance(G, FUNDING, null)
  const at5 = rows.map((r) => r.cells[1].monthlyKrw)
  // A ceiling between the second and third deposits.
  const mid = (at5[1] + at5[2]) / 2
  assert.deepEqual(glanceVerdict(rows, 5, mid), { kind: 'upTo', coveredKrw: 500_000_000, aboveKrw: 700_000_000 })
  assert.deepEqual(glanceVerdict(rows, 5, at5[3] + 1), { kind: 'all' })
  assert.deepEqual(glanceVerdict(rows, 5, at5[0] - 1), { kind: 'none', aboveKrw: 300_000_000 })
  for (const ceiling of [null, 0, -200_000]) assert.equal(glanceVerdict(rows, 5, ceiling), null)
  // The same ceiling reads differently at another return.
  assert.notDeepEqual(glanceVerdict(rows, 7, mid), glanceVerdict(rows, 3, mid))
})

test('a deposit above the ceiling ends the covered run even if a larger one costs less', () => {
  const rows = jeonseAtAGlance(G, FUNDING, null)
  const cost = (i: number) => rows[i].cells[1].monthlyKrw
  const odd = rows.map((r, i) => (i === 3 ? { ...r, cells: r.cells.map((c) => ({ ...c, monthlyKrw: 1 })) } : r))
  assert.deepEqual(glanceVerdict(odd, 5, (cost(0) + cost(1)) / 2), { kind: 'upTo', coveredKrw: 300_000_000, aboveKrw: 500_000_000 })
})
