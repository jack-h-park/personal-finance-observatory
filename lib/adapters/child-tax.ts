import Database from 'better-sqlite3'
import { config } from '@/config'
import treasuryRates from '@/data/treasury-reporting-rates.json'
import { childTaxYear, type ChildTaxInput, type ChildTaxYear } from '@/lib/child-tax'
import { treasuryRateFor } from '@/lib/fbar'

const CHILD_SQL = "owner like 'child:%'"

/**
 * Every child with an account in the database, and the years each view offers.
 * Reads the owner-tagged tables only: the maintainer's own rows never enter, and
 * nothing here is read by an estimate of the maintainer's tax.
 *
 * Dividends come from dividends_all with the USD/KRW rate of their payment date.
 * Balances come from pension_points, which value the account (cash included)
 * each trading day.
 */
export function getChildTax(year: number): { children: ChildTaxYear[]; years: number[] } {
  const conn = new Database(config.stockDbPath, { readonly: true, fileMustExist: true })
  try {
    const columns = (table: string) => new Set((conn.prepare(`pragma table_info(${table})`).all() as { name: string }[]).map((column) => column.name))
    for (const table of ['holdings_all', 'transactions_all', 'dividends_all', 'pension_points']) {
      if (!columns(table).has('owner')) return { children: [], years: [] }
    }
    const labels = new Map(
      columns('account_owners').size
        ? (conn.prepare('select owner, owner_label as label from account_owners').all() as { owner: string; label: string | null }[]).map((row) => [row.owner, row.label] as const)
        : []
    )
    const derivation = columns('pension_points').has('derivation') ? 'derivation' : 'null as derivation'
    type Owned<T> = T & { owner: string }
    const all = <T,>(sql: string) => conn.prepare(sql).all() as Owned<T>[]
    const points = all<{ account: string; date: string; valueKrw: number; derivation: string | null }>(
      `select owner, account, date, value_krw as valueKrw, ${derivation} from pension_points where ${CHILD_SQL} order by date, id`
    )
    const income = all<{ account: string; date: string; ticker: string | null; name: string | null; amountKrw: number; krwPerUsd: number | null; category: string | null }>(
      `select owner, account, date, ticker, name, income_category as category, amount_krw as amountKrw, usd_krw_rate as krwPerUsd from dividends_all where ${CHILD_SQL} order by date, id`
    )
    // Rows that move shares: a purchase or a sale. A distribution names its fund but moves none.
    const trades = all<{ account: string; date: string; type: string; ticker: string; name: string | null; quantity: number }>(
      `select owner, account, date, type, ticker, name, abs(quantity) as quantity from transactions_all
        where ${CHILD_SQL} and coalesce(ticker, '') <> '' and type not in ('DIVIDEND', 'INTEREST') and coalesce(quantity, 0) <> 0 order by date, id`
    )
    const holdings = all<{ account: string; ticker: string; name: string; quantity: number; asOf: string | null }>(
      `select owner, account, ticker, name, quantity, as_of_date as asOf from holdings_all where ${CHILD_SQL}`
    )

    const owners = [...new Set([...holdings, ...points].map((row) => row.owner))].sort()
    const inputs = owners.map((owner): ChildTaxInput => {
      const mine = <T,>(rows: Owned<T>[]) => rows.filter((row) => row.owner === owner)
      const accounts = [...new Set([...mine(points), ...mine(holdings)].map((row) => row.account))].map((account) => {
        const series = mine(points).filter((row) => row.account === account)
        // A replay starts from the certificate's first transaction (scripts/pension-replay.mjs).
        return { account, points: series.map(({ date, valueKrw }) => ({ date, valueKrw })), fromOpening: series[0]?.derivation === 'replay' }
      })
      const through = accounts.map(({ points: series }) => series.at(-1)?.date ?? null)
      return {
        owner,
        label: labels.get(owner) || owner,
        accounts,
        income: mine(income).map(({ category, ...row }) => ({ ...row, ticker: row.ticker ?? '', name: row.name ?? '', kind: row.ticker || category === 'dividend' ? 'dividend' : 'interest' })),
        trades: mine(trades).map((row) => ({ ...row, name: row.name ?? '' })),
        funds: mine(holdings).filter((row) => !/^PENSION:.*:cash:/.test(row.ticker)),
        dataThrough: through.includes(null) ? null : (through.sort()[0] ?? null),
      }
    })

    const treasury = treasuryRateFor(year, treasuryRates.rates)
    const fallback = columns('historical_fx_rates').size
      ? (conn.prepare('select rate as krwPerUsd, price_date as date from historical_fx_rates where price_date <= ? order by price_date desc limit 1').get(`${year}-12-31`) as { krwPerUsd: number; date: string } | undefined)
      : undefined
    const close = columns('historical_prices').size
      ? conn.prepare("select close, price_date as date from historical_prices where market = 'KR' and ticker = ? and price_date <= ? order by price_date desc limit 1")
      : null
    const first = [...points, ...income, ...trades].reduce<string | null>((min, row) => (min == null || row.date < min ? row.date : min), null)
    const last = inputs.reduce<string | null>((max, input) => (input.dataThrough && (max == null || input.dataThrough > max) ? input.dataThrough : max), null)
    const from = first ? Number(first.slice(0, 4)) : null
    const to = last ? Number(last.slice(0, 4)) : null
    return {
      years: from != null && to != null ? Array.from({ length: to - from + 1 }, (_, index) => from + index) : [],
      children: inputs.map((input) =>
        childTaxYear(input, {
          year,
          rate: treasury ? { ...treasury, treasury: true } : fallback ? { ...fallback, treasury: false } : null,
          priceAt: (ticker, date) => (close?.get(ticker, date) as { close: number; date: string } | undefined) ?? null,
        })
      ),
    }
  } finally {
    conn.close()
  }
}
