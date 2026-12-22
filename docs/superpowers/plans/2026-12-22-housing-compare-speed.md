# Housing compare speed: implementation plan

Spec: [2026-12-22-housing-compare-speed-design.md](../specs/2026-12-22-housing-compare-speed-design.md).
Executed inline in one session. No push, PR or deploy as part of it.

## Constraints

- Every figure stays exactly what it was. Invented data only in tests.
- Plans are kept in memory only, never on disk.
- New copy exists in English and Korean.

## Tasks

- [ ] **1. Balance query.** `readCash` in `lib/adapters/rebalance-input.ts` ranks `brokerage_cash` once.
  `tests/rebalance-cash-latest.test.ts` pins the rows and passes on the old query first.
- [ ] **2. Reuse.** `lib/housing/funding.ts`: `createFundingSource({ plan, limit, pause, year })`
  returns `(args: FundingArgs) => Promise<Funding>`; `housingFunding` is the app's instance, limit 64.
  `tests/housing-funding.test.ts`: equal to the direct calculation; one computation for equal or
  simultaneous requests; a new one when any key part changes; a failure is retried; the oldest is dropped.
- [ ] **3. Page.** `app/housing/compare/deposits.tsx` (`DepositSection`, `DepositFallback`) and
  `listing.tsx` (`ListingSection`, `ListingFallback`) await the planner input and the funding inside
  `Suspense`; `page.tsx` keeps the header, tabs, form and notes. `tests/housing-compare-sections.test.ts`.
- [ ] **4. Proof.** A local production build with the planner slowed by a temporary edit: first byte
  within 0.5 s, another page within 1.5 s. The edit is not committed.
- [ ] **5. Live data, read-only.** Old and new rows and `Funding` compared by hash; only equal or not
  equal is reported.
- [ ] **6. All checks** and an independent review of the branch.

## Review focus

- Both sections need the planner input: one read per request, and a failed read must not become an
  unhandled rejection.
- An unreadable exclusions list with no listing entered still shows its message.
- A press of the return switch keeps the cards on screen.
- A saved setting or a data refresh changes the figures on the very next request.
- The year turning over with the same data computes again.
