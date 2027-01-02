// One made-up collector run on disk, in the shape scripts/connector-import.mjs
// verifies.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createHash } from 'node:crypto'

const hash = (data) => createHash('sha256').update(data).digest('hex')

export function connectorFixture(t, {
  connection = 'test',
  accountId = 'acct',
  fetchedAt = '2026-11-13T12:00:00Z',
  positions = [{ ticker: 'TEST', quantity: '1.25' }],
  activities = [],
  cash = null,
} = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'connector-shadow-')))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const records = path.join(root, 'records'), runtime = path.join(root, 'runtime')
  const run = path.join(records, 'runs', 'synthetic-run')
  fs.mkdirSync(path.join(run, 'normalized'), { recursive: true })
  fs.mkdirSync(path.join(run, 'raw'), { recursive: true })
  fs.mkdirSync(path.join(runtime, 'live/latest-good'), { recursive: true })
  const accountRef = `snaptrade:${connection}:${accountId}`
  const at = (section, index) => ({ runId: 'synthetic-run', path: 'raw/observations.json', pointer: `/${section}/${index}` })
  const values = {
    accounts: [{ accountRef, providerAccountId: accountId, source: at('accounts', 0) }],
    balances: cash === null ? [] : [{ accountRef, currency: 'USD', cash, buyingPower: null, cashComposition: 'unknown', source: at('balances', 0) }],
    positions: positions.map((p, i) => ({
      accountRef, instrumentRef: `snaptrade:security-${i}`, ticker: p.ticker, currency: 'USD', quantity: p.quantity,
      averageUnitCost: null, cashEquivalent: p.cashEquivalent ?? false, lotAvailability: 'unknown', source: at('positions', i),
    })),
    activities: activities.map((a, i) => ({
      accountRef, providerActivityId: a.id, ticker: a.symbol?.symbol ?? null, transactionDate: a.trade_date?.slice(0, 10) ?? null, cashFlowAmount: null, quantityDelta: null,
      revision: 1, state: 'posted', priorSources: [], source: at('activities', i),
    })),
    'tax-lots': [],
  }
  const raw = JSON.stringify({
    accounts: [{ id: accountId }],
    balances: cash === null ? [] : [{ cash }],
    positions: positions.map((p) => ({ units: p.quantity })),
    activities,
  })
  fs.writeFileSync(path.join(run, 'raw/observations.json'), raw)
  const files = { 'raw/observations.json': { sha256: hash(raw), bytes: Buffer.byteLength(raw) } }
  for (const [name, rows] of Object.entries(values)) {
    const text = JSON.stringify(rows)
    fs.writeFileSync(path.join(run, `normalized/${name}.json`), text)
    files[`normalized/${name}.json`] = { sha256: hash(text), bytes: Buffer.byteLength(text), records: rows.length }
  }
  const section = { capability: 'supported', result: 'complete', asOf: null, asOfPrecision: 'unknown' }
  const manifest = { schemaVersion: '1.0', runId: 'synthetic-run', provider: 'snaptrade', environment: 'live', sample: false, connectionKey: connection, connectionId: 'synthetic-connection', accountIds: [accountId], collectorVersion: '0.1.0', normalizerVersion: '1.0', startedAt: fetchedAt, fetchedAt, historyScan: 'full', lastFullScanAt: fetchedAt, accountStatus: [], dependencies: [], sections: Object.fromEntries(['accounts', 'balances', 'positions', 'activities'].map((k) => [k, { ...section }])), files }
  const pointer = { schemaVersion: '1.0', runId: manifest.runId, manifestSha256: hash(JSON.stringify(manifest)), connectionKey: connection, environment: 'live' }
  function write() {
    fs.writeFileSync(path.join(run, 'manifest.json'), JSON.stringify(manifest))
    pointer.manifestSha256 = hash(JSON.stringify(manifest))
    fs.writeFileSync(path.join(runtime, `live/latest-good/${connection}.json`), JSON.stringify(pointer))
  }
  write()
  const env = { FINANCE_MODE: 'private', FINANCE_CONNECTOR_EXPORT_DIR: runtime, FINANCE_CONNECTOR_RECORDS_DIR: records, FINANCE_CONNECTOR_CONNECTION: connection }
  const config = { exportDir: runtime, recordsDir: records }
  return { root, records, runtime, run, manifest, pointer, write, env, accountRef, config }
}
