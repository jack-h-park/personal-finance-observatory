# Household ledger plan

December 19, 2026. Status: proposed, nothing here is built yet.

**Goal.** Turn the read-only spending analysis into a household ledger that is
used every week: easy to find, correct for the current month, editable, with
budgets and fixed costs. BankSalad's ledger is the main reference.

**Builds on.** The [spending integration plan](2026-11-21-us-kr-spending.md) (sources,
ledger, review gate), the [operations guide](../../operations/spending-pilot.md) and
the [menu plan](2026-12-16-gui-refactor-3-s4-menu.md) (tab and redirect rules).

## Where things stand

| Area | Today | Why it does not feel like a ledger |
| --- | --- | --- |
| Finding it | Spending is the third tab inside Cash Flow (`/cash-flow/spending`) since the S4 menu merge. | No sidebar item says "spending". The one called "Transactions" lists brokerage trades. |
| Time frame | Opens on the last 12 months. | A ledger opens on this month: spent so far, left to spend, what is coming. |
| Editing | None. The page reads a published snapshot. Owner input exists only for held rows, in the Action Center. | A wrong category or merchant cannot be fixed where it is seen. |
| Categories | Labels come from issuer files, a reviewed reference file and BankSalad. Twelve canonical keys; unknown labels pass through. | The SimpleFIN daily feed carries no category and the reference file is static, so new US purchases mostly arrive uncategorized. Several Korean labels are not mapped. |
| Freshness | US accounts are collected daily, then wait for batch approval. Korean rows need a manual BankSalad export. | The latest months are incomplete, so any budget figure built on them would be wrong. |
| Budget, fixed costs, calendar | None. | These are the core of the reference apps. |

What is already strong and must be kept: one ledger across USD and KRW with dated
exchange rates, duplicate detection across sources, card payments and own transfers
kept out of spending, and evidence for every row.

## What the reference apps offer

| Capability | Reference | Here |
| --- | --- | --- |
| Automatic income / expense / transfer classification with default categories | BankSalad | Kind exists; category needs phase 2 |
| Custom categories, order and subcategories | BankSalad | Phase 2 |
| Edit a ledger entry without changing the account's own record | BankSalad | Phase 2, same principle |
| Monthly budget by category and spending pace against it | BankSalad | Phase 4 |
| Fixed-cost list | BankSalad | Phase 5 |
| Three-month category analysis | BankSalad | Exists for 12 and 24 months; phase 3 adds months |
| Calendar view; weekly, monthly and yearly budgets | Money Manager (Realbyte) | Phase 3 calendar, phase 4 monthly budget only |
| Data export | BankSalad | Phase 6 |

Sources: [BankSalad ledger guide](https://www.banksalad.com/articles/가계부어플-추천-쓰는법-돈관리),
[BankSalad categories](https://help.banksalad.com/66) and
[help center](https://help.banksalad.com/213),
[Money Manager](https://apps.apple.com/kr/app/id560481810). They were read through search
summaries, not by using the apps. Check the screens of the installed apps before
designing phases 3 to 5. Rules, splits and tags below are common in budgeting tools but
were not confirmed for these two apps.

## Design decisions

**D1. Its own sidebar item.** "Spending" / "가계부" sits in the Cash Flow section directly
under Cash Flow. The canonical path is `/spending`, which today only redirects. Tabs:

| Tab | Path | Phase |
| --- | --- | --- |
| This month / 이번 달 (default) | `/spending` | 3; the current summary serves here until then |
| Transactions / 내역 | `/spending/transactions` | 1 |
| Budget / 예산 | `/spending/budget` | 4 |
| Fixed costs / 고정비 | `/spending/recurring` | 5 |
| Analysis / 분석 | `/spending/analysis` | 3, takes over the current summary |
| Review / 검토 | `/spending/review` | 1 |

`/cash-flow/spending` becomes a 307 that keeps its query and maps `view` to the new tab.
The Cash Flow summary keeps its spending total and links here. Rename the brokerage list
"Investment Transactions" / "투자 거래 내역". This partly reverses owner ruling Q1 of the
menu plan (19 items instead of 18), so it needs an owner yes.

**D2. Evidence stays immutable; edits are a separate layer.** The imported ledger and its
review gate do not change. Owner edits go to `state/spending-owner.sqlite`, written only by
the web app, keyed by the ledger's stable transaction ID. Edits apply when a page is read,
so they show at once instead of waiting for the 30-minute runner. If a transaction ID ever
disappears, its edit is listed in Review and never silently dropped.

| Table | Holds |
| --- | --- |
| `category` | key, parent, both names, order, archived |
| `txn_edit` | category, merchant name, note, excluded from spending |
| `txn_split` | parts of one transaction; they must add up to it exactly |
| `rule` | conditions (merchant, account, amount range), result, priority |
| `budget` | month, category or total, amount in KRW |
| `recurring` | merchant, cadence, expected amount and tolerance, state |
| `manual_txn` | cash and other entries with no source |
| `edit_log` | append-only before and after of every change |

**D3. One order of precedence.** Owner edit, then split, then rule, then issuer label, then
reviewed reference, then BankSalad label, then uncategorized. The page shows which one
decided.

**D4. One reader for every page.** Overview, Cash Flow and Housing also use spending. They
must read the same merged result, through one adapter, or their totals will disagree with
the ledger. This is part of phase 2, not a follow-up.

**D5. Incomplete months are marked, not hidden.** Each month shows how far each account is
covered. Budget pace and month comparisons carry a warning while an account that normally
has activity is behind. Missing data is never drawn as low spending.

**D6. Writes are owner only.** Reuse the origin and fetch-site checks of
`/api/spending-review`, add size limits and revision checks for concurrent tabs, and keep
every route behind the existing gate (`middleware.ts` must cover `/spending/:path*`).

**D7. Suggestions never apply themselves.** A classifier may propose a category for an
unknown merchant. The owner accepts it, which creates a rule. If a model is used, run it
on the Studio; merchant data does not leave the host.

## Phases

Each phase is usable alone and ships as one or a few PRs.

| Phase | Delivers | Done when |
| --- | --- | --- |
| **0. Findable** | D1 sidebar item, paths and redirects with the content unchanged. | Spending is one click from any page on desktop and mobile. Every old URL lands on the same view. With no published snapshot, all its routes answer 404. |
| **1. Current** | Approve pending batches in the browser ([#591](https://github.com/jack-h-park/personal-finance-observatory/pull/591)), wider use of the existing automatic policy for known card merchants, coverage by account and month, a monthly reminder for the BankSalad export. | US rows appear within a day of collection without a terminal. The page names each account that is behind and since when. The last completed month is complete. |
| **2. Editable** | `spending-owner.sqlite`, the shared reader (D4), edit panel, bulk edit, "apply to this merchant from now on" rules, category management, missing label mappings. | An edit shows immediately on every page that uses spending. Replaying imports keeps all edits. Under 5% of the last three months' purchase amount is uncategorized. Backup and restore of the new file are tested. |
| **3. This month** | Month switcher, spent so far against the same day last month, calendar with daily totals, top categories, recent entries. Analysis tab takes the current long-range view. | The default tab answers "how much have I spent this month, and on what" without scrolling on a phone. Calendar totals equal the month total. |
| **4. Budget** | Total and per-category monthly budgets, suggestion from the last three complete months, remaining amount, daily allowance, pace. | Budget use equals the ledger's category totals, refunds and splits included. An incomplete month shows the D5 warning. |
| **5. Fixed costs** | Detection of repeating charges, confirm or dismiss, upcoming list, alert for a missed or changed charge, fixed against variable split. | Confirmed items predict next month's fixed total. Detection is checked against history before it is shown. |
| **6. Depth** | Splits, tags, cash entry, full-text search, CSV export, Korean installments once a real sample exists. | Decide the order by what is missed after a month of use. |

Progress on 2026-12-22: phase 0 shipped (#627, #628). In phase 1, browser approval
(#630, replacing #591), coverage by account (#631) and automatic approval (#639, #645) shipped.
The monthly BankSalad reminder waits for a separate personal-finance agent.

Phase 1 comes before budgets on purpose: budgets on incomplete months teach the reader to
ignore them. Phases 0 and 1 are independent and can run in parallel. Phase 2 blocks 3 to 6.

## Checks for every phase

- Sample mode has synthetic data for each new screen. No real merchant, amount or account
  name enters this public repository, its PRs or its fixtures.
- The totals test: sum of categories, calendar, budget use and Cash Flow agree to the won.
- English and Korean copy, 375 px width, light and dark, and the loading, empty, partial
  and stale states from the shared UX guidelines.
- A backup of `spending-owner.sqlite` exists before the first production write. Unlike the
  imported ledger, it cannot be rebuilt from sources.

## Not in scope

Direct Korean MyData or Open Banking access, moving money, receipts by OCR, shared
multi-user editing, and a native app. The pages stay usable on a phone.

## Owner decisions

| # | Question | Recommendation | Decided |
| --- | --- | --- | --- |
| 1 | Give spending its own sidebar item again? | Yes, named "Spending" / "가계부" | Yes, 2026-12-20. Phase 0 built on it. |
| 2 | Budget currency | KRW, with USD converted at the posting-date rate as today | Open |
| 3 | Do rent and other fixed costs count in the budget? | Yes in the total, shown apart from variable spending | Open |
| 4 | Automatic approval of US card rows | Yes for purchases from merchants already approved; refunds, transfers and new merchants still wait | Yes, wider than recommended, 2026-12-22: every unique posted card debit except issuer charges and cash (#639). Bank money-in, listed own transfers and SnapTrade rows SimpleFIN already holds followed (#645). |
