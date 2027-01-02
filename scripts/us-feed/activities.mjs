// Raw SnapTrade activity to the ledger rows the US file parsers write. Pure: no
// files, no environment. See "US activity feed" in docs/operations/finance-connectors.md.

export const CORE_SWEEP_TICKERS = new Set(['QACDS', 'SPAXX', 'FDRXX', 'SPRXX'])

const SWEEP_TRADE_TYPES = new Set(['BUY', 'SELL', 'REI', 'SWEEP_IN', 'SWEEP_OUT'])
const SIMPLE_TYPES = {
  BUY: 'BUY',
  SELL: 'SELL',
  REI: 'REINVEST',
  DIVIDEND: 'DIVIDEND',
  INTEREST: 'INTEREST',
  INCOME: 'OTHER_INCOME',
  FEE: 'FEE',
}
const CASH_MOVES = new Set(['CONTRIBUTION', 'WITHDRAWAL', 'DEPOSIT'])
const TRADES = new Set(['BUY', 'SELL', 'REINVEST'])

// The same rule for a ledger row: money moving between cash and its own sweep
// is not a trade. Income on the sweep stays.
const SWEEP_INCOME_TYPES = new Set(['DIVIDEND', 'INTEREST'])
export const isCoreSweepTrade = (row) => CORE_SWEEP_TICKERS.has(row.ticker) && !SWEEP_INCOME_TYPES.has(row.type)

const amountOf = (activity) => Number(activity.amount) || 0
const unitsOf = (activity) => Number(activity.units) || 0

function ledgerType(activity, brokerage) {
  const { type } = activity
  const units = unitsOf(activity)
  const description = String(activity.description ?? '')
  if ((type === 'TRANSFER' || type === 'CONTRIBUTION') && units !== 0) {
    if (brokerage === 'Chase' && /stk split/i.test(description)) return 'STOCK_SPLIT'
    return units > 0 ? 'TRANSFER_IN' : 'TRANSFER_OUT'
  }
  // A move with no shares behind it: a broker bonus.
  if (type === 'TRANSFER') return activity.symbol ? null : 'JOURNAL'
  if (CASH_MOVES.has(type)) {
    // Shares behind a cash move: the direction would be a guess.
    if (units !== 0) return null
    if (brokerage === 'Chase') return 'CASH_SWEEP'
    return amountOf(activity) < 0 ? 'TRANSFER_OUT' : 'TRANSFER_IN'
  }
  return SIMPLE_TYPES[type] ?? null
}

// Merrill reports one reinvestment as two REI rows, one with the shares and one
// without, both carrying the cost. Keep the share row; a row with no partner is
// reported instead, because it would open a lot with no cost or no shares.
function pairMerrillReinvestments(activities) {
  const key = (a) => [String(a.trade_date).slice(0, 10), a.symbol?.symbol, amountOf(a).toFixed(2)].join('|')
  const costRows = new Map()
  for (const a of activities) {
    if (a.type !== 'REI' || unitsOf(a) !== 0) continue
    if (!costRows.has(key(a))) costRows.set(key(a), [])
    costRows.get(key(a)).push(a)
  }
  const paired = []
  const unpaired = []
  for (const a of activities) {
    if (a.type !== 'REI') paired.push(a)
    else if (unitsOf(a) !== 0) (costRows.get(key(a))?.shift() ? paired : unpaired).push(a)
  }
  for (const rest of costRows.values()) unpaired.push(...rest)
  return { paired, unpaired }
}

export function feedRows(activities, { brokerage, account, rename = (ticker) => ticker }) {
  const rows = []
  const findings = []
  const finding = (code, a) =>
    findings.push({ code, date: String(a.trade_date ?? '').slice(0, 10), ticker: a.symbol?.symbol ?? '', source_id: a.id })

  const { paired, unpaired } =
    brokerage === 'Merrill' ? pairMerrillReinvestments(activities) : { paired: activities, unpaired: [] }
  for (const a of unpaired) finding('unpaired_reinvestment', a)

  for (const a of paired) {
    const symbol = String(a.symbol?.symbol ?? '')
    if (CORE_SWEEP_TICKERS.has(symbol) && SWEEP_TRADE_TYPES.has(a.type)) continue
    if (!/^\d{4}-\d{2}-\d{2}/.test(String(a.trade_date ?? ''))) {
      finding('missing_trade_date', a)
      continue
    }
    const type = ledgerType(a, brokerage)
    if (!type) {
      finding('unmapped_type', a)
      continue
    }
    if (TRADES.has(type) && !(symbol && unitsOf(a) && amountOf(a))) {
      finding('incomplete_trade', a)
      continue
    }
    // Chase files its sweep interest under a numeric identifier, not a ticker.
    const sweepInterest = type === 'INTEREST' && /deposit sweep/i.test(a.description ?? '')
    rows.push({
      market: 'US',
      brokerage,
      account,
      date: a.trade_date.slice(0, 10),
      type,
      raw_type: a.type,
      ticker: sweepInterest || !symbol ? '' : rename(symbol),
      name: a.description ?? '',
      quantity: unitsOf(a) || null,
      native_amount: amountOf(a),
      native_unit_price: Number(a.price) || null,
      source_id: a.id,
    })
  }
  return { rows, findings }
}
