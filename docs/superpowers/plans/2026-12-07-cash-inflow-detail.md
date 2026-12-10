# Cash Inflow Drill-down Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the period drill-down say what made the period large.

**Spec:** `docs/superpowers/specs/2026-12-07-cash-inflow-detail-design.md`

## Global Constraints

- Repository text is English; Korean appears only in `ko` UI copy. Tests use invented data.
- At 375 px at most three or four columns, no page-level horizontal scroll.

## Review Focus

- A total of zero or below: no share, no divide by zero.
- A dividend with neither name nor code stays its own labelled group.

### Task 1: Grouping and names

**Files:** `lib/cash-inflow-detail.ts`, `lib/adapters/portfolio-db.ts`, `tests/cash-inflow-detail.test.ts`

**Produces:** `groupCashInflowRows(rows, names)`, `cashInflowCountrySplit(rows)`, `getSecurityNames()`, `CashInflowRow.country`.

- [ ] Failing tests, implement, tests pass

### Task 2: Panel

**Files:** `app/cash-inflow/page.tsx`, `lib/ui-copy/pages/cashInflow.ts`

- [ ] Summary, sortable list, folded row detail
- [ ] Chart segments by account country (`cashInflowChartSegments`, `tests/cash-inflow-segments.test.ts`)
- [ ] `pnpm test`, `pnpm typecheck`, `pnpm lint`, `pnpm ui:guardrails`, browser check at 375 and 1280 px
