# Source coverage calendar

Status: implemented (source delivery); see ../../architecture/coverage-calendar.md. Item 1 of the [Sure reference review](../../product/sure-reference-review-2026-12-03.md). Read-only; no new persisted file, write control, network access, classifier change or deployment is part of it.

## Why

`/data-ops` and `/accounts` already say, per source row, whether it is current, due soon, needs action, has no recorded data or has an unknown query period, and whether a recorded history gap exists. Each of those is one date or one interval per row. A reviewer who wants to know *which months* of an account are backed by a declared statement period, and which are not, has to read the gap interval, the latest date and the window and work it out. For an account with several statements a year, or with a history requested from a `historyFrom` date, that is a calculation the reader does in their head every time.

Sure presents the same information as a month-by-month coverage map per account, with one of a small set of statuses per month. That presentation is the part worth taking. Its inputs are not: Sure reads periods from filenames and user-typed balances, while this repository already records parser-declared periods with a hash for Korean brokerage statements, bank statements and crypto statements, plus reviewed confirmation receipts. The calendar is a projection of what the extractors and ingest already record.

## Goals

- One grid per source group: rows are accounts, columns are calendar months, cells say whether a declared period covers that month.
- A cell names the source that covers it (masked file name, period, receipt state) so a reviewer can go from a month to the document.
- A missing month links to the existing action for that row; the calendar adds no new action text.
- The same projection is available to the CLI (and so to the MCP endpoint in the companion design) as JSON.
- Bilingual, read-only, synthetic-tested, mobile-usable.

## Non-goals and anti-goals

- No new ingest table, generated file or re-extraction. Old installations whose generated metadata lacks periods show "unavailable", exactly as the freshness reader does.
- No change to any existing status, action string, reminder, threshold or combined summary count.
- No completeness percentage, no "all covered" claim, no unique-account denominator.
- No inference of coverage from transaction rows, balance observations, file modification times or filenames. The US export grammar, where the filename period is the coverage by the repository's own rule, is deferred to a follow-up design rather than approximated here.
- No reading of original documents at request time. The web request never rehashes or opens a PDF.
- No expectation invented: a month before the first known period, with no `historyFrom`, is "no expectation recorded", not "missing".

## Approaches considered

- **A. Pure projection over existing tables and receipts** — picked. The periods exist today: Korean brokerage receipts in the extractor's `as-of.json` (`statementPeriods`, read by `readStatementPeriodEvidence`), `bank_statement_coverage` rows written by the ingest from the bank extractor's declared periods, crypto statement documents with `periodStart`/`periodEnd` in the crypto activity file (`cryptoStatementCoverageEnd` already reads them), and `source_coverage_confirmations` with a `through_date`. One adapter gathers them into a flat list; one pure helper turns the list into months.
- **B. A `coverage_months` table built at ingest.** Rejected. It duplicates derivable data, needs a production re-ingest before anything shows, and moves a display rule into the database.
- **C. A Statement Vault in Sure's shape** (per-document registry with user-entered balances and reconciliation). Rejected for now. Hash-checked evidence and parser-declared periods already exist; typed balances would add a second, weaker source of truth. Statement-versus-ledger reconciliation is a separate design if ever wanted.

## Design

### Vocabulary

Six month statuses, chosen to map onto the words the app already uses rather than Sure's exact list:

| Status | Meaning | Sure equivalent |
| --- | --- | --- |
| `covered` | At least one accepted period spans every day of the month that falls inside the account's expected range | `covered` |
| `partial` | Accepted periods cover some days of the month inside the expected range, not all | none; needed because bank windows are arbitrary |
| `missing` | The month is inside the expected range and no accepted period touches it | `missing` |
| `conflicting` | The row's receipt state is `conflicting` (the reader found a reversed period, a transaction outside a printed interval, or two receipts for one document name that disagree). Conflict wins over every receipt in the row, as the existing overview already treats it: every month inside the expected range is `conflicting`, none is credited, and the row carries a conflict badge naming the disputed sources | `mismatched` / `ambiguous` |
| `outside` | Before the expected range starts, after it ends, or after today | `not_expected` |
| `unavailable` | The producer recorded no period metadata for this row | none |

`duplicate` is not a status: two distinct files with the same declared period both count as covering, and the cell shows the count. Sure's `mismatched` compares statement balances with its ledger; nothing here does that.

Two kinds of evidence carry an end date and no start: a reviewed confirmation receipt (`source_coverage_confirmations.through_date`) and a `bank_statement_coverage` row written with a null `period_start` (the ingest writes the Hana USD ledger rows this way). The helper treats both as **end-only evidence**: it covers the days from the day after the latest accepted period end before it for the same row up to the end date, and when no accepted period precedes it, only the end date itself. The cell carries basis `confirmed` so a reader can see the start was not printed. End-only evidence never extends backwards past a declared period and never makes a month `covered` on its own when no declared period precedes it; it is the builder's job to keep the rule this narrow, not to widen it.

### Expected range

The range a row is judged against, per account:

- Start: the account map's `historyFrom` when present (banks already use it for `historyGap`); otherwise the earliest accepted period start, and the months before it are `outside` with the row flagged `expectationRecorded: false`.
- End: the account map's `retiredOn` when present; otherwise the last day of the current month (the portfolio's day, America/Los_Angeles). Months after `retiredOn` are `outside`.
- Retired accounts are not rows in the calendar, exactly as the supplementary adapter already drops them. The historical rows `/accounts` lists come from `getAccountDataRanges`, not from that adapter, and stay out of the grid in this version; a later version may add them as all-`outside` rows if the owner wants the history visible.

### Period sources and their basis

| Source group | Where the period comes from | Basis label | Receipt shown in the cell |
| --- | --- | --- | --- |
| KR brokerage and gold | `readStatementPeriodEvidence(as-of.json, account)`: declared receipts with start, end, masked source name, SHA-256 | `declared` | source name (masked by `maskFileName`), period, first 8 hex of the hash |
| Banks and CMA | `bank_statement_coverage` rows, grouped by `bankAccountGroup` as the supplementary adapter already does | `declared` | same |
| Crypto statements | crypto activity `documents[]` with `metrics.periodStart`/`periodEnd` for the selected venue, account and category | `declared` | document category and period |
| Reviewed confirmations | `source_coverage_confirmations` rows with `kind: transactions` for the row's scope, institution and account: `through_date` only, no start (the table has `scope, institution, account, kind, through_date, source, sha256, empty_holdings`), so each is end-only evidence under the rule above | `confirmed` | confirmation source and date |

Crypto statements count only when the existing selection in `cryptoStatementCoverageEnd` accepts them: the same venue, account and document category, and for Bithumb the full asset and transaction scope. A statement that reader refuses contributes no period, so the grid never credits a month the freshness row refuses.

Rows whose source group has no parser-declared period are not in the calendar and keep their freshness row: pension snapshots, the gold price, and in this version the US brokerage exports. The US export filenames do carry a period token, but the repository parses `ASOF` as a single day, Chase, Fidelity and Merrill files carry no account token, and the parser lives in `scripts/source-files.mjs` behind filesystem-reading resolvers that nothing under `lib/` imports. Giving US accounts a grid means deciding what an as-of snapshot covers and how a brokerage-level file maps to an account; that is a follow-up design, not a detail of this one.

### Pure helper

`lib/application/coverage-calendar.ts` exports `buildCoverageCalendar(input, options)`:

- `input.rows`: `{ id, group: 'investments' | 'bankCma' | 'crypto', label, periods: CoveragePeriod[], receiptState: 'declared' | 'conflicting' | 'unavailable', disputedSources: string[], historyFrom?: string, retiredOn?: string }`.
- `CoveragePeriod`: `{ start: string | null, end: string, basis: 'declared' | 'confirmed', source: string, sha256Prefix?: string }`, dates as `YYYY-MM-DD`; a null `start` is end-only evidence. Only the first eight hex characters of a hash leave the adapter, so neither the JSON nor the page carries a full digest.
- `options`: `{ today: string, months: number }` (the window ends at `today`'s month; 12, 24 or 36).
- Output: `{ months: string[] /* YYYY-MM */, rows: { id, group, label, expectationRecorded, cells: { month, status, sources: CoveragePeriod[], coveredDays, daysInRange }[] }[] }`.

Rules: no I/O, no clock, no config, no mutation of input (tests freeze it). An invalid date string, or a start after its end, makes the whole row `unavailable` rather than being skipped, the same stance as the receipt reader; a null start is not invalid, it is end-only evidence. Day arithmetic is UTC on `YYYY-MM-DD` strings, as the gap computation already does. Overlapping periods union; a day covered twice is covered once.

### Adapter

`getCoveragePeriods()` in `lib/adapters/portfolio-db.ts` (beside `getSupplementaryCoverage`) returns `input.rows` by reading the sources in the table above through the existing helpers (`loadAccountMap`, `bankAccountGroup`, `retiredBankAccounts`, `readStatementPeriodEvidence`, the crypto activity reader and its statement selection). It reuses the same account grouping and retired-account exclusion as the supplementary adapter, so a bank row here is the same row as there, and the same `as-of.json` account keys as `getAccountCoverage` for Korean brokerage rows. It adds no SQL that writes and no new file read beyond the files those adapters already open.

### Surface

- `/data-ops`: a new `#coverage-calendar` card between the coverage summary and the spending panel. Window chips 12 / 24 / 36 months using the existing `ChipGroup` and a `?months=` URL parameter read from the page's `searchParams` (the page takes none today; an invalid value falls back to 24). One table per source group with the group heading, a legend, and a row per account. A cell is a small square with a status tone and an accessible label (status, month, sources); hover or focus shows the sources and periods. Row label uses `maskAccountLabel`. A `missing` or `conflicting` cell links to its group's existing section anchor (`#account-coverage` or `#supplementary-coverage`), where the row's action already appears; the shared `DataTable` gains no per-row ids in this design.
- `/accounts`: the bank and CMA grid for the account rows already listed there, below the supplementary table, with a link to the full calendar on `/data-ops`.
- Mobile: the grid scrolls horizontally inside the card; a `priority: 'secondary'` text column lists the covered runs (`2025-03 ~ 2025-09, 2025-11`) so the information survives a narrow viewport without the grid.
- Copy in `lib/ui-copy/pages/coverageCalendar.ts`, both languages, every status and the legend; English words in Korean values are limited to the existing allow-list (`CMA`, `PDF`, `CSV`).
- Tones: `covered` success, `partial` warning, `missing` danger, `conflicting` danger, `outside` muted, `unavailable` muted with the unavailable text; a new `COVERAGE_CALENDAR_TONE` table in `lib/tone.ts`, leaving the existing tone tables unchanged.

### CLI

`sources:calendar` joins the read-only command registry: flags `--months 12|24|36` (default 24), `--group`, `--json`. Output adds `calendar` (the helper's output) under the standard envelope with provenance. It exists so the MCP endpoint can expose the same projection without a second code path.

## What the calendar must not do

- Change `status`, `action`, `historyGap`, `freshnessStatus` or the summary counts of any existing row.
- Count or display anything that reveals an account number, a balance or an unmasked file name.
- Treat `covered` for every month as account completeness, or an `outside` month as proof the account did not exist.
- Trigger a download, refresh, confirmation, extraction or network request.

## Tests

Synthetic only; institutions, labels and dates invented.

- Helper: one period covering whole months; a period starting mid-month (`partial` then `covered`); a gap between periods (`missing`); `historyFrom` before the first period (`missing` months) versus no `historyFrom` (`outside`, `expectationRecorded: false`); `retiredOn` mid-window; a month ending after `today`; overlapping and duplicate periods; end-only evidence after a declared period (fills to its end date), end-only evidence with no declared period before it (one day, `partial`), end-only evidence older than the last declared end (no effect); a `conflicting` receipt state turning every in-range month `conflicting`; reversed dates making the row `unavailable`; empty rows; frozen input unchanged; 12/24/36 windows; February and leap years.
- Adapter: a real SQLite fixture with `bank_statement_coverage` (including a null `period_start` row), `source_coverage_confirmations`, an `as-of.json` with declared and conflicting receipts and a crypto activity file with one full-scope and one partial-scope statement, asserting the rows and bases produced, retired-account exclusion, the partial-scope statement contributing nothing, and row identity with the supplementary adapter's rows.
- CLI: `sources:calendar --json` through the existing CLI fixture; envelope, provenance, exit codes; database and policy bytes unchanged.
- Render: both languages, both pages; legend present; no digit run of five or more outside dates (an eight-character lowercase hex token is the hash prefix and is exempt); no form or button that writes; grid cells carry accessible labels; the runs column renders without the grid.
- Repository checks: `pnpm test`, `pnpm typecheck`, `pnpm lint`, `pnpm ui:guardrails` (baseline may only go down), `pnpm build`.

## Rollout

Merge is source delivery only. Showing the calendar on the operating installation is a separate bounded release under the usual acceptance record: both languages, both viewports, counts compared against the detail sections, financial data and evidence unchanged. Old generated metadata shows `unavailable` until a separately authorized extraction regenerates it; the release note says so.

## Left to the builder

Exact cell size and spacing; whether the runs column is hidden on desktop; how the group tables order their rows (proposal: the supplementary table's order, then investments by label); the shape of the hover popover versus a visible caption on focus; the `--group` flag's accepted values (`investments`, `bankCma`, `crypto`).

## Decisions taken while writing

Recorded so the reader can check them rather than rediscover them:

- US brokerage exports are out of this version (see the basis table).
- End-only evidence fills forward from the previous declared period, never backwards, and alone covers one day.
- A `conflicting` receipt state discredits the whole row's range, matching the overview's existing "conflict wins" rule.
- Retired accounts are excluded, matching the supplementary adapter.
- Links go to section anchors; the shared table component is unchanged.
- Hashes leave the adapter as an eight-character prefix only.
