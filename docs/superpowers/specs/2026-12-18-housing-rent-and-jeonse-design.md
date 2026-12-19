# Housing: affordable rent and jeonse vs monthly rent

Date: 2026-12-18. Status: draft for review. Size: project.

## Intent

The maintainer is deciding on a home in Korea and wants two answers from data the app already holds:

1. **How much monthly rent the household can carry**, from its monthly cash inflow.
2. **Whether jeonse (a large refundable deposit, no rent) or monthly rent (wolse: a small deposit plus rent) costs less**, given what the deposit money would otherwise earn and what it costs to raise.

The recent twelve months of earned income are inflated by an overseas-assignment allowance that ends when the household moves back. So earned income must be selectable between the most recent twelve months and the 2023 calendar year, the last full year of Korea-only salary. Financial income (dividends and interest) always uses the most recent twelve months.

## Goals

- A new sidebar item **Housing** (`/housing`) in the Cash Flow section with two tabs:
  - **Affordable rent** (`/housing`): monthly income basis, rent ceiling, and a check against expected spending after the move.
  - **Jeonse vs monthly rent** (`/housing/compare`): monthly cost of each option, the break-even rent, and the break-even return.
- Earned income basis toggle: `recent` (last 12 completed months) or `2023` (calendar 2023). Financial income: last 12 completed months, fixed.
- The jeonse deposit is funded by an employer loan first, then cash, then security sales. The sale's tax comes from the existing cash-raise planner, not from new tax code.
- The employer loan's below-market interest benefit is taxed as earned income, and the comparison includes that tax by default.
- The conclusion stays readable when the expected return is uncertain. The page leads with the break-even return, not with a single verdict.

## Non-goals

- Listing search, prices by neighbourhood, or any market data on rents.
- Mortgage or purchase analysis (buying a home).
- Saving scenarios. A scenario is its URL; bookmark it to keep it.
- Recording the decision or the contract.
- Monthly-rent tax credit (월세 세액공제): it has an income ceiling this page does not check, so it is left out. The assumptions note says so.
- Forecasting returns, rates or rents.

## Anti-goals

The feature has failed, even if it runs, when:

- It names one option the winner from a single return guess, without showing at what return the answer flips.
- The recent-12-month earned income is used without the reader having chosen it, because that figure carries the allowance.
- The cost of jeonse leaves out the tax on the securities that must be sold to fund it, or the tax on the loan benefit.
- A figure is shown as certain when part of its input is missing. For example: spending data absent, a lot without a basis, or no taxable base entered.

## Constraints

- **Public repository.** No real amounts, employer name or personal income appear in code, tests, fixtures, docs or commit text. Personal defaults (loan amount and rate, taxable base) live in a host-owned state file, never in the repo.
- Server-rendered pages with inputs in the URL query, like `/tax-planning/cash-raise` (`lib/cash-raise/params.ts`). Amounts are parsed with the same strict won parser; an unreadable entry is reported, never guessed.
- Korean-first copy through `lib/ui-copy`, with English alongside, as every page does. Follow `workspace-governance/docs/ux/guidelines.md`: every state (loading, empty, partial, stale, error) worded for a person.
- All amounts in KRW. A USD inflow is converted at its own date's rate, which `getCashInflow` already does.

## Approaches

- **A. New Housing page with two tabs (chosen).** The two screens feed each other: the compare tab shows the affordable ceiling as a reference line. They answer one decision, so they share one sidebar item. Inputs live in the URL, and computation runs on the server, where the cash-raise planner and the inflow totals already are.
- **B. Split across existing pages.** Affordable rent becomes a Cash Flow tab, and the comparison becomes a Tax Planning tab next to Cash raise. This adds no new sidebar item, but it splits one decision across two menus and files a housing decision under taxes. Rejected.
- **C. Client-side calculator with sliders.** It responds instantly, but the sale tax can only be computed on the server, and every other planning page uses URL inputs and server computation. Rejected.

## Data sources

| Figure | Source |
|---|---|
| Earned income, recent | `getCashInflow` range `12m`, categories salary + bonus only (expense payouts are reimbursements, not capacity): the monthly average over completed months |
| Earned income, 2023 | The same categories, counted by **attribution year**, not by deposit date: see "2023 basis" below. Add a helper beside `cashInflowWindow`; do not widen `CashInflowRange`. The total divides by 12 whatever is present, so the page shows the basis as partial when any 2023 month has no salary row (checked on 2026-12-18: all 12 have one). |
| Financial income | `getCashInflow` with filter `investment`, range `12m`: the monthly average over completed months |
| Expected spending | Entered: expected monthly non-housing spending after the move (query `spend`, default from settings) |
| Actual spending (reference) | The spending pilot (`lib/adapters/spending-view.ts`): the monthly average of the last 12 completed months, excluding rent and housing categories so they are not counted twice |
| Cash available, sale plan and tax | `getCashRaiseInput` + `buildCashRaisePlans` with `targetKrw` = jeonse deposit − loan amount |
| Reference return | See "Reference return" below |

All income figures are take-home deposits (after tax and payroll deductions). The page states this beside the ratio, because common rent-to-income rules are quoted against gross pay.

## 2023 basis

A calendar window over deposit dates gets 2023 wrong. The employer pays a year-end performance incentive in January for the year before, so the January 2023 deposit is 2022's incentive, and 2023's incentive arrives in January 2024. Its amount changes from year to year, so a calendar window misstates the year by the difference between the two payments. Reconciling the 2023 pay stubs and the 2022–2024 simplified payment statements against the deposits confirmed this. The withholding receipt also counts the January 2024 payment toward 2023.

The 2023 basis therefore counts:
- every salary and bonus deposit dated in 2023, **except** deposits that match the prior-year incentive rule,
- **plus** the deposits in January 2024 that match the rule.

The rule lives in the settings file: a description pattern and the month it is paid in (January). The pattern is employer wording, so it never appears in the repo. With no rule set, the basis is the plain calendar year, and the page says the year-end incentive may be counted in the wrong year. Other bonuses paid in January, such as a holiday bonus, do not match the pattern and stay in their own year.

The rule changes only the 2023 basis. The recent-12-month basis keeps deposit dates, because it is meant as the last twelve months of cash and not as a tax year.

Taxable pay on the withholding receipt exceeds the cash deposited for the same year. Part of the gap can be taxable pay that never arrives as cash. The basis follows cash, so this gap is expected and is not an error. For the same reason, the taxable base `B` (tab 2) comes from the receipt, never from deposits.

## Tab 1: Affordable rent (`/housing`)

Inputs (query):
- `basis`: `recent` | `2023`. Default `2023`, with a note naming why: the recent year carries the overseas allowance.
- `ratio`: rent ceiling as a percentage of monthly take-home income. Default 25.
- `spend`: expected monthly non-housing spending after the move. Default from settings.

Output:
- **Monthly income** = earned (chosen basis) + financial (recent 12m), each shown with its own figure and source range.
- **Rent ceiling** = income × ratio.
- **Spending check**: income − expected monthly spending = monthly surplus. Show whether the ceiling fits inside the surplus, and the surplus left after paying the ceiling. If the surplus is below the ceiling, the page says the smaller of the two is the safer ceiling.
- Beside the expected spending, the actual monthly average from the spending pilot, labelled as current spending. Current spending is spending overseas, so it is biased in the same way the recent income is. It is a reference, not the input.
- A small table comparing both bases side by side, so the effect of the allowance is visible without toggling.
- When no expected spending is entered, the check shows as not available, and the ceiling stands alone with that said. The actual average is still shown if the pilot is on and has at least 6 completed months. The page never silently uses it as the input.

## Tab 2: Jeonse vs monthly rent (`/housing/compare`)

Inputs (query, defaults from settings):
- Jeonse: deposit `D`.
- Monthly rent: deposit `d`, monthly rent `R`.
- Employer loan: amount `L` (default from settings; capped at `D`) and rate `r_L`.
- Loan benefit tax: on/off (default on); the official rate (default 4.6%, a setting); the gap `g` is derived as official rate − `r_L`, never entered on its own; taxable base before the loan `B`, applied to every tax year the contract touches.
- Move-in date: passed to the cash-raise planner as `neededBy`, which fixes the sale's tax year. Default: six months ahead, as the planner does.
- Cash to keep back: passed as `keepBackKrw` (default from settings). ISA and the off-by-default cash accounts follow the planner's defaults.
- Expected pre-tax return on investments `e`; cash deposit rate `c`.
- Contract length `T` in years (default 2), used to spread one-time costs.
- Jeonse guarantee insurance rate (annual % of deposit, default from settings), and an optional deposit-loss allowance (annual %, default 0).

Monthly cost of jeonse:
- Loan interest: `L × r_L / 12`.
- Loan benefit tax: imputed income `L × g × days used / days in year` (a full year when the contract covers it). The tax is the progressive Korean income tax (national plus 10% local) on `B + imputed` minus the tax on `B`, which handles a bracket crossing. Divide by 12.
- Funding the rest, `D − L`: take it from the cash-raise result.
  - The cash portion forgoes after-tax deposit interest: `cash × c × (1 − 15.4%) / 12`.
  - The sold portion forgoes the expected after-tax return: `sold × e_after / 12`. Here `e_after` applies the tax the holding would bear; v1 uses one blended rate entered as an after-tax figure, and that is said on the page.
  - Sale tax: the planner's `best` plan's estimated tax, spread over `T × 12` months. The planner leaves US-brokerage accounts and held-back holdings out of scope; when what it can raise is short of `D − L`, the comparison is partial and says how much is unfunded.
- Guarantee insurance and the deposit-loss allowance.

Monthly cost of monthly rent:
- `R` plus the forgone return on `d`, funded the same way (cash first, then sale; usually all cash).

Output:
- The two monthly costs side by side, each broken into its lines.
- **Break-even rent**: the `R` at which the two costs are equal, for the entered `e`. Show beside it the rent that the legal conversion rate implies (base rate + 2%p, entered in settings), and the affordable ceiling from tab 1.
- **Break-even return**: the `e` at which the two costs are equal, for the entered `R`, written as a sentence: "Above X% after tax, monthly rent costs less." The sale tax does not depend on `e`, so the cost gap is linear in `e` and is solved directly.
- A sensitivity strip: the cost gap at `e` − 2%p, `e`, `e` + 2%p.
- The cash-raise plan used (which lots, the tax), folded behind a disclosure with a link to open it on `/tax-planning/cash-raise` with the same target.
- When the cash-raise planner reports held-back or unpriced holdings, or that the target cannot be met, say so and show the cost as partial.

## Reference return

Show the portfolio's past return next to the `e` input as a reference only. Use a flow-adjusted figure (market effect over start value) from the existing range-breakdown or market-attribution code over the last 12 months and the longest available range. If no flow-adjusted figure can be produced cleanly, omit the reference rather than show a figure that counts deposits as return.

## Settings

A **Housing** tab on the pinned Settings page (`/housing/settings`) writes a host-owned state file `housing-settings.json` in the finance state dir, following `lib/net-worth-settings.ts`. Missing or unreadable means built-in defaults. Fields: loan amount and rate, official rate, taxable base, cash deposit rate, guarantee insurance rate, legal conversion rate, default ratio, expected monthly spending, and the prior-year incentive rule (description pattern and payment month). The built-in defaults in code are neutral (loan 0, no spending, no incentive rule), so the public repo carries no personal values.

The taxable-base field carries the hint: the value on the earned-income withholding receipt's taxable-base line for the year you mean to use.

## Decided by the maintainer

- Jeonse funding: an employer loan first, the rest from cash and stock sales.
- The employer loan benefit tax uses the formula: balance × gap × days used / days in year, where the gap is the official rate (4.6% now) less the loan rate.
- Lead with the break-even return; take one assumed return; show past return as reference.
- Affordability is an income ratio plus a check against actual spending.
- Approach A.
- The 2023 basis is take-home cash attributed to 2023: the year-end incentive paid the following January counts toward 2023, and the one paid in January 2023 does not. Non-cash taxable pay is excluded.

## Calls made in this design (check these)

- Default basis `2023`, not `recent`.
- 2023 uses an attribution-year helper driven by a settings rule; `CashInflowRange` is not widened.
- The spending check uses entered expected spending, not the actual average, because current spending is overseas spending. The actual average (housing categories excluded, at least 6 completed months) is shown as a reference.
- The deposit interest tax is 15.4%, and the investment return is entered after tax as one blended rate.
- Settings live as a tab of the pinned Settings page.
- Earned income excludes expense payouts.
- The jeonse cost uses the planner's `best` plan; move-in date and keep-back are compare-tab inputs.
- One taxable base `B` applies to every year of the contract.
- The progressive tax table lives in one function with the brackets as data, so a law change touches one place.

## Left to the builder

- Component choice and layout within existing `components/ui` primitives.
- Test fixture amounts (synthetic).
- Copy wording, within the ui-copy catalog conventions.
