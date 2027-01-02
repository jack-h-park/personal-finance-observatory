import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { readKrTypes } from '../lib/tax-years/refs'
import { classifySale, treatmentFor, type ClassifyRefs } from '../lib/tax-years/classify'
import { TAX_RULES } from '../lib/tax-years/rules'
import type { TaxPolicy } from '../lib/tax-policy'

// Every ticker and figure below is invented or a public symbol used as a shape.
const refs: ClassifyRefs = { krTypes: new Map([['005930', 'EQUITY'], ['069500', 'EQUITY'], ['111111', 'ETF']]), listedFunds: new Set(['069500']) }

const row = (over: Partial<{ market: string; currency: string; ticker: string; asset_class: string | null }> = {}) => ({
  market: 'KR',
  currency: 'KRW',
  ticker: '005930',
  asset_class: 'security' as string | null,
  ...over,
})

const policy = (assumptions: Record<string, unknown> = {}) =>
  ({ jurisdictions: [{ code: 'KR', enabled: true, filingCurrency: 'KRW', manualAssumptions: assumptions }] }) as unknown as TaxPolicy

test('classifies by what the asset is, not by the market column', () => {
  assert.equal(classifySale(row({ ticker: 'AAPL' }), refs), 'foreign_stock')
  assert.equal(classifySale(row({ currency: 'USD', ticker: 'SPY' }), refs), 'foreign_stock')
  assert.equal(classifySale(row({ market: 'US', currency: 'USD', ticker: 'AAA' }), refs), 'foreign_stock')
  assert.equal(classifySale(row(), refs), 'kr_stock')
  assert.equal(classifySale(row({ ticker: '069500' }), refs), 'kr_fund')
  assert.equal(classifySale(row({ ticker: '111111' }), refs), 'kr_fund')
  assert.equal(classifySale(row({ ticker: '222222' }), refs), 'unclassified')
  assert.equal(classifySale(row({ market: 'US', currency: 'USD', ticker: '912810AA0' }), refs), 'bond')
  assert.equal(classifySale(row({ market: 'US', currency: 'USD', ticker: 'IAU' }), refs), 'gold')
  assert.equal(classifySale(row({ ticker: 'GOLDSPOT', asset_class: 'gold' }), refs), 'gold')
  assert.equal(classifySale(row({ market: 'CRYPTO', ticker: 'BTC' }), refs), 'crypto')
  assert.equal(classifySale(row({ ticker: 'AAPL', asset_class: 'memberCapital' }), refs), 'unclassified')
})

test('treatment follows the bucket and the instrument', () => {
  assert.deepEqual(treatmentFor(row(), 'kr_stock', 2026, policy()), { us: 'taxed', kr: 'not_taxed' })
  assert.equal(treatmentFor(row(), 'kr_stock', 2026, policy({ domesticMajorShareholder: true })).kr, 'taxed')
  assert.equal(treatmentFor(row(), 'kr_stock', 2026, policy({ domesticListedOffMarketSale: true })).kr, 'taxed')
  assert.deepEqual(treatmentFor(row(), 'foreign_stock', 2025, null), { us: 'taxed', kr: 'taxed' })
  assert.deepEqual(treatmentFor(row(), 'kr_fund', 2025, null), { us: 'pfic', kr: 'dividend_income' })
  assert.equal(treatmentFor(row({ market: 'CRYPTO' }), 'crypto', 2026, null).kr, 'not_yet')
  assert.equal(treatmentFor(row({ market: 'CRYPTO' }), 'crypto', 2029, null).kr, 'check')
  assert.deepEqual(treatmentFor(row({ market: 'US', currency: 'USD', ticker: 'IAU' }), 'gold', 2026, null), { us: 'collectible', kr: 'taxed' })
  assert.deepEqual(treatmentFor(row({ ticker: 'GOLDSPOT', asset_class: 'gold' }), 'gold', 2026, null), { us: 'collectible', kr: 'check' })
  assert.deepEqual(treatmentFor(row(), 'bond', 2026, null), { us: 'taxed', kr: 'check' })
  assert.deepEqual(treatmentFor(row(), 'unclassified', 2026, null), { us: 'check', kr: 'check' })
})

test('every rule says how far it was checked', () => {
  assert.ok(TAX_RULES.length >= 11)
  assert.equal(new Set(TAX_RULES.map((rule) => rule.id)).size, TAX_RULES.length)
  for (const rule of TAX_RULES) {
    assert.match(rule.checkedOn, /^\d{4}-\d{2}-\d{2}$/)
    if (rule.status === 'verified') assert.ok(rule.url?.startsWith('https://'), rule.id)
  }
})

test('a code no longer held takes its type from the sold list; a held quote wins', () => {
  const file = path.join(mkdtempSync(path.join(tmpdir(), 'kr-types-')), 'kr-prices.json')
  writeFileSync(file, JSON.stringify({ prices: [{ ticker: '111111', instrumentType: 'EQUITY' }], soldTypes: [{ ticker: '111111', instrumentType: 'ETF' }, { ticker: '222222', instrumentType: 'ETF' }] }))
  assert.deepEqual([...readKrTypes(file)].sort(), [['111111', 'EQUITY'], ['222222', 'ETF']])
  writeFileSync(file, JSON.stringify({ prices: [] }))
  assert.deepEqual([...readKrTypes(file)], [])
})

test('a collectible rate seen only for bullion is not marked verified', () => {
  assert.equal(TAX_RULES.find((rule) => rule.id === 'usCollectibles')!.status, 'partial')
})
