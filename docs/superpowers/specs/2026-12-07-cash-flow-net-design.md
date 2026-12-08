# Cash flow: income against expenses, and what was left

## Intent

One page answers, for a chosen period: how much came in, how much went out, and whether the household ended the period with money left over (income above expenses) or short (expenses above income), and by how much.

Today the Overview's "Income and spending" card (#434) shows two of the three numbers for four fixed periods, and deliberately shows no difference. Its "spending" is card and bank purchases only, so taxes paid, rent, insurance premiums and loan repayments, which mostly leave bank accounts by transfer or auto-debit, are missing. Subtracting it from income would overstate what was left. The spending plan (`docs/superpowers/plans/2026-11-21-us-kr-spending.md`, § Ledger and application boundaries) makes defining the payroll, tax and transfer boundaries a condition for any net figure. This design defines them.

## Definitions (decided by the owner)

**Left over = income − expenses.** A positive result means more was earned than spent; a negative one means more was spent than earned.

- **Income** is earned income (salary, bonus, employer expense payouts), financial income (dividends net of withholding, interest as deposited) and other income. It is the counted total `/cash-inflow` already shows for the same window: `getCashInflow(...).totals.rangeTotal`. Moves between the owner's own accounts are not income; `/cash-inflow` already files them as `transfer`.
- **Expenses** are taxes paid, consumption, rent, insurance premiums and loan repayments. Moves between the owner's own accounts (for example checking to a brokerage account) are not expenses.
- **Taxes withheld from pay are on neither side.** Salary arrives as take-home pay, so tax withheld at source never enters income and must not enter expenses. Only taxes paid separately count (income tax balances, property tax, estimated or balance-due payments to a tax authority).
- **A loan repayment counts in full** (principal and interest), because the question is cash in against cash out, not change in net worth.

## Approaches

1. **A bank-outflow table classified by rules, added to the existing consumption figure (chosen).** The bank statement extractor already reads every row of every statement it handles; it keeps only credits today. It also writes debits, the ingest classifies them with `bankOutflowRules`, a mirror of `bankInflowRules`, and expenses become consumption from the spending ledger plus the bank-outflow categories that the ledger does not hold. Chosen because income already works this way (statement rows, owner rules, own transfers excluded), so both sides share one method, and because it covers the Korean and US bank accounts the extractor already reads.
2. **One spending ledger for every outflow.** Add tax, rent, insurance and loan kinds to the spending ledger and build collectors for Korean bank accounts. One source for expenses, but the ledger is verified only for cards and one US checking account; the Korean bank collectors would be the largest and slowest part.
3. **Fixed amounts entered by hand.** Monthly rent, premiums and repayments typed into settings, taxes entered when paid. Quickest, but nothing reconciles them to the accounts, so a changed amount or a missed month goes unseen.

## Goals

- A new page, `/cash-flow`, with income, expenses and left over for the chosen period, a monthly view, and the parts of each side.
- The expense side covers the five categories the owner named, from data the pipeline already collects, plus bank-paid living costs that are not card purchases (see Expense categories).
- Every number says what it is missing: unclassified bank outflows, months a source does not reach, rows without an exchange rate.

## Non-goals

- Budgets, targets or forecasts.
- Changing how `/cash-inflow` or `/spending` count anything, except the new `household` inflow category (see Household pool).
- Tax-basis figures (gross income, withheld tax reconstruction).
- Collecting new sources. The page reads the statements and the spending snapshot already on file.
- Changing the Overview card in the first release (see Phases).

## Anti-goals

- **A left-over figure that looks complete when it is not.** Unclassified outflows and months a source does not reach must be visible next to the figure, never folded silently into zero.
- **Counting the same money twice**, for example a card bill paid from checking counted as both the bill payment and the card purchases, or an own transfer to a brokerage counted as an expense.
- **Real figures or merchant strings in the repository.** Rules with payee strings live in the untracked `data/manual-mappings.json`; fixtures and examples are invented.

## Data

### Bank outflows (new)

`scripts/extract-bank-statements.py` builds `inflows` from `inflow_sources` with `t["amount"] > 0` (around line 1891). It also writes `outflows` to `bank-balances.json` from the same rows with `amount < 0`, with the same fields (`institution`, `account`, `currency`, `date`, `amount` as a positive number, `description`, `counterparty`, `ownTransfer`). `ownTransfer` is `bool(t.get("ownTransfer") or t.get("term"))`, exactly as for `inflows`: the marks the extractor already sets on both legs of a paired transfer (`pair_transfers`, `pair_usd_transfers`) and on term-deposit moves (`term`).

The ingest (`scripts/ingest-stock-data.mjs`) loads them into a new `bank_outflows` table shaped like `bank_inflows` (including `rule`, `rule_note`, `usd_krw_rate`, `usd_krw_rate_dated`) and classifies each row, first match wins:

1. `ownTransfer` is set: `transfer`.
2. The first valid `bankOutflowRules` entry in `manual-mappings.json`. Same shape and validation as `bankInflowRules` (`id`, `match` with the same five text keys and the date and amount bounds, `category`, `note`), with the outflow category list below. Invalid rules are skipped and reported by a new `bank_outflow_rules_valid` check, worded like `bank_inflow_rules_valid`.
3. Otherwise `unclassified`.

No built-in description patterns in the first release: a wrong automatic guess hides inside a total, while an unclassified row is shown and fixed with a rule. (Builder may add a pattern later only with a test showing it cannot catch a card payment or a transfer.)

### Expense categories

| Category | Counts as expense | Meaning |
|---|---|---|
| `tax` | yes | Taxes paid separately, not withheld at source |
| `rent` | yes | Rent |
| `insurance` | yes | Insurance premiums |
| `loan` | yes | Loan repayments, principal and interest |
| `living` | yes | Bank-paid living costs that are not card purchases: utilities, building management fees, phone and internet bills, payments to third parties for goods or services |
| `card_payment` | no | Paying the bill of a card the spending ledger holds; its purchases are already in consumption |
| `card_bill` | yes, as consumption | Paying the bill of a card the spending ledger does not hold, so its purchases would otherwise vanish. The bill stands in for them, by payment month |
| `purchase` | no | A debit-card or bank purchase the spending ledger already holds |
| `transfer` | no | A move between the owner's own accounts, including outflows to brokerage accounts that have no bank statement on file |
| `household` | see Household pool | Money sent to the spouse's account, which the pipeline does not read |
| `unclassified` | no, shown as a gap | No rule matched |

`living` exists because utilities and management fees paid by auto-debit are consumption the owner would expect counted, and the spending ledger never sees them. The page shows it, and `card_bill`, as part of consumption.

The split between `card_payment` and `card_bill` is made by the owner's rules (one rule per card), not inferred. A new check warns when a `card_payment` rule matches a card whose purchases have no ledger activity in the same months (builder's call on how the card is identified; a rule `note` naming the card is enough for the first release).

### Household pool (decided by the owner)

Money sent to the spouse's account sometimes comes back to the owner's accounts and sometimes does not. The spouse's account is not in the data, so what happened to unreturned money (spent on the household or kept) cannot be known. The page separates the two by balance, not by pairing individual transactions:

- **One pool per currency.** Sends to the spouse go in; money received from the spouse comes out, oldest send first (FIFO).
- **Returned money** is on neither side: the send and the return are both moves of the owner's own money.
- **Money not returned within 60 days of the send** is an expense in the month it was sent, shown as its own line, "Sent to family, not returned".
- **Money sent less than 60 days ago and not yet returned** is not counted. The page shows it as "may still come back".
- **A late return** recalculates history: the send stops being an expense in its month. The page says that recent months' expenses can still shrink.
- Money received from the spouse beyond what the pool holds is income, as it is today (the same floor-at-zero rule as `householdTransitSeries`).

Sources:

- **USD**: the same inputs `scripts/household-transit.mjs` already uses for the net-worth pass-through balance: the Hana USD ledger's transfers to and from the holder (matched by `householdTransit.counterpartyMatch` in `data/accounts.local.json`) and the declared sends in `householdTransit.moves`. The pool logic is new code beside `householdTransitSeries`, which keeps its current job unchanged.
- **KRW**: bank outflows and bank inflows whose counterparty or description matches the same `counterpartyMatch` strings are filed as `household` (outflow after `ownTransfer`, before `bankOutflowRules`; inflow likewise, before `bankInflowRules`). This also stops money the spouse returns in KRW from being counted as other income on `/cash-inflow`: `household` is a new `bank_inflows` category that `/cash-inflow` leaves out of its counted total, as it does `transfer`. That is the one change this design makes to `/cash-inflow`, and its docs in `docs/data-sources.md` change with it.

The holder's name stays in the untracked `data/accounts.local.json`; code, tests and fixtures use invented names.

The 60-day window is a designer's default; builder may make it a constant.

### Reimbursements

Inflows that `/cash-inflow` files as `reimbursement` (repayment of purchases made for others) are not income, and they **reduce consumption** in the month received, because the purchase they repay is counted in full. The page shows the offset as its own line under consumption. (Designer's call: without it, left over would be understated by every shared purchase.)

### Consumption (existing)

Consumption is the spending ledger's net purchases (`purchase` minus `refund`, by activity date), exactly as `sumSpendingWindow` in `lib/domain/spending-window.ts` computes it for the Overview, read through `loadSpendingPilot()` (the published snapshot in production). Ledger `other`, `fee`, `card_payment` and `own_transfer` rows are not used.

### Overlap between the two expense sources

The spending ledger holds US bank accounts (SimpleFIN checking and deposit adapters) that the extractor may also read from statements. A bank outflow in a counted category (`tax`, `rent`, `insurance`, `loan`, `living`, `card_bill`) could also be a ledger `purchase` there. Rule: the bank-outflow row is the one counted; a ledger purchase with the same currency and exact amount, within three days, is dropped from consumption for this page, each ledger row matching at most one outflow, and the page states how many were dropped. The published snapshot carries no account kind, so the match does not restrict by kind (designer's call: an exact-amount card purchase within three days of a rent or premium debit is rare, and the dropped count makes any false match visible). Adding an account kind to the publication format is not needed for the first release.

### Currency

Display currency follows the Overview's. Bank outflows convert at their own row's dated USD/KRW rate (as `bank_inflows` do); consumption converts the way `sumSpendingWindow` does. Rows without a dated rate are listed in a count, as on the Overview card.

## The page

Route `/cash-flow`, in the same navigation section as `/cash-inflow` and `/spending` (`lib/page-names.ts`). Copy in English and Korean in a new `lib/ui-copy/pages/cash-flow.ts`. Wording follows `docs/ui-guide.md` and the cross-app UX rules; run `pnpm ui:guardrails` before push.

Sketch (top to bottom):

```
Period:  This month | Last month | Last 3 months | Last 12 months | This year | Last year
──────────────────────────────────────────────────────────────────────────────
Income            Expenses            Left over
₩ 0,000,000       ₩ 0,000,000         + ₩ 000,000   (or − in the danger tone)
                                      complete through <date>
⚠ Unclassified bank outflows ₩ 000,000 (12 rows): left over may be smaller by up to this much.
──────────────────────────────────────────────────────────────────────────────
Monthly bars: income and expenses per month, left over as a line or labelled value;
months a source does not reach are drawn as incomplete.
──────────────────────────────────────────────────────────────────────────────
Income parts           Expense parts
Earned income          Taxes paid
Financial income       Consumption (card and bank purchases, bank-paid living costs,
Other                    less reimbursements)
                       Rent
                       Insurance
                       Loan repayments
                       Sent to family, not returned   (+ "may still come back" note)
Links: Cash inflow, Spending, unclassified outflows list
```

- **Periods**: this month, last month, last 3 months, last 12 months (default), this year, last year. The selection is a query parameter. Months follow the `cashInflowWindow` convention (calendar months, the current one partial). Last month and last 3 months are new window kinds; `/cash-inflow`'s own range list does not have to change, but the income figure for a window must still equal `getCashInflow` over the same months.
- **Left over** in the success tone when positive and the danger tone when negative, with an explicit sign, so it is never read by color alone.
- **Coverage**: each source reaches a different date. Consumption reaches the spending snapshot's date. A bank statement account reaches its declared period end in `bank_statement_coverage` where one exists, otherwise its latest row date (several families declare no period: Chase, Robinhood bank, Fidelity CMA, Amex savings, the Toss parking and FX PDFs). Brokerage dividends and interest come from the daily refresh and do not hold the date back. An account whose reach is more than 60 days behind the newest statement account is treated as quiet or closed: it does not hold the date back, and the page lists it as "not updated since <date>". "Complete through" is the earliest reach among the spending snapshot and the remaining statement accounts. The page computes every month, shows that date in the headline's sub-line, and marks later months as incomplete in the bars. (Designer's call on the 60-day threshold; builder may make it a constant.)
- **Unclassified outflows** get a grouped list (by account and description, like `getCashInflowUnclassified`) so the owner can write rules; the list explains that rules go in `bankOutflowRules`.
- **Spending unavailable** (no snapshot published, or unreadable): consumption and therefore expenses and left over show a dash with the reason, never zero. Income still shows.

## Constraints

- Repository text is English; no real amounts, dates, names or payee strings in code, fixtures, docs, commits or PR text. The repository is public.
- Rules edited on the laptop's `data/manual-mappings.json` reach the ops host through `push-sources`; a change made on the host is overwritten.
- The rebuilt portfolio database is disposable; durable state stays where it is today (statements, mappings, the spending ledger).

## Phases

1. **Data**: extractor `outflows`, `bank_outflows` table, `bankOutflowRules` with validation and its check, the `household` category on both bank tables, an example in `data/manual-mappings.example.json`, docs in `docs/data-sources.md`. Shippable alone: only the `household` inflow category changes what an existing page counts.
2. **Page**: domain functions for the household pool and for combining income, consumption and bank outflows per month with the overlap and reimbursement rules; `/cash-flow` with periods, headline, monthly bars, parts, coverage and the unclassified list.
3. **Overview alignment** (follow-up): decide whether the Overview card switches to the new expense definition and gains the left-over figure, so the two pages never show different "spending" under the same label.

## Left to the builder

- Table indexes, function and file names, chart component choice (reuse what `/cash-inflow` and `/spending` use).
- How the monthly left over is drawn (line or labels), within the colour and sign rule above.
- Whether the unclassified list sits on `/cash-flow` or reuses a `/data-ops` panel, as long as it is one click from the warning.
- Test layout, following existing `node:test` and Python test patterns.
