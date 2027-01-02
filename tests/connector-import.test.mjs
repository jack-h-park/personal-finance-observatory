import assert from 'node:assert/strict'
import test from 'node:test'
import fs from 'node:fs'
import path from 'node:path'
import { loadConnectorShadow, compareConnectorPositions } from '../scripts/connector-import.mjs'
import { connectorFixture as fixture } from './connector-fixture.mjs'

test('unconfigured connector is inert', () => assert.equal(loadConnectorShadow({}), null))
test('pins a completed run and reports freshness separately', (t) => {
  const f = fixture(t), result = loadConnectorShadow(f.env, new Date('2026-11-15T12:00:00Z'))
  assert.equal(result.ok, true)
  assert.equal(result.mode, 'shadow')
  assert.equal(result.freshness, 'warning')
  assert.equal(result.data.positions[0].quantity, '1.25')
})
test('corrupt payload never becomes an empty successful account', (t) => {
  const f = fixture(t)
  fs.writeFileSync(path.join(f.run, 'normalized/positions.json'), '[]')
  assert.equal(loadConnectorShadow(f.env).ok, false)
})
test('rejects forged run paths, symlinks, partial sections and demo exports', (t) => {
  const f = fixture(t)
  f.pointer.runId = '../outside'
  fs.writeFileSync(path.join(f.runtime, 'live/latest-good/test.json'), JSON.stringify(f.pointer))
  assert.equal(loadConnectorShadow(f.env).ok, false)
  f.pointer.runId = f.manifest.runId; f.manifest.sections.positions.result = 'partial'; f.write()
  assert.equal(loadConnectorShadow(f.env).ok, false)
  f.manifest.sections.positions.result = 'complete'; f.manifest.environment = 'demo'; f.write()
  assert.equal(loadConnectorShadow(f.env).ok, false)
  f.manifest.environment = 'live'; f.write()
  fs.renameSync(path.join(f.run, 'normalized/positions.json'), path.join(f.root, 'positions.json'))
  fs.symlinkSync(path.join(f.root, 'positions.json'), path.join(f.run, 'normalized/positions.json'))
  assert.equal(loadConnectorShadow(f.env).ok, false)
})
test('aliases fail closed and sample refuses private connector roots', (t) => {
  const f = fixture(t)
  assert.equal(loadConnectorShadow({ ...f.env, STOCK_CONNECTOR_EXPORT_DIR: '/other' }).ok, false)
  assert.equal(loadConnectorShadow({ ...f.env, FINANCE_MODE: 'sample' }).ok, false)
})
test('mapping is explicit, missing differs from zero and core fund is uncertain', () => {
  const rows = [{ accountRef: 'ref', instrumentRef: 'snaptrade:security', ticker: 'TEST', quantity: '1.25' }, { accountRef: 'ref', instrumentRef: 'snaptrade:core', ticker: 'SPAXX', quantity: '100' }]
  const holdings = [{ account: 'Fidelity Existing', ticker: 'TEST', quantity: 1.25 }]
  const original = structuredClone(holdings)
  assert.equal(compareConnectorPositions(rows, holdings, {}).some(x => x.code === 'unmapped_account'), true)
  const found = compareConnectorPositions(rows, holdings, { ref: { account: 'Fidelity Existing', instruments: { 'snaptrade:security': 'TEST' } } })
  assert.equal(found.some(x => x.code === 'core_cash_unverified'), true)
  assert.equal(found.some(x => x.code === 'quantity_mismatch'), false)
  assert.deepEqual(holdings, original)
  assert.equal(compareConnectorPositions([{ accountRef: 'ref', instrumentRef: 'snaptrade:security', ticker: 'NEW', quantity: '0' }], holdings, { ref: { account: 'Fidelity Existing', instruments: { 'snaptrade:security': 'TEST' } } }).some(x => x.code === 'instrument_symbol_mismatch'), true)
})
test('a complete empty connector cannot conceal existing mapped holdings', () => {
  assert.equal(compareConnectorPositions([], [{ account: 'Existing', ticker: 'TEST', quantity: 1 }], { ref: { account: 'Existing', instruments: { 'snaptrade:security': 'TEST' } } }).some(x => x.code === 'missing_connector_position'), true)
})
test('quantity comparisons preserve decimal differences beyond floating precision', () => {
  assert.equal(compareConnectorPositions([{ accountRef: 'ref', instrumentRef: 'snaptrade:security', ticker: 'TEST', quantity: '9007199254740993' }], [{ account: 'Existing', ticker: 'TEST', quantity: '9007199254740992' }], { ref: { account: 'Existing', instruments: { 'snaptrade:security': 'TEST' } } }).some(x => x.code === 'quantity_mismatch'), true)
})

test('unreadable collection status stays unknown and unchanged requires verified lineage', t => {
  const f = fixture(t)
  assert.equal(loadConnectorShadow(f.env).latestStatus.status, 'unknown')
  f.manifest.sections.positions.result = 'unchanged'; f.write()
  assert.equal(loadConnectorShadow(f.env).ok, false)
})
test('ticker alone never establishes instrument identity', () => {
  const found = compareConnectorPositions([{ accountRef: 'ref', instrumentRef: 'snaptrade:new', ticker: 'TEST', quantity: '1' }], [{ account: 'Existing', ticker: 'TEST', quantity: 1 }], { ref: { account: 'Existing' } })
  assert.ok(found.some(x => x.code === 'unmapped_instrument'))
})
test('duplicate connector identities cannot pass by comparing each against one legacy row', () => {
  const row = { accountRef: 'ref', instrumentRef: 'snaptrade:security', ticker: 'TEST', quantity: '1' }
  assert.ok(compareConnectorPositions([row, row], [{ account: 'Existing', ticker: 'TEST', quantity: 1 }], { ref: { account: 'Existing', instruments: { 'snaptrade:security': 'TEST' } } }).some(x => x.code === 'duplicate_connector_position'))
})
