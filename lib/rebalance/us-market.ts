/**
 * A Korean broker's sheet files its US securities under market KR; the currency says what they are. A
 * USD row stored with market KR is a US-market security, whatever the sheet says, so the Korean and US
 * tax rules, the wash-sale match and the instrument-class key all see it as one.
 */
export const usMarket = <T extends { market: string; currency?: string | null }>(row: T): T =>
  row.market === 'KR' && row.currency === 'USD' ? { ...row, market: 'US' } : row

/** The same rule as usMarket, as an SQL expression over a table's market and currency columns. */
export const US_MARKET_SQL = "case when market = 'KR' and currency = 'USD' then 'US' else market end"
