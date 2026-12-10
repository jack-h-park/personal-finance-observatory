import assert from 'node:assert/strict'
import test from 'node:test'
import { householdPool, type HouseholdFlow } from '../lib/domain/household-pool'

const out = (date: string, amount: number, currency: 'KRW' | 'USD' = 'KRW'): HouseholdFlow => ({ currency, date, direction: 'out', amount })
const inn = (date: string, amount: number, currency: 'KRW' | 'USD' = 'KRW'): HouseholdFlow => ({ currency, date, direction: 'in', amount })
const today = '2026-06-01'

test('a fully returned send is nothing', () => {
  assert.deepEqual(householdPool([out('2026-01-10', 1000), inn('2026-01-20', 1000)], today), [])
})

test('an unreturned send older than 60 days is an expense in its month', () => {
  assert.deepEqual(householdPool([out('2026-01-10', 1000)], today), [
    { month: '2026-01', currency: 'KRW', unreturned: 1000, pending: 0, excessIncome: 0 },
  ])
})

test('a young send is pending', () => {
  assert.deepEqual(householdPool([out('2026-05-20', 1000)], today), [
    { month: '2026-05', currency: 'KRW', unreturned: 0, pending: 1000, excessIncome: 0 },
  ])
})

test('a late return still repays', () => {
  assert.deepEqual(householdPool([out('2026-01-10', 1000), inn('2026-05-01', 400)], today), [
    { month: '2026-01', currency: 'KRW', unreturned: 600, pending: 0, excessIncome: 0 },
  ])
})

test('oldest send is repaid first', () => {
  const result = householdPool([out('2026-01-05', 500), out('2026-02-05', 500), inn('2026-03-01', 500)], today)
  assert.deepEqual(result, [{ month: '2026-02', currency: 'KRW', unreturned: 500, pending: 0, excessIncome: 0 }])
})

test('a receipt beyond the pool is income', () => {
  assert.deepEqual(householdPool([inn('2026-03-01', 300)], today), [
    { month: '2026-03', currency: 'KRW', unreturned: 0, pending: 0, excessIncome: 300 },
  ])
})

test('currencies never mix', () => {
  const result = householdPool([out('2026-01-10', 100, 'USD'), inn('2026-01-15', 100000, 'KRW')], today)
  assert.deepEqual(result, [
    { month: '2026-01', currency: 'KRW', unreturned: 0, pending: 0, excessIncome: 100000 },
    { month: '2026-01', currency: 'USD', unreturned: 100, pending: 0, excessIncome: 0 },
  ])
})

test('exactly 60 days old is still pending', () => {
  assert.deepEqual(householdPool([out('2026-04-02', 1000)], today), [
    { month: '2026-04', currency: 'KRW', unreturned: 0, pending: 1000, excessIncome: 0 },
  ])
  assert.equal(householdPool([out('2026-04-01', 1000)], today)[0].unreturned, 1000)
})

test('on the same day a send is queued before the receipt', () => {
  assert.deepEqual(householdPool([inn('2026-01-10', 1000), out('2026-01-10', 1000)], today), [])
})

test('a receipt larger than the send repays it and the surplus is income', () => {
  const result = householdPool([out('2026-01-10', 300), inn('2026-01-12', 500)], today)
  assert.deepEqual(result, [{ month: '2026-01', currency: 'KRW', unreturned: 0, pending: 0, excessIncome: 200 }])
})

test('fractional receipts that sum to the send leave nothing behind', () => {
  assert.deepEqual(householdPool([out('2026-01-10', 0.3, 'USD'), inn('2026-01-11', 0.1, 'USD'), inn('2026-01-12', 0.2, 'USD')], today), [])
})

test('one fractional receipt that covers two sends leaves nothing behind', () => {
  assert.deepEqual(householdPool([out('2026-01-10', 0.1, 'USD'), out('2026-01-11', 0.2, 'USD'), inn('2026-01-12', 0.3, 'USD')], today), [])
})

test('a partly repaid fractional send is left open to the cent', () => {
  assert.deepEqual(householdPool([out('2026-01-10', 10.05, 'USD'), inn('2026-01-12', 3.02, 'USD')], today), [
    { month: '2026-01', currency: 'USD', unreturned: 7.03, pending: 0, excessIncome: 0 },
  ])
})
