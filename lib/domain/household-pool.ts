/**
 * Money sent to the spouse and received back, as a pool. A send that comes back
 * within the hold window was only parked; one that does not is spending. A
 * receipt with nothing left to repay is income. All amounts stay in their own
 * currency; nothing is converted.
 */
export const HOUSEHOLD_HOLD_DAYS = 60

export type HouseholdFlow = { currency: 'KRW' | 'USD'; date: string; direction: 'out' | 'in'; amount: number }

export type HouseholdMonth = {
  month: string
  currency: 'KRW' | 'USD'
  /** Sends from this month not returned within the hold window: expense. */
  unreturned: number
  /** Sends from this month younger than the hold window, not yet returned. */
  pending: number
  /** Money received this month beyond what the pool held: income. */
  excessIncome: number
}

/** Pool arithmetic runs in integer hundredths so every comparison is exact. */
const toMinor = (amount: number) => Math.round(amount * 100)

function dayNumber(date: string) {
  const [year, month, day] = date.split('-').map(Number)
  return Math.round(Date.UTC(year, month - 1, day) / 86_400_000)
}

export function householdPool(flows: HouseholdFlow[], today: string, holdDays = HOUSEHOLD_HOLD_DAYS): HouseholdMonth[] {
  const todayDay = dayNumber(today)
  const months = new Map<string, HouseholdMonth>()
  const bucket = (currency: 'KRW' | 'USD', date: string) => {
    const month = date.slice(0, 7)
    const key = `${currency}|${month}`
    let entry = months.get(key)
    if (!entry) {
      entry = { month, currency, unreturned: 0, pending: 0, excessIncome: 0 }
      months.set(key, entry)
    }
    return entry
  }

  for (const currency of ['KRW', 'USD'] as const) {
    const events = flows
      .filter((flow) => flow.currency === currency)
      .sort((a, b) => a.date.localeCompare(b.date) || (a.direction === b.direction ? 0 : a.direction === 'out' ? -1 : 1))
    const open: { date: string; left: number }[] = []
    for (const event of events) {
      if (event.direction === 'out') {
        open.push({ date: event.date, left: toMinor(event.amount) })
        continue
      }
      let remaining = toMinor(event.amount)
      while (remaining > 0 && open.length > 0) {
        const head = open[0]
        const used = Math.min(head.left, remaining)
        head.left -= used
        remaining -= used
        if (head.left === 0) open.shift()
      }
      if (remaining > 0) bucket(currency, event.date).excessIncome += remaining
    }
    for (const send of open) {
      const entry = bucket(currency, send.date)
      if (todayDay - dayNumber(send.date) > holdDays) entry.unreturned += send.left
      else entry.pending += send.left
    }
  }

  return [...months.values()]
    .filter((m) => m.unreturned !== 0 || m.pending !== 0 || m.excessIncome !== 0)
    .map((m) => ({ ...m, unreturned: m.unreturned / 100, pending: m.pending / 100, excessIncome: m.excessIncome / 100 }))
    .sort((a, b) => a.month.localeCompare(b.month) || a.currency.localeCompare(b.currency))
}
