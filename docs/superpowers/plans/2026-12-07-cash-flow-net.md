# Cash Flow (Income Against Expenses) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A `/cash-flow` page that shows, for a chosen period, income, expenses, and the money left over or short, with a monthly view, the parts of each side and every known gap.

**Architecture:** The bank statement extractor also writes debits (`outflows`); the ingest classifies them into `bank_outflows` with owner rules (`bankOutflowRules`), files money to and from the spouse as `household` on both bank tables, and writes a `household_flows` table. Pure domain functions in `lib/domain/` compute the household pool and combine income (`getCashInflow`), consumption (the spending snapshot), bank outflows and the pool into months; an adapter feeds them; the page renders them.

**Tech Stack:** Python extractor, Node ingest (better-sqlite3), Next.js server components, `node:test` via `tsx --test`.

**Spec:** `docs/superpowers/specs/2026-12-07-cash-flow-net-design.md`. Read it before any task; this plan does not repeat its reasoning.

## Global Constraints

- Repository text is English. Korean appears only as data (UI copy in `ko`, fixtures that assert on Korean statement text).
- No real amounts, dates, names, payee strings or account numbers anywhere in the repository, commits or PR text. Fixtures use invented values; the spouse's name is an invented one such as `홍길순` / `HONG GILSOON`.
- Outflow categories, exactly: `tax`, `rent`, `insurance`, `loan`, `living`, `card_bill`, `card_payment`, `purchase`, `transfer`, `household`, `unclassified`. Counted as expense: `tax`, `rent`, `insurance`, `loan`, `living`, `card_bill`.
- Classification order for both bank tables: `ownTransfer` → `transfer`; counterparty or description matches `householdTransit.counterpartyMatch` → `household`; first valid rule; (inflows only) the existing dividend/interest defaults; else `unclassified`.
- Household hold window: 60 days. Overlap match window: 3 days. Quiet-account threshold: 60 days. Each is a named constant.
- Periods, in chip order: `thisMonth`, `lastMonth`, `3m`, `12m` (default), `ytd`, `lastYear`. Months are calendar months; `3m` and `12m` end with the current (partial) month.
- Copy in `en` and `ko`; Korean copy carries no English words; dates and months go through the language-aware formatters in `lib/format`. Run `pnpm ui:guardrails` before every push.
- Left over shows an explicit `+`/`−` sign as well as the success/danger tone.
- Unavailable spending shows a dash with its reason, never zero; income still shows.

## Review Focus

1. **A paired own transfer's debit leg** (checking → savings both on file) must land as `transfer`, never `unclassified` or an expense. → test in Task 1 and Task 2.
2. **A card bill and that card's purchases in the same month** must count once: `card_payment` adds nothing, `card_bill` adds its amount. → test in Task 5.
3. **The spouse sending back more than the pool holds** (a gift): the excess is income on `/cash-flow`, not a negative expense. → test in Task 4.
4. **A closed account whose last statement is months old** must not freeze "complete through"; it is listed as not updated. → test in Task 5.
5. **No spending snapshot in production**: income shows, expenses and left over are dashes with the reason, the page does not throw. → test in Task 6.

---

## File Structure

- Modify `scripts/extract-bank-statements.py` — write `outflows`.
- Create `scripts/bank-rules.mjs` — shared rule validation and matching for inflow and outflow rules.
- Modify `scripts/bank-inflow-rules.mjs` — add `household` to inflow categories; add outflow category list.
- Modify `scripts/ingest-stock-data.mjs` — `bank_outflows`, `household_flows`, household classification, checks.
- Modify `scripts/seed-sample.mjs` — sample `bank_outflows` and `household_flows` so the dev server renders the page.
- Modify `lib/adapters/portfolio-db.ts` — leave `household` out of cash inflow like `transfer`.
- Create `lib/domain/household-pool.ts` — pure pool arithmetic.
- Create `lib/domain/cash-flow.ts` — pure: periods, windows, month combination, overlap, coverage.
- Create `lib/adapters/cash-flow.ts` — reads the tables and existing sources, calls the domain.
- Create `app/cash-flow/page.tsx`, `lib/ui-copy/pages/cashFlow.ts`; modify `lib/ui-copy/pages/index.ts`, `lib/ui-copy/pages/sidebar.ts`, `lib/page-names.ts`.
- Docs: `docs/data-sources.md`, `data/manual-mappings.example.json`.
- Tests: `tests/bank-outflows-extract.test.ts`, `tests/bank-outflows-ingest.test.ts`, `tests/household-pool.test.ts`, `tests/cash-flow.test.ts`, `tests/cash-flow-adapter.test.ts`.

---

### Task 1: The extractor writes outflows

**Files:**
- Modify: `scripts/extract-bank-statements.py` (the `inflows` list built near line 1891, and the `document` written after it)
- Test: `tests/bank-outflows-extract.test.ts` (copy the harness and the invented MG and 토스뱅크 fixtures from `tests/bank-inflows-extract.test.ts`; add an `mgOut` row helper that fills 출금액 instead of 입금액)

**Interfaces:**
- Produces: `bank-balances.json` gains `outflows: [{ institution, account, currency, date, amount, description, counterparty, ownTransfer }]`, `amount` positive (the absolute value of the debit, rounded to 2 decimals), `ownTransfer = bool(t.get("ownTransfer") or t.get("term"))`, built from `inflow_sources` rows with `t["amount"] < 0`, after the same marking passes as `inflows`.

- [ ] **Step 1: Write the failing tests**
  - `debits become outflows with a positive amount`: an MG workbook with one 입금 and one 출금 (`관리비`, 150000) → `outflows` has one row, `amount === 150000`, `description` contains `관리비`, `ownTransfer === false`; `inflows` is unchanged from the inflow test's expectation.
  - `the debit leg of a paired own transfer is marked`: reuse the inflow test's paired 토스뱅크 ↔ MG transfer fixture → the debit side appears in `outflows` with `ownTransfer === true`.
  - `a term-deposit opening debit is marked`: reuse the MG `인터넷신규` fixture if the inflow tests have one; otherwise skip this case and note it in the commit message.

- [ ] **Step 2: Run to verify they fail**

Run: `pnpm exec tsx --test tests/bank-outflows-extract.test.ts`
Expected: FAIL, `outflows` undefined.

- [ ] **Step 3: Build `outflows` beside `inflows`** with the field list above, add it to `document`, and add the outflow count to the `print` summary line.

- [ ] **Step 4: Run the new and the existing extractor tests**

Run: `pnpm exec tsx --test tests/bank-outflows-extract.test.ts tests/bank-inflows-extract.test.ts tests/bank-statements.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit** — `git commit -m "Write bank debits as outflows in bank-balances.json"`

### Task 2: Ingest classifies outflows, and household rows on both tables

**Files:**
- Create: `scripts/bank-rules.mjs`
- Modify: `scripts/bank-inflow-rules.mjs`, `scripts/ingest-stock-data.mjs` (schema near line 1099; classification block 5404–5485; checks near 6663), `data/manual-mappings.example.json`, `docs/data-sources.md` (§ Bank inflows, plus a new § Bank outflows after it)
- Test: `tests/bank-outflows-ingest.test.ts` (copy `ingestBank` and `checkOf` from `tests/bank-inflows-ingest.test.ts`; also write `accounts.local.json` with a `householdTransit.counterpartyMatch` and pass its path the way existing household-transit ingest tests do — check `tests/household-transit.test.ts` or grep `householdTransit` in `tests/` for the env variable)

**Interfaces:**
- Produces in `scripts/bank-inflow-rules.mjs`:
  ```js
  export const BANK_INFLOW_CATEGORIES  // existing list + 'household'
  export const BANK_OUTFLOW_CATEGORIES = ['tax', 'rent', 'insurance', 'loan', 'living', 'card_bill', 'card_payment', 'purchase', 'transfer', 'household']
  export const BANK_OUTFLOW_COUNTED = ['tax', 'rent', 'insurance', 'loan', 'living', 'card_bill']
  ```
- Produces in `scripts/bank-rules.mjs`:
  ```js
  export function validBankRules(rules, { label, categories }) // -> { rules, problems: string[] }
  export function bankRuleMatches(row, match)                    // -> boolean
  export function matchesHousehold(row, needles)                 // -> boolean; description or counterparty includes a non-blank needle
  ```
  `validBankRules` is the current inline inflow validation moved verbatim, parameterised by `label` (`'bankInflowRules'` / `'bankOutflowRules'`) for problem text and by `categories`. The inflow path must produce byte-identical problem strings to today (the existing ingest tests pin them).
- Produces table `bank_outflows` with the same columns as `bank_inflows`.
- Produces checks `bank_outflows_classified` and `bank_outflow_rules_valid`, both `warning`, `supplementary`, details worded like their inflow twins (counts and per-currency sums only, never descriptions).

- [ ] **Step 1: Write the failing tests**
  - `outflows are classified: own transfer, household, rules, the rest unclassified`: outflows `[ownTransfer row, row with counterparty 홍길순, row matching an outflowRule {descriptionIncludes:'관리비'} → 'living', row matching {descriptionIncludes:'국세'} → 'tax', row matching nothing]` → categories `['transfer', 'household', 'living', 'tax', 'unclassified']`, `rule` set on the two rule rows.
  - `household wins over a rule`: a row naming the spouse that also matches a `living` rule → `household`.
  - `a spouse credit is household on bank_inflows`: an inflow naming the spouse → `bank_inflows.category === 'household'`.
  - `bad outflow rules are skipped and reported`: a rule with category `gift` → `bank_outflow_rules_valid` status fail, detail names `bankOutflowRules[0]`.
  - `unclassified outflows are a warning with sums only`: detail matches `/1 bank outflow\(s\) match no rule: KRW /` and does not contain the row's description.
  - `missing outflows key reads as none`: a `bank-balances.json` without `outflows` (an older extractor run) ingests with zero `bank_outflows` rows and no error.

- [ ] **Step 2: Run to verify they fail**

Run: `pnpm exec tsx --test tests/bank-outflows-ingest.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement** the module, the table, classification for outflows, the household step for inflows, the two checks; read `bankBalances.outflows ?? []`; convert rates with `usdKrwOn` as inflows do.

- [ ] **Step 4: Run the outflow and every existing bank-inflow and cash-inflow test**

Run: `pnpm exec tsx --test tests/bank-outflows-ingest.test.ts tests/bank-inflows-ingest.test.ts tests/cash-inflow-*.test.ts`
Expected: PASS.

- [ ] **Step 5: Docs and example.** In `docs/data-sources.md`, add `household` to the inflow order (step 2) and category list, and a § Bank outflows section: the order, the category table from the spec, the `card_payment`/`card_bill` split by rule, and that `bankOutflowRules` lives in the laptop's `data/manual-mappings.json`. Add one invented `bankOutflowRules` entry per counted category to `data/manual-mappings.example.json`.

- [ ] **Step 6: Commit** — `git commit -m "Classify bank outflows by rule and file spouse transfers as household"`

### Task 3: Household flows table, and /cash-inflow leaves household out

**Files:**
- Modify: `scripts/ingest-stock-data.mjs` (beside the `householdTransit` block near line 5747), `lib/adapters/portfolio-db.ts` (every `category != 'transfer'` / transfer exclusion in the cash-inflow SQL, e.g. near line 3634, and `cashInflowPeriods`), `scripts/seed-sample.mjs`
- Test: add cases to `tests/bank-outflows-ingest.test.ts`; add one case to the cash-inflow adapter test file whose setup already builds a database (`tests/cash-inflow-adapter.test.ts`)

**Interfaces:**
- Produces table `household_flows(currency text, date text, direction text check(direction in ('out','in')), amount real, source text)` where `out` is money sent to the spouse and `in` is money received from the spouse; `source` is `hana` (FX ledger Hana events matched by `counterpartyMatch`: `OUT` → `out`, `IN` → `in`, as in `householdTransitSeries`), `declared` (`householdTransit.moves`, `out`, USD), or `bank` (`bank_outflows` → `out`, `bank_inflows` → `in`, rows with category `household`, their own currency).

- [ ] **Step 1: Write the failing tests**
  - `household flows gather hana, declared and bank rows`: one Hana `OUT` event naming the spouse, one declared move, one KRW bank outflow and one KRW bank inflow naming the spouse → four `household_flows` rows with the directions and sources above.
  - `/cash-inflow leaves household out`: a database with one `salary` and one `household` inflow in the same month → `getCashInflow('month', 'KRW', now).totals.rangeTotal` equals the salary alone, and the household row does not appear in `getCashInflowUnclassified`.

- [ ] **Step 2: Run to verify they fail.** Run: `pnpm exec tsx --test tests/bank-outflows-ingest.test.ts tests/cash-inflow-adapter.test.ts` — Expected: FAIL.

- [ ] **Step 3: Implement** the table and inserts; treat `household` exactly like `transfer` in the cash-inflow queries. Add a few invented rows of both new tables to `scripts/seed-sample.mjs` (the `create table` there must match the ingest schema).

- [ ] **Step 4: Run the full suite.** Run: `pnpm test` — Expected: PASS.

- [ ] **Step 5: Commit** — `git commit -m "Record household flows and keep spouse transfers out of cash inflow"`

### Task 4: Household pool (pure)

**Files:**
- Create: `lib/domain/household-pool.ts`
- Test: `tests/household-pool.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export const HOUSEHOLD_HOLD_DAYS = 60
  export type HouseholdFlow = { currency: 'KRW' | 'USD'; date: string; direction: 'out' | 'in'; amount: number }
  export type HouseholdMonth = {
    month: string            // 'YYYY-MM'
    currency: 'KRW' | 'USD'
    unreturned: number       // sends from this month not returned within the hold window: expense
    pending: number          // sends from this month younger than the hold window, not yet returned
    excessIncome: number     // money received this month beyond what the pool held: income
  }
  export function householdPool(flows: HouseholdFlow[], today: string, holdDays = HOUSEHOLD_HOLD_DAYS): HouseholdMonth[]
  ```
  Per currency, sends queue oldest first; each receipt repays the oldest open sends first (FIFO), whenever it arrives (a late return still repays). After all receipts: an open remainder of a send dated more than `holdDays` before `today` is `unreturned` in the send's month, otherwise `pending`. A receipt with nothing open is `excessIncome` in its own month. Same-day order: sends before receipts. Months with all three zero are omitted.

- [ ] **Step 1: Write the failing tests**
  - `a fully returned send is nothing`: out 1000 on 2026-01-10, in 1000 on 2026-01-20, today 2026-06-01 → `[]`.
  - `an unreturned send older than 60 days is an expense in its month`: out 1000 on 2026-01-10, today 2026-06-01 → `[{ month: '2026-01', currency: 'KRW', unreturned: 1000, pending: 0, excessIncome: 0 }]`.
  - `a young send is pending`: out 1000 on 2026-05-20, today 2026-06-01 → `pending: 1000`.
  - `a late return still repays`: out 1000 on 2026-01-10, in 400 on 2026-05-01, today 2026-06-01 → `unreturned: 600` in 2026-01.
  - `oldest send is repaid first`: out 500 (2026-01-05), out 500 (2026-02-05), in 500 (2026-03-01), today 2026-06-01 → only 2026-02 has `unreturned: 500`.
  - `a receipt beyond the pool is income` (Review Focus 3): in 300 on 2026-03-01 with nothing sent → `excessIncome: 300` in 2026-03, `unreturned: 0`.
  - `currencies never mix`: USD out 100 and KRW in 100000 → USD 100 unreturned (if old) and KRW 100000 excess income.
  - `exactly 60 days old is still pending`: out on 2026-04-02, today 2026-06-01 → `pending` (60 days is not *more than* 60).

- [ ] **Step 2: Run to verify they fail.** Run: `pnpm exec tsx --test tests/household-pool.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement `householdPool`.**
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** — `git commit -m "Add the household pool: returned, unreturned and pending sends"`

### Task 5: Cash flow months, periods and coverage (pure)

**Files:**
- Create: `lib/domain/cash-flow.ts`
- Test: `tests/cash-flow.test.ts`

**Interfaces:**
- Consumes: `HouseholdMonth` (Task 4); `SpendingViewRow`, `SpendingFxRate`, `spendingInKrw`, `spendingRateOn` from `lib/domain/spending-view.ts`.
- Produces:
  ```ts
  export const CASH_FLOW_PERIODS = ['thisMonth', 'lastMonth', '3m', '12m', 'ytd', 'lastYear'] as const
  export type CashFlowPeriod = (typeof CASH_FLOW_PERIODS)[number]
  export function resolveCashFlowPeriod(value: string | undefined): CashFlowPeriod   // unknown → '12m'
  export function cashFlowWindow(period: CashFlowPeriod, today: string): { start: string; end: string; months: string[] }
  export const OVERLAP_DAYS = 3
  export const QUIET_ACCOUNT_DAYS = 60
  export type BankOutflow = { date: string; currency: 'KRW' | 'USD'; amount: number; category: string; converted: number | null } // converted: display currency, null without a rate
  export type IncomeMonth = { month: string; earned: number; financial: number; other: number; reimbursement: number } // display currency
  export type StatementReach = { account: string; reach: string }  // 'YYYY-MM-DD'
  export type ExpenseKey = 'tax' | 'consumption' | 'rent' | 'insurance' | 'loan' | 'household'
  export type CashFlowMonth = {
    month: string
    income: number
    incomeParts: { earned: number; financial: number; other: number; householdExcess: number }
    expenses: number | null                       // null when consumption is unavailable
    expenseParts: Record<ExpenseKey, number | null>  // consumption already net of reimbursement, plus living and card_bill
    leftOver: number | null
    complete: boolean                             // month end <= completeThrough
  }
  export type CashFlowResult = {
    months: CashFlowMonth[]                       // the window's months, ascending
    totals: { income: number; expenses: number | null; leftOver: number | null; incomeParts: CashFlowMonth['incomeParts']; expenseParts: CashFlowMonth['expenseParts'] }
    completeThrough: string | null
    quietAccounts: StatementReach[]
    unclassified: { count: number; amount: number }  // display currency, in the window
    pendingHousehold: number
    droppedOverlaps: number
    missingFx: number
  }
  export function cashFlow(input: {
    window: { start: string; end: string; months: string[] }
    today: string
    display: 'KRW' | 'USD'
    income: IncomeMonth[]
    outflows: BankOutflow[]                        // every category; the function picks
    spending: { rows: SpendingViewRow[]; rates: ReadonlyMap<string, SpendingFxRate>; asOf: string | null } | null  // null = unavailable
    household: HouseholdMonth[]                    // amounts native; converted with `householdRate`
    householdRate: (currency: 'KRW' | 'USD', month: string) => number | null
    statements: StatementReach[]
  }): CashFlowResult
  ```
- Rules the tests pin:
  - Consumption per month = ledger `purchase` + `refund` by `activityDate` (sign and conversion exactly as `sumSpendingWindow`), minus dropped overlaps, plus outflows `living` + `card_bill`, minus `IncomeMonth.reimbursement`.
  - Overlap: a ledger `purchase` with the same currency, the same amount in minor units (`Math.round(amount * 100)` for USD, `Math.round(amount)` for KRW) and `postedDate` within `OVERLAP_DAYS` of an outflow in `BANK_OUTFLOW_COUNTED` is dropped; each ledger row and each outflow pairs at most once, nearest date first.
  - `tax`, `rent`, `insurance`, `loan` come from outflows; `household` from `HouseholdMonth.unreturned`; `householdExcess` from `excessIncome`; `pendingHousehold` sums `pending` across the window.
  - `card_payment`, `purchase`, `transfer`, `household` outflows add nothing; `unclassified` adds only to `unclassified`.
  - `completeThrough` = the earliest of `spending.asOf` (when present) and the reach of each statement whose reach is no more than `QUIET_ACCOUNT_DAYS` before the newest reach; the others are `quietAccounts`. No statements and no `asOf` → `null`.
  - Spending `null` → `expenses`, `leftOver`, `expenseParts.consumption` are `null`; the other parts still compute.

- [ ] **Step 1: Write the failing tests**
  - `windows`: with today `2026-12-07`: `thisMonth` → `['2026-12']`; `lastMonth` → `['2026-11']`; `3m` → `2026-10..2026-12`; `12m` → `2026-01..2026-12`; `ytd` → `2026-01..2026-12`; `lastYear` → `2025-01..2025-12`. With today `2026-01-15`, `lastMonth` → `['2025-12']` and `ytd` → `['2026-01']`.
  - `resolveCashFlowPeriod`: `undefined` and `'bogus'` → `'12m'`.
  - `left over is income minus expenses, signed`: one month, earned 5000, ledger purchase −2000, outflow rent 1500 → `leftOver === 1500`; with rent 4000 → `leftOver === -1000`.
  - `a card bill counts, a card payment does not` (Review Focus 2): ledger purchase −300, outflows `card_payment` 300 and `card_bill` 200 → consumption 500.
  - `reimbursement reduces consumption`: purchase −1000, reimbursement 400 → consumption 600, and income does not include the 400.
  - `an overlapping ledger purchase is dropped once`: USD outflow `insurance` 120.00 on 2026-03-03 and ledger purchase −12000 minor on 2026-03-05 → insurance 120, consumption 0, `droppedOverlaps === 1`; a second identical ledger purchase stays in consumption.
  - `household parts`: `HouseholdMonth` unreturned 700, excessIncome 50, pending 30 → expenseParts.household 700, incomeParts.householdExcess 50, `pendingHousehold === 30`.
  - `unclassified is a gap, not an expense`: outflow `unclassified` 900 → expenses unchanged, `unclassified` `{ count: 1, amount: 900 }`.
  - `a quiet account does not hold back the date` (Review Focus 4): statements reach `2026-11-30`, `2026-11-20`, `2026-06-30`; asOf `2026-11-25` → `completeThrough === '2026-11-20'`, `quietAccounts` holds the June one; month `2026-12` has `complete === false`, `2026-11` has `complete === false` (its end is after 2026-11-20), `2026-10` `true`.
  - `spending unavailable`: `spending: null` → `totals.expenses === null`, `totals.leftOver === null`, `expenseParts.rent` still a number, `totals.income` a number.
  - `a row without a rate is left out and counted`: outflow with `converted: null` → not in any part, `missingFx === 1`.

- [ ] **Step 2: Run to verify they fail.** Run: `pnpm exec tsx --test tests/cash-flow.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement** `lib/domain/cash-flow.ts`. Reuse the conversion helper from `lib/domain/spending-window.ts` by exporting its `inDisplay` (rename to `spendingRowInDisplay`) rather than copying it.
- [ ] **Step 4: Run** the new test and `tests/spending-window.test.ts`. Expected: PASS.
- [ ] **Step 5: Commit** — `git commit -m "Combine income, consumption and bank outflows into cash flow months"`

### Task 6: Cash flow adapter

**Files:**
- Create: `lib/adapters/cash-flow.ts`
- Test: `tests/cash-flow-adapter.test.ts` (database built the way `tests/cash-inflow-adapter.test.ts` builds one)

**Interfaces:**
- Consumes: `cashFlow`, `cashFlowWindow`, `householdPool` (Tasks 4–5); `getCashInflow`, `portfolioToday`, the portfolio `db()` connection from `lib/adapters/portfolio-db.ts`; `loadSpendingPilot` (`lib/adapters/spending-view.ts`); `readSpendingFxRates` (`lib/adapters/spending-fx.ts`).
- Produces:
  ```ts
  export type CashFlowRead = CashFlowResult & {
    period: CashFlowPeriod
    window: { start: string; end: string; months: string[] }
    spendingState: 'available' | 'notPublished' | 'unreadable'
    unclassifiedGroups: { account: string; description: string; currency: string; count: number; amount: number }[]  // amount native; the 20 largest by converted amount
  }
  export function getCashFlow(period: CashFlowPeriod, display: DisplayCurrency, now?: Date): CashFlowRead
  ```
  - Income months: `getCashInflow('month', display, now, 'All', { range: '24m' }).periods` mapped to `IncomeMonth` (`earned = salary + bonus + expense`, `financial = dividend + interest`, `other`, `reimbursement`). 24 months always cover every period, including `lastYear` in December.
  - Outflows: `bank_outflows` rows with `converted` from the row's `usd_krw_rate` (KRW display: USD × rate; USD display: KRW ÷ rate; same currency: as is; no rate: null).
  - Household: `household_flows` → `householdPool(flows, today)`; `householdRate` uses the latest `usd_krw_rate` dated on or before the month's end from `bank_inflows`/`bank_outflows`, or the FX table `getCashInflow` uses; pick whichever this file can already reach and say which in a comment.
  - Statements: one `StatementReach` per `(institution, account)` in `cash_balances` with `derived = 0`: `max(period_end)` from `bank_statement_coverage` when it has rows, else `max(as_of_date)`.
  - Spending: `loadSpendingPilot()`: `available` → rows, rates, `asOf: publicationDate ?? null`; `disabled` → `null` with `notPublished`; `unavailable` → `null` with `unreadable`.

- [ ] **Step 1: Write the failing tests**
  - `reads all sources into one result`: a database with one salary inflow, one `rent` outflow and one `unclassified` outflow in the current month, one statement coverage row; spending disabled → `income` > 0, `expenseParts.rent` equals the outflow, `expenses === null`, `spendingState === 'notPublished'`, `unclassifiedGroups.length === 1` (Review Focus 5).
  - `household flows reach the pool`: one `household_flows` `out` row 90 days before `now` → `expenseParts.household` equals its amount in the window that holds that month.

- [ ] **Step 2: Run to verify they fail.** Run: `pnpm exec tsx --test tests/cash-flow-adapter.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement `getCashFlow`.**
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** — `git commit -m "Read cash flow sources into one result"`

### Task 7: The /cash-flow page

**Files:**
- Create: `app/cash-flow/page.tsx`, `lib/ui-copy/pages/cashFlow.ts`
- Modify: `lib/ui-copy/pages/index.ts` (register `cashFlow`), `lib/ui-copy/pages/sidebar.ts` (an entry after `/spending` in both languages, not `localPilot`), `lib/page-names.ts` (`'/cash-flow'` after `'/spending'` in `ROUTE_HREFS`)
- Test: `tests/page-names.test.ts` covers the route registration; `pnpm ui:guardrails` covers copy rules.

**Interfaces:**
- Consumes: `getCashFlow`, `CashFlowRead` (Task 6); `resolveCashFlowPeriod`, `CASH_FLOW_PERIODS` (Task 5).

Layout follows the spec's sketch and `app/cash-inflow/page.tsx`'s building blocks: `PageHeader`, `LinkChips` for periods (query `period=`), `KpiBand`/`StatStrip` for the three figures, `StackedBarChart` from `@/components/charts` or the bar component `/spending` uses for the monthly view, `Card` sections for parts, `Callout` for gaps, `DataTable` for the unclassified list. Account labels go through `maskAccountLabel`. Signs and tones via `fmtSigned` and `signTone` from `lib/tone`.

Copy keys (en / ko), exact titles:
- route name: `Cash Flow` / `현금 흐름`
- periods: `This month / Last month / Last 3 months / Last 12 months / This year / Last year` — `이번 달 / 지난달 / 최근 3개월 / 최근 12개월 / 올해 / 작년`
- figures: `Income / Expenses / Left over` — `수입 / 지출 / 남은 돈`
- expense parts: `Taxes paid / Consumption / Rent / Insurance / Loan repayments / Sent to family, not returned` — `납부한 세금 / 소비 / 월세 / 보험료 / 대출 상환 / 가족에게 보낸 돈(돌아오지 않음)`
- income parts: `Earned income / Financial income / Other` — `근로소득 / 금융소득 / 기타`; `householdExcess` folds into Other with an info note.
- gap texts (functions of formatted values): complete-through, quiet accounts, unclassified outflows ("left over may be smaller by up to …"), pending household ("may still come back"), dropped overlaps, missing rates, spending not published / unreadable, recent months may still change.
- an info text that states the definitions: take-home pay, withheld tax on neither side, own transfers excluded, loan repayments in full, reimbursements reduce consumption, and that outflow rules live in `bankOutflowRules`.

- [ ] **Step 1: Add the route and copy;** run `pnpm exec tsx --test tests/page-names.test.ts` — Expected: PASS.
- [ ] **Step 2: Build the page.**
- [ ] **Step 3: Static checks.** Run: `pnpm typecheck && pnpm lint && pnpm ui:guardrails` — Expected: all pass (in a `.claude/worktrees` checkout, apply the lint workaround from `docs/` or memory if `pnpm lint` fails for path reasons, and say so).
- [ ] **Step 4: Look at it.** Start the dev server with the seeded sample database (`scripts/seed-sample.mjs`), open `/cash-flow` in both languages, every period, desktop and phone width, light and dark. Confirm: the sign and tone of left over, incomplete months marked, the unclassified warning links to its list, no horizontal scroll at phone width.
- [ ] **Step 5: Full suite.** Run: `pnpm test` — Expected: PASS.
- [ ] **Step 6: Commit** — `git commit -m "Add the cash flow page: income, expenses and what was left"`

---

## Not in this plan

Overview alignment (spec § Phases 3) is a follow-up: decide whether the Overview's income-and-spending card adopts this expense definition and the left-over figure. Writing the owner's real `bankOutflowRules` is the maintainer's rollout on the laptop's `data/manual-mappings.json`, after Task 2 ships and the unclassified list shows what needs rules.

The spec's `card_payment` sanity check (spec § Bank outflows: warn when a `card_payment` rule matches a card whose purchases have no ledger activity in the same months) is not done in this plan. It is a follow-up: until it lands, a `card_payment` rule written for a card the ledger does not hold drops that card's spending from consumption without a warning.
