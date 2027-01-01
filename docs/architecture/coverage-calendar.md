# Source coverage calendar

Status: source delivery only; showing it on the operating installation is a separate bounded release, and old generated metadata shows "no period metadata" until a separately authorized extraction regenerates it. Implements the [design](../superpowers/specs/2026-12-03-coverage-calendar-design.md) through the [plan](../superpowers/plans/2026-12-04-coverage-calendar.md).

## Contract

`lib/application/coverage-calendar.ts` exports `buildCoverageCalendar(input, { today, months })`, a pure function with no I/O, clock, config or input mutation. `resolveCoverageWindow` turns a `?months=` value into 12, 24 or 36, falling back to 24. Each month cell takes one of six statuses: `covered`, `partial`, `missing`, `conflicting`, `outside`, `unavailable`. `coveredRuns` lists a row's covered months as runs for the text column.

The expected range starts at the account map's `historyFrom`; otherwise at the earliest declared period start; otherwise, when the row has only end-only evidence, at the first day of the month of the earliest end-only date. Months before the start are `outside`, and without `historyFrom` the row carries `expectationRecorded: false`. The range ends at `retiredOn` when it is earlier than today, otherwise at today (the portfolio's day); later days are `outside`. The month containing today has not closed, so no statement for it can exist yet: when the range is still open (no `retiredOn` before today) and no evidence reaches into that month, it is `outside` rather than `missing`, and so never links to an action. Evidence that does reach into it keeps its credit, `covered` or `partial` over the days up to today, and `coveredRuns` follows the same cells. A `conflicting` row stays `conflicting` there, and a range closed by an earlier `retiredOn` judges its last month like any other, so a retirement month with no evidence still reads `missing`. Earlier months with no evidence still read `missing`. End-only evidence (a reviewed confirmation, or a bank coverage row with no start) covers the days from the day after the latest declared end before it up to its own end, or the end day alone when no declared period ends before it; evidence dated inside a declared period adds nothing, and it never reaches backwards. A `conflicting` receipt state turns every in-range month `conflicting`.

Output rows carry `receiptState` and `disputedSources` in addition to `{ id, group, label, expectationRecorded, cells }`, so the page draws the conflict badge without a second lookup. `receiptState: 'unavailable'` makes the whole row unavailable even when the map has a `historyFrom`; a `historyFrom` with no periods reads `missing` only for a `declared` row. A malformed `historyFrom` or `retiredOn` makes the row `unavailable` rather than throwing.

`getCoveragePeriods()` in `lib/adapters/portfolio-db.ts` builds the input rows. `pnpm sources:calendar [--months] [--group] [--json]` (`lib/cli/sources-calendar.ts`) returns the same projection under the standard envelope, and the same projection is the MCP tool `sources_calendar` (see [MCP](../operations/mcp.md)).

## Where periods come from

- Banks and CMA: `bank_statement_coverage` rows plus bank-scope `transactions` confirmations (end-only evidence), grouped by `bankAccountGroup` in the supplementary adapter's order, with retired accounts dropped.
- Investments: Korean statement receipts from `as-of.json` through `readStatementPeriodEvidence`, which gained an additive `disputedSources` field; closed brokerage accounts are dropped. Investment-scope confirmations are not read.
- Crypto: `cryptoStatementPeriods`, a per-document reader that accepts each full-scope statement on its own and keeps gaps. `cryptoStatementCoverageEnd`, the freshness reader, behaves as before (its body now shares `acceptedPeriod` with the new reader) and still refuses the whole set when one document is malformed or partial, so a crypto row can show covered months while its freshness row reads unconfirmed.
- Excluded: US brokerage exports, pension snapshots, the gold price and retired accounts. They keep their freshness rows.

Only the first eight hex characters of a SHA-256 and `maskFileName`-masked file names leave the adapter. The CLI's JSON leak check is scoped to the `calendar` field because the shared `provenance` block carries the policy file hash in full by design.

## Surfaces

`/data-ops/coverage` shows the `#coverage-calendar` card with 12 / 24 / 36 window chips, one table per group. `/accounts` shows the bank and CMA grid with a link to the full calendar. `components/CoverageCalendar.tsx` draws both.

## Decisions the build fixed

- Crypto cells show the masked document file name rather than a category label; the category is the group heading.
- Below the `md` breakpoint each row must fit a phone's card without sideways scroll, so the group tables pass `minWidth="0"` to `DataTable`. Its default 48rem minimum would otherwise keep the hidden month strip's width and push the covered-runs column past the card's right edge. From `md` the strip's own width sets the table's width, and the card scrolls sideways only when that is wider than the card.
- A multi-currency bank account is one calendar row, its currency series folded together and labelled `${institution} ${mapName}` by its map entry, while the supplementary table shows one row per currency series. The `/accounts` grid therefore shows every `bankCma` row from `getCoveragePeriods()` rather than joining on the supplementary table's labels.
- The month strip is the `priority: 'secondary'` column and the covered-runs column is always shown, so below the `md` breakpoint a row reads as account plus covered runs with no grid. Runs are formatted with `fmtMonth` per language.
- On a linked `missing` or `conflicting` cell only `aria-label` carries the "open action" wording; `title` holds the plain label. Cell links are plain anchors to the existing section that lists the row: `coverageDetailAnchor` sends bank and CMA rows, and the IRP, pension savings and gold investment rows (`SUPPLEMENTARY_KR_ACCOUNT`, the same filter `getAccountCoverage` applies), to `#supplementary-coverage`, and every other row to `#account-coverage`.

## What the calendar must not do

- Change `status`, `action`, `historyGap`, `freshnessStatus` or the summary counts of any existing row.
- Count or display anything that reveals an account number, a balance or an unmasked file name.
- Treat `covered` for every month as account completeness, or an `outside` month as proof the account did not exist.
- Trigger a download, refresh, confirmation, extraction or network request.
