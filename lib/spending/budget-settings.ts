import fs from 'node:fs'
import path from 'node:path'
import { config } from '@/config'
import { parseWonAmount } from '@/lib/cash-raise/params'
import { BUDGET_CURRENCIES, EMPTY_SPENDING_BUDGET, FIXED_GROUPS, type SpendingBudget } from '@/lib/domain/spending-budget'

/**
 * The spending budget, edited on /spending/budget. Owned by the host that serves the app, like
 * housing-settings.json: the app writes it, push-sources never carries it, and the built-in default
 * (no limits, no fixed costs) holds no personal values. Stored as
 * `{ version: 1, limits: { USD: cents, KRW: won }, fixed: { <group>: [text, …] } }`.
 */
export const MAX_FIXED_PATTERNS = 40
export const MAX_PATTERN_LENGTH = 64
/** $10 million and 10 billion won a month: far past any household, short of float trouble. */
export const MAX_LIMIT_MINOR = { USD: 1_000_000_000, KRW: 10_000_000_000 } as const

export type BudgetSettingsErrorCode = 'not_a_number' | 'out_of_range' | 'too_many' | 'write_failed'
export type BudgetSettingsError = { code: BudgetSettingsErrorCode; field: string }

/** A limit as typed: dollars with optional cents, or whole won; commas allowed. */
function readLimit(currency: (typeof BUDGET_CURRENCIES)[number], raw: string) {
  const text = raw.trim().replace(/^[$₩]\s*/, '').replace(/\s*(USD|KRW|원)$/i, '')
  if (currency === 'KRW') {
    const won = parseWonAmount(text)
    return won === null || !Number.isInteger(won) ? null : won
  }
  if (!text) return 0
  if (!/^(\d{1,3}(,\d{3})+|\d+)(\.\d{1,2})?$/.test(text)) return null
  return Math.round(Number(text.replace(/,/g, '')) * 100)
}

function readPatterns(raw: string) {
  const seen = new Set<string>()
  return raw.split(/\r?\n/).map(line => line.trim()).filter(line => {
    if (!line || seen.has(line)) return false
    seen.add(line)
    return true
  })
}

export function parseBudgetForm(input: (name: string) => string | null): { budget: SpendingBudget; errors: BudgetSettingsError[] } {
  const errors: BudgetSettingsError[] = []
  const budget: SpendingBudget = { limits: { ...EMPTY_SPENDING_BUDGET.limits }, fixed: { ...EMPTY_SPENDING_BUDGET.fixed } }
  for (const currency of BUDGET_CURRENCIES) {
    const field = `limit${currency}`
    const value = readLimit(currency, input(field) ?? '')
    if (value === null) errors.push({ code: 'not_a_number', field })
    else if (value < 0 || value > MAX_LIMIT_MINOR[currency]) errors.push({ code: 'out_of_range', field })
    else budget.limits[currency] = value
  }
  for (const group of FIXED_GROUPS) {
    const field = `fixed-${group}`
    const patterns = readPatterns(input(field) ?? '')
    if (patterns.length > MAX_FIXED_PATTERNS) errors.push({ code: 'too_many', field })
    else if (patterns.some(pattern => pattern.length > MAX_PATTERN_LENGTH || pattern.includes('\0'))) errors.push({ code: 'out_of_range', field })
    else budget.fixed[group] = patterns
  }
  return { budget, errors }
}

/** The stored file, checked as strictly as the form: anything else is unreadable. */
export function parseBudgetFile(value: unknown): SpendingBudget | null {
  if (!value || typeof value !== 'object') return null
  const packet = value as Record<string, unknown>
  const limits = packet.limits as Record<string, unknown> | undefined
  const fixed = packet.fixed as Record<string, unknown> | undefined
  if (packet.version !== 1 || !limits || typeof limits !== 'object' || !fixed || typeof fixed !== 'object') return null
  const budget: SpendingBudget = { limits: { USD: 0, KRW: 0 }, fixed: { housing: [], utilities: [], education: [], subscriptions: [] } }
  for (const currency of BUDGET_CURRENCIES) {
    const limit = limits[currency]
    if (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 0 || limit > MAX_LIMIT_MINOR[currency]) return null
    budget.limits[currency] = limit
  }
  for (const group of FIXED_GROUPS) {
    const patterns = fixed[group] ?? []
    if (!Array.isArray(patterns) || patterns.length > MAX_FIXED_PATTERNS ||
        patterns.some(pattern => typeof pattern !== 'string' || !pattern.trim() || pattern.length > MAX_PATTERN_LENGTH)) return null
    budget.fixed[group] = patterns as string[]
  }
  return budget
}

export type BudgetSettingsState = { budget: SpendingBudget; custom: boolean; error: string | null }

/** The saved budget, or the empty default when there is no file or it cannot be read (the reason is returned). */
export function getBudgetSettings(filePath = config.spendingBudgetPath): BudgetSettingsState {
  if (!fs.existsSync(filePath)) return { budget: EMPTY_SPENDING_BUDGET, custom: false, error: null }
  try {
    const budget = parseBudgetFile(JSON.parse(fs.readFileSync(filePath, 'utf8')))
    return budget ? { budget, custom: true, error: null } : { budget: EMPTY_SPENDING_BUDGET, custom: false, error: 'invalid' }
  } catch (error) {
    return { budget: EMPTY_SPENDING_BUDGET, custom: false, error: (error as Error).message }
  }
}

/** Written atomically, so a reader never sees half a file. */
export function saveBudgetSettings(budget: SpendingBudget, filePath = config.spendingBudgetPath): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  const temporaryPath = `${filePath}.${process.pid}.tmp`
  fs.writeFileSync(temporaryPath, `${JSON.stringify({ version: 1, ...budget }, null, 2)}\n`, { mode: 0o600 })
  fs.renameSync(temporaryPath, filePath)
}
