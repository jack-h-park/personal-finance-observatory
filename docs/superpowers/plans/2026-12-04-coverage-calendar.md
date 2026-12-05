# Source Coverage Calendar Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A month-by-month coverage grid per account (investments, banks/CMA, crypto) on `/data-ops` and `/accounts`, plus the same projection as JSON from a `sources:calendar` CLI, computed only from period metadata the extractors and ingest already record.

**Architecture:** One pure helper (`buildCoverageCalendar`) turns a flat list of per-account periods into month cells with six statuses. One adapter (`getCoveragePeriods`) gathers those periods from the existing sources: `as-of.json` receipts, `bank_statement_coverage`, `source_coverage_confirmations` and the crypto activity file, with the same grouping and retired-account exclusion the supplementary adapter uses. A server component renders the grid; the two pages and the CLI are thin callers. Nothing writes, nothing opens an original document, nothing changes an existing status.

**Tech Stack:** Next.js app router (server components), TypeScript, better-sqlite3 (read-only), `node:test` via `tsx --test`, `defineCopy` bilingual copy modules, `lib/tone.ts` tone tables.

**Spec:** `docs/superpowers/specs/2026-12-03-coverage-calendar-design.md` (its "Decisions taken while writing" section is binding). At planning time the spec is untracked; if `git status` still lists it, Task 1's commit adds it alongside this plan.

## Global Constraints

- Repository text is English: code, comments, tests, commit messages. Korean appears only as UI copy strings in the `ko` half of `lib/ui-copy/pages/coverageCalendar.ts` and as data literals a reader must match (the Bithumb scope strings in test fixtures).
- Guardrail G12 fails on any Latin word of two or more letters inside a `ko` copy string unless it is in `KO_LATIN_ALLOW` (`scripts/ui-guardrails.mjs:648`); the plan's Korean strings use only `CMA` from that list. G9 fails on a date formatted without the page language: every month label goes through `fmtMonth(month, language, …)` and every date through `fmtDate(value, language)`.
- `scripts/ui-guardrails.baseline.json` is `{}`: every counted check has zero hits today and may not gain one. In components: no English or Korean literals (G2, G3), no `grid-cols-*` (G4), no inline tone ternary (G5), no `—`/`n/a` literal (G6, use copy), no raw enum in a `Badge` (G13). In `lib/` outside `lib/cli/` and `lib/ui-copy/`: no Korean sentences (G15).
- `tests/copy-registry.test.ts` fails when a top-level key of a copy module is read nowhere under `app/`, `components/` or `lib/` (outside `lib/ui-copy`). The copy module therefore lands in the same task as the component that reads every key.
- Commit messages and PR text carry no real account numbers, amounts or dates from the maintainer's data. Fixtures use invented institutions, labels, file names and round dates.
- Only the first eight hex characters of a SHA-256 leave the adapter; file names leave it through `maskFileName` (`lib/cli/sources-status.ts:30`); the page masks row labels with `maskAccountLabel`.
- No new table, generated file, extraction, network request, form or button. Existing `status`, `action`, `historyGap`, `freshnessStatus` and summary counts are unchanged; the only edits to existing readers are additive fields.
- Per task: `pnpm typecheck` and the task's test file (`pnpm exec tsx --test tests/<file>`). At the end, once: `pnpm test` (needs the checkout's `.venv` for the Python extractor tests: `make python-env` once per checkout), `pnpm typecheck`, `pnpm lint`, `pnpm ui:guardrails`, `pnpm build`. In a `.claude/worktrees` checkout `pnpm lint` and the dev server can fail for reasons unrelated to this change (see the worktree memory); report, do not fix.
- Dates are `YYYY-MM-DD` strings; day arithmetic is UTC on those strings, as `cryptoStatementCoverageEnd` and the supplementary gap loop already do. Months are `YYYY-MM`.
- `today` is the portfolio's day in America/Los_Angeles: `portfolioToday()` (`lib/adapters/portfolio-db.ts:1748`) on pages, `todayLosAngeles()` (`lib/cli/common.ts`) in the CLI.

## Review Focus

1. A declared period whose end is after `today` (a mistyped future end in `as-of.json`; `readStatementPeriodEvidence` does not check `today`). Expected: no day after `today` is in range, so no month beyond the current one is credited and the current month counts only days up to `today`. Test in Task 1 (`a period ending after today credits nothing past today`).
2. `historyFrom` after `today`, or not a date. Expected: a future start leaves every month `outside` with `expectationRecorded: true`; a malformed value in the account map is ignored (as the supplementary gap loop ignores it with `strictIsoDate`). Tests in Task 1 (`a historyFrom after today puts every month outside`) and Task 3 (`a malformed historyFrom in the map is ignored`).
3. A multi-currency bank account filed as one `cash_balances` series per currency. Expected: one row, named by the map entry, with the periods declared for the group. Test in Task 3 (`a multi-currency account is one row`). Known difference: the supplementary table labels such a row by its first currency series, so the two labels differ by the currency suffix; the identity test in Task 3 is over single-currency rows.
4. An `as-of.json` with no `statementPeriods` block (old generated metadata) or that is not JSON. Expected: no investments rows, bank and crypto rows unaffected, no throw. Test in Task 3 (`old metadata without statementPeriods yields no investments rows`).
5. `today` on the first day of a month. Expected: the current month has one day in range; a period through the last day of the previous month leaves it `missing`, not `partial`. Test in Task 1 (`the first day of a month has one day in range`).

---

### Task 1: Pure helper `buildCoverageCalendar`

**Files:**
- Create: `lib/application/coverage-calendar.ts`
- Test: `tests/coverage-calendar.test.ts`

**Interfaces:**
- Consumes: `strictIsoDate(value: unknown): string | null` from `lib/domain/assets/query-coverage.ts`. Nothing else: no I/O, no clock, no config, no import from `lib/tone.ts` (tone imports this module's types).
- Produces (every later task imports these names from `@/lib/application/coverage-calendar`):

```ts
export const COVERAGE_WINDOWS = [12, 24, 36] as const
export type CoverageWindow = (typeof COVERAGE_WINDOWS)[number]
export const DEFAULT_COVERAGE_WINDOW: CoverageWindow = 24
/** `?months=` as a window: 12, 24 or 36; anything else (absent, repeated, text) is 24. A repeated param reads its first value. */
export function resolveCoverageWindow(value: string | string[] | undefined): CoverageWindow

export const COVERAGE_GROUPS = ['investments', 'bankCma', 'crypto'] as const
export type CoverageGroup = (typeof COVERAGE_GROUPS)[number]
export type CoverageBasis = 'declared' | 'confirmed'
export type CoverageReceiptState = 'declared' | 'conflicting' | 'unavailable'
export type CoveragePeriod = { start: string | null; end: string; basis: CoverageBasis; source: string; sha256Prefix?: string }
export type CoverageCalendarRowInput = {
  id: string; group: CoverageGroup; label: string
  periods: CoveragePeriod[]; receiptState: CoverageReceiptState; disputedSources: string[]
  historyFrom?: string; retiredOn?: string
}
export type CoverageCalendarInput = { rows: readonly CoverageCalendarRowInput[] }
export type CoverageCalendarOptions = { today: string; months: CoverageWindow }

export const COVERAGE_MONTH_STATUSES = ['covered', 'partial', 'missing', 'conflicting', 'outside', 'unavailable'] as const
export type CoverageMonthStatus = (typeof COVERAGE_MONTH_STATUSES)[number]
export type CoverageCell = { month: string; status: CoverageMonthStatus; sources: CoveragePeriod[]; coveredDays: number; daysInRange: number }
export type CoverageCalendarRow = {
  id: string; group: CoverageGroup; label: string; expectationRecorded: boolean
  receiptState: CoverageReceiptState; disputedSources: string[]; cells: CoverageCell[]
}
export type CoverageCalendar = { months: string[]; rows: CoverageCalendarRow[] }

export function buildCoverageCalendar(input: CoverageCalendarInput, options: CoverageCalendarOptions): CoverageCalendar
/** Runs of consecutive `covered` months as `{ start, end }` in `YYYY-MM` (a single month has `start === end`); `partial` months break a run. Formatting per language is the component's job. */
export type CoveredRun = { start: string; end: string }
export function coveredRuns(row: CoverageCalendarRow): CoveredRun[]
```

Rules the signature does not determine (the implementer writes the body to these):

- `months`: the `options.months` calendar months ending with `today`'s month, ascending. `today` not a strict `YYYY-MM-DD` date → `throw new RangeError('today must be YYYY-MM-DD')`.
- Row validation, in order: `receiptState === 'unavailable'`, or any period whose `end` (or non-null `start`) fails `strictIsoDate`, or any period with `start > end` → every cell `{ status: 'unavailable', sources: [], coveredDays: 0, daysInRange: 0 }`, `expectationRecorded: false`. A null `start` is end-only evidence, not invalid.
- Expected range start: `historyFrom` when present (then `expectationRecorded: true`); otherwise the earliest start among declared periods, where an end-only period's start counts as its `end` (then `expectationRecorded: false`). No periods and no `historyFrom`: every month `outside`, `expectationRecorded: false`.
- Expected range end: the earlier of `retiredOn` (when present) and `today`. A month's `daysInRange` is the count of its days inside `[start, end]`; `daysInRange === 0` → `outside`.
- Covered days: the union of declared periods' days. Then each end-only period `E`, with `P` = the latest declared `end` in the row: if `P` exists and `P >= E.end`, no effect; if `P` exists and `P < E.end`, cover `P + 1 day .. E.end`; if no declared period exists, cover `E.end` only. End-only evidence never covers a day before `P`.
- `coveredDays` counts covered days inside the month's in-range days. `receiptState === 'conflicting'` → every in-range month `conflicting` with `sources: []` and `coveredDays: 0`; otherwise `covered` when `coveredDays === daysInRange`, `missing` when `coveredDays === 0`, else `partial`.
- `sources`: every period (declared or end-only) whose covered span intersects the month's in-range days, in input order; duplicates are distinct entries (the cell shows the count).
- Input is never mutated; output arrays are new.

- [ ] **Step 1: Write the failing tests** in `tests/coverage-calendar.test.ts` (`node:assert/strict`, `node:test`, import from `../lib/application/coverage-calendar`). Shared helpers: `const build = (rows, today = '2026-06-15', months: CoverageWindow = 12) => buildCoverageCalendar({ rows }, { today, months })`, `const row = (over: Partial<CoverageCalendarRowInput>) => ({ id: 'bankCma:Example Bank|Checking', group: 'bankCma', label: 'Example Bank Checking', periods: [], receiptState: 'declared', disputedSources: [], ...over })`, `const declared = (start, end, source = 'statement-****-20260131.pdf') => ({ start, end, basis: 'declared', source, sha256Prefix: 'abcdef12' })`, `const confirmed = (end, source = 'confirm.csv') => ({ start: null, end, basis: 'confirmed', source })`, `const status = (cal, month) => cal.rows[0].cells.find(c => c.month === month)!`. One `test()` per line:
  - `'the window ends with today's month: 12, 24 and 36 months'`: `build([]).months` has length 12, first `'2025-07'`, last `'2026-06'`; `months: 24` → first `'2024-07'`; `36` → first `'2023-07'`; `build([]).rows` deep-equals `[]`.
  - `'an invalid today throws'`: `assert.throws(() => build([], '2026-02-30'), RangeError)` and the same for `'today'`.
  - `'one declared period covers whole months'`: `declared('2026-01-01', '2026-03-31')` → `2026-01`, `02`, `03` `covered` with `coveredDays === daysInRange` (31, 28, 31); `2026-04`, `2026-05` `missing`; `2026-06` `missing` with `daysInRange: 15`; `2025-07`..`2025-12` `outside` with `daysInRange: 0`; `expectationRecorded: false`.
  - `'a period starting mid-month is partial then covered'`: `historyFrom: '2026-01-01'`, `declared('2026-01-15', '2026-02-28')` → `2026-01` `partial` (`coveredDays: 17`, `daysInRange: 31`), `2026-02` `covered`.
  - `'a gap between periods is missing'`: `declared('2026-01-01', '2026-01-31')`, `declared('2026-03-01', '2026-03-31')` → `2026-02` `missing`, `sources: []`.
  - `'historyFrom before the first period makes those months missing; without it they are outside'`: `historyFrom: '2025-10-01'` + `declared('2026-01-01', '2026-01-31')` → `2025-10`, `11`, `12` `missing`, `2025-07`..`09` `outside`, `expectationRecorded: true`; same row without `historyFrom` → `2025-10`..`12` `outside`, `expectationRecorded: false`.
  - `'a historyFrom after today puts every month outside'`: `historyFrom: '2027-01-01'`, `declared('2026-01-01', '2026-01-31')` → every cell `outside`, `expectationRecorded: true`.
  - `'historyFrom with no periods is missing from that month on'`: `historyFrom: '2026-04-01'`, `periods: []`, `receiptState: 'declared'` → `2026-04`, `05`, `06` `missing`; earlier months `outside`.
  - `'retiredOn mid-window ends the expected range'`: `retiredOn: '2026-03-31'`, `declared('2026-01-01', '2026-03-31')` → `2026-01`..`03` `covered`, `2026-04`..`06` `outside`.
  - `'the current month counts days up to today only'`: `declared('2026-06-01', '2026-06-15')` → `2026-06` `covered` (`15/15`); `declared('2026-06-01', '2026-06-10')` → `partial` (`10/15`).
  - `'a period ending after today credits nothing past today'`: `declared('2026-01-01', '2026-12-31')` → `2026-06` `covered` with `daysInRange: 15`; `cal.months.at(-1) === '2026-06'`; no cell has `month > '2026-06'`.
  - `'the first day of a month has one day in range'`: today `'2026-06-01'`, `declared('2026-01-01', '2026-05-31')` → `2026-06` `missing` with `daysInRange: 1`; `2026-05` `covered`.
  - `'overlapping periods union and duplicates both count'`: `declared('2026-01-01', '2026-02-15')`, `declared('2026-02-01', '2026-03-31')` → `2026-02` `covered`, `coveredDays: 28`, `sources.length === 2`; two `declared('2026-01-01', '2026-01-31', 'a.pdf')` / `'b.pdf'` → `2026-01` `covered`, `sources.length === 2`.
  - `'end-only evidence fills forward from the last declared end'`: `declared('2026-01-01', '2026-01-31')`, `confirmed('2026-03-31')` → `2026-02`, `03` `covered`; `status(cal, '2026-02').sources` deep-equals `[confirmed('2026-03-31')]`; `status(cal, '2026-01').sources` deep-equals `[declared(...)]`.
  - `'end-only evidence alone covers one day'`: `confirmed('2026-02-10')` with `historyFrom: '2026-02-01'` → `2026-02` `partial`, `coveredDays: 1`, `daysInRange: 28`; without `historyFrom` → `partial`, `coveredDays: 1`, `daysInRange: 19`, `2026-01` `outside`.
  - `'end-only evidence older than the last declared end has no effect'`: `declared('2026-01-01', '2026-03-31')`, `confirmed('2026-02-15')` → `2026-02` `covered`, `coveredDays: 28`, and `2026-02`..`03` identical to the row without the confirmation.
  - `'a conflicting receipt state discredits every in-range month'`: `receiptState: 'conflicting'`, `disputedSources: ['x.pdf']`, `declared('2026-01-01', '2026-03-31')` → `2026-01`..`06` `conflicting` with `sources: []` and `coveredDays: 0`; `2025-07`..`12` `outside`; `rows[0].disputedSources` deep-equals `['x.pdf']`; `rows[0].receiptState === 'conflicting'`.
  - `'reversed or invalid dates make the whole row unavailable'`: for `declared('2026-03-31', '2026-01-01')`, `declared('2026-02-30', '2026-03-31')`, `confirmed('2026-13-01')`, and `receiptState: 'unavailable'` with a valid period: every cell `{ status: 'unavailable', sources: [], coveredDays: 0, daysInRange: 0 }`, `expectationRecorded: false`; `confirmed('2026-03-31')` alone is not invalid.
  - `'no periods and no historyFrom is outside everywhere'`: `periods: []` → every cell `outside`, `expectationRecorded: false`.
  - `'February and leap years'`: today `'2024-03-15'`, `declared('2024-02-01', '2024-02-29')` → `2024-02` `covered`, `coveredDays: 29`; `declared('2024-02-01', '2024-02-28')` → `partial`, `coveredDays: 28`, `daysInRange: 29`; today `'2023-03-15'`, `declared('2023-02-01', '2023-02-28')` → `2023-02` `covered`, `daysInRange: 28`.
  - `'input is not mutated'`: deep-freeze a row with two periods and a `historyFrom` (freeze every nested object), `const before = structuredClone(rows)`, call `build`, `assert.deepEqual(rows, before)`.
  - `'coveredRuns lists consecutive covered months'`: `historyFrom: '2025-07-01'`, `declared('2025-09-01', '2025-11-30')`, `declared('2026-02-01', '2026-02-28')`, `declared('2026-03-01', '2026-03-10')` → `[{ start: '2025-09', end: '2025-11' }, { start: '2026-02', end: '2026-02' }]`; an all-`outside` row → `[]`.
  - `'resolveCoverageWindow'`: `'12'` → 12, `'36'` → 36, `'24'` → 24, `'18'` → 24, `'abc'` → 24, `undefined` → 24, `['12', '36']` → 12, `[]` → 24.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm exec tsx --test tests/coverage-calendar.test.ts`
Expected: FAIL, module `../lib/application/coverage-calendar` not found.

- [ ] **Step 3: Implement `lib/application/coverage-calendar.ts`** with the exports and rules in the Interfaces block. Day arithmetic: `Date.UTC(y, m - 1, d)` and `/ 86_400_000`; represent covered days per month as a `Set<number>` of day numbers or a boolean array sized to the month; both are fine. Keep the file free of English sentence literals (G15 does not read `lib/application`, but the data layer owns no copy).

- [ ] **Step 4: Run the tests to verify they pass**

Run: `pnpm exec tsx --test tests/coverage-calendar.test.ts && pnpm typecheck`
Expected: every test PASS; typecheck clean.

- [ ] **Step 5: Commit**

```bash
git add lib/application/coverage-calendar.ts tests/coverage-calendar.test.ts docs/superpowers/plans/2026-12-04-coverage-calendar.md
git status --short docs/superpowers/specs/2026-12-03-coverage-calendar-design.md | grep -q '^??' && git add docs/superpowers/specs/2026-12-03-coverage-calendar-design.md
git commit -m "Add the coverage calendar month projection

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

---

### Task 2: Reader additions — disputed sources and crypto statement periods

**Files:**
- Modify: `lib/domain/assets/statement-periods.ts:1-33`
- Modify: `lib/domain/assets/query-coverage.ts` (append after `cryptoStatementCoverageEnd`)
- Test: `tests/statement-period-provenance.test.ts` (append), `tests/query-coverage.test.ts` (append)

**Interfaces:**
- Consumes: the existing `readStatementPeriodEvidence(value, account)` and `cryptoStatementCoverageEnd(value, selection)`; both keep their current behaviour (their existing tests are the regression gate).
- Produces:

```ts
// statement-periods.ts: one additive field.
export type StatementPeriodEvidence = {
  state: 'declared' | 'conflicting' | 'unconfirmed'; periodEnd: string | null; sources: StatementPeriodReceipt[]
  /** Source names whose receipts disagree, sorted. When the extractor marked the entry conflicting and no pair disagrees, every source name in the entry. Empty otherwise. */
  disputedSources: string[]
}

// query-coverage.ts
export type CryptoStatementPeriod = { start: string; end: string; source: string }
/**
 * Every selected document the freshness reader would accept on its own: same venue, account and
 * category; a metrics object; for bithumb_statement the full scope; valid start <= end <= today.
 * A refused document contributes nothing and does not refuse its neighbours; gaps are kept.
 */
export function cryptoStatementPeriods(value: unknown, selection: CryptoStatementSelection): CryptoStatementPeriod[]
```

`CryptoStatementSelection` is already declared in the file (not exported); export it. `source` is the document's `filename` string (empty string when absent). Unknown `category` (not one of the two statement categories), a non-object `value`, a missing `documents` array or an invalid `selection.today` → `[]`.

- [ ] **Step 1: Write the failing tests**
  - Append to `tests/statement-period-provenance.test.ts`, `test('disputed receipts are named, and a conflicting entry with no disputed pair names every source')`: `readStatementPeriodEvidence(metadata('declared', [receipt(), { ...receipt(), end: '2026-07-31' }]), 'Example').disputedSources` deep-equals `['example.pdf']`; `readStatementPeriodEvidence(metadata('conflicting', [receipt('a.pdf'), receipt('b.pdf')]), 'Example').disputedSources` deep-equals `['a.pdf', 'b.pdf']`; `readStatementPeriodEvidence(metadata(), 'Example').disputedSources` deep-equals `[]`; `readStatementPeriodEvidence({}, 'Example').disputedSources` deep-equals `[]`.
  - Append to `tests/query-coverage.test.ts` (its `selection`/`doc` helpers are Robinhood-shaped; add a `bithumbDoc(start, end, filename, scope = { scopeAssets: '전체', scopeTypes: '매수/매도/입금/출금' })` helper beside them), `test('cryptoStatementPeriods accepts documents one at a time and keeps gaps')`: documents for venue `'Bithumb'`, account `'Bithumb main'`: a full-scope `bithumb_statement` `2025-01-01`..`2025-03-31` (`filename: 'bithumb-a.pdf'`), a partial-scope one (`scopeAssets: 'BTC'`) `2025-04-01`..`2025-04-30`, a full-scope one `2025-06-01`..`2025-06-30` (`filename: 'bithumb-c.pdf'`), and a `robinhood_crypto_statement` for another venue. With `today: '2025-07-01'`, category `bithumb_statement` → deep-equals `[{ start: '2025-01-01', end: '2025-03-31', source: 'bithumb-a.pdf' }, { start: '2025-06-01', end: '2025-06-30', source: 'bithumb-c.pdf' }]`; the same input through `cryptoStatementCoverageEnd` is `null` (unchanged behaviour); a document with `periodEnd` after `today` is left out; category `'other'` → `[]`; `today: 'nope'` → `[]`.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm exec tsx --test tests/statement-period-provenance.test.ts tests/query-coverage.test.ts`
Expected: FAIL, `disputedSources` undefined and `cryptoStatementPeriods` not exported. (The provenance file also runs a Python extractor test; it needs the checkout `.venv`. If it cannot run here, run only the new test by name with `--test-name-pattern`.)

- [ ] **Step 3: Implement** both additions. In `readStatementPeriodEvidence`, `unknown()` returns `disputedSources: []`; the main return adds `[...disputed].sort()`, or every `sources[].source` sorted when `entry.state === 'conflicting'` and `disputed` is empty. In `query-coverage.ts`, factor the per-document checks so `cryptoStatementPeriods` and `cryptoStatementCoverageEnd` share them only if the latter's behaviour is byte-identical in its tests; otherwise leave `cryptoStatementCoverageEnd` untouched.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `pnpm exec tsx --test tests/statement-period-provenance.test.ts tests/query-coverage.test.ts tests/query-coverage-adapter.test.ts tests/account-coverage.test.ts && pnpm typecheck`
Expected: PASS (the two adapter tests prove the existing freshness rows are unchanged).

- [ ] **Step 5: Commit**

```bash
git add lib/domain/assets/statement-periods.ts lib/domain/assets/query-coverage.ts tests/statement-period-provenance.test.ts tests/query-coverage.test.ts
git commit -m "Name disputed receipts and list accepted crypto statement periods

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

---

### Task 3: Adapter `getCoveragePeriods()`

**Files:**
- Modify: `lib/adapters/portfolio-db.ts` (insert after `getSupplementaryCoverage`, which ends near line 4950; add imports for `maskFileName` from `@/lib/cli/sources-status` (no cycle: that module imports `@/config`, `@/scripts/coverage-reminder.mjs` and `@/lib/cli/common`, none of which import this adapter) and `cryptoStatementPeriods` from `@/lib/domain/assets/query-coverage`, and `import type { CoverageCalendarRowInput, CoveragePeriod } from '@/lib/application/coverage-calendar'`)
- Test: `tests/coverage-periods-adapter.test.ts`

**Interfaces:**
- Consumes: `db()`, `readJson`, `confirmedSourceCoverage(conn)`, `loadAccountMap`, `bankAccountGroup`, `bankAccountName`, `retiredBankAccounts`, `retiredBrokerageAccounts`, `strictIsoDate`, `portfolioToday`, `readStatementPeriodEvidence` (with `disputedSources` from Task 2), `cryptoStatementPeriods` (Task 2), `maskFileName`. Tables: `cash_balances`, `bank_statement_coverage`, `source_coverage_confirmations`, each behind the same `hasTable` guard the supplementary adapter uses. Files: `path.join(config.stockKrStatementsDir, 'as-of.json')`, `config.stockCryptoActivityPath`, `config.stockAccountMapPath` (an unreadable map → `null`, as in `getSupplementaryCoverage`).
- Produces: `export function getCoveragePeriods(): CoverageCalendarRowInput[]`, rows ordered bankCma (supplementary order), then investments by label, then crypto by label. Rules:
  - **bankCma**: keys `${institution}|${group}` collected in the supplementary adapter's order: `cash_balances` groups (`order by institution, account`), then `bank_statement_coverage` rows and `scope = 'bank', kind = 'transactions'` confirmations not yet seen, then map `bankAccounts` entries not yet seen (skipping the `hana`/`fx` entry when `Hana Bank|USD account` is seen, as the supplementary adapter does). Retired keys (`retiredBankAccounts`) are dropped. `id: \`bankCma:${institution}|${group}\``, `label: \`${institution} ${group}\``. Periods: each `bank_statement_coverage` row for the key as `{ start: period_start (null stays null), end: period_end, basis: period_start == null ? 'confirmed' : 'declared', source: maskFileName(source), sha256Prefix: sha256.slice(0, 8) }`, then each matching confirmation (`institution ===`, `account === group`) as `{ start: null, end: through_date, basis: 'confirmed', source: maskFileName(source), sha256Prefix: sha256.slice(0, 8) }`. Raw date strings pass through unvalidated (the helper decides). `receiptState: periods.length ? 'declared' : 'unavailable'`, `disputedSources: []`, `historyFrom: strictIsoDate(entry?.historyFrom) ?? undefined` from the map entry whose `institution` matches and `bankAccountName(entry) === group`; `retiredOn` never set (retired rows are excluded).
  - **investments**: every key of `statementPeriods.accounts` in `as-of.json`, minus `retiredBrokerageAccounts(map?.brokerageAccounts).has(account)`. `id: \`investments:${account}\``, `label: account`. `evidence = readStatementPeriodEvidence(meta, account)`; periods from `evidence.sources` as `{ start, end, basis: 'declared', source: maskFileName(source), sha256Prefix: sha256.slice(0, 8) }`; `receiptState`: `declared` → `'declared'`, `conflicting` → `'conflicting'`, `unconfirmed` → `'unavailable'`; `disputedSources: evidence.disputedSources.map(maskFileName)`. No `historyFrom` (brokerage entries carry none). Investment-scope confirmations are not read: they belong to US rows, which are out of this version.
  - **crypto**: distinct `(venue, account)` pairs among `documents[]` with `category` in `bithumb_statement` or `robinhood_crypto_statement`. `id: \`crypto:${venue}|${account}\``, `label: account`. Periods: `cryptoStatementPeriods(activity, { venue, account, category, today: portfolioToday() })` for each of the two categories, as `{ start, end, basis: 'declared', source: maskFileName(source) }` (no hash: the crypto reader records none). `receiptState: periods.length ? 'declared' : 'unavailable'`, `disputedSources: []`.
  - No full SHA-256 and no unmasked file name leaves the function.

- [ ] **Step 1: Write the failing test** `tests/coverage-periods-adapter.test.ts` in the style of `tests/query-coverage-adapter.test.ts` (set `process.env` paths, build the SQLite file, then `await import('../lib/adapters/portfolio-db')` inside each test). Fixture (all invented):
  - Tables: `cash_balances(institution text, account text, kind text, as_of_date text, source text)`, `bank_statement_coverage(institution text, account text, source text, period_start text, period_end text, sha256 text)`, `source_coverage_confirmations(scope text, institution text, account text, kind text, through_date text, source text, sha256 text, empty_holdings integer)`.
  - Map: `bankAccounts: [{ institution: 'Example Bank', kind: 'checking', alias: 'Checking', historyFrom: '2025-01-01' }, { institution: 'Example Bank', kind: 'savings', alias: 'Old savings', retiredOn: '2024-06-30' }, { institution: 'Sample Securities', kind: 'cma', alias: 'CMA' }, { institution: 'Example Bank', kind: 'checking', alias: 'Typo', historyFrom: '2025-1-1' }, { institution: 'tossbank', kind: 'fx', accountNumber: '0000-0000-0001', alias: 'Sample FX', multiCurrency: true }]`; `brokerageAccounts: [{ institution: 'mirae', kind: 'general', label: 'Example Securities', accountNumber: '000000001234' }, { institution: 'mirae', kind: 'general', label: 'Closed Securities', accountNumber: '000000005678', retiredOn: '2024-01-01' }]`.
  - `cash_balances`: `('Example Bank','Checking','deposit','2025-03-31','x')`, `('Example Bank','Old savings','deposit','2024-03-31','x')`, `('Sample Securities','CMA','cma','2025-03-31','x')`, `('Example Bank','Typo','deposit','2025-03-31','x')`, `('tossbank','Sample FX (USD)','fx','2025-03-31','x')`, `('tossbank','Sample FX (KRW)','fx','2025-03-31','x')`.
  - `bank_statement_coverage`: `('Example Bank','Checking','checking-1234-20250101-20250331.pdf','2025-01-01','2025-03-31','a'×64)`, `('Example Bank','Checking','ledger-usd.pdf',null,'2025-05-31','b'×64)`, `('Example Bank','Old savings','old.pdf','2024-01-01','2024-03-31','c'×64)`, `('tossbank','Sample FX','fx-20250101-20250131.pdf','2025-01-01','2025-01-31','f'×64)`.
  - Confirmations: `('bank','Sample Securities','CMA','transactions','2025-04-30','cma-confirm.csv','d'×64,0)`, `('investment','Example Broker','Taxable','transactions','2025-04-30','x.csv','e'×64,0)`.
  - `as-of.json` in `STOCK_KR_STATEMENTS_DIR`: `statementPeriods: { schemaVersion: 1, accounts: { 'Example Securities': declared one receipt `securities-1234-2025.pdf` `'a'×64` `2025-01-01..2025-06-30`; 'Closed Securities': the same; 'Conflict Securities': `{ state: 'conflicting', sources: [receipt 'conf-9876.pdf' 2025-01-01..2025-01-31] }`; 'Quiet Securities': `{ state: 'unconfirmed', sources: [] }` } }`.
  - Crypto activity file: `documents: [bithumb_statement 'Bithumb'/'Bithumb main' 'bithumb-20250101-20250331.pdf' metrics { periodStart '2025-01-01', periodEnd '2025-03-31', scopeAssets '전체', scopeTypes '매수/매도/입금/출금' }, bithumb_statement same venue/account 'bithumb-partial.pdf' { periodStart '2025-04-01', periodEnd '2025-04-30', scopeAssets 'BTC', scopeTypes '매수/매도' }, robinhood_crypto_statement 'Robinhood'/'Robinhood Crypto' 'rh-crypto-202502.pdf' { periodStart '2025-02-01', periodEnd '2025-02-28' }]`.
  - Tests:
    - `'bank rows are the supplementary bank rows, retired excluded, with declared and end-only periods'`: `rows.filter(r => r.group === 'bankCma').map(r => r.label)` deep-equals `['Example Bank Checking', 'Example Bank Typo', 'Sample Securities CMA', 'tossbank Sample FX']`; the single-currency labels (`['Example Bank Checking', 'Example Bank Typo', 'Sample Securities CMA']`) each appear in `getSupplementaryCoverage().rows.filter(r => r.kind === 'deposit' || r.kind === 'cma').map(r => r.label)`; Checking row: `historyFrom === '2025-01-01'`, `receiptState === 'declared'`, `periods` deep-equals `[{ start: '2025-01-01', end: '2025-03-31', basis: 'declared', source: 'checking-****-20250101-20250331.pdf', sha256Prefix: 'aaaaaaaa' }, { start: null, end: '2025-05-31', basis: 'confirmed', source: 'ledger-usd.pdf', sha256Prefix: 'bbbbbbbb' }]`; CMA row: `periods` deep-equals `[{ start: null, end: '2025-04-30', basis: 'confirmed', source: 'cma-confirm.csv', sha256Prefix: 'dddddddd' }]`; no row labelled `'Example Bank Old savings'`.
    - `'a malformed historyFrom in the map is ignored'`: the `'Example Bank Typo'` row has `historyFrom === undefined` and `receiptState === 'unavailable'`.
    - `'a multi-currency account is one row'`: exactly one row whose label starts with `'tossbank'`, label `'tossbank Sample FX'`, one declared period ending `'2025-01-31'`.
    - `'investment rows follow the receipt reader and drop retired accounts'`: investments labels deep-equal `['Conflict Securities', 'Example Securities', 'Quiet Securities']`; Example: `receiptState 'declared'`, one period with `source 'securities-****-2025.pdf'`, `sha256Prefix 'aaaaaaaa'`; Conflict: `receiptState 'conflicting'`, `disputedSources` deep-equals `['conf-****.pdf']`; Quiet: `receiptState 'unavailable'`, `periods` deep-equals `[]`.
    - `'crypto rows take accepted statements only'`: crypto labels deep-equal `['Bithumb main', 'Robinhood Crypto']`; Bithumb: `periods` deep-equals `[{ start: '2025-01-01', end: '2025-03-31', basis: 'declared', source: 'bithumb-20250101-20250331.pdf' }]` (the partial-scope statement contributes nothing); Robinhood: one period ending `'2025-02-28'`.
    - `'no full hash or unmasked account digits leave the adapter'`: `assert.doesNotMatch(JSON.stringify(rows), /[0-9a-f]{64}/)` and `assert.doesNotMatch(JSON.stringify(rows), /1234|9876/)`.
    - `'old metadata without statementPeriods yields no investments rows'`: rewrite `as-of.json` as `{ accounts: {} }`, then as the text `not json`; each time `rows.some(r => r.group === 'investments') === false` and the bank and crypto rows are unchanged; restore the file in `finally`.

- [ ] **Step 2: Run the test to verify it fails**

Run: `pnpm exec tsx --test tests/coverage-periods-adapter.test.ts`
Expected: FAIL, `getCoveragePeriods` is not exported.

- [ ] **Step 3: Implement `getCoveragePeriods()`** after `getSupplementaryCoverage` with the rules in the Interfaces block; open with `db()` and close in `finally`.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `pnpm exec tsx --test tests/coverage-periods-adapter.test.ts tests/supplementary-coverage.test.ts tests/query-coverage-adapter.test.ts && pnpm typecheck`
Expected: PASS; the two existing adapter tests prove the supplementary rows are unchanged.

- [ ] **Step 5: Commit**

```bash
git add lib/adapters/portfolio-db.ts tests/coverage-periods-adapter.test.ts
git commit -m "Gather declared coverage periods for the calendar

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

---

### Task 4: CLI `sources:calendar`

**Files:**
- Create: `lib/cli/sources-calendar.ts`
- Modify: `lib/cli/commands.ts:1-15`, `package.json` (scripts, after `"sources:status"`), `scripts/observatory-cli.mjs:1-2` (header comment), `docs/operations/legacy-stock-operations.md:732-745`
- Test: `tests/observatory-cli.test.ts` (append and extend)

**Interfaces:**
- Consumes: `buildCoverageCalendar`, `COVERAGE_WINDOWS`, `COVERAGE_GROUPS`, `DEFAULT_COVERAGE_WINDOW` (Task 1); `getCoveragePeriods` (Task 3); `buildProvenance`, `provenanceLines`, `table`, `todayLosAngeles`, `UsageError`, `Command`, `CliContext`, `ParsedFlags` from `lib/cli/common.ts`.
- Produces:

```ts
export function runSourcesCalendar(flags: ParsedFlags, ctx: CliContext): {
  provenance: Provenance
  inputs: { months: CoverageWindow; group: CoverageGroup | null; today: string }
  calendar: CoverageCalendar
}
export const sourcesCalendarCommand: Command = {
  name: 'sources:calendar',
  usage: 'pnpm sources:calendar [--months 12|24|36] [--group investments|bankCma|crypto] [--json]',
  flags: { months: 'string', group: 'string' },
  run: runSourcesCalendar as Command['run'],
  text: textSourcesCalendar,
}
```

`--months` absent → 24; present but not `12`, `24` or `36` → `UsageError('--months must be 12, 24 or 36')`. `--group` absent → `null` and every row; present but not one of `COVERAGE_GROUPS` → `UsageError('--group must be one of investments, bankCma, crypto')`; present → rows filtered to that group before building. `today = todayLosAngeles()`. The text rendering: a first line `sources:calendar — <months> months through <last month>`, a legend line `# covered  + partial  x missing  ! conflicting  . outside  ? unavailable`, then `table(['group', 'account', ...months], …)` with one glyph per cell, then `provenanceLines`. Registry entry `'sources:calendar': sourcesCalendarCommand`; package script `"sources:calendar": "tsx scripts/observatory-cli.mjs sources:calendar"`.

- [ ] **Step 1: Write the failing tests** in `tests/observatory-cli.test.ts`:
  - In `'every command is read-only…'` add `ok(f, ['sources:calendar'])` before the byte comparisons.
  - In the lock test's `args` list add `['sources:calendar', '--json']`.
  - In the usage-error list add `['sources:calendar', '--months', '18', '--json']` and `['sources:calendar', '--group', 'pension', '--json']`.
  - New `test('sources:calendar: window, group filter, bank rows from declared and end-only periods')`: `const f = buildCliFixture()`; open `f.dbPath` with better-sqlite3 and insert into `bank_statement_coverage` `('Example Bank','Checking','checking-4321-a.pdf', firstOfMonth(-5), lastOfMonth(-3), 'a'×64)` and `('Example Bank','Checking','ledger.pdf', null, lastOfMonth(-1), 'b'×64)` where `firstOfMonth(n)`/`lastOfMonth(n)` are computed in UTC arithmetic from `todayLosAngeles()` (import it from `../lib/cli/common`; the CLI uses the same clock, so the test and the command never disagree on the month around midnight); write `path.join(f.dir, 'kr-metadata', 'as-of.json')` with one declared receipt for `'Example Securities'` spanning `firstOfMonth(-2)`..`lastOfMonth(-1)` and run with `env: { ...f.env, STOCK_KR_STATEMENTS_DIR: path.join(f.dir, 'kr-metadata') }` (not `kr-statements`, which `sources:status` asserts is absent). Assert: `json.inputs.months === 24`, `json.inputs.group === null`, `json.inputs.today` matches `/^\d{4}-\d{2}-\d{2}$/`; `json.calendar.months.length === 24` and `json.calendar.months.at(-1) === json.inputs.today.slice(0, 7)`; a row with `label === 'Example Bank Checking'` and `group === 'bankCma'` whose cells for months `-5`, `-4`, `-3`, `-2`, `-1` are `covered` and whose current month is `missing`; its `-1` cell's `sources` includes `{ start: null, end: lastOfMonth(-1), basis: 'confirmed', source: 'ledger.pdf', sha256Prefix: 'bbbbbbbb' }`; a row `label === 'Example Securities'`, `group === 'investments'`; `JSON.stringify(json)` does not match `/[0-9a-f]{64}/` and does not contain `4321`; `ok(f, ['sources:calendar', '--months', '12', '--group', 'bankCma'])` → `calendar.months.length === 12`, every row `group === 'bankCma'`, `inputs.group === 'bankCma'`; the plain-text run `runCli(f, ['sources:calendar'])` exits 0 and its stdout matches `/^sources:calendar — 24 months/` and `/not tax advice/`.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm exec tsx --test tests/observatory-cli.test.ts`
Expected: the new and extended tests FAIL with `unknown command: sources:calendar` (exit 2).

- [ ] **Step 3: Implement** `lib/cli/sources-calendar.ts`, register it in `lib/cli/commands.ts`, add the package script, add the command to the header comment of `scripts/observatory-cli.mjs`, and in `docs/operations/legacy-stock-operations.md` change "Five commands" and "All five" to six and add the table row: `| \`pnpm sources:calendar [--months 12\|24\|36] [--group investments\|bankCma\|crypto]\` | Month-by-month statement coverage per account from parser-declared periods and reviewed confirmations; the \`/data-ops\` calendar as JSON |`.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `pnpm exec tsx --test tests/observatory-cli.test.ts tests/observatory-cli-helpers.test.ts && pnpm typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add lib/cli/sources-calendar.ts lib/cli/commands.ts package.json scripts/observatory-cli.mjs docs/operations/legacy-stock-operations.md tests/observatory-cli.test.ts
git commit -m "Add the sources:calendar read-only CLI

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

---

### Task 5: Copy, tones and the grid component

**Files:**
- Create: `lib/ui-copy/pages/coverageCalendar.ts`, `components/CoverageCalendar.tsx`
- Modify: `lib/ui-copy/pages/index.ts` (import and register `coverageCalendar`), `lib/tone.ts` (append after the `SUPPLEMENTARY_FRESHNESS_TONE` table that starts on line 219)
- Test: `tests/coverage-calendar-display.test.ts`, `tests/tone.test.ts` (append)

**Interfaces:**
- Consumes: Task 1 types and `coveredRuns`; `ChipGroup`, `LinkChip` (`components/LinkChips.tsx`); `DataTable`; `Badge`, `EmptyState` (`components/ui`); `TextLink` (`components/controls.tsx`, re-exported by `components/ui`); `fmtMonth`, `fmtDate`, `fmtNumber` (`lib/format.ts`); `maskAccountLabel`; `getPageCopy`; `toneBgClass`, `toneTextClass` and the new table from `lib/tone.ts`.
- Produces:

```ts
// lib/tone.ts
/** A coverage calendar month. Outside and unavailable are muted: nothing is owed and nothing is known. */
export const COVERAGE_CALENDAR_TONE: Record<CoverageMonthStatus, Tone> = {
  covered: 'success', partial: 'warning', missing: 'danger', conflicting: 'danger', outside: 'neutral', unavailable: 'neutral',
}

// components/CoverageCalendar.tsx (server components)
export function CoverageCalendarGrid({ calendar, language, groups, actionHref, fullCalendarHref }: {
  calendar: CoverageCalendar
  language: Language
  /** Which groups to draw, in this order; a group with no rows is skipped. */
  groups: readonly CoverageGroup[]
  /** Where a missing or conflicting cell links: the group's existing section anchor. */
  actionHref: Partial<Record<CoverageGroup, string>>
  /** When set (the /accounts grid), a `TextLink` with `copy.fullCalendar` is drawn under the tables. */
  fullCalendarHref?: string
}): JSX.Element
export function CoverageWindowChips({ months, language, hrefFor }: {
  months: CoverageWindow; language: Language; hrefFor: (months: CoverageWindow) => string
}): JSX.Element
```

Copy module, exactly (the `ko` strings are data; `CMA` is the only Latin word and is allowed):

```ts
import { defineCopy } from '@/lib/ui-copy/define'

export const coverageCalendar = defineCopy({
  en: {
    title: 'Source coverage calendar',
    info: 'One square per month and account: whether a parser-declared statement period covers that month. A month before the first known period carries no expectation unless the account map records a history start. Hover or focus a square for its sources.',
    window: 'Window',
    months: (count: string) => `${count} months`,
    groups: { investments: 'Investments', bankCma: 'Banks / CMA', crypto: 'Crypto' },
    legend: 'Legend',
    statuses: { covered: 'Covered', partial: 'Partly covered', missing: 'Missing', conflicting: 'Conflicting receipts', outside: 'No expectation', unavailable: 'No period metadata' },
    columns: { account: 'Account', months: (first: string, last: string) => `${first} – ${last}`, runs: 'Covered runs' },
    cellLabel: (status: string, month: string) => `${status}, ${month}`,
    sourceCount: (count: string) => `${count} sources`,
    period: (start: string | null, end: string) => (start ? `${start} – ${end}` : `through ${end}`),
    basis: { declared: 'declared period', confirmed: 'confirmed end date only' },
    noExpectation: 'No history start recorded: months before the first period carry no expectation.',
    disputed: (sources: string) => `Disputed: ${sources}`,
    openAction: 'Open this row\'s action',
    noRuns: 'None',
    empty: 'No account with period metadata.',
    unavailableNote: 'The producer recorded no period metadata for this row.',
    fullCalendar: 'Full calendar',
  },
  ko: {
    title: '자료 커버리지 캘린더',
    info: '계좌별로 달마다 한 칸씩, 파서가 기록한 명세서 기간이 그 달을 포함하는지 보여줍니다. 계좌 설정에 기록 시작일이 없으면 첫 기간 이전 달은 기대 범위에 넣지 않습니다. 칸에 마우스를 올리거나 포커스하면 근거 자료가 보입니다.',
    window: '기간',
    months: (count: string) => `${count}개월`,
    groups: { investments: '투자계좌', bankCma: '은행 / CMA', crypto: '가상자산' },
    legend: '범례',
    statuses: { covered: '확인됨', partial: '일부 확인', missing: '누락', conflicting: '기간 충돌', outside: '기대 범위 밖', unavailable: '기간 정보 없음' },
    columns: { account: '계좌', months: (first: string, last: string) => `${first} ~ ${last}`, runs: '확인된 구간' },
    cellLabel: (status: string, month: string) => `${status}, ${month}`,
    sourceCount: (count: string) => `자료 ${count}건`,
    period: (start: string | null, end: string) => (start ? `${start} ~ ${end}` : `${end}까지`),
    basis: { declared: '명세서 기간', confirmed: '확인된 종료일만' },
    noExpectation: '기록 시작일이 없어 첫 기간 이전 달은 기대 범위에 넣지 않습니다.',
    disputed: (sources: string) => `충돌 자료: ${sources}`,
    openAction: '이 행의 조치 보기',
    noRuns: '없음',
    empty: '기간 정보가 있는 계좌가 없습니다.',
    unavailableNote: '이 행의 추출기가 기간 정보를 기록하지 않았습니다.',
    fullCalendar: '전체 캘린더',
  },
})
```

Rendering decisions (the spec leaves them to the builder; these are fixed here so the test can pin them):
- `CoverageCalendarGrid`: a legend `<ul aria-label={copy.legend}>` with one `<li>` per `COVERAGE_MONTH_STATUSES` (a swatch `<span aria-hidden>` plus `copy.statuses[status]`), then for each group in `groups` with rows: `<h3>{copy.groups[group]}</h3>` and a `DataTable` (`caption={copy.groups[group]}`, `getRowKey={row => row.id}`, `pinFirstColumn`, `size="caption"`) with three columns: `account` (label `copy.columns.account`: `maskAccountLabel(row.label)`; under it, when `receiptState === 'conflicting'`, `<Badge tone={COVERAGE_CALENDAR_TONE.conflicting}>{copy.statuses.conflicting}</Badge>` and a `text-label text-ink-3` line `copy.disputed(row.disputedSources.join(', '))`; when `receiptState === 'unavailable'`, a `text-label text-ink-3` line `copy.unavailableNote`; when `!row.expectationRecorded && receiptState === 'declared'`, a `text-label text-ink-3` line `copy.noExpectation`), `months` (label `copy.columns.months(fmtMonth(first, language, { year: true }), fmtMonth(last, language, { year: true }))`, `priority: 'secondary'` so `DataTable` hides the strip below the `md` breakpoint: a `flex gap-0.5` strip of one square per cell), and `runs` (label `copy.columns.runs`, default priority, so on a phone the table shows the account and its runs without the grid, which is what the spec's "survives a narrow viewport without the grid" asks for: `coveredRuns(row)` formatted per run as `fmtMonth(start, language, { year: true })` when `start === end`, else `copy.columns.months(fmtMonth(start, language, { year: true }), fmtMonth(end, language, { year: true }))`, joined with `', '`; `copy.noRuns` when empty). Every month a reader sees goes through `fmtMonth` with the page language; no raw `YYYY-MM` is rendered. After the tables, when `fullCalendarHref` is set: `<div className="mt-3 text-label"><TextLink href={fullCalendarHref}>{copy.fullCalendar}</TextLink></div>`. When no listed group has rows: `<EmptyState>{copy.empty}</EmptyState>` (the link still renders when given).
- A cell square is `h-3.5 w-3.5 rounded-[3px]` with `toneBgClass(COVERAGE_CALENDAR_TONE[status])`, plus `opacity-30` for `outside` and `opacity-30 border border-dashed border-ink-3 bg-transparent` for `unavailable`. Its accessible text is `title` and `aria-label`, both `copy.cellLabel(copy.statuses[status], fmtMonth(month, language, { year: true }))` followed, when `sources.length`, by ` · ${copy.sourceCount(fmtNumber(sources.length))}` and one ` · ${source}${sha256Prefix ? ` ${sha256Prefix}` : ''}: ${copy.period(start && fmtDate(start, language), fmtDate(end, language))} (${copy.basis[basis]})` per source. A `missing` or `conflicting` cell is `<a href={actionHref[group]}>` with the label suffixed ` · ${copy.openAction}` (plain `<span role="img">` when the group has no `actionHref`); every other cell is `<span role="img" tabIndex={0}>`.
- `CoverageWindowChips`: `<ChipGroup label={copy.window}>` with one `<LinkChip href={hrefFor(m)} active={m === months}>` per `COVERAGE_WINDOWS` whose text is `copy.months(fmtNumber(m))`.

- [ ] **Step 1: Write the failing tests**
  - Append to `tests/tone.test.ts`: import `COVERAGE_CALENDAR_TONE`; `test('coverage calendar statuses map to the spec tones')` asserting `assert.deepEqual(COVERAGE_CALENDAR_TONE, { covered: 'success', partial: 'warning', missing: 'danger', conflicting: 'danger', outside: 'neutral', unavailable: 'neutral' })`.
  - `tests/coverage-calendar-display.test.ts` in the style of `tests/coverage-freshness-display.test.ts` (`renderToStaticMarkup`, `globalThis.React = React`). Fixture: `buildCoverageCalendar` over four rows with `today: '2026-06-15'`, `months: 12`: `investments:Example Securities` declared `2025-09-01..2025-11-30` and `2026-02-01..2026-02-28` (source `'securities-****-2025.pdf'`, `sha256Prefix: 'abcdef12'`), `historyFrom` absent; `bankCma:Example Bank|Checking` with `historyFrom: '2025-07-01'`, declared `2025-07-01..2026-01-31` and end-only `2026-03-31` (`source: 'confirm.csv'`); `bankCma:Example Bank|Conflict` with `receiptState: 'conflicting'`, `disputedSources: ['dup-****.pdf']`, one declared period `2026-01-01..2026-01-31`; `crypto:Bithumb|Bithumb main` with `receiptState: 'unavailable'`. `const text = (html: string) => html.replace(/<[^>]*>/g, ' ')`. Tests:
    - `'both pages render both languages with a legend, group headings and masked labels'`: for each language render `CoverageCalendarGrid` with `groups: ['investments', 'bankCma', 'crypto']` and `actionHref: { investments: '#account-coverage', bankCma: '#supplementary-coverage', crypto: '#account-coverage' }` (the `/data-ops` composition), and with `groups: ['bankCma']`, `actionHref: { bankCma: '/data-ops#supplementary-coverage' }`, `fullCalendarHref: '/data-ops#coverage-calendar'` (the `/accounts` composition). Assert: `html` contains `aria-label="Legend"` / `aria-label="범례"`; the six status labels of that language each appear; `/Investments|투자계좌/` appears in the first composition and not in the second; `Example Bank Checking` appears; the second composition contains `href="/data-ops#coverage-calendar"` and `Full calendar` / `전체 캘린더`, the first contains neither; no `<form`, `<input`, `<button`.
    - `'cells carry accessible labels and missing or conflicting cells link to the section anchor'`: count of `aria-label="` in the first composition is at least `4 * 12 + 1`; an `<a href="#supplementary-coverage"` whose label contains `Missing` or `누락`; an `<a href="#supplementary-coverage"` whose label contains `Conflicting receipts` / `기간 충돌`; the label of the investments 2025-10 cell contains `securities-****-2025.pdf abcdef12` and `declared period` / `명세서 기간`; the label of the 2026-02 Checking cell contains `confirm.csv` and `confirmed end date only` / `확인된 종료일만`; `(html.match(/Open this row/g) ?? []).length === 15` in English (investments: 2025-12, 2026-01 and 2026-03..06 missing = 6; Checking: 2026-04..06 missing = 3; Conflict: 2026-01..06 conflicting = 6; covered, partial, outside and unavailable cells carry no link).
    - `'no digit run of five or more outside dates, hash prefixes exempt'`: `const stripped = text(html).replace(/\d{4}-\d{2}(?:-\d{2})?/g, ' ').replace(/\b[0-9a-f]{8}\b/g, ' ')`; `assert.doesNotMatch(stripped, /\d{5,}/)`, in both languages and both compositions; and `assert.match(html, /abcdef12/)` so the exemption is exercised.
    - `'the runs column, conflict badge and notes render'`: `text(html)` contains `Sep 2025 – Nov 2025, Feb 2026` and `Jul 2025 – Mar 2026` in English, `2025년 9월 ~ 2025년 11월, 2026년 2월` and `2025년 7월 ~ 2026년 3월` in Korean (`fmtMonth` with `{ year: true }`: `en` short month, `ko` long month); `text(html)` contains no `/\d{4}-\d{2}/` match; contains `Disputed: dup-****.pdf` / `충돌 자료: dup-****.pdf`; contains `No period metadata` / `기간 정보 없음` twice or more (legend and the unavailable row); contains `No history start recorded` / `기록 시작일이 없어`; the `Conflict` row's cells contain no `bg-success`.
    - `'window chips mark the current window and link to the given hrefs'`: render `CoverageWindowChips` with `months: 24`, `hrefFor: m => \`/data-ops?months=${m}#coverage-calendar\``; `aria-current="true"` appears once, on the `href="/data-ops?months=24#coverage-calendar"` chip; `12 months` / `12개월`, `36 months` / `36개월` appear; `role="group" aria-label="Window"` / `"기간"`.
    - `'empty calendar renders the empty state and no table'`: `calendar: { months: [...], rows: [] }` → `html` contains `No account with period metadata.` / `기간 정보가 있는 계좌가 없습니다.` and no `<table`.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm exec tsx --test tests/coverage-calendar-display.test.ts tests/tone.test.ts`
Expected: FAIL, modules not found / `COVERAGE_CALENDAR_TONE` undefined.

- [ ] **Step 3: Implement** the copy module (register it in `lib/ui-copy/pages/index.ts` as `coverageCalendar`), the tone table (`import type { CoverageMonthStatus } from '@/lib/application/coverage-calendar'` at the top of `lib/tone.ts`), and `components/CoverageCalendar.tsx` as specified. Every string a reader sees comes from `copy`; no literal text in the component.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `pnpm exec tsx --test tests/coverage-calendar-display.test.ts tests/tone.test.ts tests/copy-registry.test.ts tests/page-headings.test.ts && pnpm typecheck && pnpm ui:guardrails`
Expected: PASS; guardrails report zero hits over baseline (G12 on the copy module, G3/G6/G13 on the component).

- [ ] **Step 5: Commit**

```bash
git add lib/ui-copy/pages/coverageCalendar.ts lib/ui-copy/pages/index.ts lib/tone.ts components/CoverageCalendar.tsx tests/coverage-calendar-display.test.ts tests/tone.test.ts
git commit -m "Add coverage calendar copy, tones and grid component

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

---

### Task 6: `/data-ops` card with `?months=`

**Files:**
- Modify: `app/data-ops/page.tsx:54-69` (page signature and data), `:81-83` (insert the card between `<AccountCoverageSummary …/>` on line 81 and `<SpendingAccountPanel …/>` on line 83)
- Test: `tests/coverage-calendar-display.test.ts` (append one test)

**Interfaces:**
- Consumes: `getCoveragePeriods` (Task 3), `buildCoverageCalendar`, `resolveCoverageWindow` (Task 1), `CoverageCalendarGrid`, `CoverageWindowChips` (Task 5), `portfolioToday` (`lib/adapters/portfolio-db.ts`), `Card` (`components/ui`), `getPageCopy('coverageCalendar', language)`.
- Produces: the page signature `DataOpsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> })` (the shape `app/fbar/page.tsx:21` uses); `const params = await searchParams; const months = resolveCoverageWindow(params.months)`; `const calendar = buildCoverageCalendar({ rows: getCoveragePeriods() }, { today: portfolioToday(), months })`; the card:

```tsx
<Card id="coverage-calendar" title={calendarCopy.title} info={calendarCopy.info} className="mb-5"
  action={<CoverageWindowChips months={months} language={language} hrefFor={(m) => `/data-ops?months=${m}#coverage-calendar`} />}>
  <CoverageCalendarGrid calendar={calendar} language={language} groups={['investments', 'bankCma', 'crypto']}
    actionHref={{ investments: '#account-coverage', bankCma: '#supplementary-coverage', crypto: '#account-coverage' }} />
</Card>
```

placed directly after `<AccountCoverageSummary …/>` and before `<SpendingAccountPanel mode="review" …/>`.

- [ ] **Step 1: Write the failing test.** Pages are not rendered in tests (they open the database); the page's own contract is pinned by a source assertion in `tests/coverage-calendar-display.test.ts`: `test('the data-ops page mounts the calendar between the summary and the spending panel and reads ?months=')`: read `app/data-ops/page.tsx`; assert it contains `id="coverage-calendar"`, `resolveCoverageWindow(params.months)`, `getCoveragePeriods()`; assert `source.indexOf('<AccountCoverageSummary') < source.indexOf('id="coverage-calendar"') && source.indexOf('id="coverage-calendar"') < source.indexOf('<SpendingAccountPanel')`; assert `/months=\$\{m\}#coverage-calendar/` matches.

- [ ] **Step 2: Run the test to verify it fails**

Run: `pnpm exec tsx --test tests/coverage-calendar-display.test.ts`
Expected: the new test FAILS (none of the strings are in the page yet).

- [ ] **Step 3: Implement** the page change as in the Interfaces block.

- [ ] **Step 4: Verify**

Run: `pnpm exec tsx --test tests/coverage-calendar-display.test.ts tests/page-headings.test.ts && pnpm typecheck && pnpm ui:guardrails`
Expected: PASS, no guardrail hit (G8 counts `accent` props on a page; the card has none).

- [ ] **Step 5: Commit**

```bash
git add app/data-ops/page.tsx tests/coverage-calendar-display.test.ts
git commit -m "Show the source coverage calendar on the data-ops page

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

---

### Task 7: `/accounts` bank and CMA grid

**Files:**
- Modify: `app/accounts/page.tsx:24-35` (data), `:164-167` (insert a card after the banks `Card`, which closes on line 166, and before the `accounts-holdings` card on line 167)
- Test: `tests/coverage-calendar-display.test.ts` (append one test)

**Interfaces:**
- Consumes: as Task 6, plus `supplementary` already loaded on the page; `TextLink` from `components/ui`.
- Produces: `const calendarCopy = getPageCopy('coverageCalendar', language)`; `const bankLabels = new Set(supplementary.rows.filter(row => row.kind === 'deposit' || row.kind === 'cma').map(row => row.label))`; `const calendar = buildCoverageCalendar({ rows: getCoveragePeriods().filter(row => row.group === 'bankCma' && bankLabels.has(row.label)) }, { today: portfolioToday(), months: DEFAULT_COVERAGE_WINDOW })`; the card:

```tsx
<Card className="mt-5" id="bank-coverage-calendar" title={calendarCopy.title} info={calendarCopy.info}>
  <CoverageCalendarGrid calendar={calendar} language={language} groups={['bankCma']}
    actionHref={{ bankCma: '/data-ops#supplementary-coverage' }} fullCalendarHref="/data-ops#coverage-calendar" />
</Card>
```

- [ ] **Step 1: Write the failing test** in `tests/coverage-calendar-display.test.ts`: `test('the accounts page mounts the bank grid below the banks table with a link to the full calendar')`: read `app/accounts/page.tsx`; assert it contains `id="bank-coverage-calendar"`, `groups={['bankCma']}`, `fullCalendarHref="/data-ops#coverage-calendar"`, `DEFAULT_COVERAGE_WINDOW`; assert `source.indexOf('banksTitle') < source.indexOf('id="bank-coverage-calendar"') && source.indexOf('id="bank-coverage-calendar"') < source.indexOf('id="accounts-holdings"')`.

- [ ] **Step 2: Run the test to verify it fails**

Run: `pnpm exec tsx --test tests/coverage-calendar-display.test.ts`
Expected: the new test FAILS.

- [ ] **Step 3: Implement** the page change as in the Interfaces block.

- [ ] **Step 4: Verify**

Run: `pnpm exec tsx --test tests/coverage-calendar-display.test.ts tests/page-headings.test.ts && pnpm typecheck && pnpm ui:guardrails`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add app/accounts/page.tsx tests/coverage-calendar-display.test.ts
git commit -m "Show the bank coverage calendar on the accounts page

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

---

### Task 8: Architecture note and the full check set

**Files:**
- Create: `docs/architecture/coverage-calendar.md`
- Modify: `docs/superpowers/specs/2026-12-03-coverage-calendar-design.md:3` (the Status line)

**Interfaces:**
- Consumes: everything above. Produces: no code.

- [ ] **Step 1: Write `docs/architecture/coverage-calendar.md`** (English, under ~60 lines, in the shape of `docs/architecture/account-coverage-summary.md`): a Status line (`source delivery only; showing it on the operating installation is a separate bounded release, and old generated metadata shows "no period metadata" until a separately authorized extraction regenerates it`); the contract (`buildCoverageCalendar`, `getCoveragePeriods`, `sources:calendar`, the six statuses, the end-only rule, the expected range); where each group's periods come from and what is excluded (US exports, pension, gold price, retired accounts); the three builder decisions this plan fixed that the spec left open or worded differently (crypto cells show the masked document file name rather than a category label; multi-currency bank rows are labelled by the map name while the supplementary table labels them by the first currency series; the month strip is `priority: 'secondary'` and the runs column is always shown, so below the `md` breakpoint a row reads as account plus covered runs with no grid); and the "must not do" list copied from the spec. No figures, account numbers or dates from real data.

- [ ] **Step 2: Update the spec's Status line** to `Status: implemented (source delivery); see ../../architecture/coverage-calendar.md. Item 1 of …` keeping the rest of the line.

- [ ] **Step 3: Run the full check set**

Run, from the worktree root:

```bash
make python-env    # once per checkout, only if .venv is missing
pnpm test
pnpm typecheck
pnpm lint
pnpm ui:guardrails
pnpm build
```

Expected: `pnpm test` all PASS; `pnpm typecheck` clean; `pnpm ui:guardrails` prints no file over baseline; `pnpm build` succeeds. If `pnpm lint` or `pnpm build` fails for a reason unrelated to the changed files (the worktree memory lists the known ones), record the failure in the PR text and do not change unrelated files.

- [ ] **Step 4: Commit**

```bash
git add docs/architecture/coverage-calendar.md docs/superpowers/specs/2026-12-03-coverage-calendar-design.md
git commit -m "Document the source coverage calendar

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

---

## Self-review notes

- Spec coverage: vocabulary and end-only rule (Task 1); expected range (Task 1); period sources and bases (Tasks 2, 3); pure helper contract (Task 1); adapter (Task 3); `/data-ops` card, chips, `?months=`, anchors, `maskAccountLabel` (Tasks 5, 6); `/accounts` grid with link (Task 7); narrow viewport: the strip column is `priority: 'secondary'` and the runs column is always visible (Task 5); copy and tones (Task 5); CLI (Task 4); the "must not do" list (constraints; no task adds a write, a fetch or a change to an existing status); tests list (Tasks 1–5, 4 for the CLI envelope and byte-unchanged pattern); repository checks (Task 8). Rollout is out of scope by the spec's own wording.
- Not mapped to a task, deliberately: the spec's "hover or focus shows the sources" is met with `title` plus `aria-label` and a focusable square; a popover would need a client component and the spec leaves the shape to the builder.
- Type consistency: `CoverageCalendarRowInput`, `CoverageCalendar`, `CoverageWindow`, `CoverageGroup`, `CoverageMonthStatus` are defined once in Task 1 and imported by name everywhere else; `COVERAGE_CALENDAR_TONE` is keyed by `CoverageMonthStatus`; `getCoveragePeriods(): CoverageCalendarRowInput[]` is what Tasks 4, 6 and 7 pass as `input.rows`.
- Decisions this plan fixed where the spec left room or the code disagreed with it (each is also recorded in Task 8's note):
  - Output rows carry `receiptState` and `disputedSources` in addition to the spec's `{ id, group, label, expectationRecorded, cells }`, so the page can draw the conflict badge without a second lookup.
  - `readStatementPeriodEvidence` drops disputed receipts and does not name them (`lib/domain/assets/statement-periods.ts:31`); Task 2 adds `disputedSources` rather than inferring names in the adapter.
  - `cryptoStatementCoverageEnd` refuses the whole set when one selected document is malformed, partial-scope or leaves a gap (`lib/domain/assets/query-coverage.ts:37-46`); the spec's test list wants the full-scope statement to count while the partial one contributes nothing, so Task 2 adds a per-document `cryptoStatementPeriods` and leaves the freshness reader as it is. A row can therefore show covered months while its freshness row reads unconfirmed.
  - Crypto cells show the masked document file name (the spec's basis table says "document category and period"); the category is the group heading.
  - Investment-scope confirmations are not read (they belong to US rows, out of this version); bank-scope `transactions` confirmations are end-only evidence as the spec says.
  - `receiptState: 'unavailable'` (no period recorded) makes the whole row unavailable even when the map has a `historyFrom`; a `historyFrom` with no periods reads `missing` only for a `declared` row.
  - The spec names the runs column `priority: 'secondary'`, but `DataTable` hides that priority below `md` (`components/DataTable.tsx:40`), the opposite of the spec's stated intent. The plan follows the intent: the month strip is the `secondary` column and the runs column always shows. Runs are formatted with `fmtMonth` per language rather than as raw `YYYY-MM` text, in keeping with the formatting rule the guardrails enforce elsewhere.
  - Multi-currency bank rows are labelled `${institution} ${mapName}`; the supplementary table labels the same account by its first currency series.
