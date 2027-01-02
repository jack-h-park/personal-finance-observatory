// One mapped account's part of a collector run, read through the verified
// connector reader.
import { loadConnectorShadow } from '../connector-import.mjs'

export function loadFeedAccount({ connection, config, accountRef, now, mode }) {
  const read = loadConnectorShadow(
    {
      FINANCE_MODE: mode,
      FINANCE_CONNECTOR_EXPORT_DIR: config.exportDir,
      FINANCE_CONNECTOR_RECORDS_DIR: config.recordsDir,
      FINANCE_CONNECTOR_CONNECTION: connection,
    },
    now,
  )
  if (!read.ok) return { ok: false, errorCode: read.errorCode }
  const own = (rows) => rows.filter((row) => row.accountRef === accountRef)
  if (!own(read.data.accounts).length) return { ok: false, errorCode: 'account_not_in_run' }
  return {
    ok: true,
    activities: own(read.data.activities).map(read.rawRow),
    positions: own(read.data.positions)
      .filter((p) => !p.cashEquivalent)
      .map((p) => ({ ticker: p.ticker, quantity: p.quantity })),
    cash: own(read.data.balances).find((b) => b.currency === 'USD')?.cash ?? null,
    fetchedAt: read.manifest.fetchedAt,
    freshness: read.freshness,
    latestStatus: read.latestStatus.status,
  }
}
