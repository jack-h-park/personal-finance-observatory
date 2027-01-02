// Open lots rolled forward from a holdings export. Realized gains are not
// computed here: the ingest's FIFO replay over all rows stays the source.

import { collapseReinvestPairs } from './merge.mjs'

const EPSILON = 0.00001
const ORDER = { STOCK_SPLIT: 0, BUY: 1, REINVEST: 1, TRANSFER_IN: 1, SELL: 2, TRANSFER_OUT: 2 }
const round = (value) => Math.round(value * 1e6) / 1e6

// What the baseline day still has to apply. The export was taken that day: it
// reflects sales and transfers, and as many of the day's buys as it shows lots
// for. `average` positions carry no dates, so nothing of that day is applied.
function baselineDayEvents(baseline, baselineDate, events, method, finding) {
  if (method === 'average') return []
  const out = []
  for (const ticker of new Set(events.map((row) => row.ticker))) {
    const day = events.filter((row) => row.ticker === ticker)
    const buys = day.filter((row) => ORDER[row.type] === 1)
    if (buys.length && day.some((row) => ORDER[row.type] === 2)) {
      finding('baseline_day_ambiguous', buys[0])
      continue
    }
    let shown = baseline
      .filter((lot) => lot.ticker === ticker && lot.acquired_date === baselineDate)
      .reduce((sum, lot) => sum + lot.quantity, 0)
    for (const row of buys) {
      const quantity = Math.abs(Number(row.quantity))
      const covered = Math.min(shown, quantity)
      shown -= covered
      const left = round(quantity - covered)
      if (left <= 0.0001) continue
      const native_amount = ((Number(row.native_amount) || 0) * left) / quantity
      out.push({ ...row, quantity: left, native_amount })
    }
  }
  return out
}

// `method`: 'fifo' (verified against the broker), 'unverified' (first in, first
// out, and every sale asks for an export) or 'average' (cost is held per
// position, not per lot; a sale also asks for an export).
export function rollForwardLots({ baseline, baselineDate, rows, method }) {
  const lots = baseline.map((lot) => ({ ...lot }))
  const findings = []
  const finding = (code, row) => findings.push({ code, date: row.date, ticker: row.ticker })

  const all = collapseReinvestPairs(rows)
    .filter((r) => r.type in ORDER && Number(r.quantity) && (baselineDate === null || r.date >= baselineDate))
    .sort((a, b) => a.date.localeCompare(b.date) || ORDER[a.type] - ORDER[b.type])
  const sameDay = all.filter((r) => r.date === baselineDate)
  const events = [
    ...baselineDayEvents(baseline, baselineDate, sameDay, method, finding),
    ...all.filter((r) => r.date !== baselineDate),
  ]

  for (const row of events) {
    const quantity = Math.abs(Number(row.quantity))
    const open = lots.filter((lot) => lot.ticker === row.ticker && lot.quantity > EPSILON)
    const total = open.reduce((sum, lot) => sum + lot.quantity, 0)
    if (row.type === 'STOCK_SPLIT') {
      if (!total || total + Number(row.quantity) <= EPSILON) {
        finding('split_without_position', row)
        continue
      }
      const factor = (total + Number(row.quantity)) / total
      for (const lot of open) Object.assign(lot, { quantity: round(lot.quantity * factor), derived: true })
    } else if (row.type === 'TRANSFER_IN') {
      lots.push({ ticker: row.ticker, acquired_date: '', quantity, cost: 0, derived: true })
      finding('transfer_needs_export', row)
    } else if (ORDER[row.type] === 1) {
      const cost = Math.abs(Number(row.native_amount) || 0)
      if (!cost) {
        finding('reinvestment_without_cost', row)
        continue
      }
      lots.push({ ticker: row.ticker, acquired_date: row.date, quantity, cost, derived: true })
    } else {
      if (row.type === 'SELL' && method !== 'fifo') finding('sale_needs_export', row)
      const take = (lot, used) => {
        const remaining = round(lot.quantity - used)
        Object.assign(lot, { cost: round((lot.cost * remaining) / lot.quantity), quantity: remaining, derived: true })
      }
      if (method === 'average') {
        const share = Math.min(1, quantity / (total || 1))
        for (const lot of open) take(lot, lot.quantity * share)
      } else {
        let left = quantity
        for (const lot of open.sort((a, b) => a.acquired_date.localeCompare(b.acquired_date))) {
          if (left <= EPSILON) break
          const used = Math.min(lot.quantity, left)
          take(lot, used)
          left -= used
        }
      }
      if (quantity - total > 0.0001) finding('oversold', row)
    }
  }
  return { lots: lots.filter((lot) => lot.quantity > EPSILON), findings }
}
