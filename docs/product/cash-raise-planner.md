# Cash raise planner

Open **Tax Planning → Cash raise planner** (`/tax-planning/cash-raise`). Enter the
amount needed in won, the date it is needed by (six months from today if left
empty) and, optionally, an amount of cash to keep back. The page counts cash held
in Korea first, then recommends which holdings to sell, from which account and in
which tax year, for the lowest estimated tax. Design:
[the spec](../superpowers/specs/2026-12-06-cash-raise-planner-design.md).

Every input is a query parameter, so a plan is a link: `target`, `by`, `keep`,
`isa=1`, `x` (an excluded holding, repeated), `first` (a holding to sell first,
repeated), `xc` (an excluded cash account, repeated) and `plan`
(`this_year`, `next_year` or `split`). Nothing is saved and nothing is sent to a
broker. The page states that it is an estimate, not tax advice.

## What the page shows

1. The amount to raise by selling: the target less the cash counted after the
   amount kept back, never below zero.
2. Three plans side by side: everything this tax year, everything next tax year
   (valued for a sale in January), and a split across both. Each shows the
   estimated tax, the realized gain or loss in won, the US capital loss carried
   forward and any amount the sellable holdings cannot raise. The lowest-tax plan
   is marked; a plan whose figures leave a tax out is labeled incomplete. When the
   needed-by date is in the current year only the first plan is offered.
3. The recommended sales of the selected plan, by year: holding, account,
   quantity (summed per account and holding), estimated proceeds and gain or
   loss, each with **Exclude** and **Sell first** links.
4. The cash counted, per account with its data date, each with an **Exclude** link.
5. Holdings that are not computed, each with a **Sell first** link.
6. What is left out and why, and the caveats below.
7. The notes that always apply: transaction taxes and fees are not modeled, the
   ordinary-income deduction of a net US loss is not counted, this year's trades
   must be placed before year end (Korea dates an overseas-stock sale by
   settlement), do not buy back a stock sold at a loss for 30 days, and, with ISA
   included, ISA withdrawal limits are not checked.

## Scope

- **Where:** accounts at non-US institutions. A Korean broker's US-listed holdings
  count; a US brokerage's holdings and US bank cash do not.
- **Whose:** the maintainer's own accounts only.
- **Wrappers:** taxable accounts, plus ISA when **Include ISA** is ticked and the
  tax settings treat ISA as taxable in the US. IRP and pension savings never.
- **Cash:** the balances net worth counts, KRW and USD (USD at the latest stored
  rate). Cash the allocation policy marks `excludedCash` is not counted.
- **Account rules:** the allocation policy's lot method (`fifo`, `average`,
  `specific`) and fractional-share rule apply; a `managedBy` account is never sold
  from. A policy file that cannot be read stops the page with an error instead of
  a plan, because it may name accounts that must not be sold from.

## What is not computed

The planner computes tax for Korea-listed individual stocks and for US-listed
securities. It shows no tax figure for, and never picks by itself:

- Korea-listed funds, ETFs and ETNs, and any Korea-listed instrument whose type is
  unknown (only a price snapshot `instrumentType` of `EQUITY` counts as a stock);
- tickers on the listed fund list (below);
- gold and gold funds;
- crypto.

Marking one **Sell first** counts its value toward the target and sells it whole.
Its tax stays not computed, and every total that includes it says so. A holding
whose value is unknown counts as nothing.

Also left out, with the reason shown: a holding whose open lots do not add up to
the quantity held, a holding with no price (or a dollar holding with no stored
exchange rate), and a loss sale blocked by a buy in the 30 days before it. A lot
that turns long-term within 30 days is held, unless the holding is marked
**Sell first**.

With no stored USD/KRW rate, USD cash and the US share of gains in won are
missing, dollar holdings are left out, and no plan's tax is computed.

## The listed fund list

Yahoo may report a Korea-listed REIT or infrastructure fund as `EQUITY`. Tickers
listed in `data/cash-raise-exclusions.json` (gitignored; the path can be set with
`STOCK_CASH_RAISE_EXCLUSIONS_PATH`, and a host with a finance state directory keeps
it there) are treated as not computed. The format is
[`data/cash-raise-exclusions.example.json`](../../data/cash-raise-exclusions.example.json):
six-digit Korea tickers under `krTickers`. While the file is missing the page says
that such a fund may be computed as a stock.
