// Rule validation and matching shared by the bank inflow and outflow classifiers.
// The rule shape (text keys, bounds) lives in bank-inflow-rules.mjs; the two lists share it.
import { householdNeedles, namesHousehold } from './household-transit.mjs'
import { BANK_INFLOW_BOUND_KEYS, BANK_INFLOW_MATCH_KEYS } from './bank-inflow-rules.mjs'

const text = (value) => (value == null ? '' : String(value).trim())

function includesText(value, needle) {
  if (!needle) return true
  return text(value).toLowerCase().includes(text(needle).toLowerCase())
}

/**
 * A rule is usable only with an allowed category and a match that constrains at
 * least one known key: includesText treats an empty needle as a hit, so a rule
 * with no usable key would swallow every row. Problems name the rule's id or
 * index and the reason, never its match strings. `label` is the manual-mappings
 * key ('bankInflowRules' / 'bankOutflowRules').
 */
export function validBankRules(rules, { label, categories }) {
  const problems = []
  const kept = (Array.isArray(rules) ? rules : []).filter((r, i) => {
    const isObj = r && typeof r === 'object' && !Array.isArray(r)
    const name = `${label}[${i}]${isObj && r.id ? ` (${r.id})` : ''}`
    if (!isObj || !categories.includes(r.category)) {
      problems.push(`${name} has a category that is not one of ${categories.join('|')}; rule skipped`)
      return false
    }
    const m = r.match
    const isMatchObj = m && typeof m === 'object' && !Array.isArray(m)
    // A key outside the known text keys and bounds would be ignored by the matcher, so the rule
    // would match more broadly than its author meant: reject the whole rule.
    if (isMatchObj && Object.keys(m).some((k) => !BANK_INFLOW_MATCH_KEYS.includes(k) && !BANK_INFLOW_BOUND_KEYS.includes(k))) {
      problems.push(`${name} has a match key outside ${[...BANK_INFLOW_MATCH_KEYS, ...BANK_INFLOW_BOUND_KEYS].join('/')}; rule skipped`)
      return false
    }
    const b = isMatchObj ? m : {}
    const badDate = ['dateFrom', 'dateTo'].some((k) => b[k] !== undefined && !(typeof b[k] === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(b[k])))
    const badAmount = ['amountMin', 'amountMax'].some((k) => b[k] !== undefined && !(typeof b[k] === 'number' && Number.isFinite(b[k])))
    const reversed = (b.dateFrom && b.dateTo && b.dateFrom > b.dateTo) || (Number.isFinite(b.amountMin) && Number.isFinite(b.amountMax) && b.amountMin > b.amountMax)
    if (badDate || badAmount || reversed) {
      problems.push(`${name} has a dateFrom/dateTo that is not YYYY-MM-DD, an amountMin/amountMax that is not a number, or a range whose start is after its end; rule skipped`)
      return false
    }
    // A whitespace-only value trims to '' in includesText, which matches everything.
    const constrains = isMatchObj && BANK_INFLOW_MATCH_KEYS.some((k) => typeof m[k] === 'string' && m[k].trim() !== '')
    if (!constrains) {
      problems.push(`${name} has no match on ${BANK_INFLOW_MATCH_KEYS.join('/')} with a non-blank value; rule skipped`)
      return false
    }
    return true
  })
  return { rules: kept, problems }
}

export function bankRuleMatches(row, match = {}) {
  return (
    includesText(row.institution, match.institution) &&
    includesText(row.account, match.accountIncludes) &&
    includesText(row.description, match.descriptionIncludes) &&
    includesText(row.counterparty, match.counterpartyIncludes) &&
    includesText(row.currency, match.currency) &&
    (match.dateFrom === undefined || row.date >= match.dateFrom) &&
    (match.dateTo === undefined || row.date <= match.dateTo) &&
    (match.amountMin === undefined || row.amount >= match.amountMin) &&
    (match.amountMax === undefined || row.amount <= match.amountMax)
  )
}

/**
 * True when the description or counterparty contains a household needle. The needles are read
 * and matched exactly as householdTransitSeries does (household-transit.mjs), so a row is
 * household here if and only if the transit series would name the same holder.
 */
export function matchesHousehold(row, needles) {
  return namesHousehold(householdNeedles(needles), row.description, row.counterparty)
}
