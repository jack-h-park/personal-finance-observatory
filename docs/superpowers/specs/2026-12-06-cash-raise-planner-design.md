# Cash raise planner: design

Date: 2026-12-06. Status: draft for review. Size: project.

## Intent

Someone who needs a set amount in Korea by a given date wants to raise it from money already held there, cash first and then security sales, with as little tax as possible. One screen should answer three questions: how much has to be sold, what to sell in which account, and which tax year to sell it in.

The existing pages do not answer this. `/tax-planning` ranks lots by their own estimated tax across every market, plans over several years and ignores cash. `/rebalance` sells only to bring allocation sleeves back into their bands.

## Goals

- Enter a target amount (KRW) and a needed-by date. See the cash already available and the shortfall to be raised by selling.
- Compare three plans: sell everything this tax year, sell everything next tax year, split across both.
- Recommend what to sell: account, instrument, quantity, estimated proceeds, estimated gain or loss, year.
- Let the maintainer exclude a holding or put it first, and recompute.
- Say plainly what the estimate leaves out.

## Non-goals

- Placing orders, or recording execution. No saved plans in the first version.
- Raising money from US institutions, or moving money between countries.
- Choosing what to buy back, or portfolio allocation.
- Computing tax for instruments the repository has no rules for (see "Not computed").
- Price or exchange-rate forecasting.

## Anti-goals

The feature has failed, even if it runs, when:

- it shows a tax figure for something it cannot compute, or silently counts that tax as zero;
- it recommends a lot the account's sale order does not allow the broker to sell;
- it recommends realizing a loss the wash-sale rule would disallow;
- the plan comparison hides that unused losses carry into the next year;
- the reader cannot tell a recommendation from tax advice.

## Approaches

| Approach | Trade-off |
|---|---|
| A. New page under Tax Planning that reuses the tax measurement and sale rules | Most new work; one clear answer; existing pages untouched. **Chosen.** |
| B. Filters on `/tax-planning` | Least work; its ranking does not net gains against losses, and the page is built for multi-year schedules. |
| C. A "raise cash" proposal type in `/rebalance` | Reuses approval and execution records; ties a simple question to sleeves, bands and a proposal workflow. |

The maintainer chose A, and chose "recommendation plus exclude and sell-first controls" over a pure automatic answer or a manual picker.

## The page

Route `/tax-planning/cash-raise`, linked from the Tax Planning header like the other tax tools. Korean and English copy through `lib/ui-copy`. Server-rendered; inputs and choices are query parameters.

```
Target [amount]   Needed by [date]   Keep back [amount]   [ ] Include ISA

Cash in Korea  X   ->   Raise by selling  Y

              All this year   All next year   Split (lowest tax *)
Est. tax            .               .               .
Realized net        .               .               .
Loss carried        .               .               .

Recommended sales (selected plan)
 Year  Account  Instrument  Qty  Proceeds  Gain/loss  [Exclude] [Sell first]

Cash counted        per account, each with [Exclude]
Not computed        instrument, value, reason, [Sell first]
Left out / caveats  wash-sale blocks, stale accounts, missing prices
```

## Scope of money

**Where.** Accounts at non-US institutions: securities where `isUsBrokerage` is false and cash where `isUsCashInstitution` is false (`lib/fbar.ts`). A Korean broker's US-listed holdings count.

**Whose.** The maintainer's own rows only. A child's accounts are never in it.

**Wrappers.** Taxable accounts by default. ISA only when "Include ISA" is ticked, with a note that withdrawing from an ISA has its own limits, which this page does not check. IRP and pension savings never.

**Cash.** The balances net worth counts (`getFinanceOverview`), KRW and USD (USD at the latest stored rate), shown per account with its data date and an exclude control. The builder must confirm whether brokerage uninvested cash is among them and count it exactly once. "Keep back" is subtracted from the cash. A securities sale is assumed to leave its proceeds available by the needed-by date.

**Account flags.** The allocation policy's account rules apply as in the rebalancer: a `managedBy` account is never sold from, and `excludedCash` cash is not counted. `getFinanceOverview` does not apply the latter, so the planner must. Both are listed under caveats.

**Lots must match holdings.** A position (account and instrument) whose open lots do not add up to the held quantity, within `POSITION_QUANTITY_TOLERANCE`, is left out whole and listed with the reason, as the saved holding-sale estimate already does. Under `fifo`, partial lots would give the wrong order and the wrong gain.

**Shortfall.** `target - (counted cash - keep back)`, floored at zero. Tax is shown beside the plan and is not added to the target: it is assumed to be paid later from other money. Transaction taxes and fees are not modeled, and the page says so.

## What can be sold

**Computed.** Individual stocks listed in Korea, and US-listed securities. Yahoo may report a Korea-listed REIT or listed infrastructure fund as `EQUITY` (unverified); these belong under "Not computed". The builder keeps a private, git-ignored list of Korea tickers to treat as not computed, with a committed synthetic example.

**Not computed**, listed separately and never picked automatically:

- Korea-listed funds, ETFs and ETNs (Korea may tax them as dividend income with no loss netting, and a US filer is likely to face PFIC rules);
- any Korea-listed instrument whose type is unknown;
- physical gold and gold funds;
- crypto.

If the maintainer marks one "sell first", its value counts toward the target, its tax shows as "not computed", and every total that includes it is labeled incomplete.

**Instrument type.** The Korea price snapshot carries Yahoo's `instrumentType`. Only `EQUITY` counts as an individual stock; everything else, including a missing value, is unknown. The builder must check that the field survives the Toss/Yahoo merge and that Korean ETFs are not reported as `EQUITY`; if it is not reliable, stop and raise it rather than guessing from names.

**Market of a lot.** Toss lots read from the sheet carry `market: 'KR'` even for US securities, and `krTaxable` reads `market`. The planner must treat a USD-denominated security lot as US-market before any tax measurement or join, without changing stored data.

## Selection rules

- Sale order follows each account's `lotMethod` from the allocation policy (`fifo` by default, `average`, `specific`). Under `fifo` a lot is reachable only through the lots ahead of it, so a gain lot in front of a loss lot is judged together with it.
- A loss is not realized when the instrument was bought, in any account in scope or not, within 30 days before the sale date. The page also warns not to rebuy for 30 days after.
- Only the first year of a split holds a short-term lot at a US gain that turns long-term within 30 days of its sale date and in time for the second year. Elsewhere the lot is priced short-term and the tax comparison decides. A lot at a loss is never held.
- Whole shares unless the account rule allows fractions.
- Objective: cover the shortfall with the lowest estimated tax, as measured for the whole sale set; among equal-tax sets, the lowest net realized gain. Taking losses and the lowest gain-per-won sales first is a starting heuristic, not the criterion: holding period, the Korean deduction, untaxed Korean stock gains and gains that differ between KRW and USD can all change the order. A sale beyond the shortfall is never added just to harvest a loss.
- "Sell first" holdings are taken before the ranking, whatever their tax, including lots about to turn long-term. The wash-sale block still applies. The split plan may place them in either year. "Excluded" holdings are never touched. Both apply per account and instrument.
- Classification into allocation sleeves is not required. `selectSells` walks sleeves and skips unclassified lots, so the builder should share its rules (lot method, wash sale, rounding) instead of calling it with invented sleeves.
- If the sellable value falls short, show the gap. Do not pull in excluded or not-computed holdings.

## Two tax years

- "This year" values lots for a sale today; "next year" values them for a sale in January of the next year, at today's prices and exchange rate. `repriceForSaleDate` recomputes holding periods; the builder must confirm it handles KRW lots.
- Tax of a plan is, per year, tax with the sales minus tax without them, summed. `estimateSaleSet` / `summarizeTaxCandidates` do the measurement, with each year's filing profile and, for the current year, realized gains to date (`deriveYtdRealized`).
- A US capital loss left over this year carries into next year, by character. `summarizeTaxCandidates` reads carryovers only for the policy's input year, so the planner must pass them forward itself. The Korean side has no carryover.
- Estimated tax covers capital gains only, as the existing engine does. The ordinary-income deduction for a net US loss is not valued; the page shows the loss carried and says the deduction is not counted. The engine returns one combined carryover figure and `summarizeTaxCandidates` returns none, so the amount by character is new code.
- The split plan chooses how much of the shortfall to raise in each year. It must never come out worse than the better of the two single-year plans; when it ties, prefer the single year.
- If the needed-by date falls in the current year, only the first plan is offered.
- The page states that this year's trades must be placed before year end, and that Korea dates a sale of overseas stock by settlement, so the last usable trade date is earlier than the last trading day. It names no specific date.

## Explaining the plan (added 2026-12-18)

A plan that sells a few loss lots and a fifo prefix of a large long-term gain this year, and the rest next year, could not be read: the page did not say from which account, why those lots, or what the other way would cost. Every plan sold the same holdings (there was a shortfall), so the only real choice was the year. Added:

- **Accounts in scope.** Each account group in the sales names its wrapper (taxable or ISA). The sales card states which wrappers it sells from and what it leaves out, by why: ISA (with a link that turns it on), IRP and pension savings, other wrappers, US brokerages, and managed accounts, each with account count and value. Only the maintainer's own holdings are counted.
- **Lots per row.** A disclosure under each account lists the lots a row sells: acquired date, quantity, US term on the sale date, proceeds, won gain and dollar gain, with a sentence on how the account's lot method reaches them (oldest first, an average-cost share, or picked one by one) and a link to `/lots` filtered to the ticker, broker and account.
- **How the plan was chosen** (folded): cash first; the per-year greedy (lowest added tax per won, then lowest gain per won) over what the lot method can sell; the split search in 5% steps of the need; the losses-first plan; the ranking (amount not raised, tax, net gain); and that the ordinary-income deduction of a net US loss is not in the ranking.
- **Losses this year, gains next year** (`losses_first`). Year one sells only lots at a US loss that the lot method reaches without selling a gain (a fifo queue up to its first gain, any loss lot of a specific-lot account, an average-cost position only when it is at a loss in all), as far as the need goes; year two raises the rest with year one's unused loss carried in. It is offered when year one sells anything, and is marked best only when it is strictly better than the plan marked before it, as the split is.
- **Tax with the loss deduction.** The comparison shows, beside the tax change, the tax change less the deduction saving, and each plan card says it too, whenever any plan's sales change the deduction. The ranking still uses the tax change alone.
- **If sold in the other year.** Each computed row shows what the plan's tax would do if only that holding's sales of that year moved to the plan's other year (repriced for that year's sale date, the carryover recomputed), with the deduction-inclusive change beside it. A move into a year where a recent buy would wash a loss is shown as not possible. Holdings put first are not moved.

## Reading the plan (added 2026-12-18, second pass)

With the first pass in place the page still did not lead with the answer: the plan cards, the comparison and the per-row deltas came before any list of what to sell, the single net tax figure could rise when a gain moved out of a year with no visible reason, and an "other year" column that read "no change" on most rows looked broken. Added:

- **The decision first.** The page opens with the plan shown as an order list: per year with sales, per account, then per first day of sale (any day, or on or after a date), each line a holding with quantity (or all of it) and estimated proceeds, and a year total. The plan cards, the comparison and how the plan was chosen move into one fold under it.
- **Why the tax changes.** Per year with sales, the estimate is split into parts, without the plan's sales and with them: US federal, NIIT, state, Korea's tax on overseas stocks, Korea's credit for US tax, the US credit for Korean tax, and the total. Korea's credit is the smallest of Korea's tax, the US tax on US-market gains and the base US tax, so a Korea-listed loss that lowers US tax can shrink the credit and bring Korean tax back; the table names it when the credit falls. `estimateSaleSet` now returns both credits so the parts add up.
- **Why this year.** The other-year column becomes one short reason per row, derived from the move delta and its parts: put first; a loss or the least tax per won (single-year plans); the loss offsets this year's gains; the gain keeps US tax high enough for Korea's credit (when at least half of the move's extra tax is the credit shrinking); cheaper here; cheaper in the other year (the plan as a whole still wins); no difference between years; or a wash sale rules the other year out. A row that waits shows whether it waits for long-term status or for a wash-sale window.
- **Plain Korean copy.** "Lot" became the plain word for one purchase of a holding, defined once where the lots are listed; first-in-first-out, the wrapper names and the wash-sale rule are each explained once in plain words.

## Constraints

- Read-only over the portfolio database; no schema change expected.
- Public repository: examples, tests and screenshots use synthetic data only.
- Follow the Studio UI guidelines and `pnpm ui:guardrails`.
- Every figure is an estimate, with the policy file, price date and rate date shown, and the usual "not tax advice" line.

## Testing

Synthetic-data tests for at least: cash alone covers the target; gains netted against losses; a `fifo` holding where the front lot changes the choice; wash-sale block; a USD lot stored as market `KR`; ISA, pension, child and US accounts left out; a Korea ETF never auto-picked and marked incomplete when forced; loss carryover into the next year; split never worse than either single year; shortfall that cannot be met.

## Left to the builder

Module layout, the search method for the split, component structure, query parameter names, and copy wording.

## Calls made in drafting, open to correction

- Tax is not added on top of the target.
- ISA is off by default.
- Gold and crypto are "not computed".
- Next year's sales are assumed in January.
- No saved plans in the first version.
- A position whose lots and held quantity disagree is left out whole.
- "Sell first" overrides the split's long-term hold but not the wash-sale block.
- The ordinary-income deduction from a net loss is shown as not counted.
- Korea REITs and infrastructure funds are excluded through a maintained list.
