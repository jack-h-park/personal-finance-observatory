// Invented data for the ledger server tests. No real account, merchant or amount.
import type { LedgerData } from '../lib/ledger-mcp/figures'
import type { SpendingViewRow } from '../lib/domain/spending-view'

function row(id: string, accountId: 'card' | 'korea', activityDate: string, amountMinor: number,
  kind: SpendingViewRow['kind'], description: string, category?: string, postedDate = activityDate): SpendingViewRow {
  return {
    id, accountId, activityDate, postedDate, amountMinor, kind, description,
    currency: accountId === 'card' ? 'USD' : 'KRW',
    ...(category ? { category, categorySource: accountId === 'card' ? 'issuer' as const : 'banksalad' as const } : {}),
  }
}

export function fixture(overrides: Partial<LedgerData> = {}): LedgerData {
  return {
    today: '2026-03-31',
    snapshot: {
      rows: [
        row('r1', 'card', '2026-03-05', -2000, 'purchase', 'CORNER MARKET 42', 'groceries', '2026-03-06'),
        row('r2', 'korea', '2026-03-10', -30000, 'purchase', '동네식당', 'food'),
        row('r3', 'card', '2026-03-12', 500, 'refund', 'CORNER MARKET 42'),
        row('r4', 'korea', '2026-03-31', -10000, 'purchase', 'SUBWAY STATION', 'transport'),
        row('r5', 'korea', '2026-02-28', -40000, 'purchase', '동네식당', 'food'),
        row('r6', 'card', '2026-02-10', -1000, 'purchase', 'CORNER MARKET 7', 'groceries'),
        row('r7', 'korea', '2026-03-15', -5000, 'tax', 'CITY TAX'),
      ],
      coverage: [
        { accountId: 'card', currency: 'USD', first: '2026-02-01', last: '2026-03-28', count: 3 },
        { accountId: 'korea', currency: 'KRW', first: '2026-02-01', last: '2026-03-31', count: 4 },
      ],
      holds: [],
      reviewIncomplete: false,
    },
    rates: new Map(['2026-02-10', '2026-03-06', '2026-03-12'].map(date => [date, { date, rate: 1000, source: 'test' }])),
    budget: {
      budget: { limits: { USD: 10000, KRW: 100000 }, fixed: { housing: [], utilities: [], education: [], subscriptions: [] } },
      error: null,
    },
    received: new Map([
      ['card', { through: '2026-03-28', basis: 'provider' as const, failedAt: null }],
      ['korea', { through: '2026-03-31', basis: 'file' as const, failedAt: null }],
    ]),
    accountNames: new Map([['card', 'Chase Invented 0000'], ['korea', '삼성카드 가상']]),
    waiting: { count: 0, partial: false },
    ...overrides,
  }
}
