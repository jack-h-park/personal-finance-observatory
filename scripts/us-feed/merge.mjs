// Where transaction files and the feed meet. Files own every day up to the
// cutover and every day their coverage holds; the feed owns the rest.

const TAIL_DAYS = 5
const LOOKAHEAD_DAYS = 4
const AMOUNT_TOLERANCE = 0.005
const QUANTITY_TOLERANCE = 0.0001

const shift = (date, days) => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)
const quantityOf = (r) => Math.abs(Number(r.quantity) || 0)
const amountOf = (r) => Number(r.native_amount) || 0

// A file may date a row by settlement, so it can be up to four days after the
// feed's trade date.
const sameEvent = (feed, file) =>
  feed.account === file.account &&
  feed.ticker === file.ticker &&
  feed.type === file.type &&
  Math.abs(quantityOf(feed) - quantityOf(file)) < QUANTITY_TOLERANCE &&
  file.date >= feed.date &&
  file.date <= shift(feed.date, LOOKAHEAD_DAYS)
const sameAmount = (feed, file) => Math.abs(amountOf(feed) - amountOf(file)) < AMOUNT_TOLERANCE

// Merrill's files write one reinvestment as a share row with no amount and a
// cost row with no quantity. Only such halves are joined, one to one; two on one
// day pair by size, since they share a price.
export function collapseReinvestPairs(fileRows) {
  const groups = new Map()
  for (const r of fileRows) {
    if (r.type !== 'REINVEST' || (quantityOf(r) && amountOf(r))) continue
    const key = [r.account, r.date, r.ticker].join('|')
    if (!groups.has(key)) groups.set(key, { shares: [], costs: [] })
    const group = groups.get(key)
    if (quantityOf(r)) group.shares.push(r)
    else if (amountOf(r)) group.costs.push(r)
  }
  const joined = new Map()
  const used = new Set()
  for (const { shares, costs } of groups.values()) {
    shares.sort((a, b) => quantityOf(b) - quantityOf(a))
    costs.sort((a, b) => Math.abs(amountOf(b)) - Math.abs(amountOf(a)))
    for (let i = 0; i < Math.min(shares.length, costs.length); i += 1) {
      joined.set(shares[i], { ...shares[i], native_amount: amountOf(costs[i]) })
      used.add(costs[i])
    }
  }
  return fileRows.filter((r) => !used.has(r)).map((r) => joined.get(r) ?? r)
}

// One-to-one. Same-day pairs are taken before later-dated ones, so a row the
// file lacks cannot take the row of the next day's identical one. Returns the
// unmatched rows of both sides.
function matchRows(feedRows, fileRows) {
  const byDate = (a, b) => a.date.localeCompare(b.date)
  const remaining = [...fileRows].sort(byDate)
  let feedOnly = [...feedRows].sort(byDate)
  for (const sameDayOnly of [true, false]) {
    feedOnly = feedOnly.filter((feed) => {
      const index = remaining.findIndex(
        (file) => sameEvent(feed, file) && sameAmount(feed, file) && (!sameDayOnly || file.date === feed.date),
      )
      if (index < 0) return true
      remaining.splice(index, 1)
      return false
    })
  }
  return { feedOnly, fileOnly: remaining }
}

export function compareFeedToFiles({ feedRows, fileRows }) {
  return matchRows(feedRows, collapseReinvestPairs(fileRows))
}

export function mergeFeedWithFiles({ feedRows, fileRows, cutover, coverages }) {
  const inTail = (date, end) => date > shift(end, -TAIL_DAYS) && date <= end
  const later = coverages.filter((c) => c.end > cutover)
  const inFile = (date) => date <= cutover || later.some((c) => date >= c.start && date <= c.end)
  // Where a file may or may not already hold the row: the end of each file
  // window, and the days just before a later file, which may date a trade by
  // settlement.
  const overlapping = (date) =>
    (date <= cutover
      ? inTail(date, cutover)
      : later.some((c) => date >= c.start && inTail(date, c.end))) ||
    (date > cutover && !inFile(date) && later.some((c) => date < c.start && date >= shift(c.start, -LOOKAHEAD_DAYS)))

  // Every row takes part in the matching, so that a file row belonging to a
  // file-owned day is not left for a neighbour; only the rest is acted on.
  const { feedOnly, fileOnly } = matchRows(feedRows, collapseReinvestPairs(fileRows))
  const unmatched = new Set(feedOnly)
  const added = []
  const findings = []
  for (const r of [...feedRows].sort((a, b) => a.date.localeCompare(b.date))) {
    if (!overlapping(r.date)) {
      if (!inFile(r.date)) added.push(r)
      continue
    }
    if (!unmatched.has(r)) continue
    const index = fileOnly.findIndex((file) => sameEvent(r, file))
    if (index < 0) added.push(r)
    else {
      fileOnly.splice(index, 1)
      findings.push({ code: 'amount_mismatch', date: r.date, ticker: r.ticker, source_id: r.source_id })
    }
  }
  return { added, findings }
}
