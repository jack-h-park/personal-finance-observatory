# Housing compare: a page that answers at once

Status: approved, built and deployed on 2026-12-22. The first deploy sent the page late; the fix was
deployed the same day, and both are under "Measured after the deploy". Loading feedback across the Studio
apps is a separate design and a separate change:
[2026-12-22-loading-feedback-design.md](2026-12-22-loading-feedback-design.md).

## Why

Opening `/housing/compare` takes over five seconds, and so does each press of its return switch.
The server does the work synchronously on its only thread, so every other page waits too.

## What was measured (2026-12-22)

Live service, read-only: three `curl` runs per main page over loopback, one for the rest, and one
headless browser run per click. Stage times: the deployed code run once by hand on the same host,
read-only, at normal priority.

| Case | Time |
|---|---|
| `/housing/compare`, server time to first byte | 5.2-5.5 s; the body then arrives in 2 ms |
| Tab click from `/housing`, click to content | 5.8 s |
| A press of the return switch | 5.1 s |
| `/housing` | 0.05-0.07 s |
| `/rebalance`, `/rebalance/settings` | 1.4 s each |
| `/taxes`, alone / requested while compare computes | 0.01 s / 5.5 s |

| Stage of the compare page | Time by hand |
|---|---|
| `getHousingBases` | 0.03 s |
| `getCashRaiseInput` | 0.95 s, most of it one query in `readCash` |
| `buildCashRaisePlans`, four deposits | 2.6-2.9 s, 0.55-0.95 s each |

By hand the stages sum to about 3.6 s, against 5.2 s in the service. The service process runs at a
lower scheduling priority, and a run forced to the utility tier took 5.9 s, so priority is the
likely cause of the gap. It has not been tested on the service itself.

A local production build on sample data answers in under 10 ms, so it cannot show this problem.

## Goals

- The title, tabs and listing form appear at once, even when the plans are not ready.
- Coming back, or pressing the return switch, does not recompute anything.
- One slow page no longer holds up the others for seconds.
- Every figure stays exactly what it is today.

Non-goals: changing how plans are chosen, moving the planner to a worker, changing the database
schema, prefetching this page.

## Approaches

- **A. Fix the balance query.** 558 ms to 4 ms with identical rows. Also helps `/rebalance`.
- **B. Reuse a plan whose inputs are identical.** Removes the planner from every repeat view.
- **C. Send the page first and compute after, one deposit at a time.** Fixes the first view.
- **D. Raise the service's launchd priority.** Perhaps 30% on every page; unproven.
- Rejected: a time-based cache (can show old figures), prefetching (runs the planner whenever
  `/housing` is opened), and faster scoring in `selectForYear` (tried; 15%, identical output).

Chosen: A, B and C together. D is a separate trial, outside this change.

## Design

### A. The balance query

`readCash` in `lib/adapters/rebalance-input.ts` finds each pool's latest balance with a subquery per
row. Replace it, for `brokerage_cash`, with one pass: `row_number()` partitioned by institution,
account, pool, currency and wrapper, over rows whose asset class is `security`, newest `as_of_date`
then highest `id` first; keep row 1. The wrapper filter, the child-account filter and the output
order do not change. All the columns involved are `not null`, so no row changes sides.

### B. Reuse by content

A new server-only module wraps `buildCashRaisePlans` followed by `fundingFrom`, and returns the small
`Funding` object the page needs.

- **Key:** SHA-256 of everything the result depends on: the whole planner input, the tax policy, the
  target, keep-back, needed-by date, the four selection sets as sorted lists, and the current
  calendar year. The year is there because `summarizeTaxCandidates` falls back to the clock when the
  policy has no `taxInputYear`.
- **Freshness:** the database and settings are still read on every request. Only the calculation is
  skipped, and only when all of its inputs are equal, so a data refresh or a saved setting takes
  effect on the next request. There is no expiry time and nothing to invalidate.
- **Storage:** in memory, 64 entries, least recently used dropped first. Never on disk: these are
  personal figures. A restart or deploy starts empty.
- **Sharing:** the entry holds the pending result, so two requests for one key compute it once. A
  failure is not kept. The stored object is frozen.
- `/tax-planning/cash-raise` keeps calling the planner directly; it needs the whole plan.

### C. Page first, figures after

- The page renders the header, tabs, section titles, reference return, listing form and notes
  without waiting for the planner input.
- The deposit section and the listing result become two async components, each in its own `Suspense`
  boundary. They share one planner input per request. An unreadable exclusions list still shows its
  message in the listing's place and leaves the deposit section out, as now.
- Before the planner input is read and before each uncached deposit, the code yields to the event
  loop so the first part can be sent and other requests can run. Deposits run one after another.
  One turn of the loop may not be enough for that, so it is proven with a slow planner (below).
- The fallback keeps the shape of what is coming: the accent card and four deposit cards, using the
  kit's `Skeleton`, with a line saying the cost of each deposit is being calculated, in both
  languages. The listing's fallback appears only when a listing was entered.
- The boundaries carry no key that changes with the query, so the return switch keeps the current
  cards on screen until the new ones are ready.
- An unexpected error in either section reaches `app/error.tsx`, as it does today.

The listing form is a plain GET form and still loads a new document. That stays.

## Checks

- `readCash`: a test with several dates, a tie on date, two pools, two currencies, a non-taxable
  wrapper and a child account, with the expected rows written out.
- Reuse: equal inputs compute once, also when asked at the same time; changing any one key part
  computes again; a failure is retried; the 65th entry drops the oldest.
- `Funding` through the new module equals the direct calculation on the planner's existing fixtures.
- No test renders this page today. New ones cover both sections: figures, unreadable exclusions,
  no listing entered, and the fallbacks.
- On a local production build with a planner slowed to 0.7 s a deposit, the first part arrives
  within 0.5 s and another page requested meanwhile answers within 1.5 s. Sample data alone is too
  fast to show either.
- The full tests, typecheck, lint and UI guardrails pass.
- Before a deploy is proposed, the rows and `Funding` of the old and new code are compared on the
  live database, read-only, reporting only equal or not equal.

Targets on the live service after a deploy, measured the same way:

| Case | Now | Target |
|---|---|---|
| Time to first byte, nothing reusable | 5.2 s | 0.5 s |
| All figures shown, nothing reusable | 5.2 s | 4.5 s |
| All figures shown, repeat view or return switch | 5.1 s | 0.5 s |
| `/taxes` requested while compare computes | 5.5 s | 1.5 s |
| `/rebalance` | 1.4 s | 0.8 s |

These are estimates. If one is missed, the result is reported rather than the target moved.

## Separate trial: service priority

`deploy/com.jackpark.stock-observatory.plist` sets no `ProcessType`. The trial sets it to
`Interactive`, repeats the measurements and keeps the setting only if they improve. It changes a
running service, so it needs its own approval.

## Left to the builder

Names and file placement, how to yield, and the skeleton's exact line counts.

## Found while building

- **A press could go unanswered.** Once content streams, a return switch or refresh could be answered
  in full by the server and never shown. The cause is a known React fault
  ([facebook/react#37830](https://github.com/facebook/react/issues/37830)) in the React build inside
  Next 15.5.29, and still in 15.5.31. The one-line upstream fix (facebook/react#36134) is added to the
  existing `patches/next@15.5.29.patch`. A deploy therefore has to install dependencies before it
  builds. Drop it once Next bundles React 19.3 or later.
- **The pause has to outlast a round trip.** With a 5 ms pause the server sent the first part in 0.03 s
  but the browser showed it after 0.8 s, because its style and script requests waited behind the first
  calculation. The pause is about 50 ms, taken in five steps (see "Measured after the deploy").
- **One line for all long work.** With a listing entered both sections calculate, and separate pauses
  ran out during each other's work, so pieces ran back to back. The planner input and every deposit now
  share one queue with a pause before each piece.

## Measured before the deploy

Local production builds on sample data, with the planner slowed to 0.7 s per run:

| | Before | After |
|---|---|---|
| First byte, nothing computed yet | 2.9 s | 0.02 s |
| Tab press until the page shows | 3.3 s | 0.1 s |
| All figures, first visit | 2.9 s | 3.2 s |
| Return switch | 2.9 s | 0.1 s |
| Another page meanwhile | 2.6 s | 0.7 s |

72 return switches in three browsers: none stuck. On the live data, read-only, the planner input and
five fundings were equal between the old and the new code, and reading the input took 0.5 s instead of
1.2 s.

## Measured after the deploy (2026-12-22)

Live service over loopback, on a host busy with other work. "Before" was taken minutes earlier.

| Case | Before | After | Target |
|---|---|---|---|
| First byte, first visit after the restart | not measured | 1.6 s | 0.5 s, missed |
| All figures, first visit after the restart | not measured | 7.5 s | 4.5 s, missed |
| First byte, repeat view | 5.9 s | 0.8-1.0 s, once 1.7 s | 0.5 s, missed |
| All figures, repeat view | 5.9 s | 0.8-1.0 s, once 1.8 s | 0.5 s, missed |
| `/taxes` while compare computes | 5.6 s | 0.5-1.3 s | 1.5 s, met |
| `/rebalance` | 1.5 s | 0.7 s | 0.8 s, met |

The page did not arrive ahead of its figures. A trace of the same build on the live data showed why:
the 50 ms timer was set, the same request then held the server for another 138 ms, and the timer, by
then overdue, started the data read before the page was sent. The pause is now five steps of 10 ms, so
a block uses up one step at most.

Local production builds with that block and a 0.5 s data read added, at the service's lower priority:

| | Deployed build | With the fix |
|---|---|---|
| Tab press until the page shows | 1.3 s | 0.2 s |
| Tab press until the figures show | 1.3 s | 1.1 s |
| First byte, repeat view | 0.9-2.0 s | 0.2 s |

Figures on a repeat view still wait for the data read, about 0.5 s, so that target stays out of reach
without reusing the read itself. What holds the server for 138 ms has not been identified.

With the fix live: a tab press shows the page in 0.3 s and the first byte arrives in 0.16-0.22 s (target
met). Figures on a repeat view take 0.83 s (target missed) and a new calculation 5.5 s (target missed).
`/taxes` takes up to 1.0 s meanwhile, and `/rebalance` 0.6 s (both met). Speed work stopped there.
