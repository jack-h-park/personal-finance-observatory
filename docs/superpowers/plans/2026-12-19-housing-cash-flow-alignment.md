# Affordable rent aligned with Cash Flow: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make `/housing` lead with the rent the cash flow covers, using Cash Flow's income and expense figures, and add an ordinary-month figure.

**Architecture:** A pure `rentCapacity` in `lib/housing/affordable.ts` works on a list of months; `lib/adapters/housing-income.ts` builds the months for each basis from `getCashFlow('12m')`, `getCashInflow` and the 2023 attribution rows; the page and the compare tab render the result.

**Tech Stack:** Next.js 15 server components, TypeScript, better-sqlite3, node:test via tsx.

**Spec:** `docs/superpowers/specs/2026-12-19-housing-cash-flow-alignment-design.md`

## Global Constraints

- Repository is public: invented fixture values only, no personal amounts, employer or pay-item names.
- Copy through `defineCopy({en, ko})`; every top-level key read; no English words in Korean copy (G12); tones by `signTone` (G5); layout by `CardRow`/`KpiBand` (G4); every DataTable has a caption (F6).
- Names match `/cash-flow`: Income/수입, Expenses/지출, Earned income/근로소득, Financial income/금융소득, Other/기타.

## Review Focus

- No complete Cash Flow month (no statement reach): the recent basis still counts the months before the current one.
- No spending snapshot and nothing entered: no rent figure, a notice, never ₩0.
- Expected spending entered: it replaces Cash Flow's expenses in every month and in the averages.
- A year with no salary month at all: no ordinary-month figure.
- Expenses above income: the rent figure is negative and printed with its sign, and the page says nothing is covered.

---

### Task 1: Month-by-month 2023 attribution

**Files:** Modify `lib/housing/income.ts`; Test `tests/housing-income.test.ts`

**Interfaces:**
- Produces: `attributionYearEarned(rows, year, rule)` now also returns `months: { month: string; earned: number; salary: number }[]` (the 12 months of `year`, ascending). Earned counts `salary`, `bonus` and `expense` rows, as Cash Flow's earned income does. A matching row in the rule's month of `year` is left out of that month; a matching row in the rule's month of `year + 1` is added to the rule's month of `year`.

- [ ] Tests: `the 2023 months keep the incentive's timing` (January = salary + holiday bonus + next year's incentive; the shifted-out one gone); `expense payouts count as earned income, as on Cash Flow` (replaces the old "never earned" test); twelve months always present.
- [ ] Run `pnpm exec tsx --test tests/housing-income.test.ts`, expect FAIL, implement, expect PASS, commit.

### Task 2: `rentCapacity`

**Files:** Rewrite `lib/housing/affordable.ts`; Rewrite `tests/housing-affordable.test.ts`

**Interfaces:**
- Produces: `type CapacityMonth = { month: string; earned: number; salary: number; financial: number; expenses: number | null; counted: boolean }` and `rentCapacity(months, { ratioPct, expectedSpendKrw }): Capacity` with `months` (each with `income`, `expenses` after any override, `available`), `countedMonths`, `earnedKrw`, `financialKrw`, `incomeKrw` (null when counted earned income sums to 0), `expensesKrw`, `expensesSource: 'entered' | 'cashFlow' | 'none'`, `availableKrw`, `ordinaryKrw` (median salary of counted months with salary, plus financial, less expenses), `bonusShareKrw`, `shareCeilingKrw`. Averages are over counted months; expenses over counted months with a figure. Also `mean(values)` and keeps `wonOrEmpty`. `affordableRent` and `actualMonthlySpending` are removed.
- [ ] Tests: averages over counted months only; entered spending replaces every month; no expenses and nothing entered gives null rent figure and source `none`; ordinary month is the median salary month; no salary month gives null ordinary; expenses above income give a negative rent figure; no earned income gives null income.
- [ ] Fail, implement, pass, commit.

### Task 3: `getHousingBases`

**Files:** Modify `lib/adapters/housing-income.ts`; Rewrite `tests/housing-income-adapter.test.ts`

**Interfaces:**
- Consumes: `getCashFlow` and `CashFlowDeps` from `lib/adapters/cash-flow`, `getCashInflow`, `getCashInflowRows`, Task 1.
- Produces: `getHousingBases(now, settings, deps?: CashFlowDeps): HousingBases` with `recent: CapacityMonth[]` (Cash Flow's 12 months; earned and financial from its income parts; expenses = expenses less rent; counted = complete, or before the current month when no source reports a complete date), `korea: CapacityMonth[]` (Task 1 months, financial and expenses = recent counted averages, all counted), `koreaInfo` (`salaryMonths`, `partial`, `ruleSet`, `shiftedOutKrw`, `shiftedInKrw`), `parts` (recent counted monthly averages: `other` income and `tax`, `consumption`, `insurance`, `loan`, `household`, `rent`), `spendingState`. `getHousingIncome` is removed.
- [ ] Tests on an invented database: Cash Flow's figures reach the recent months; rent is taken out of expenses; the 2023 months carry the recent averages; the incentive rule moves the incentive within the year; no complete date counts the months before the current one.
- [ ] Fail, implement, pass, commit.

### Task 4: Page, copy and compare tab

**Files:** Rewrite `app/housing/page.tsx` and the `affordable` copy in `lib/ui-copy/pages/housing.ts`; modify `app/housing/compare/page.tsx` and its `breakEven.ceiling*` copy; update `tests/housing-page.test.ts`.

- Layout from the spec: lead card (basis control, three figures: income, expenses without rent, rent the cash flow covers, with ordinary-month, bonus-share and share-of-income lines and the expense-source note), `StackedBarChart` of income and expenses by month, by-month table, income and expense parts cards linking to Cash Flow pages, both-bases table, 2023 notices.
- Compare quotes `availableKrw` of the 2023 basis with the settings' expected spending.
- [ ] Copy tests (shape, the expense-source notes name their source); `pnpm typecheck`, `pnpm lint`, `pnpm ui:guardrails`, `pnpm test`; commit.

### Task 5: Live check

- [ ] Sample-mode dev server: both bases, entered and not-entered spending; host check after release.
