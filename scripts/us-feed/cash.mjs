// A printed balance plus the cash the later rows moved, against what the
// provider says. Amounts stay out of the findings.
import { isCoreSweepTrade } from './activities.mjs'

export function checkCash({ anchor, rows, through, providerCash }) {
  if (!anchor) return { findings: [{ code: 'cash_no_anchor' }] }
  if (providerCash === null || providerCash === undefined) return { findings: [{ code: 'cash_no_provider' }] }
  const rolled = rows
    .filter((r) => r.date > anchor.date && r.date <= through && !isCoreSweepTrade(r))
    .reduce((sum, r) => sum + (Number(r.native_amount) || 0), anchor.balance)
  // A value that is not a number is a difference, never an agreement.
  const agrees = Math.abs(rolled - Number(providerCash)) <= 0.005
  return { findings: agrees ? [] : [{ code: 'cash_differs' }] }
}
