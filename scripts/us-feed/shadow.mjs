// The feed beside the files, the rolled lots and the rolled cash, for each
// mapped account. It reads and compares: it returns checks and changes nothing.
// Details carry codes, tickers and dates, never amounts or quantities.
import { CORE_SWEEP_TICKERS, feedRows, isCoreSweepTrade } from './activities.mjs'
import { checkCash } from './cash.mjs'
import { rollForwardLots } from './lots.mjs'
import { compareFeedToFiles, mergeFeedWithFiles } from './merge.mjs'
import { checkPositions } from './positions.mjs'
import { loadFeedAccount } from './runs.mjs'

const LOT_METHODS = { Chase: 'fifo', Merrill: 'unverified', Fidelity: 'average' }
const LISTED = 10
const FAILED_COLLECTIONS = new Set(['failed', 'partial', 'reauth'])

const listed = (items) =>
  items.length > LISTED ? [...items.slice(0, LISTED), `+${items.length - LISTED} more`].join(', ') : items.join(', ')
// A file row the ingest could not classify keeps the broker's whole description
// as its type, which can hold amounts and account numbers.
const brief = (row) => `${row.date} ${/^[A-Z_]+$/.test(row.type) ? row.type : 'UNMAPPED'} ${row.ticker}`.trim()
// A file named for one day holds the history before it.
const reaching = (coverage, rows) => ({
  start: rows.reduce((start, r) => (r.source === coverage.file && r.date < start ? r.date : start), coverage.start),
  end: coverage.end,
})
const named = (finding) => [finding.code, finding.date, finding.ticker].filter(Boolean).join(' ')

function compareAccount(account, read, input) {
  const { rename } = input
  const { brokerage, fileAccounts } = account
  const own = (rows, label) => rows.filter((r) => r.brokerage === brokerage && r.account === label)
  const fileRows = own(input.fileRows, fileAccounts.transactions).filter((r) => !isCoreSweepTrade(r))
  const coverages = (input.coverages[brokerage] ?? []).map((c) =>
    reaching(c, own(input.fileRows, fileAccounts.transactions)),
  )
  const feed = feedRows(read.activities, { brokerage, account: fileAccounts.transactions, rename })
  const out = { rows: [], positions: [], cash: [], waiting: input.waiting }
  // The run says nothing about a day after it was collected.
  const through = read.fetchedAt.slice(0, 10)

  if (!coverages.length || !fileRows.length) {
    out.rows = out.positions = out.cash = ['no_files']
    return out
  }
  const firstFile = coverages.map((c) => c.start).sort()[0]
  const lastFile = coverages.map((c) => c.end).sort().at(-1)
  const firstFeed = feed.rows.map((r) => r.date).sort()[0] ?? firstFile
  const from = firstFeed > firstFile ? firstFeed : firstFile
  const compared = compareFeedToFiles({
    feedRows: feed.rows.filter((r) => r.date >= from && coverages.some((c) => r.date >= c.start && r.date <= c.end)),
    fileRows: fileRows.filter((r) => r.date >= from && r.date <= through),
  })
  const cutover = account.cutover ?? lastFile
  const merged = mergeFeedWithFiles({ feedRows: feed.rows, fileRows, cutover, coverages })
  const ledger = [...fileRows, ...merged.added]

  const covered = coverages.some((c) => cutover >= c.start && cutover <= c.end)
  if (!covered) out.rows.push('cutover_not_covered')
  if (compared.feedOnly.length) out.rows.push(`feed only: ${listed(compared.feedOnly.map(brief))}`)
  if (compared.fileOnly.length) out.rows.push(`files only: ${listed(compared.fileOnly.map(brief))}`)
  const findings = [...feed.findings, ...merged.findings]

  const exportDate = input.exportDates[brokerage]
  if (!exportDate) {
    out.positions = ['no_export']
  } else if (exportDate > through) {
    out.positions = ['run_older_than_export']
  } else {
    const exported = input.exportLots.filter((lot) => lot.brokerage === brokerage)
    const baseline = own(exported, fileAccounts.positions)
    const provider = read.positions.map((p) => ({ ticker: p.ticker ?? 'unnamed', quantity: p.quantity }))
    const held = provider.filter((p) => !CORE_SWEEP_TICKERS.has(rename(p.ticker)))
    const rolled = rollForwardLots({
      baseline,
      baselineDate: exportDate,
      rows: ledger.filter((r) => r.date <= through),
      method: LOT_METHODS[brokerage],
    })
    findings.push(...rolled.findings)
    // An empty baseline would report every holding as a difference.
    if (held.length && !baseline.length && exported.length) {
      out.positions = ['export_account_not_found']
    } else if (held.length && !exported.length && !rolled.lots.length) {
      out.positions = ['export_has_no_securities']
    } else {
      const positions = checkPositions({
        key: `${account.connection}|${account.accountRef}`,
        lots: rolled.lots,
        positions: provider,
        rename,
        waiting: input.waiting,
        today: input.now.toISOString().slice(0, 10),
      })
      out.waiting = positions.waiting
      if (positions.findings.length) {
        out.positions = [listed(positions.findings.map((f) => `${f.code} ${f.ticker} since ${f.since}`))]
      }
    }
  }
  if (findings.length) out.rows.push(listed(findings.map(named)))

  const anchor = input.cashAnchors[brokerage] ?? null
  out.cash =
    anchor && anchor.date > through
      ? ['run_older_than_anchor']
      : checkCash({ anchor, rows: ledger, through, providerCash: read.cash }).findings.map((f) => f.code)
  return out
}

export function runUsFeedShadow(input) {
  const { map, now } = input
  let waiting = input.waiting
  const checks = []
  const check = (name, problems, passed) =>
    checks.push({ name, ok: !problems.length, detail: problems.length ? problems.join('; ') : passed, severity: 'warning' })

  if (!map.ok) {
    check('us_feed_map', [map.errorCode], '')
    return { checks, waiting }
  }
  if (map.findings.length) check('us_feed_map', map.findings.map((f) => f.code), '')

  for (const account of map.accounts.filter((a) => a.mode === 'shadow')) {
    const name = (what) => `us_feed_${account.brokerage.toLowerCase()}_${what}`
    // One account's broken data must not stop the refresh or the other accounts.
    try {
      const read = loadFeedAccount({
        connection: account.connection,
        config: map.connections[account.connection],
        accountRef: account.accountRef,
        now,
        mode: input.mode,
      })
      if (!read.ok) {
        check(name('collection'), [read.errorCode], '')
        continue
      }
      const result = compareAccount(account, read, { ...input, waiting })
      waiting = result.waiting
      const collection = []
      if (read.freshness !== 'fresh') collection.push(`stale: collected ${read.fetchedAt.slice(0, 10)}`)
      if (FAILED_COLLECTIONS.has(read.latestStatus)) collection.push(`last collection: ${read.latestStatus}`)
      check(name('collection'), collection, 'Collected run verified')
      check(name('rows'), result.rows, 'Feed rows match the files')
      check(name('positions'), result.positions, 'Rolled quantities match the provider')
      check(name('cash'), result.cash, 'Rolled cash matches the provider')
    } catch {
      check(name('collection'), ['comparison_failed'], '')
    }
  }
  return { checks, waiting }
}
