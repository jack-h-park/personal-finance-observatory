# Cash Inflow Financial Income Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Show financial income in the `/cash-inflow` lead card and name the dividends-plus-interest filter after it.

**Architecture:** The adapter adds group totals; a pure function picks the parts per filter; the page renders them in the existing `KpiBand`.

**Spec:** `docs/superpowers/specs/2026-12-06-cash-inflow-financial-income-design.md`

## Global Constraints

- Repository text is English; Korean appears only in the `ko` UI copy.
- The URL value `category=investment` keeps working.
- Tests use invented data only.

## Review Focus

- A total of zero or below: no share is shown, no divide by zero.
- A group with nothing in the previous window: no change is shown.

### Task 1: Group totals, parts per filter, filter order

**Files:** `lib/adapters/portfolio-db.ts`, `lib/cash-inflow-format.ts`, `tests/cash-inflow-filter.test.ts`

**Produces:** `totals.groups: Record<'earned' | 'financial', { amount: number; change: number | null }>`; `cashInflowSummaryKeys(filter)`.

- [x] Failing tests for the group totals, the parts table of the spec and `investment` following `nonEarned` in `CASH_INFLOW_FILTERS`
- [x] Implement; tests pass

### Task 2: Lead card and copy

**Files:** `app/cash-inflow/page.tsx`, `lib/ui-copy/pages/cashInflow.ts`, `components/layout.tsx`

- [x] Relabel to financial income (`en`, `ko`), add the share hint and the not-a-tax-figure note
- [x] Render the parts in `KpiBand`, with a five-column variant
- [x] `pnpm test`, `pnpm typecheck`, `pnpm lint`, `pnpm ui:guardrails`, then check the page in the browser
