# Affordable rent, aligned with Cash Flow

Short design for a change to the Affordable rent tab (`/housing`) added in #613.

## Why

The tab's lead figure was a share of income (25% by default), a convention rather than an answer to the question the page exists for: how much monthly rent the cash coming in can cover. Its only spending reference was the spending ledger without housing, which counts far less than Cash Flow's expenses (Cash Flow also counts bank-paid living costs, taxes paid, insurance, loan repayments and money sent to family), so the two pages gave different answers about the same household. And it averaged income over the year, while a household whose pay arrives in a few large bonuses can afford a rent on average that its ordinary months do not cover.

## Goals

- The lead figure is the rent the cash flow can cover: monthly income less monthly expenses without rent. It is Cash Flow's "left over" before rent. No savings goal is taken off.
- Income and expenses use Cash Flow's definitions, names and figures, so a reader can find the same numbers on `/cash-flow`.
- A second figure says what ordinary months cover: the median salary month, plus expense payouts and financial income at their monthly averages, less expenses. Expense payouts are regular reimbursements, so they count toward ordinary months rather than the bonus share. The difference is the part of the lead figure that depends on bonuses.
- The share-of-income ceiling stays, as a reference line.

## Non-goals

- No savings goal, maintenance fee, rent increase over the contract, or deposit and rent combinations (later work).
- The Jeonse vs monthly rent tab keeps its calculation; only the rent figure it quotes from this tab changes.

## Decisions

- **Income** is Cash Flow's earned income (salary, bonus and expense payouts) plus financial income (interest and dividends). Other income is left out of capacity, because it is irregular, and is shown as its own line.
- **Recent basis**: Cash Flow's last 12 months, averaged over the months Cash Flow marks complete. Each month's expenses are Cash Flow's expenses less rent.
- **2023 basis**: earned income by attribution year, month by month. A matching year-end incentive paid in the rule's month of 2023 is left out of that month, and the one paid in the rule's month of 2024 is put into that month of 2023, so the year keeps its real timing. Financial income is the recent basis average, constant across the months, since it comes from what is held now. Expenses are each month's own from Cash Flow over 2023, less rent: the spending ledger does not reach 2023, so they are the bank debits Cash Flow counts (card bills, living costs, insurance and the rest), with card bills standing in for card spending about a month late. Only when 2023 has no such expenses does the recent basis average stand in, and the page says which it uses.
- **Expenses**: an expected monthly spending entered on the form or in settings replaces the Cash Flow figure for every month. Without one, the Cash Flow figure is used and labelled as mostly spent overseas. When Cash Flow has no spending snapshot and nothing is entered, the rent figure is not computed and the page says why.
- **Ordinary months**: the median of the counted months' salary, over months with a salary deposit.
- **Layout** follows `/cash-flow`: a lead card with three figures (income, expenses without rent, rent the cash flow covers), a bar chart of income against expenses by month, a by-month table, and income and expense parts cards. The both-bases table stays.
- **Jeonse vs monthly rent** quotes "rent the cash flow covers" on the 2023 basis in place of the share-of-income ceiling.

## Left to the builder

Component structure, copy wording within these definitions, and test fixtures (invented values only; the repository is public).

## Amendment, 2026-12-22: the 2023 spending record

One year of bank debits is a weak guide to ordinary spending. Three corrections apply to the 2023 basis:

- **Money paid back.** Employer refunds of work expenses and medical bills are filed as `reimbursement` in `bankInflowRules`, so `/cash-flow` takes them off consumption for every period, not only here.
- **Card use instead of card bills.** `data/housing-spending.json` (`STOCK_HOUSING_SPENDING_PATH`) may hold a card's own totals by month of use. They replace that card's bills, found among the `card_bill` debits by `billIncludes`. Both are never counted: the totals are used only when they cover all twelve months and there are bills to replace.
- **One-off spending.** `oneOffs` in the same file lists spending that will not come round again. It is left out of the average, and the page names it with its total.

The file is private, entered by hand on the host that serves the app, gitignored and never pushed. Its shape is in `data/housing-spending.example.json`. A bad entry refuses the whole file and the page says so. If the spending ledger is ever extended back to 2023 for the same card, remove its `cards` entry, because the ledger's purchases would count the same use again.

The 2023 basis therefore differs from what `/cash-flow` shows for 2023 by the card timing and the one-offs. The page also shows the rent covered with all financial income reinvested, next to the figure that spends all of it.

## Amendment, 2026-12-23: a range instead of one year's incentive

The year-end incentive varies widely from year to year, so a basis carrying one year's payment can sit at either extreme of what is usual. Attributing it to the year it was earned does not help: it only picks a different single year.

- **Average.** When the incentive rule matches payments in two or more years, the 2023 basis carries their average in the month it is paid (`lib/housing/rent-range.ts`). With no rule, or one year of payments, it stays as before.
- **Cases.** The Affordable rent tab lists the rent covered in a month with no bonus, with the lowest incentive on record, on average, and with the highest, each with financial income spent and reinvested. The table replaces the separate figures for a month with no bonus and for reinvestment.
- **Range.** The compare tab judges each deposit by a range, not by one ceiling. The low end is the lowest incentive with all financial income reinvested, never below zero. The high end is the average with all of it spent. A deposit costs less than the range, falls inside it, or costs more; inside it, the page says the answer depends on those two assumptions.

Spending is still 2023's alone, and nothing is adjusted for prices or pay since then.
