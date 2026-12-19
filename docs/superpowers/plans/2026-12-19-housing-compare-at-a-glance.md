# Jeonse vs Monthly Rent at a Glance Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The compare tab opens on a table of what a jeonse costs a month by deposit and return, and its listing calculator shows four fields with the rest folded away.

**Architecture:** A pure function in `lib/housing/compare.ts` turns per-deposit funding into the table, reusing the existing cost lines. `lib/housing/params.ts` gains the default return and a check for changed detailed conditions. The page plans one funding per deposit with the cash raise planner, as it already does for a listing, and renders the table above a slimmed form.

**Tech Stack:** Next.js 15 server components, TypeScript, node:test via tsx.

**Spec:** `docs/superpowers/specs/2026-12-19-housing-compare-at-a-glance-design.md`

## Global Constraints

- Copy through `defineCopy({ en, ko })` in `lib/ui-copy/pages/housing.ts`; no English words in Korean copy (guardrail G12).
- Tables use `DataTable` with a caption (F6); layout through `CardRow`/`KpiBand` (G4); tone by lookup or `signTone`, never a ternary (G5).
- URL keys of the compare form do not change.
- Repository text in English; fixtures use invented values only.
- Checks: `pnpm typecheck`, `pnpm lint`, `pnpm ui:guardrails`, `pnpm test` (Node 22 on PATH).

## Review Focus

- A deposit at or below the saved loan: nothing to fund, so the cell is loan cost only and never partial for funding.
- A deposit the portfolio cannot fully fund: the cell is partial and says so.
- No rent the cash flow covers (null): no cell is marked, and the line says it is unknown.
- A submitted form carries every detailed field in the URL: the disclosure opens only when a value differs from its default, not merely because the key is present.
- The table must not depend on the listing inputs: entering a listing does not change the table.

---

### Task 1: The table model

**Files:**
- Modify: `lib/housing/compare.ts`
- Test: `tests/housing-compare.test.ts`

**Interfaces:**
- Produces: `GLANCE_DEPOSITS_KRW = [300_000_000, 500_000_000, 700_000_000, 1_000_000_000] as const`, `GLANCE_RETURNS_PCT = [3, 5, 7] as const`, `glanceLoanKrw(p: CompareParams, depositKrw: number): number` (the saved loan, capped at the deposit), and
  `jeonseAtAGlance(p: CompareParams, funding: ReadonlyMap<number, Funding>, ceilingKrw: number | null): GlanceRow[]` with
  `GlanceRow = { depositKrw: number; cells: { returnPct: number; monthlyKrw: number; partial: boolean; aboveCeiling: boolean }[] }`.
  Each cell is the jeonse `OptionCost` from the existing `costs()` with `depositKrw` and the capped loan set on `p`, `rentKrw: 0`, and an empty monthly-rent funding. `aboveCeiling` is `ceilingKrw != null && monthlyKrw > ceilingKrw`.

- [ ] **Step 1: Write the failing tests** — `the table has a row per deposit and a cell per return`; `a cell is the jeonse cost with nothing to compare against` (equals `compareHousing({...P, depositKrw, rentKrw: 0, wolseDepositKrw: 0}, f, empty).jeonse.monthlyKrw`); `a higher return costs more when holdings are sold`; `a deposit at or below the loan is loan cost only` (loan capped; funding of 0 is not partial); `short funding marks the cell partial`; `cells above the ceiling are marked, and none with no ceiling`.
- [ ] **Step 2: Run** `npx tsx --test tests/housing-compare.test.ts`. Expected: FAIL, `jeonseAtAGlance` not exported.
- [ ] **Step 3: Implement** the constants, `glanceLoanKrw` and `jeonseAtAGlance` in `lib/housing/compare.ts`, reusing `costs()`.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(housing): price a jeonse as monthly rent by deposit and return`.

### Task 2: Defaults and the detailed conditions check

**Files:**
- Modify: `lib/housing/params.ts`
- Test: `tests/housing-params.test.ts`

**Interfaces:**
- Produces: `DEFAULT_RETURN_PCT = 5` (the `e` default), and `detailsChanged(params: CompareParams, settings: HousingSettings, today: string): boolean`, true when any of loan, loan rate, official rate, taxable base, loan tax, conversion, cash rate, years, insurance, loss allowance, keep back or move-in date differs from `parseCompareParams({}, settings, today)`.

- [ ] **Step 1: Write the failing tests** — update `compare defaults come from settings` to expect a return of 5; add `details are unchanged with no query, or with every key at its default` (a query built by `compareHref(defaults, { depositKrw, rentKrw })`); `a changed detail is reported` (e.g. `T: '3'`, `tax: '0'`, a later `by`).
- [ ] **Step 2: Run** `npx tsx --test tests/housing-params.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** in `lib/housing/params.ts`.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(housing): default the expected return to 5% and tell changed details apart`.

### Task 3: The page

**Files:**
- Modify: `app/housing/compare/page.tsx`, `lib/ui-copy/pages/housing.ts`
- Test: `tests/housing-page.test.ts`

**Interfaces:**
- Consumes: Task 1 and Task 2 exports; `fundingFrom`, `buildCashRaisePlans`, `getCashRaiseInput` as the page uses them now.
- Produces: copy keys `compare.glance.{title, intro, deposit, at(pct), ceiling(amount), ceilingNone, above, assumptions(years), partial}` and `compare.form.{listing, details}` in both languages.

- [ ] **Step 1: Write the failing test** — `the glance copy exists in both languages` asserting each new key is a non-empty string, `at('5.0')` contains `5.0`, and `ceiling('₩1')` contains `₩1`.
- [ ] **Step 2: Run** `npx tsx --test tests/housing-page.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the copy; then the page: a `Glance` card above the form (a `DataTable` with a caption, deposit rows, return columns, the partial badge and the above-ceiling marker per cell, then the ceiling line, the existing `ReferenceReturn` and the assumptions line); the form under a `listing` heading showing `D`, `d`, `R`, `e`, with every other field inside a `Disclosure` (`summary = copy.form.details`, `defaultOpen = detailsChanged(...)`). Funding per deposit uses one `getCashRaiseInput` and the same exclusions-error handling as today; the ceiling comes from the existing `getHousingBases` + `rentCapacity` call, moved so the table and the listing result share it.
- [ ] **Step 4: Run** `pnpm typecheck && pnpm ui:guardrails && npx tsx --test tests/housing-*.test.ts`. Expected: all pass.
- [ ] **Step 5: Check** `pnpm dev` in sample mode: `/housing/compare` with no query shows the table, and a listing query still shows the comparison. Commit `feat(housing): open the compare tab on the table, with the listing form slimmed`.
