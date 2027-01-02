// Rolled quantities against the provider's positions, and how long each
// difference has lasted. The provider's positions move before the matching
// activity arrives, so a new difference waits before it counts.
import fs from 'node:fs'
import path from 'node:path'
import { nextBusinessDay } from '../anchored-cash.mjs'
import { CORE_SWEEP_TICKERS } from './activities.mjs'

const TOLERANCE = 0.00001
const GRACE_DAYS = 3

function businessDaysAfter(since, today) {
  let count = 0
  for (let day = nextBusinessDay(since); day <= today; day = nextBusinessDay(day)) count += 1
  return count
}

export function checkPositions({ key, lots, positions, rename, waiting, today }) {
  const difference = new Map()
  const add = (ticker, quantity) => {
    if (!CORE_SWEEP_TICKERS.has(ticker)) difference.set(ticker, (difference.get(ticker) ?? 0) + quantity)
  }
  for (const lot of lots) add(rename(lot.ticker), Number(lot.quantity))
  for (const position of positions) add(rename(position.ticker), -Number(position.quantity))

  const next = Object.fromEntries(Object.entries(waiting).filter(([id]) => !id.startsWith(`${key}|`)))
  const findings = []
  for (const [ticker, quantity] of [...difference].sort(([a], [b]) => a.localeCompare(b))) {
    // A quantity that is not a number is a difference, never an agreement.
    if (Math.abs(quantity) < TOLERANCE) continue
    const id = `${key}|${ticker}`
    const since = waiting[id] ?? today
    next[id] = since
    const businessDays = businessDaysAfter(since, today)
    findings.push({ code: businessDays > GRACE_DAYS ? 'quantity_differs' : 'quantity_waiting', ticker, since, businessDays })
  }
  return { findings, waiting: next }
}

export function readWaiting(file) {
  try {
    const state = JSON.parse(fs.readFileSync(file, 'utf8'))
    return state?.schemaVersion === 1 && state.waiting && typeof state.waiting === 'object' ? state.waiting : {}
  } catch {
    return {}
  }
}

export function writeWaiting(file, waiting) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const temporary = `${file}.${process.pid}.tmp`
  fs.writeFileSync(temporary, `${JSON.stringify({ schemaVersion: 1, waiting })}\n`, { mode: 0o600 })
  fs.renameSync(temporary, file)
}
