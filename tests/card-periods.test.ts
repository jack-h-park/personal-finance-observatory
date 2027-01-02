import assert from 'node:assert/strict'
import test from 'node:test'

import { addDays, addMonthsClamped, periodsFor, type CreditBenefit, type PeriodKind } from '../lib/domain/card-benefits'

const credit = (period: PeriodKind, startsOn?: string, endsOn?: string): CreditBenefit => ({
  id: 'c', type: 'credit', period, startsOn, endsOn,
  name: { en: 'C', ko: 'C' }, amountMinor: 2000, detect: ['x'],
  source: { url: 'https://example.com', checkedOn: '2026-01-01', state: 'confirmed' },
})

test('monthly periods run from the start month through today', () => {
  assert.deepEqual(periodsFor(credit('month', '2025-11-15'), { openedOn: null }, '2026-01-03'), [
    { key: '2025-11', from: '2025-11-01', to: '2025-11-30' },
    { key: '2025-12', from: '2025-12-01', to: '2025-12-31' },
    { key: '2026-01', from: '2026-01-01', to: '2026-01-31' },
  ])
})

test('calendar years are keyed by the year', () => {
  assert.deepEqual(periodsFor(credit('calendar-year'), { openedOn: '2025-04-01' }, '2026-01-03'), [
    { key: '2025', from: '2025-01-01', to: '2025-12-31' },
    { key: '2026', from: '2026-01-01', to: '2026-12-31' },
  ])
})

test('card years clamp a February 29 anchor and leave no gap', () => {
  const [a, b] = periodsFor(credit('card-year'), { openedOn: '2024-02-29' }, '2025-03-01')
  assert.deepEqual([a.from, a.to, b.from, b.to], ['2024-02-29', '2025-02-27', '2025-02-28', '2026-02-27'])
  assert.deepEqual([a.key, b.key], ['2024-02-29', '2025-02-28'])
})

test('month arithmetic clamps to the end of a shorter month without drifting', () => {
  assert.equal(addMonthsClamped('2026-01-31', 1), '2026-02-28')
  assert.equal(addMonthsClamped('2026-01-31', 2), '2026-03-31')
  assert.equal(addMonthsClamped('2026-11-30', 3), '2027-02-28')
})

test('days cross month and year ends', () => {
  assert.equal(addDays('2026-12-31', 1), '2027-01-01')
  assert.equal(addDays('2026-03-01', -1), '2026-02-28')
})

test('four-year blocks start at the anchor', () => {
  assert.deepEqual(periodsFor(credit('four-years'), { openedOn: '2021-05-10' }, '2026-01-03'), [
    { key: '2021-05-10', from: '2021-05-10', to: '2025-05-09' },
    { key: '2025-05-10', from: '2025-05-10', to: '2029-05-09' },
  ])
})

test('a one-time benefit has a single open period', () => {
  assert.deepEqual(periodsFor(credit('once', '2026-02-01', '2026-06-30'), { openedOn: null }, '2026-03-01'), [
    { key: 'once', from: '2026-02-01', to: '2026-06-30' },
  ])
  const [open] = periodsFor(credit('once'), { openedOn: '2026-02-01' }, '2026-03-01')
  assert.deepEqual([open.from, open.to], ['2026-02-01', '9999-12-31'])
})

test('a card year without an open date has no period', () => {
  assert.deepEqual(periodsFor(credit('card-year'), { openedOn: null }, '2026-01-03'), [])
  assert.deepEqual(periodsFor(credit('four-years'), { openedOn: null }, '2026-01-03'), [])
})

test('a monthly credit without an anchor shows the current month only', () => {
  assert.deepEqual(periodsFor(credit('month'), { openedOn: null }, '2026-01-03'), [
    { key: '2026-01', from: '2026-01-01', to: '2026-01-31' },
  ])
})

test('an end date stops the list and a future start is empty', () => {
  assert.deepEqual(periodsFor(credit('month', '2025-11-01', '2025-12-15'), { openedOn: null }, '2026-03-01')
    .map(period => period.key), ['2025-11', '2025-12'])
  assert.deepEqual(periodsFor(credit('month', '2026-05-01'), { openedOn: null }, '2026-03-01'), [])
})
