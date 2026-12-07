// toss-payouts.mjs — name the security on Toss dividend rows from the Open API.
//
// Newer Toss statements print an empty security cell on these rows. `GET /api/v1/transactions` still returns the symbol: a dividend
// as DIVIDEND, an ETF distribution or fractional-share cash as a DEPOSIT that
// carries a security. The two sources share no identifier, so a row is matched
// on settlement date, gross amount and tax.

// The statement's 거래구분 for money a security paid. Interest is left out: it
// has no security, so a coincidence of figures must not give it one.
const PAYOUT_ROW_TYPES = new Set(['배당금입금', '분배금', '배당단주대금입금'])

const isPayout = (t) =>
  !!t.symbol && !t.isCancellation && t.currency === 'KRW' &&
  (t.transactionType === 'DIVIDEND' || (t.transactionType === 'DEPOSIT' && t.assetClass === 'STOCK'))

const key = (date, amount, tax) => `${date}|${Math.round(Number(amount))}|${Math.round(Number(tax) || 0)}`

function groupBy(items, keyOf) {
  const groups = new Map()
  for (const item of items) {
    const k = keyOf(item)
    if (!groups.has(k)) groups.set(k, [])
    groups.get(k).push(item)
  }
  return groups
}

/**
 * Fills `ticker` and `name` on the blank Toss statement rows that exactly one
 * security can answer for, marks them `ticker_source: 'toss_api'`, and returns
 * how many it filled. Takes dividend rows or transaction rows.
 *
 * A group is filled only when the API holds as many payouts with those figures
 * as the statement has blank rows, all of one security. Anything else is left
 * blank for the `dividends_name_their_security` check to report.
 */
export function nameTossPayouts(rows, snapshot, account, normalizeTicker = (value) => value) {
  const accounts = snapshot?.accounts ?? []
  const payouts = groupBy(
    accounts.flatMap((a) => a.payouts ?? []).filter(isPayout),
    (t) => key(t.settlementDate, t.amount, t.tax),
  )
  if (!payouts.size) return 0
  const names = new Map(accounts.flatMap((a) => a.securities ?? []).map((s) => [s.symbol, s.name]))

  const blanks = rows.filter(
    (r) => r.account === account && r.source_system === 'korea_statement' && r.currency === 'KRW' &&
      PAYOUT_ROW_TYPES.has(r.raw_type ?? r.type) && !r.ticker && !r.name,
  )
  let filled = 0
  for (const [k, group] of groupBy(blanks, (r) => key(r.date, r.native_amount, r.native_tax_withheld ?? r.tax))) {
    const matches = payouts.get(k) ?? []
    if (matches.length !== group.length || new Set(matches.map((m) => m.symbol)).size !== 1) continue
    for (const row of group) {
      row.ticker = normalizeTicker(matches[0].symbol)
      row.name = names.get(matches[0].symbol) ?? ''
      row.ticker_source = 'toss_api'
      filled += 1
    }
  }
  return filled
}
