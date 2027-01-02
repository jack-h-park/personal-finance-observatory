import assert from 'node:assert/strict'
import test from 'node:test'
import type { AccountCoverage, SupplementaryCoverageRow } from '@/lib/adapters/portfolio-db'
import { pendingFiles } from '@/lib/application/action-files'

// Made-up accounts: only the fields the grouping reads.
const account = (id: string, brokerage: string, status: AccountCoverage['status'], lagDays: number | null, downloadFrom: string | null = null) =>
  ({ id, brokerage, account: id, status, lagDays, downloadFrom, sources: [] }) as unknown as AccountCoverage
const source = (label: string, status: SupplementaryCoverageRow['status'], lagDays: number | null) =>
  ({ label, status, lagDays, kind: 'deposit', latestDate: null, maxLagDays: 30, action: '' }) as SupplementaryCoverageRow

test('one line per brokerage, oldest first, and only what is pending', () => {
  const files = pendingFiles(
    [
      account('a', 'Sample One', 'action_needed', 40, '2026-02-01'),
      account('b', 'Sample Two', 'current', 1),
      account('c', 'Sample One', 'action_needed', 50, '2026-01-15'),
      account('d', 'Sample Three', 'action_needed', 90),
      account('e', 'Sample Four', 'due_soon', 25),
    ],
    [source('Sample Bank A', 'action_needed', 35), source('Sample Bank B', 'missing', null), source('Sample Bank C', 'current', 2)],
  )
  assert.deepEqual(files.investments.map((line) => [line.brokerage, line.lagDays, line.from, line.rows.length]), [
    ['Sample Three', 90, null, 1],
    ['Sample One', 50, '2026-01-15', 2],
  ])
  assert.deepEqual(files.others.map((row) => row.label), ['Sample Bank B', 'Sample Bank A'])
  assert.equal(files.accounts, 5)
})

test('nothing pending leaves no lines', () => {
  assert.deepEqual(pendingFiles([account('a', 'Sample', 'current', 0)], []), { investments: [], others: [], accounts: 0 })
})
