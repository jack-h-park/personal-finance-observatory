// The private map that says which collected account belongs to which file
// account. See "US activity feed" in docs/operations/finance-connectors.md.
import fs from 'node:fs'
import path from 'node:path'

const BROKERAGES = new Set(['Chase', 'Fidelity', 'Merrill'])
const MODES = new Set(['off', 'shadow', 'live'])
const text = (value) => typeof value === 'string' && value.length > 0
const object = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)

function valid(map) {
  if (!object(map) || map.schemaVersion !== 1 || !object(map.connections) || !Array.isArray(map.accounts)) return false
  const folders = Object.values(map.connections).every(
    (c) => object(c) && [c.exportDir, c.recordsDir].every((dir) => text(dir) && path.isAbsolute(dir)),
  )
  const accounts = map.accounts.every(
    (a) =>
      object(a) &&
      Object.hasOwn(map.connections, a.connection) &&
      text(a.accountRef) &&
      BROKERAGES.has(a.brokerage) &&
      MODES.has(a.mode) &&
      object(a.fileAccounts) &&
      text(a.fileAccounts.transactions) &&
      text(a.fileAccounts.positions) &&
      (a.cutover === null || /^\d{4}-\d{2}-\d{2}$/.test(a.cutover)),
  )
  if (!folders || !accounts) return false
  // Check names carry the broker, so one compared account per broker.
  const compared = map.accounts.filter((a) => a.mode !== 'off').map((a) => a.brokerage)
  return new Set(map.accounts.map((a) => a.accountRef)).size === map.accounts.length && new Set(compared).size === compared.length
}

export function loadFeedMap(file) {
  if (!fs.existsSync(file)) return null
  let map
  try {
    map = JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    return { ok: false, errorCode: 'invalid_map' }
  }
  if (!valid(map)) return { ok: false, errorCode: 'invalid_map' }
  const findings = []
  const accounts = map.accounts.map((account) => {
    if (account.mode !== 'live') return account
    findings.push({ code: 'live_not_supported' })
    return { ...account, mode: 'off' }
  })
  return { ok: true, connections: map.connections, accounts, findings }
}
