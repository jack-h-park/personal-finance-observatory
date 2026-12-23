# Asset sources: where the total came from

## Intent

One view answers: of the assets accumulated so far, how much was contributed by earned income, by financial income, by investment gains, by real estate gains and by other money that arrived from outside, and how much went back out as expenses.

Money is fungible. Once salary, a dividend and a sale's proceeds land in the same account, no balance can say which part of it "is" salary, unless a rule decides which source each expense came out of. Every such rule is a convention, and a balance split by convention looks like a measurement. This design therefore shows **contributions, not balances**: a bridge (waterfall) from the assets at a start date to the assets now, one bar per source, expenses as one negative bar, and whatever the sources do not explain as its own bar.

```
assets at start (source unknown)
 + earned income
 + financial income
 + investment gains
 + exchange-rate effect
 + real estate gains
 + real estate principal returned
 + other money from outside
 − expenses
 ± not explained
 = assets now
```

## What exists today

Most of the inputs are already computed for other pages. The view combines them; little is measured for the first time.

| Bar | Existing source |
|---|---|
| Assets at start, assets now | `getTotalAssetsSeries` month-end points (`lib/net-worth.ts`), pensions left out as in `nonInvestmentMonths` |
| Earned income | `/cash-flow` income parts `earned` = `salary` + `bonus` + `expense` (`lib/adapters/cash-flow.ts`) |
| Financial income | `/cash-flow` income parts `financial` = `dividend` + `interest`, net of withholding |
| Investment gains | `investmentResultBetween` over `global_base_unrealized_gl` and `global_realized_gl` (`lib/total-assets-change.ts`) |
| Other money from outside | `/cash-flow` income parts `other` and `householdExcess`; `external_inflows` with their labels (`asset-event-labels.local.json`, categories `asset_sale`, `inheritance`, `insurance`, `income`, `other`) |
| Expenses | `/cash-flow` expenses (`lib/domain/cash-flow.ts`), with its `complete` flag per month |
| Not explained | The same subtraction `nonInvestmentMonths` already does (`lib/non-investment-change.ts`), carried further by subtracting the flows above |

## Definitions

**Scope.** The default owner's own assets (`self`), as total assets already uses. Children's accounts and the spouse's accounts are outside. Pensions are outside the bridge and get their own panel (see Pensions). Total assets is not net worth: there are no liabilities, so a loan taken out raises assets and its repayments count as expenses, exactly as `/cash-flow` counts them.

**Months.** The bridge is computed per calendar month from month-end points, as `nonInvestmentMonths` is, and the view sums months. A period starts at a month end and ends at the latest month end (or today, for the current month, marked partial).

**Start date.** The default period is "since the start", which is the first month end at which every input below has data: the first total-assets month end, the first month of bank inflows, and the first portfolio snapshot with an unrealized figure. Assets held on that date are the first bar, "assets at start", and the view says plainly that their source is unknown. Earlier history that only some inputs reach is not used: a month without income data would put its salary into "not explained". The spending ledger starts later than the others; see Expenses.

### The bars

1. **Assets at start (source unknown).** Total assets less pensions at the start date.
2. **Earned income.** Take-home pay: salary, bonus and employer expense payouts as deposited. Tax and pension contributions withheld from pay never reach a bank account, so they are on neither side; this is the same rule `/cash-flow` uses.
3. **Financial income.** Dividends net of withholding and interest as deposited, the `/cash-flow` `financial` part. Dividends are not in the investment result (which is unrealized change plus realized gain), so they are not counted twice. A brokerage dividend credited to brokerage cash raises total assets through the cash class; it is counted here once.
4. **Investment gains.** Change in unrealized gain plus realized gain of stocks and crypto, as `investmentResultBetween` computes it. Gold is not added in phase 1: the gold scope (`withGoldScope` in `lib/adapters/portfolio-db.ts`) combines physical gold with gold ETFs, whose gains are already in the stock figures, so adding it would count the ETFs twice. Gold's price move stays in "not explained" until a physical-gold-only figure exists, and the view says so.
5. **Exchange-rate effect.** The won value of dollar holdings moves with USD/KRW even when nothing is bought or sold. The investment result does not hold that move: a US or crypto lot's won cost is the dollar cost at one rate (`cost_basis_krw`, see `docs/data-sources.md`), so its unrealized gain is the dollar gain at the current rate and the cost itself is revalued outside it. Per month, the effect is `(USD cost of the US stock holdings + USD cash balances, at the start of the month) × (rate at month end − rate at month start)`, from the snapshot's `usd_cost` (the native USD cost of USD-currency holdings), the USD balances in `depositsSeries` and `historical_fx_rates`. Crypto counts only where its cost is held in dollars; the builder confirms which crypto holdings that is. It is an approximation: money that moved in the middle of the month is valued at one rate, and the remainder lands in "not explained". The view labels it as an estimate.
6. **Real estate gains** and 7. **real estate principal returned.** See Real estate.
8. **Other money from outside.** `/cash-flow` income `other`, money from the household pool beyond what it holds (`householdExcess`), and labelled external inflows that are not real estate (`inheritance`, `insurance`, `other`). Each labelled inflow above the asset-event threshold is listed by its label under the bar, so a large one is never only part of a sum.
9. **Expenses (negative).** The `/cash-flow` expense total: taxes paid separately, consumption, rent, insurance, loan repayments and household money not returned. Reimbursements reduce consumption, as they do there.
10. **Not explained.** Change in assets minus every bar above. It is shown, never folded into another bar. It holds money the data does not see: an account missing from the statements, cash withdrawn and spent, a transfer from an account outside the scope, unclassified bank inflows and outflows, the error in the exchange-rate estimate, gold when its scope is unavailable, member-capital dividends. A month where it is large carries the existing pair and streak flags from `nonInvestmentMonths`, with a link to that month on `/net-worth`.

### Expenses before the spending ledger

`/cash-flow` marks a month incomplete when it is before the spending ledger's first date. Income, investment and exchange-rate figures still exist for those months. For them the view shows **one combined bar, "expenses and not explained"**, computed as the same remainder, instead of an expense bar it cannot measure. Splitting it would mean guessing consumption. The bar's caption names the months it covers.

### Unclassified bank rows

Unclassified bank inflows are not income in `/cash-flow`, and unclassified outflows are not expenses, so both end up in "not explained". The view shows their amounts beside that bar, with links to the lists where a rule fixes them (`/cash-flow/inflow` and the `/cash-flow` unclassified outflow list).

## Real estate

Real estate is not an asset class (`FINANCE_ASSET_CLASSES` holds stocks, crypto, cash, pensions, gold and member capital). While a property is held it is outside total assets; buying one shows as money leaving, and selling one shows as money arriving. The arrival is today an external inflow labelled `asset_sale` and, separately, a bank inflow that `/cash-inflow` probably counts as `other` income. The proceeds are not a gain: most of them are the money paid in years earlier.

**A property ledger (new, owner-entered).** A gitignored file under the state root, `property-ledger.local.json` (`STOCK_PROPERTY_LEDGER_PATH`, carried by `push-sources.sh` like the labels file), with one entry per property:

| Field | Meaning |
|---|---|
| `id`, `label` | Owner's name for it; never an address in the repository |
| `acquired`, `acquisitionCostKrw` | Purchase date; price plus acquisition tax, brokerage and registration costs |
| `improvementsKrw` | Optional capital improvements |
| `sold`, `proceedsKrw`, `saleCostsKrw` | Sale date; price; brokerage and other sale costs |
| `taxPaidKrw` | Capital gains tax paid on the sale, if any |
| `loanRepaidAtSaleKrw` | A mortgage paid off out of the proceeds before they reached the owner's accounts |
| `inflowGroups` | The `external_inflows` groups (and optional date bounds) that carry its proceeds |

**Gain** = `proceedsKrw − saleCostsKrw − acquisitionCostKrw − improvementsKrw`. **Principal returned** = `acquisitionCostKrw + improvementsKrw`. The two together equal net proceeds, and the bars must add up to the matched inflows: `gain + principal − loanRepaidAtSaleKrw − taxPaidKrw` (when tax was paid out of the proceeds before they arrived) equals the sum of the inflows the entry names. A mismatch is a finding in a new check, `property_ledger_matches_inflows`, reporting the difference and never the amounts in the check text.

**Principal returned** is its own bar because it is not new money in the period: it was saved before, most likely before the start date. It is still money that entered the measured accounts, so the bridge needs it to balance.

**Purchases inside the period.** A property bought after the start date shows as money leaving the measured accounts. Its entry's `acquisitionCostKrw` becomes a negative bar, "put into real estate", so the purchase is not read as spending or as "not explained".

**Not covered.** Rental income is earned or other income as the bank rules file it. A property still held has no gain in the bridge (unrealized real estate gains are out of scope; there are no valuations). Jeonse deposits paid and returned are the owner's own money moving; the owner classifies them as `transfer` with bank rules, and the ledger has no entry for them.

**Keeping proceeds out of income.** A bank inflow that is part of a sale must not also count as `other` income, in this view or in `/cash-flow`. This design adds a bank inflow category, `asset_sale`, that `bankInflowRules` can assign and that `/cash-inflow` and `/cash-flow` leave out of their counted income, as they leave out `transfer`. The view reads real estate money only from the property ledger. A check warns when an `external_inflows` group named by a ledger entry has bank inflows that are not `asset_sale`. This is the one change this design makes to an existing page's totals, and its docs in `docs/data-sources.md` change with it.

## Pensions

Pension contributions mostly never pass through a bank account (withheld from pay, or paid by the employer), and pension records are sparse, which is why `nonInvestmentMonths` leaves pensions out. The view shows pensions in a separate panel: balance at start, balance now, and the change, labelled "contributions and returns, not separated". Where an account's records separate contributions from gains (`/net-worth/pension` data), the panel shows the split for that account only. Pensions are never in the bridge totals.

## Spending conventions

The default is the bridge above: sources positive, expenses one negative bar, no allocation. Two optional readings are offered as a toggle, each labelled as a convention:

- **Earned income first.** Expenses come out of earned income first. The view shows "earned income kept" = earned income − expenses, which can be negative, beside the other bars unchanged. It answers "did salary alone cover living, and what did investing add on top". Only months with spending data are netted: earned income of months without it has no expenses to net against and stays a bar of its own, "earned income, months without spending data", since its expenses are inside "expenses and not explained". The reading is chosen with `?reading=earnedFirst`; the shares and the "earned and received" panel do not change with it.
- **In proportion.** Not offered. Sharing expenses across sources by their size produces source-labelled balances that are artefacts of the rule, which is exactly the misreading this design avoids.

## The view

Route `/net-worth/sources`, a third tab of total assets beside Trend and Pension (`lib/ui-copy/pages/sidebar.ts`, `lib/page-names.ts`). Copy in English and Korean in `lib/ui-copy/pages/netWorth.ts` or a new `assetSources.ts`. Wording follows `docs/ui-guide.md` and the cross-app UX rules in workspace-governance; run `pnpm ui:guardrails` before push.

Sketch (top to bottom):

```
Period:  Since the start (<start date>) | This year | Last year | Last 3 years | <year select>
Spending: Bridge | Earned income first
──────────────────────────────────────────────────────────────────────────────
Waterfall: assets at start → each source → expenses → not explained → assets now
──────────────────────────────────────────────────────────────────────────────
Share of what was added (sources only, expenses not netted):
earned ██████████ 00%  financial ██ 0%  investment █████ 00%  real estate ███ 00% ...
──────────────────────────────────────────────────────────────────────────────
By year: one stacked bar per year, sources above zero, expenses and negative
investment years below; not explained as its own segment.
──────────────────────────────────────────────────────────────────────────────
Table: bar | amount | how it is measured | what it leaves out | link
Pensions panel
⚠ Not explained ₩ 000,000: unclassified inflows ₩ …, unclassified outflows ₩ …, months without spending data …
```

- **Waterfall.** Each bar shows its amount; negative bars in the danger tone with an explicit sign. "Assets at start" and "not explained" use a neutral, hatched style so they are not read as earned. Hovering a bar shows how it is measured and links to the page behind it (`/cash-flow/inflow`, `/cash-flow/dividends-interest`, `/realized`, `/holdings`, `/fx`, `/cash-flow`).
- **Share of what was added.** Positive source bars only, as shares of their sum. It is the closest honest answer to "what share came from salary": the share of money added, not the share of today's balance. A source that was negative over the period (an investment loss) is listed beside the bar, not as a negative share.
- **By year.** The same bridge per calendar year, so a year driven by a sale or a market move stands out.
- **Missing data is visible.** A bar whose input is unavailable for part of the period says which months; a bar with no data at all is a dash with the reason, never zero.

## Goals

- One view with the bridge, the share of money added, the yearly bars and the pensions panel.
- Every bar can be traced to the page that measures it.
- The bridge always balances, with the remainder shown as "not explained".
- Real estate gains are separated from returned principal through an owner-entered ledger, checked against the inflows it names.

## Non-goals

- Balances by source (how much of today's cash "is" salary). The sale panel of phase 5 is a labelled estimate of a gain, not a balance.
- Real estate valuations, unrealized real estate gains, rental yields.
- Liabilities or net worth.
- Splitting pension growth into contributions and returns where the records do not.
- Tax-basis figures: gross pay, withheld tax.
- Reconstructing history before the start date. The gift ledger only says how much of the start was received; it does not rebuild the years before it.

## Anti-goals

- **A remainder hidden inside a source.** "Not explained" and "assets at start" are always their own bars.
- **Counting the same money twice**: a dividend in both financial income and investment gains, sale proceeds in both real estate and other income, a jeonse deposit as both outflow and inflow.
- **A convention presented as a measurement.** The earned-income-first reading is labelled as a reading; the default does not allocate.
- **Real figures, addresses or counterparties in the repository.** The property ledger, the gift ledger and the labels file are gitignored; fixtures and examples are invented. The repository is public.

## Constraints

- Repository text is English. No real amounts, dates, names or addresses in code, fixtures, docs, commits or PR text.
- The property ledger is edited on the laptop and reaches the ops host through `push-sources`; a copy changed on the host is overwritten.
- The rebuilt portfolio database is disposable; the property ledger is durable state and is included in the finance-state backup (`docs/operations/finance-state-backup-and-restore.md`).

## Phases

1. **Bridge without real estate.** A pure domain function in `lib/domain/asset-sources.ts` that takes month-end assets, income parts, expenses with completeness, the investment points, gold points, dollar exposure and rates, and returns per-month bars that balance. `/net-worth/sources` with the waterfall, the share panel, yearly bars, the table and the pensions panel. Real estate money stays inside "other money from outside" and "not explained", and the view says real estate is not yet separated.
2. **Real estate.** The `asset_sale` bank inflow category with its effect on `/cash-inflow` and `/cash-flow`, the property ledger with its example file, validation, the two checks and docs; the real estate bars.
3. **Earned and received.** Added after phase 2 at the owner's request: the owner wants what they earned told apart from what was given or left to them. A `gift` bank inflow category (a gift or an inheritance; not income, so out of `/cash-flow/inflow` and `/cash-flow` totals) and a gitignored gift ledger for gifts no statement shows, most of them older than the statements. Money received in the bridge is its own source, "gifts and inheritances", counted in the shares. Ledger entries on or before the start are inside "assets at start" and are not a bar: the view says how much of the start was received. An "earned and received" panel sums the earned sources (earned income, financial income, investment gains, exchange rate, real estate gains) apart from money received and the unsorted "other money in". What received money later earned counts as earned, since money mixes in the accounts; the panel says so.
4. **Earned-income-first reading.** The toggle and its caption.
5. **Stocks bought since a property sale.** Added at the owner's request: a panel that estimates the sale money's part of today's unrealized stock gain, so the owner need not work it out by hand. It is the one place the view allocates by convention, so it is kept out of the bridge and the shares, is labelled an estimate, states its rule and shows a range. Proceeds are spread by cost over the lots bought since they arrived. Spending them first or last is not offered: the result would then depend mostly on the order of purchases. **Reworked:** the spread ignored when and where each lot was bought, so the panel now follows the money by day. Each day's cash holds a share of sale money, a lot takes the share of its purchase day, and Korean and US accounts are separate pools joined by remittances. It shows one figure, where the proceeds are now, and tables by account and by stock; the old range stays as a cross-check in the method note. A summary row then gives the sale money's invested cost, its unrealized and realized gain and the return, and the tables have a return column. A stocks-first reading sits beside the pooled one, because the pooled rule charges spending with sale money in proportion and so leaves much of it outside stocks; the owner picks the reading. The panel was then laid out as the money's path, received, invested and worth now, opening on the stocks-first reading, with the switch put as a question and the method folded away. Rules: `docs/data-sources.md` § The property ledger.

## Decisions (by the owner)

- **Default period: since the start.** The question is about everything accumulated, so the longest period answers it and keeps "assets at start" smallest. Shorter periods stay available in the period selector.
- **Yearly bars ship in phase 1.** They are the same monthly bridge summed per year, so they cost little, and they are how the bridge gets checked: a year whose "not explained" bar is large can be compared with what the owner knows happened that year.
- **No ledger entry for a property bought and sold before the start date.** Its proceeds are already inside "assets at start" and outside the period, so an entry could only count the same money twice or unbalance the bars. The property ledger validation rejects an entry whose sale date is before the start date, with a message that says why.

## Left to the builder

- Function and file names; whether the bridge reuses `nonInvestmentMonths` or both call a shared month-end helper.
- The chart component (reuse what `/net-worth` and `/cash-flow` use).
- Exactly how the dollar exposure is read per month, within the definition above, and a test showing the exchange-rate bar is zero when the rate does not move.
- Test layout, following existing `node:test` patterns; the core test is that the bars sum to the change in assets for every month, including months with missing inputs.
