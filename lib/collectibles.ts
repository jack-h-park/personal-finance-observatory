import { GOLD_ETF_TICKERS } from '@/lib/gold-trend'

const goldFunds = new Set<string>(GOLD_ETF_TICKERS)

/**
 * Whether a holding is a collectible for US tax: its long-term gain is taxed at the ordinary rates it
 * falls in, up to 28%, rather than at the 0%/15%/20% rates of stock.
 *
 * Physical gold (asset class `gold`) is one. So is a fund that holds the metal itself, which the IRS
 * looks through: the project's list of gold funds (GOLD_ETF_TICKERS), when the lot is in dollars. A fund
 * of gold-mining stocks or of futures is not on that list and is taxed as stock. Nothing is guessed
 * from a name: a gold fund missing from the list is taxed as stock until it is added there.
 */
export function isCollectible(row: { ticker: string; currency: string; asset_class?: string | null }): boolean {
  if (row.asset_class === 'gold') return true
  return row.currency === 'USD' && goldFunds.has(row.ticker.trim().toUpperCase())
}
