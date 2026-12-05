# Source coverage calendar

Status: source delivery only; showing it on the operating installation is a separate bounded release, and old generated metadata shows "no period metadata" until a separately authorized extraction regenerates it. Implements the [design](../superpowers/specs/2026-12-03-coverage-calendar-design.md) through the [plan](../superpowers/plans/2026-12-04-coverage-calendar.md).

## Contract

`lib/application/coverage-calendar.ts` exports `buildCoverageCalendar(input, { today, months })`, a pure function with no I/O, clock, config or input mutation. `resolveCoverageWindow` turns a `?months=` value into 12, 24 or 36, falling back to 24. Each month cell takes one of six statuses: `covered`, `partial`, `missing`, `conflicting`, `outside`, `unavailable`. `coveredRuns` lists a row's covered months as runs for the text column.

The expected range starts at the account map's `historyFrom`, otherwise at the earliest accepted period (earlier months are `outside` and the row carries `expectationRecorded: false`), and ends at `retiredOn` or the end of the current portfolio month. End-only evidence (a reviewed confirmation, or a bank coverage row with no start) covers only the days after the latest declared end up to its own end, or the end day alone when no declared period exists; it never reaches backwards. A `conflicting` receipt state turns every in-range month `conflicting`.

Output rows carry `receiptState` and `disputedSources` in addition to `{ id, group, label, expectationRecorded, cells }`, so the page draws the conflict badge without a second lookup. `receiptState: 'unavailable'` makes the whole row unavailable even when the map has a `historyFrom`; a `historyFrom` with no periods reads `missing` only for a `declared` row. A malformed `historyFrom` or `retiredOn` makes the row `unavailable` rather than throwing.

`getCoveragePeriods()` in `lib/adapters/portfolio-db.ts` builds the input rows. `pnpm sources:calendar [--months] [--group] [--json]` (`lib/cli/sources-calendar.ts`) returns the same projection under the standard envelope, and the same projection is the MCP tool `sources_calendar` (see [MCP](../operations/mcp.md)).

## Where periods come from

- Banks and CMA: `bank_statement_coverage` rows plus bank-scope `transactions` confirmations (end-only evidence), grouped by `bankAccountGroup` in the supplementary adapter's order, with retired accounts dropped.
- Investments: Korean statement receipts from `as-of.json` through `readStatementPeriodEvidence`, which gained an additive `disputedSources` field; closed brokerage accounts are dropped. Investment-scope confirmations are not read.
- Crypto: `cryptoStatementPeriods`, a per-document reader that accepts each full-scope statement on its own and keeps gaps. `cryptoStatementCoverageEnd`, the freshness reader, is unchanged and still refuses the whole set when one document is malformed or partial, so a crypto row can show covered months while its freshness row reads unconfirmed.
- Excluded: US brokerage exports, pension snapshots, the gold price and retired accounts. They keep their freshness rows.

Only the first eight hex characters of a SHA-256 and `maskFileName`-masked file names leave the adapter. The CLI's JSON leak check is scoped to the `calendar` field because the shared `provenance` block carries the policy file hash in full by design.

## Surfaces

`/data-ops` shows the `#coverage-calendar` card with 12 / 24 / 36 window chips, one table per group. `/accounts` shows the bank and CMA grid with a link to the full calendar. `components/CoverageCalendar.tsx` draws both.

## Decisions the build fixed

- Crypto cells show the masked document file name rather than a category label; the category is the group heading.
- Multi-currency bank rows are labelled `${institution} ${mapName}`, while the supplementary table labels the same account by its first currency series. The `/accounts` grid therefore shows every `bankCma` row from `getCoveragePeriods()` rather than joining on the supplementary table's labels.
- The month strip is the `priority: 'secondary'` column and the covered-runs column is always shown, so below the `md` breakpoint a row reads as account plus covered runs with no grid. Runs are formatted with `fmtMonth` per language.
- On a linked `missing` or `conflicting` cell only `aria-label` carries the "open action" wording; `title` holds the plain label. Cell links are plain anchors to the group's existing section.

## What the calendar must not do

- Change `status`, `action`, `historyGap`, `freshnessStatus` or the summary counts of any existing row.
- Count or display anything that reveals an account number, a balance or an unmasked file name.
- Treat `covered` for every month as account completeness, or an `outside` month as proof the account did not exist.
- Trigger a download, refresh, confirmation, extraction or network request.
