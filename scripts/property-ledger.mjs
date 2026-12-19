// The property ledger: properties the owner bought and sold, entered by hand in a gitignored file
// (STOCK_PROPERTY_LEDGER_PATH, default <state>/property-ledger.local.json; the example is
// data/property-ledger.example.json). Real estate is not an asset class, so while a property is held
// it is outside total assets; buying one shows as money leaving the accounts and selling one as money
// arriving. The ledger splits a sale's arrival into the gain and the principal returned, for the asset
// sources bridge (docs/superpowers/specs/2026-12-18-asset-sources-design.md § Real estate).
//
// Pure: the ingest reads the file and the external inflows, and stores what this returns.

const DATE = /^\d{4}-\d{2}-\d{2}$/
const isAmount = (value) => typeof value === 'number' && Number.isFinite(value) && value >= 0
const optionalAmount = (value) => value === undefined || value === null || isAmount(value)

/** A sale's arrivals may differ from what the ledger implies by this much, or this share, whichever is larger. */
export const MATCH_TOLERANCE_KRW = 1_000_000
export const MATCH_TOLERANCE_SHARE = 0.01

/**
 * The valid entries, and a problem line for each entry skipped. A problem names the entry by id
 * (or position) and the field, never an amount: the check that reports it is stored with the database.
 */
export function validPropertyEntries(raw) {
  const entries = []
  const problems = []
  const list = Array.isArray(raw?.properties) ? raw.properties : []
  const seen = new Set()
  list.forEach((entry, index) => {
    const name = typeof entry?.id === 'string' && entry.id.trim() ? entry.id.trim() : `properties[${index}]`
    const fail = (why) => problems.push(`${name}: ${why}`)
    if (!entry || typeof entry !== 'object') return fail('not an object')
    if (typeof entry.id !== 'string' || !entry.id.trim()) return fail('id is required')
    if (seen.has(name)) return fail('id is used twice')
    if (typeof entry.label !== 'string' || !entry.label.trim()) return fail('label is required')
    if (typeof entry.acquired !== 'string' || !DATE.test(entry.acquired)) return fail('acquired must be YYYY-MM-DD')
    if (!isAmount(entry.acquisitionCostKrw) || entry.acquisitionCostKrw === 0) return fail('acquisitionCostKrw must be a positive number')
    for (const field of ['improvementsKrw', 'loanAtPurchaseKrw'])
      if (!optionalAmount(entry[field])) return fail(`${field} must be a number of 0 or more`)
    const sold = entry.sold !== undefined && entry.sold !== null
    if (sold) {
      if (typeof entry.sold !== 'string' || !DATE.test(entry.sold)) return fail('sold must be YYYY-MM-DD')
      if (entry.sold < entry.acquired) return fail('sold is before acquired')
      if (!isAmount(entry.proceedsKrw) || entry.proceedsKrw === 0) return fail('proceedsKrw must be a positive number when sold is set')
      for (const field of ['saleCostsKrw', 'taxPaidKrw', 'loanRepaidAtSaleKrw'])
        if (!optionalAmount(entry[field])) return fail(`${field} must be a number of 0 or more`)
      if (entry.taxPaidFromProceeds !== undefined && typeof entry.taxPaidFromProceeds !== 'boolean') return fail('taxPaidFromProceeds must be true or false')
      const groups = Array.isArray(entry.inflowGroups) ? entry.inflowGroups : []
      if (!groups.length) return fail('inflowGroups must name the external inflows that carry the proceeds')
      for (const g of groups) {
        if (!g || typeof g.group !== 'string' || !g.group.trim()) return fail('each inflowGroups entry needs a group')
        if ((g.from !== undefined && !DATE.test(g.from)) || (g.to !== undefined && !DATE.test(g.to))) return fail('inflowGroups from/to must be YYYY-MM-DD')
      }
    } else {
      for (const field of ['proceedsKrw', 'saleCostsKrw', 'taxPaidKrw', 'loanRepaidAtSaleKrw', 'inflowGroups'])
        if (entry[field] !== undefined) return fail(`${field} is set but sold is not`)
    }
    seen.add(name)
    entries.push({
      id: name,
      label: entry.label.trim(),
      acquired: entry.acquired,
      acquisitionCostKrw: entry.acquisitionCostKrw,
      improvementsKrw: entry.improvementsKrw ?? 0,
      loanAtPurchaseKrw: entry.loanAtPurchaseKrw ?? 0,
      sold: sold ? entry.sold : null,
      proceedsKrw: sold ? entry.proceedsKrw : null,
      saleCostsKrw: sold ? entry.saleCostsKrw ?? 0 : null,
      taxPaidKrw: sold ? entry.taxPaidKrw ?? 0 : null,
      taxPaidFromProceeds: sold ? entry.taxPaidFromProceeds === true : false,
      loanRepaidAtSaleKrw: sold ? entry.loanRepaidAtSaleKrw ?? 0 : null,
      inflowGroups: sold ? entry.inflowGroups.map((g) => ({ group: g.group.trim(), from: g.from ?? null, to: g.to ?? null })) : [],
    })
  })
  return { entries, problems }
}

/**
 * What a sale should have put into the owner's accounts: proceeds less the sale costs, the loan paid
 * off at closing and, when it was paid out of the proceeds, the tax. Null for a property not sold.
 */
export function expectedArrival(entry) {
  if (!entry.sold) return null
  return entry.proceedsKrw - entry.saleCostsKrw - entry.loanRepaidAtSaleKrw - (entry.taxPaidFromProceeds ? entry.taxPaidKrw : 0)
}

/**
 * Each sold entry's arrivals: the external inflows its inflowGroups name (an inflow matches a group
 * exactly, optionally bounded by from/to on its first date, as the asset event labels match). An inflow
 * claimed by one entry is not claimed by another. Also returns, per entry, whether the arrivals match
 * the expected amount within the tolerance; the difference is a share, never an amount.
 */
export function matchPropertyArrivals(entries, inflows) {
  const claimed = new Set()
  const arrivals = []
  const mismatches = []
  for (const entry of entries) {
    if (!entry.sold) continue
    const mine = inflows.filter(
      (inflow) =>
        !claimed.has(inflow) &&
        entry.inflowGroups.some((g) => g.group === inflow.group && (!g.from || inflow.firstDate >= g.from) && (!g.to || inflow.firstDate <= g.to))
    )
    for (const inflow of mine) {
      claimed.add(inflow)
      arrivals.push({ propertyId: entry.id, date: inflow.firstDate, lastDate: inflow.lastDate, amountKrw: inflow.amountKrw, group: inflow.group })
    }
    const arrived = mine.reduce((sum, inflow) => sum + inflow.amountKrw, 0)
    const expected = expectedArrival(entry)
    const tolerance = Math.max(MATCH_TOLERANCE_KRW, Math.abs(expected) * MATCH_TOLERANCE_SHARE)
    if (!mine.length) mismatches.push(`${entry.id}: no external inflow matches its inflowGroups`)
    else if (Math.abs(arrived - expected) > tolerance) {
      const share = expected ? Math.round((Math.abs(arrived - expected) / Math.abs(expected)) * 1000) / 10 : 100
      mismatches.push(`${entry.id}: arrivals are ${arrived > expected ? 'above' : 'below'} what the ledger implies by ${share}%`)
    }
  }
  return { arrivals, mismatches }
}

/**
 * Bank inflows that look like a ledger sale's proceeds but are not filed as asset_sale: rows whose
 * counterparty is the name in a matched `counterparty:<name>` group (a plain name, not a
 * `<kind>|<institution>` key), dated within that arrival's first and last date. Each would be counted
 * as income as well as under real estate.
 */
export function unfiledProceeds(arrivals, bankInflows) {
  const out = []
  for (const arrival of arrivals) {
    if (!arrival.group.startsWith('counterparty:')) continue
    const name = arrival.group.slice('counterparty:'.length)
    if (!name || name.includes('|')) continue
    for (const row of bankInflows)
      if (row.counterparty === name && row.date >= arrival.date && row.date <= arrival.lastDate && row.category !== 'asset_sale') out.push(row)
  }
  return out
}

/**
 * The arrivals as deposits, one per bank inflow row. An external inflow joins deposits up to months
 * apart into one amount dated at its first, which is too coarse to follow the money by day. A
 * `counterparty:<name>` arrival is split over the KRW rows from that name within its dates, in
 * proportion, so its amount never changes: the external inflow is net of small sums sent back, so the
 * two can differ a little. Rows further from the amount than the match tolerance are not its deposits,
 * and the arrival stays whole.
 * @param {any[]} arrivals
 * @param {any[]} bankInflows
 */
export function datedArrivals(arrivals, bankInflows) {
  return arrivals.flatMap((arrival) => {
    const name = arrival.group.startsWith('counterparty:') ? arrival.group.slice('counterparty:'.length) : ''
    const rows = name
      ? bankInflows.filter((row) => row.counterparty === name && row.currency === 'KRW' && row.date >= arrival.date && row.date <= arrival.lastDate)
      : []
    const total = rows.reduce((sum, row) => sum + row.amount, 0)
    const tolerance = Math.max(MATCH_TOLERANCE_KRW, arrival.amountKrw * MATCH_TOLERANCE_SHARE)
    if (!(total > 0) || Math.abs(total - arrival.amountKrw) > tolerance) return [arrival]
    return rows.map((row) => ({ ...arrival, date: row.date, lastDate: row.date, amountKrw: (row.amount / total) * arrival.amountKrw }))
  })
}
