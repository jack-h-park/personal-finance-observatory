# Cash raise planner

Open **Tax Planning → Cash raise planner** (`/tax-planning/cash-raise`). Enter the
amount needed in won, the date it is needed by (six months from today if left
empty) and, optionally, an amount of cash not to use. The page counts cash held
in Korea first, then recommends which holdings to sell, from which account and in
which tax year, for the lowest estimated tax. Design:
[the spec](../superpowers/specs/2026-12-06-cash-raise-planner-design.md).

Every input is a query parameter, so a plan is a link: `target`, `by`, `keep`,
`isa=1`, `x` (an excluded holding, repeated), `first` (a holding to sell first,
repeated), `xc` (an excluded cash account, repeated), `ic` (a cash account that is
off by default and counted, repeated) and `plan` (`this_year`, `next_year`,
`split` or `losses_first`). Nothing is saved and nothing is sent to a broker. The page states that
it is an estimate, not tax advice.

An amount is a plain number, with commas or spaces between groups of three digits
and an optional leading won sign. Anything else (`1.5e6`, `5만`, a negative
number) is read as no entry, and the page says the amount was not understood and
keeps what was typed in the box. While any holding or cash choice is set, the
form offers **Clear these choices**.

## What the page shows

When the plan shown falls short, a warning at the very top says by how much and
lists, largest first, where the money it does not reach sits: ISA left out (with
**Include ISA**), IRP and pension savings, other wrappers and US brokerages,
holdings you excluded (with a link that sells them again), holdings held back by
a wash-sale block (the unsold part, at its share of the holding's value),
holdings whose tax is not computed (put one first to sell it), holdings the plan
cannot sell (managed accounts, missing lots or prices), cash not counted (with a
link that counts what the page may count) and the cash you chose not to use
(with a link that uses it). A source of unknown value says so and sorts last. It
lists what exists, not what could be sold: a pension account is there so the gap
is explained, not because it is sold here. With no source it says the amount or
the date has to change. The amount short is said here once.

With a plan on the page, the form folds to one line that names the amount and the
date, so the order sheet comes first.

1. **The order sheet.** The orders to place for the plan shown, read from top to
   bottom without opening anything:
   - **The totals, once:** the cash the sales raise (with the amount needed and the
     part that comes from cash), the total loss of the stocks sold at a loss (in won
     and in percent of their cost, with the gains of the other stocks named beside it
     and not netted), the selling costs (not taken off the other amounts), the total
     tax change, and the two parts it is made of: capital gains tax and the
     ordinary-income deduction of a net US loss.
   - **The conditions**, in one box per year with sales: the last trade day, that
     Korea dates a sale of overseas stock by settlement (when the year sells one),
     and that a stock sold at a loss must not be bought within 30 days before or
     after its sale in any account, with the last day that covers.
   - **The orders**, one table per span of days and account. The heading gives the
     first and last day the orders can be placed, the account and its wrapper, how
     many stocks and their subtotal. A span that starts later says why under its
     heading (see **When a sale is placed** below). A row gives the stock, the
     shares to sell, the shares held before the sale and left after it (a badge
     marks a full sale), the estimated amount, the gain or loss of the shares sold (in
     won and in percent of their cost) and how far the price is below its 52-week
     high, largest amount first. Shares sold in an earlier year of the plan are
     already off the shares held. On a phone the held and left counts sit under the
     shares to sell and the gain under the amount, and below a wide screen the
     52-week high sits under the name, so no table scrolls sideways.
   - **The 52-week high** is the highest daily close of the past year, with its date,
     in the currency the stock trades in. It comes from the daily closes the refresh
     already stores (`historical_prices`: adjusted for splits, not for dividends, and
     with no intraday high), or is the current price when that is higher. It compares
     prices, not cost, so it is worded and colored apart from the loss and no tax
     figure uses it. A stock whose closes do not reach back a year says from which
     date they start; one with no close in its currency in the last 14 days says it
     has no price history.

   A plan that sells in two years repeats the box and the tables under a heading
   for each year. The line that this is an estimate, not tax advice, sits under it.
2. **Cash covers it.** When the cash counted covers the amount, this takes the place
   of the order sheet, and no plans or sales are shown.
3. **The plans** (folded under **Other plans and how they compare**), one card each: everything this tax year, everything next tax
   year, a split across both (see **When a sale is placed** below) and, when this
   year has a loss to sell, **Losses this year, gains next year**: every lot at a
   US loss that the account's lot method reaches without selling a gain is sold
   this year (as far as the need goes), and the rest next year, so this year
   realizes no gain. A card shows the plan's tax, the tax with the loss deduction
   when any plan's sales change it, how much more or less tax it costs than the
   marked plan (when both are measured: a stored rate and no holding put first),
   what it sells in each year, and the amount short only when the plans differ in
   it (the warning at the top already says it otherwise), and choosing it shows
   its order sheet and details. Every plan is computed and rendered in the one page
   load, so choosing a card switches in place: no new request, the scroll
   position stays, and the address bar (`plan=`) follows so a reload, a shared
   link or Back lands on the same plan. Without JavaScript the card is a plain
   link to that address. The best
   plan is the one that leaves the least unraised and then costs the least tax;
   it is marked **Lowest tax** when no plan has less tax and **Raises the most**
   otherwise. The split counts as better only when it raises more or costs less
   tax than the better single year, and on a tie the single year is marked; the
   losses-first plan likewise only when it beats the plan marked before it. A
   plan whose figures leave a tax out is labeled incomplete. When a sale next
   year could not settle by the needed-by date only the first plan is offered.
4. **Plan comparison** (inside the same fold): tax, realized gain or loss in won, the US capital
   loss carried forward and the amount not raised, side by side. The carried loss
   is measured at the same year-end for every plan: the end of next year, with
   nothing sold next year in the this-year plan, so next year's ordinary-income
   deduction is taken in all of them alike. With only the first plan offered it is
   the one at the end of this year. A row for the loss deduction appears when a
   plan's sales change it: what deducting a net US loss from ordinary income
   (federal and state, from the wage projection in the tax settings) saves with
   the sales over what it saves with none, through the same year-end. It is
   negative when gains use up a loss that would have been deducted. The order
   sheet shows the same for the plan shown. It is not part of the tax change, does
   not rank the plans, and is zero when no wages are set. A row beside the tax
   change shows the tax change with that saving taken off, so a plan that leaves a
   net loss can be weighed against one that does not.
   A row for selling costs appears when a plan has any: the securities
   transaction tax and commission on its Korea-listed sales (0.20% and 0.015% by
   default, from 2026) and the commission on its US-listed sales (none by
   default), at the rates in the tax settings, with what the tax change would fall
   by if the costs came off the gain (the costs are taken from the gain of the
   sale, in dollars for a dollar lot, and the plan is priced again). The order
   sheet names the costs for the plan shown. The costs are not taken from the
   proceeds or the gains, are not in the tax change or the amount not raised, and
   do not rank the plans or choose what is sold; a currency conversion spread and
   the costs of a holding put first (its sale is not computed) are not counted.
5. **Why each stock, and changes** (folded; open while a holding is put first). A
   box at the top says which accounts the plan sells from (taxable, plus ISA when
   included) and what it leaves out: ISA (with an **Include ISA** link), IRP and
   pension savings, other wrappers, US brokerages and managed accounts, each with
   its account count and holdings value. Then, by year, the holdings grouped by the
   reason they are sold in that year, so a reason that several share is said once,
   with **Exclude** and **Sell first** links on each row. The reason is derived from
   the computation: put first by you; a loss, or the least tax per won, when the
   plan has one year; otherwise what moving only that holding's sales of the year to
   the plan's other year would do. It says the loss offsets this year's gains,
   the gain keeps US tax high enough for Korea's credit (when most of the extra
   tax of the move is the credit shrinking), the sale costs less here, or costs
   less in the other year (the plan as a whole still wins), and each row then gives
   the tax if sold in the other year and the deduction-inclusive amount when it
   differs; that the year makes no difference; or that a wash-sale block rules the
   other year out.
   **Lots sold** (folded) has a disclosure per holding that lists the
   lots sold (acquired date, quantity, US term, proceeds, won and dollar gain),
   says how the account's lot method reaches them, and links to the lots page
   filtered to that holding and account.
   **How this plan was chosen** (folded, under the plan comparison) states the
   selection and ranking rules in plain language.
6. **Why the tax changes** (folded, one table per year with sales): each part of the
   estimate without the plan's sales and with them, and the change: US federal,
   NIIT, state, Korea's tax on overseas stocks, Korea's credit for US tax and the
   US credit for Korean tax (credits shown negative, a part shown only when it is
   not zero), and the total. Korea's credit is capped by the US tax on US-market
   gains and by the US tax as a whole, so a Korea-listed loss that lowers US tax
   can lower the credit and bring Korean tax back; when the credit falls the
   table says so. Holdings put first are not in it.
7. **Cash counted** (folded): each account with its kind, a **Derived** badge when
   the balance is computed from other records rather than read from a statement,
   its data date and an **Exclude** link. Housing-subscription savings and the
   household transit pool (the maintainer's own dollars held in a household
   member's account) are listed but not counted until **Count it** is chosen.
8. **Not sold, and caveats** (folded, with counts on the heading): what is left
   out and why, the holdings that are not computed, each with a **Sell first**
   link, and the caveats below. A holding that a wash-sale block keeps wholly or
   partly unsold has one row with the quantity held back and every reason. The quantity includes what the account's lot method cannot reach
   behind a blocked lot. An excluded holding, and a holding put first that the
   selected plan does not sell, are listed here with their undo link.
9. **Before you act** (folded): selling costs are estimated on their own and not
   taken from the proceeds or the gains, the
   ordinary-income deduction of a net US loss is estimated on its own and not
   added to the tax change, this year's trades
   must be placed before year end (Korea dates an overseas-stock sale by
   settlement), do not buy back a stock sold at a loss for 30 days, and, with ISA
   included, ISA withdrawal limits are not checked.

## When a sale is placed

Each year has a selling period, and its sales are valued for the last day of it:

- This year: from today to the last weekday up to December 30, or earlier for the
  needed-by date.
- Next year: from the first weekday after January 1 to the last weekday up to
  December 30, or earlier for the needed-by date.
- A sale is placed at least three weekdays before the needed-by date, two to
  settle and one spare. Market holidays are not counted.

A lot that turns long-term inside the period is therefore sold as long-term, and
a loss is allowed once the 30 days after the latest buy have passed. The order
sheet groups the orders by the first day they can be sold with the tax shown; a day
that falls on a weekend moves to the Monday. Prices and the exchange rate are
today's: what they do while a sale waits is not modeled.

A lot at a loss keeps its long-term date only when waiting lowers the year's
estimated tax. The term of a loss changes the tax only in a year with both net
short-term and net long-term gains left: a short-term loss then comes off the
short-term gains, which are taxed at the higher rates. Selling earlier, as
short-term, usually costs less in that case, but when Korea credits US tax on
US-stock gains the credit can fall by more than the US tax does, and waiting costs
less. With no net short-term gain left the tax is the same either way. Wherever
waiting does not lower the tax, the lot is valued short-term and can be sold from
the first day open to it. A recent-buy (wash-sale) date still holds: selling before
it loses the loss. With no stored exchange rate no tax can be compared, so the
long-term date stays.

## Scope

- **Where:** accounts at non-US institutions. A Korean broker's US-listed holdings
  count; a US brokerage's holdings and US bank cash do not.
- **Whose:** the maintainer's own accounts only.
- **Wrappers:** taxable accounts, plus ISA when **Include ISA** is ticked and the
  tax settings treat ISA as taxable in the US. IRP and pension savings never.
- **Cash:** the balances net worth counts, KRW and USD (USD at the latest stored
  rate). Cash the allocation policy marks `excludedCash` is not counted, and
  housing-subscription savings and the household transit pool are off by default
  (above). A balance net worth leaves out because it is negative, or because two
  sources give different balances for the same day, is not counted and is named
  under caveats when the account is in scope.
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
whose value is unknown counts as nothing. Because its gain is not computed, it is
held back in a year where the same ticker was bought in the 30 days before the
sale date, and listed with the other wash-sale blocks, unless every open lot is
priced, the lots cover the holding and each is at a gain. The split plan sells it
in whichever year it may be sold, this year first.

Gold already sold this year is not left out of the estimate: the year-to-date realized figures include it, and its long-term gain is taxed at the collectible rate (the ordinary rates it falls in, up to 28%) rather than at the stock rates, and a plan's own long-term gains are stacked above it.

Also left out, with the reason shown: a holding whose open lots do not add up to
the quantity held (including open lots with no holding row at all), a holding
with no price (or a dollar holding with no stored exchange rate), and a loss sale
blocked by a buy in the 30 days before it.

Only the first year of a split waits for long-term status. It leaves a lot at a
gain on the US measure that turns long-term within 30 days after this year's last
sale date, and in time for next year's sales, to the second year. Every other
plan prices such a lot short-term, sells it when that costs less than the
alternative, and the row says from which date it would have been long-term.
Waiting is then a choice between the plans. A lot at a loss is never held
over to the second year. **Sell first** lifts the hold.

In an account without fractional shares every sale is a whole number of shares,
even when the lots hold fractions; a remainder below one share is not sold.

When a sold dollar lot has no won cost at its purchase date's exchange rate, the
caveats name the holding: Korea's gain on it is measured with the cost at today's
rate.

## Size

The search scores a bounded number of options per step, whatever the number of
holdings and lots, so a portfolio of tens of holdings with tens of lots each is
planned in a few seconds. On very large portfolios a step may take several lots of
one holding where a lot-by-lot search would have turned to another holding
partway; every sale is still one the account's lot method allows.

With no stored USD/KRW rate, USD cash and the US share of gains in won are
missing, dollar holdings are left out, and no plan's tax is computed.

## The listed fund list

Yahoo may report a Korea-listed REIT or infrastructure fund as `EQUITY`. Tickers
listed in `data/cash-raise-exclusions.json` (gitignored; the path can be set with
`STOCK_CASH_RAISE_EXCLUSIONS_PATH`, and a host with a finance state directory keeps
it there) are treated as not computed. The format is
[`data/cash-raise-exclusions.example.json`](../../data/cash-raise-exclusions.example.json):
six-character Korea codes under `krTickers` (digits, or the newer alphanumeric
codes). An entry in any other form, such as `088980.KS` or `A088980`, would never
match a holding, so the file is refused: the page shows the error and the file
path instead of a plan, as it does for an allocation policy it cannot read. While
the file is missing the page says that such a fund may be computed as a stock.
