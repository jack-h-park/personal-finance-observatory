import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { parseWonAmount } from '../lib/cash-raise/params'
import {
  DEFAULT_HOUSING_SETTINGS,
  getHousingSettingsState,
  housingSettingsFromFormData,
  parseHousingSettings,
  resetHousingSettings,
  saveHousingSettings,
  type HousingSettings,
} from '../lib/housing/settings'

// Invented figures only: this repository is public.

const tmpFile = () => path.join(mkdtempSync(path.join(tmpdir(), 'housing-settings-')), 'housing-settings.json')
const asStrings = (s: HousingSettings) => Object.fromEntries(Object.entries(s).map(([k, v]) => [k, String(v)])) as Record<keyof HousingSettings, string>

test('the won parser is shared with the cash-raise page and reads only plain numbers', () => {
  assert.equal(parseWonAmount('₩1,000,000'), 1_000_000)
  assert.equal(parseWonAmount(''), 0)
  assert.equal(parseWonAmount('5만'), null)
})

test('the built-in defaults carry no personal values', () => {
  assert.equal(DEFAULT_HOUSING_SETTINGS.loanKrw, 0)
  assert.equal(DEFAULT_HOUSING_SETTINGS.taxableBaseKrw, 0)
  assert.equal(DEFAULT_HOUSING_SETTINGS.expectedSpendKrw, 0)
  assert.equal(DEFAULT_HOUSING_SETTINGS.incentivePattern, '')
  assert.equal(DEFAULT_HOUSING_SETTINGS.officialRatePct, 4.6)
  assert.equal(DEFAULT_HOUSING_SETTINGS.ratioPct, 25)
  assert.equal(DEFAULT_HOUSING_SETTINGS.incentiveMonth, 1)
})

test('won fields take the strict won parser, rates take decimals, and bad entries name their field', () => {
  const ok = parseHousingSettings({ ...asStrings(DEFAULT_HOUSING_SETTINGS), loanKrw: '₩100,000,000', loanRatePct: '2.0', incentivePattern: '  EXAMPLE YEAR-END  ' })
  assert.deepEqual(ok.errors, [])
  assert.equal(ok.settings.loanKrw, 100_000_000)
  assert.equal(ok.settings.loanRatePct, 2)
  assert.equal(ok.settings.incentivePattern, 'EXAMPLE YEAR-END')
  const bad = parseHousingSettings({ ...asStrings(DEFAULT_HOUSING_SETTINGS), loanKrw: '1억', ratioPct: '120', incentiveMonth: '13' })
  assert.deepEqual(bad.errors.map((e) => [e.field, e.code]), [['loanKrw', 'not_a_number'], ['ratioPct', 'out_of_range'], ['incentiveMonth', 'out_of_range']])
})

test('a pattern longer than 64 characters is out of range', () => {
  const r = parseHousingSettings({ ...asStrings(DEFAULT_HOUSING_SETTINGS), incentivePattern: 'x'.repeat(65) })
  assert.deepEqual(r.errors.map((e) => [e.field, e.code]), [['incentivePattern', 'out_of_range']])
})

test('the form reads every field by its settings key', () => {
  const values: HousingSettings = {
    loanKrw: 100_000_000, loanRatePct: 2, officialRatePct: 4.6, taxableBaseKrw: 90_000_000,
    cashRatePct: 3, insuranceRatePct: 0.2, conversionRatePct: 4.5, ratioPct: 30,
    expectedSpendKrw: 3_000_000, incentivePattern: 'EXAMPLE', incentiveMonth: 2,
  }
  const form = new FormData()
  for (const [key, value] of Object.entries(values)) form.set(key, String(value))
  const { settings, errors } = housingSettingsFromFormData(form)
  assert.deepEqual(errors, [])
  assert.deepEqual(settings, values)
})

test('save, read back, an unreadable file, and reset', () => {
  const file = tmpFile()
  assert.deepEqual(getHousingSettingsState(file), { settings: DEFAULT_HOUSING_SETTINGS, path: file, custom: false, error: null })
  const mine = { ...DEFAULT_HOUSING_SETTINGS, loanKrw: 50_000_000, incentivePattern: 'EXAMPLE' }
  saveHousingSettings(mine, file)
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), mine)
  assert.deepEqual(getHousingSettingsState(file).settings, mine)
  assert.equal(getHousingSettingsState(file).custom, true)
  writeFileSync(file, '{not json')
  const broken = getHousingSettingsState(file)
  assert.deepEqual(broken.settings, DEFAULT_HOUSING_SETTINGS)
  assert.ok(broken.error)
  resetHousingSettings(file)
  assert.equal(existsSync(file), false)
})

test('a file missing a newer field keeps the default for it', () => {
  const file = tmpFile()
  writeFileSync(file, JSON.stringify({ loanKrw: 10_000_000 }))
  const state = getHousingSettingsState(file)
  assert.equal(state.error, null)
  assert.equal(state.settings.loanKrw, 10_000_000)
  assert.equal(state.settings.ratioPct, 25)
})

test('an empty won field means not entered, which is 0', () => {
  const r = parseHousingSettings({ ...asStrings(DEFAULT_HOUSING_SETTINGS), loanKrw: '', taxableBaseKrw: ' ' })
  assert.deepEqual(r.errors, [])
  assert.equal(r.settings.loanKrw, 0)
  assert.equal(r.settings.taxableBaseKrw, 0)
})

test('the settings form groups name every field once, and its values read back without errors', async () => {
  const { HOUSING_SETTINGS_GROUPS, HOUSING_SETTINGS_FIELDS, housingSettingsFromFormData } = await import('../lib/housing/settings')
  const named = HOUSING_SETTINGS_GROUPS.flatMap((group) => group.fields)
  assert.deepEqual([...named].sort(), [...HOUSING_SETTINGS_FIELDS].sort())
  assert.equal(new Set(named).size, named.length)
  const invented = {
    loanKrw: '120,000,000', loanRatePct: '1.8', officialRatePct: '4.6', taxableBaseKrw: '90000000', cashRatePct: '2.5',
    insuranceRatePct: '0.15', conversionRatePct: '4.5', ratioPct: '30', expectedSpendKrw: '3,000,000',
    incentivePattern: 'EXAMPLE YEAR-END', incentiveMonth: '1',
  }
  const form = new FormData()
  for (const name of named) form.set(name, invented[name])
  const { settings, errors } = housingSettingsFromFormData(form)
  assert.deepEqual(errors, [])
  assert.equal(settings.loanKrw, 120_000_000)
  assert.equal(settings.incentivePattern, 'EXAMPLE YEAR-END')
})
