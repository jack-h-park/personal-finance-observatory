// The gift ledger: gifts and inheritances the owner received that no bank statement on file shows,
// entered by hand in a gitignored file (STOCK_GIFT_LEDGER_PATH, default <state>/gift-ledger.local.json;
// the example is data/gift-ledger.example.json). Most are older than the statements: money received
// before the asset sources bridge starts is already inside the assets at the start, and the ledger is
// how the view can say how much of that start was received rather than earned.
//
// A gift or inheritance that a bank statement does show is filed with a bankInflowRules entry of
// category `gift` instead, and must not be entered here as well.
//
// Pure: the ingest reads the file and the bank inflows, and stores what this returns.

const DATE = /^\d{4}-\d{2}-\d{2}$/
export const GIFT_KINDS = ['gift', 'inheritance']

/** A ledger entry and a `gift` bank inflow this close in date and amount are probably the same money. */
export const DUPLICATE_DAYS = 7
export const DUPLICATE_SHARE = 0.01

/**
 * The valid entries, and a problem line for each entry skipped. A problem names the entry by id (or
 * position) and the field, never an amount.
 */
export function validGiftEntries(raw) {
  const entries = []
  const problems = []
  const list = Array.isArray(raw?.gifts) ? raw.gifts : []
  const seen = new Set()
  list.forEach((entry, index) => {
    const name = typeof entry?.id === 'string' && entry.id.trim() ? entry.id.trim() : `gifts[${index}]`
    const fail = (why) => problems.push(`${name}: ${why}`)
    if (!entry || typeof entry !== 'object') return fail('not an object')
    if (typeof entry.id !== 'string' || !entry.id.trim()) return fail('id is required')
    if (seen.has(name)) return fail('id is used twice')
    if (typeof entry.label !== 'string' || !entry.label.trim()) return fail('label is required')
    if (typeof entry.date !== 'string' || !DATE.test(entry.date)) return fail('date must be YYYY-MM-DD')
    if (typeof entry.amountKrw !== 'number' || !Number.isFinite(entry.amountKrw) || entry.amountKrw <= 0) return fail('amountKrw must be a positive number')
    if (!GIFT_KINDS.includes(entry.kind)) return fail(`kind must be one of ${GIFT_KINDS.join(', ')}`)
    seen.add(name)
    entries.push({ id: name, label: entry.label.trim(), date: entry.date, amountKrw: entry.amountKrw, kind: entry.kind })
  })
  return { entries, problems }
}

const dayNumber = (date) => Date.parse(`${date}T00:00:00Z`) / 86_400_000

/**
 * Ledger entries that look like a `gift` bank inflow already on file: within DUPLICATE_DAYS and
 * DUPLICATE_SHARE of its won amount. Each would count twice. `bankGifts` rows carry date and amountKrw.
 */
export function giftDuplicates(entries, bankGifts) {
  return entries.filter((entry) =>
    bankGifts.some(
      (row) =>
        Math.abs(dayNumber(row.date) - dayNumber(entry.date)) <= DUPLICATE_DAYS &&
        Math.abs(row.amountKrw - entry.amountKrw) <= entry.amountKrw * DUPLICATE_SHARE
    )
  )
}
