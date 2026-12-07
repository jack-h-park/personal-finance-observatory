import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { compactSaleSet, estimateSaleSet, repriceForSaleDate, type TaxPlanningLot } from '../lib/tax-planning'
import type { TaxPolicy } from '../lib/tax-policy'

// Invented tickers and amounts throughout; the repository is public.

const RATE = 1400
const examplePolicy = (): TaxPolicy =>
  JSON.parse(readFileSync(path.join(import.meta.dirname, '..', 'data', 'tax-policy.example.json'), 'utf8')) as TaxPolicy

let seed = 5
const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647

function randomLot(id: number): TaxPlanningLot {
  const usd = random() < 0.5
  const quantity = 1 + Math.floor(random() * 9)
  const cost = (usd ? 50 : 50_000) * (0.4 + random() * 1.2)
  const price = usd ? 100 : 100_000
  const lot: TaxPlanningLot = {
    id, market: usd ? 'US' : random() < 0.3 ? 'US' : 'KR', currency: usd ? 'USD' : 'KRW', brokerage: 'Invented Broker',
    account: 'T-1', ticker: `T${id % 7}`, name: 'Sample', acquired_date: random() < 0.5 ? '2023-02-01' : '2026-06-01',
    open_quantity: quantity, native_cost_basis: quantity * cost, native_market_value: random() < 0.1 ? null : quantity * price,
    native_unrealized_gl: null, cost_basis_krw: quantity * cost * (usd ? RATE : 1), holding_days: null, tax_term: null,
  }
  if (!usd && random() < 0.5) lot.acquisition_cost_usd = (quantity * cost) / (RATE * (0.9 + random() * 0.2))
  if (usd && random() < 0.5) lot.acquisition_cost_krw = quantity * cost * RATE * (0.9 + random() * 0.2)
  return lot
}

test('a compacted sale set is taxed as the rows it stands for', () => {
  const policy = examplePolicy()
  for (let round = 0; round < 50; round++) {
    const lots = Array.from({ length: 1 + Math.floor(random() * 40) }, (_, i) => randomLot(i + 1))
    const rows = repriceForSaleDate(lots, { saleDate: '2026-12-06', usdKrwRate: RATE })
    const compacted = compactSaleSet(rows)
    assert.ok(compacted.length <= 16, `${compacted.length} rows`)
    for (const year of [2026, 2027]) {
      const tax = (candidates: typeof rows) =>
        estimateSaleSet({ candidates, policy, scenario: 'US_AND_KR', year, usdKrwRate: RATE }).totalUsd
      assert.ok(Math.abs(tax(rows) - tax(compacted)) < 1e-6, `round ${round}, ${year}: ${tax(rows)} vs ${tax(compacted)}`)
    }
  }
})

test('compacting does not change the rows given', () => {
  const rows = repriceForSaleDate([randomLot(1), randomLot(2), randomLot(3)], { saleDate: '2026-12-06', usdKrwRate: RATE })
  const before = structuredClone(rows)
  compactSaleSet(rows)
  assert.deepEqual(rows, before)
})
