import fs from 'node:fs'
import path from 'node:path'
import { config } from '@/config'
import { parseWonAmount } from '@/lib/cash-raise/params'

/**
 * The defaults /housing and /housing/compare start from, as the reader sets them on
 * /housing/settings. A 0 or an empty pattern means "not entered". The file is owned by the host
 * that serves the app, like net-worth-settings.json: the app writes it, push-sources never carries
 * it, and the built-in defaults hold no personal values.
 */
export type HousingSettings = {
  loanKrw: number
  loanRatePct: number
  officialRatePct: number
  taxableBaseKrw: number
  cashRatePct: number
  insuranceRatePct: number
  conversionRatePct: number
  ratioPct: number
  expectedSpendKrw: number
  /** A bonus deposit whose description contains this, paid in `incentiveMonth`, counts toward the year before. */
  incentivePattern: string
  incentiveMonth: number
}

export const DEFAULT_HOUSING_SETTINGS: HousingSettings = {
  loanKrw: 0,
  loanRatePct: 0,
  officialRatePct: 4.6,
  taxableBaseKrw: 0,
  cashRatePct: 0,
  insuranceRatePct: 0,
  conversionRatePct: 0,
  ratioPct: 25,
  expectedSpendKrw: 0,
  incentivePattern: '',
  incentiveMonth: 1,
}

const MAX_KRW = 10_000_000_000
const MAX_PATTERN = 64
type NumberField = Exclude<keyof HousingSettings, 'incentivePattern'>
const WON_FIELDS: readonly NumberField[] = ['loanKrw', 'taxableBaseKrw', 'expectedSpendKrw']
export const FIELD_LIMITS: Record<NumberField, { min: number; max: number }> = {
  loanKrw: { min: 0, max: MAX_KRW },
  loanRatePct: { min: 0, max: 30 },
  officialRatePct: { min: 0, max: 30 },
  taxableBaseKrw: { min: 0, max: MAX_KRW },
  cashRatePct: { min: 0, max: 30 },
  insuranceRatePct: { min: 0, max: 30 },
  conversionRatePct: { min: 0, max: 30 },
  ratioPct: { min: 1, max: 100 },
  expectedSpendKrw: { min: 0, max: MAX_KRW },
  incentiveMonth: { min: 1, max: 12 },
}

/** How /housing/settings groups the fields; every field appears in exactly one group. */
export const HOUSING_SETTINGS_GROUPS = [
  { key: 'loan', fields: ['loanKrw', 'loanRatePct'] },
  { key: 'taxes', fields: ['officialRatePct', 'taxableBaseKrw'] },
  { key: 'returns', fields: ['cashRatePct', 'insuranceRatePct', 'conversionRatePct'] },
  { key: 'affordability', fields: ['ratioPct', 'expectedSpendKrw'] },
  { key: 'basis2023', fields: ['incentivePattern', 'incentiveMonth'] },
] as const satisfies readonly { key: string; fields: readonly (keyof HousingSettings)[] }[]

export type HousingSettingsErrorCode = 'not_a_number' | 'out_of_range' | 'write_failed'
export type HousingSettingsError = { code: HousingSettingsErrorCode; field?: keyof HousingSettings }

export const HOUSING_SETTINGS_FIELDS = Object.keys(DEFAULT_HOUSING_SETTINGS) as (keyof HousingSettings)[]

function readNumber(field: NumberField, raw: string): number | null {
  if (WON_FIELDS.includes(field)) return parseWonAmount(raw)
  const text = raw.trim()
  if (field === 'incentiveMonth') return /^\d+$/.test(text) ? Number(text) : null
  return /^\d+(\.\d+)?$/.test(text) ? Number(text) : null
}

/** Each field checked against its kind and range; a bad entry is named by its field and keeps the default. */
export function parseHousingSettings(input: Partial<Record<keyof HousingSettings, unknown>>): { settings: HousingSettings; errors: HousingSettingsError[] } {
  const errors: HousingSettingsError[] = []
  const settings = { ...DEFAULT_HOUSING_SETTINGS }
  for (const field of HOUSING_SETTINGS_FIELDS) {
    const raw = input[field] == null ? '' : String(input[field])
    if (field === 'incentivePattern') {
      const pattern = raw.trim()
      if (pattern.length > MAX_PATTERN) errors.push({ code: 'out_of_range', field })
      else settings.incentivePattern = pattern
      continue
    }
    const value = readNumber(field, raw)
    if (value == null || !Number.isFinite(value)) {
      errors.push({ code: 'not_a_number', field })
      continue
    }
    const { min, max } = FIELD_LIMITS[field]
    if (value < min || value > max) {
      errors.push({ code: 'out_of_range', field })
      continue
    }
    settings[field] = value
  }
  return { settings, errors }
}

export function housingSettingsFromFormData(formData: FormData) {
  return parseHousingSettings(Object.fromEntries(HOUSING_SETTINGS_FIELDS.map((field) => [field, formData.get(field)])))
}

export type HousingSettingsState = { settings: HousingSettings; path: string; custom: boolean; error: string | null }

/** The saved settings, or the defaults when there is no file or it cannot be read (the reason is returned). */
export function getHousingSettingsState(filePath = config.stockHousingSettingsPath): HousingSettingsState {
  if (!fs.existsSync(filePath)) return { settings: DEFAULT_HOUSING_SETTINGS, path: filePath, custom: false, error: null }
  try {
    const raw = JSON.parse(fs.readFileSync(filePath, 'utf8')) as Partial<Record<keyof HousingSettings, unknown>>
    const { settings, errors } = parseHousingSettings({ ...DEFAULT_HOUSING_SETTINGS, ...raw })
    if (errors.length) return { settings: DEFAULT_HOUSING_SETTINGS, path: filePath, custom: false, error: errors.map((e) => `${e.field ?? ''}:${e.code}`).join(', ') }
    return { settings, path: filePath, custom: true, error: null }
  } catch (error) {
    return { settings: DEFAULT_HOUSING_SETTINGS, path: filePath, custom: false, error: (error as Error).message }
  }
}

export function getHousingSettings(): HousingSettings {
  return getHousingSettingsState().settings
}

/** Written atomically, so a reader never sees half a file. */
export function saveHousingSettings(settings: HousingSettings, filePath = config.stockHousingSettingsPath): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  const temporaryPath = `${filePath}.${process.pid}.tmp`
  fs.writeFileSync(temporaryPath, `${JSON.stringify(settings, null, 2)}\n`)
  fs.renameSync(temporaryPath, filePath)
}

/** Back to the defaults by removing the file. */
export function resetHousingSettings(filePath = config.stockHousingSettingsPath): void {
  fs.rmSync(filePath, { force: true })
}
