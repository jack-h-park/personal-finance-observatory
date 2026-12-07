import { financeFile } from './finance-paths.mjs'
// fetch-toss.mjs — pull the Toss Securities account straight from its Open API.
//
// Toss is 36 of the 47 Korean holdings and 84% of the Korean trades, and until
// now every one of them reached the dashboard by way of a spreadsheet somebody
// had to update by hand. That stopped happening on 2026-07-15. This is the path
// that does not depend on anyone remembering.
//
// Writes ONE raw snapshot and lets the extraction step shape it, so a change in
// how we model the data never costs another round of API calls: the snapshot is
// the record of what the broker said, timestamped.
//
// Auth: OAuth2 client credentials from TOSS_OPENAPI_CLIENT_ID / _CLIENT_SECRET.
// The API also enforces an IP allowlist — a machine whose address is not
// registered gets 403 `IP address not allowed` with perfectly valid keys, which
// is why the failure below prints the distinction instead of just "auth failed".

import fs from 'node:fs'
import path from 'node:path'
import { loadLocalEnv } from './env.mjs'
import { summarizeFills } from './toss-orders.mjs'
import { createTossClient } from './toss-client.mjs'
import { runShadowHandoff, claimShadowRequest, recordShadowResult } from './toss-shadow-handoff.mjs'

loadLocalEnv()

const BASE = process.env.TOSS_OPENAPI_BASE || 'https://openapi.tossinvest.com'
const CLIENT_ID = process.env.TOSS_OPENAPI_CLIENT_ID
const CLIENT_SECRET = process.env.TOSS_OPENAPI_CLIENT_SECRET
const OUT_PATH = financeFile('STOCK_TOSS_SNAPSHOT_PATH')

if (!CLIENT_ID || !CLIENT_SECRET) {
  console.error('ERROR: TOSS_OPENAPI_CLIENT_ID / TOSS_OPENAPI_CLIENT_SECRET are not set (.env.local)')
  process.exit(1)
}

async function main() {
// The cached token the price fetches share (toss-client.mjs): issuing a fresh
// one here would revoke theirs, since Toss keeps one valid token per client.
// Every call goes through the client, which reissues the token once when Toss
// rejects a cached one (revoked by a run elsewhere with the same credentials).
const tossClient = createTossClient()
const accountsRaw = await tossClient.get('/api/v1/accounts')
const accounts = accountsRaw.result ?? accountsRaw
const list = Array.isArray(accounts) ? accounts : [accounts]
if (!list.length) {
  console.error('ERROR: the token is valid but no account came back')
  process.exit(1)
}

const snapshot = { fetchedAt: new Date().toISOString(), base: BASE, accounts: [] }

for (const account of list) {
  const seq = account.accountSeq
  // The client adds the bearer token, and reissues it once if Toss rejects it.
  const headers = { 'X-Tossinvest-Account': String(seq) }
  const holdings = (await tossClient.get(`/api/v1/holdings`, headers)).result

  // Every closed order, oldest included: `from`/`to` omitted means the whole
  // period. The cursor is followed to exhaustion because a truncated history
  // silently understates cost basis — the lots it cannot see look like they
  // never existed.
  const orders = []
  let cursor = null
  let pages = 0
  do {
    const query = new URLSearchParams({ status: 'CLOSED', limit: '100' })
    if (cursor) query.set('cursor', cursor)
    const page = (await tossClient.get(`/api/v1/orders?${query}`, headers)).result
    orders.push(...(page.orders ?? []))
    cursor = page.hasNext ? page.nextCursor : null
    pages += 1
    if (pages > 500) {
      console.error(`WARNING: stopped paginating orders after ${pages} pages — history may be incomplete`)
      break
    }
  } while (cursor)

  // Dividend history, for the statement rows that name no security. A dividend
  // arrives as DIVIDEND, an ETF distribution as a DEPOSIT with a symbol; a cash
  // deposit has none and is not kept. Optional: null on failure, so positions
  // are still written and the unnamed rows show up in the ingest's check.
  let payouts = []
  try {
    let next = null
    for (let page = 0; ; page += 1) {
      if (page >= 500) throw new Error(`still paging after ${page} pages`)
      const query = new URLSearchParams({ transactionTypes: 'DIVIDEND,DEPOSIT', limit: '100' })
      if (next) query.set('cursor', next)
      const result = (await tossClient.get(`/api/v1/transactions?${query}`, headers)).result
      payouts.push(...(result.transactions ?? []).filter((t) => t.symbol))
      if (!result.hasNext) break
      next = result.nextCursor
      // The TRANSACTION group allows 5 requests a second.
      await new Promise((resolve) => setTimeout(resolve, 250))
    }
  } catch (error) {
    console.error(`WARNING: dividend history unavailable: ${error.message}`)
    payouts = null
  }

  // Symbol → name/ISIN for everything this account has ever touched. The
  // statements name a security three ways — `카카오(A035720)`, an ISIN
  // `마이크로소프트(US5949181045)`, and sometimes no code at all
  // (`RISE 팔란티어고정테크100`) — and the last two cannot be turned into a
  // symbol by inspection. There is no master-list endpoint to page through:
  // `/api/v1/stocks` is a lookup that REQUIRES `symbols`, so the set is built
  // from what the account holds and has ordered, which is the only population
  // the statements can mention. Each record carries `isinCode`, so one fetch
  // answers both the name and the ISIN question.
  const symbols = [...new Set([
    ...(holdings?.items ?? []).map((i) => i.symbol),
    ...orders.map((o) => o.symbol),
    ...(payouts ?? []).map((p) => p.symbol),
  ].filter(Boolean))]
  const securities = []
  for (let i = 0; i < symbols.length; i += 50) {
    const query = new URLSearchParams({ symbols: symbols.slice(i, i + 50).join(',') })
    securities.push(...((await tossClient.get(`/api/v1/stocks?${query}`, headers)).result ?? []))
  }
  const unresolved = symbols.filter((s) => !securities.some((sec) => sec.symbol === s))
  if (unresolved.length) {
    console.error(`WARNING: ${unresolved.length} symbol(s) returned no security record: ${unresolved.join(', ')}`)
  }

  const fills = summarizeFills(orders)
  console.error(
    `[toss] account ${String(account.accountNo ?? seq).slice(0, 4)}…: ` +
    `${holdings?.items?.length ?? 0} holding(s), ${orders.length} closed order(s) ` +
    `(${fills.filled} filled` +
    `${fills.partial ? `, ${fills.partial} on an order that did not end FILLED` : ''}` +
    `${fills.first ? `, ${fills.first} → ${fills.last}` : ''}) ` +
    `over ${pages} page(s), ${payouts?.length ?? 0} payout(s), ${securities.length} security record(s)`
  )
  snapshot.accounts.push({ accountNo: account.accountNo, accountSeq: seq, accountType: account.accountType, holdings, orders, securities, payouts })
}

fs.mkdirSync(path.dirname(OUT_PATH), { recursive: true })
fs.writeFileSync(OUT_PATH, `${JSON.stringify(snapshot, null, 2)}\n`)
console.log(`Wrote ${OUT_PATH} (${snapshot.accounts.length} account(s))`)
// A private, approved request is consumed once during this existing fetch.
if (process.env.STOCK_TOSS_SHADOW_ENABLED === '1' && process.env.STOCK_TOSS_SHADOW_REQUEST_FILE) {
  let result = { status: 'absent' }, request
  try {
    request = BASE === 'https://openapi.tossinvest.com' ? claimShadowRequest(process.env) : { status: 'invalid_configuration' }
    result = request.status === 'claimed' ? await runShadowHandoff(await tossClient.accessToken()) : request
  } catch { result = { status: 'failed' } }
  if (request?.status === 'claimed' && recordShadowResult(request.claimedPath, result.status).status !== 'recorded') console.error('[toss-shadow] result_write_failed')
  if (result.status !== 'absent') console.error(`[toss-shadow] ${result.status}`)
}
}

// A rejected top-level await is a module-evaluation failure, not an unhandled
// rejection, so Node prints a stack and buries the one line that says what to do
// — and "invalid secret" versus "this machine's IP is not registered" is the
// whole point of the message. Written with writeSync because stderr to a pipe is
// async and process.exit() tears the process down before it drains, which under
// a scheduler means the step fails with no reason given at all.
main().catch((error) => {
  fs.writeSync(2, `ERROR: ${error instanceof Error ? error.message : error}\n`)
  if (process.env.STOCK_DEBUG && error instanceof Error) fs.writeSync(2, `${error.stack}\n`)
  process.exit(1)
})
