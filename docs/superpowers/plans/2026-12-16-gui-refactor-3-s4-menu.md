# GUI Refactor 3, S4: Menu Regrouping Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. Each task below is handed to a separate implementer and is self-contained.

**Goal:** Cut the sidebar from 29 links to 18 by merging pages that tell one story into one page with route tabs, without breaking a single existing URL. Every absorbed route either stays as a tab route or redirects with its query string. The sidebar and the tab rows are read from one model (`lib/nav.ts` plus the sidebar copy), so they cannot drift. The collapsible "Detailed Records" group goes away. Headers become uniform: a page in the sidebar shows its section as the eyebrow, a page below another shows a breadcrumb, nothing shows a "back" link, and every sidebar heading has its emphasis.

**Architecture:** Five stacked PRs, one task each, in the source plan's order: (1) the Taxes section, plus the shared tab infrastructure every later task uses; (2) the Cash Flow section and removal of the collapsible group; (3) the Assets section (pension becomes a tab of Total Assets; review and rebalancing move in); (4) the Data section and the single Settings item; (5) header normalization and the guard tests that keep the header rules mechanical. Tasks 1 to 4 each leave the sidebar, the page names, the tab titles and every test consistent, so each PR can merge alone.

**Tech Stack:** Next.js 15 app router, React 19 server components, Tailwind 3.4, `node:test` through `tsx --test`, `scripts/ui-guardrails.mjs`, the S0 screenshot net (`scripts/ui-routes.mjs`, `ui:snap`, `ui:a11y`, `ui:mobile`, `ui:shape`).

**Spec:** The third GUI refactoring plan (2026-12-10), section "Menu tree" (the problems, the merge table, the implementation approach) and the S4 row of its phase table (five PR groups; done when the page-name and block tests pass, old routes redirect, and browser tab titles read `<page> · <app>`). The S2 plan (`docs/superpowers/plans/2026-12-11-gui-refactor-3-s2-primitives.md`, Task 2) built `NavTab`, `navTabs` and `<PageTabs>`; S4 is their first real use. The R4 plan (`docs/superpowers/plans/2026-11-17-gui-refactor-2-r4-information-architecture.md`) set the patterns S4 reuses: `redirectWithQuery` page redirects (`app/cost-basis/page.tsx`), `routeName`/`routeSection` read from the sidebar, `PageHeader parent` breadcrumbs, `ACTIVE_ALIASES`. This file is the authority for the implementer. Every path and key was checked on `main` at `896f459`; line numbers drift, so match on the quoted string.

**Owner rulings (2026-12-15, all took the recommendation; see the `gui-refactor-3-decisions` memory):**

- **Q1** The four cash-flow items become one page with Summary / Inflow / Spending / Dividends & Interest tabs.
- **Q2** Pension becomes a tab of Total Assets.
- **Q3** Tax Overview and Tax History merge into one page; the tax-planning sub-screens become tabs.
- **Q4** Tax Lots and Realized Lots merge into one page (Holding / Realized tabs).
- **Q5** The six data screens become three; Portfolio Review and Rebalancing move to the Assets section (this changes R4's layout).
- **Q6** The three settings screens become one Settings item at the bottom of the sidebar (this changes R4's layout).
- Q7 and Q8 belong to S5 and are out of scope here.

### The count: 29, not 31

The source plan says 31 → 18. The sidebar on `896f459` holds **29 links**: Overview 2, Assets & Cash Flow 10 (7 links plus the 3 in the Detailed Records group), Taxes 6, Review & Data 8, Settings 3. Counting the group's toggle row as an item gives 30. The source's 31 most likely came from an earlier tree. The **target of 18 matches the merge table exactly**: Overview 2, Assets 4, Cash Flow 4, Taxes 4, Data 3, Settings 1. So S4 removes 11 links, not 13. How each task gets there:

| After | Links | Change |
|---|---|---|
| start | 29 | |
| Task 1 | 27 | `/taxes/history` and `/realized` become tabs |
| Task 2 | 24 | `/income`, `/cash-inflow`, `/spending` become tabs; the group dissolves, and its 3 links stay as plain items |
| Task 3 | 23 | `/pension` becomes a tab |
| Task 4 | 18 | `/reconciliation`, `/data-connections`, `/data-map` become tabs; 3 settings become 1 |

## Rulings made in this plan

Each ruling is binding for the implementers. If the owner overturns one, the controller adjusts the affected task before it starts.

- **D1. The page path renders the default tab.** A merged page's sidebar `href` is its first tab, and its other tabs live at their own paths. Rationale: the source plan's "every tab is a route", and the sidebar link and the first tab can never disagree.
- **D2. URL rule: a tab route lives under its page's path. A route that already nests there keeps its path. A route that does not nest moves under the page's path, and its old path redirects with its query string. The one exception: a route that owns sub-routes, route handlers or server actions keeps its path and joins the page as a non-nested tab.** Rationale: the URL then says which page it belongs to (the source's `/cash-flow/inflow` example) wherever that costs nothing. Moving a route that has actions, exports or children would change revalidation paths, download URLs and child URLs for no reader-visible gain. The rule applies as follows:
  - Kept and nested: `/taxes/history`, `/tax-planning/cash-raise`, `/tax-planning/reserve` (plus its two segment routes), `/tax-planning/annual`.
  - Moved, with a redirect from the old path: `/cash-inflow` → `/cash-flow/inflow`, `/spending` → `/cash-flow/spending`, `/income` → `/cash-flow/dividends-interest`, `/pension` → `/net-worth/pension`, `/reconciliation` → `/data-ops/reconciliation`, `/data-connections` → `/accounts/connections`, `/data-map` → `/accounts/sources`. Each is a leaf `page.tsx` (`/spending` also has a `loading.tsx`, which moves with it), with no actions or children.
  - Kept but not nested (the exception): `/realized` (owns `/realized/cross-border`, `/realized/export`, `/realized/export/notes`), and `/tax-settings`, `/rebalance/settings`, `/net-worth/settings` (each has an `actions.ts` that revalidates and redirects to its own path).
- **D3. Redirects are `redirect(redirectWithQuery(newPath, await searchParams))` in the old `page.tsx`.** This is the `/cost-basis` pattern: a 307 that keeps every parameter. The browser carries a `#fragment` across the redirect, but in-app links are still updated to the new path. Do not use `permanentRedirect` (a cached 308 would be hard to undo), and do not use `next.config` redirects (the existing pattern is in-tree and testable). `/dividends` is retargeted straight to `/cash-flow/dividends-interest`, so there is no double hop.
- **D4. The sidebar lights the page that owns a tab.** `activeHref` matches the longest prefix over the item hrefs **and** their tab hrefs, then maps a tab back to its item. So `/realized/cross-border` lights Tax Lots, `/rebalance/settings` lights Settings (it beats `/rebalance` on length), and `/net-worth/pension` lights Total Assets. `ACTIVE_ALIASES` keeps `/positions` → `/holdings` and `/taxes/records` → `/taxes/history`. The latter is now a tab of `/taxes`, so it lights Tax Records.
- **D5. Names.** `routeName(item href)` stays the sidebar label. A non-default tab's name is `<tab label> · <page label>`, for example "Realized · Tax Lots" or "실현 · 세금 단위". The browser title of a default tab therefore reads `<page> · <app>`, and a non-default tab reads `<tab> · <page> · <app>`. Rationale: this meets the done-when (`<page> · <app>`, with no sub-page's long copy title in the browser tab) while keeping the existing "route names are distinct" test. Without the prefix, four browser tabs would read identically, which is the history problem `lib/page-names.ts` exists to fix. A new `routeLabel(href)` returns the short tab label, for link text inside the same page.
- **D6. One header per merged page.** Every tab route renders the same `PageHeader`: the eyebrow is the section, and the title and emphasis are the page's. The tab keeps its own `subtitle`, `status`, `actions` and `autoRefresh`, because those describe the tab's content. `<PageTabs>` sits directly under the header. A former page title that is more specific than its tab label becomes the tab's first `SectionHeading` (h2): the three 2027 estimate titles, "Cash raise planner" and "Hypothetical annual tax planning". A former title that equals its tab label is dropped from the screen.
- **D7. One underline tab row per page.** A tab route whose content had its own `<Tabs>` row (`/spending` views, `/data-connections` country) switches it to `LinkSegmentedControl` (`components/LinkChips.tsx`), keeping the same keys, hrefs and labels. Holdings is not merged, so its own `<Tabs>` row stays.
- **D8. The 2027 estimate is one tab with three link segments.** US is `/tax-planning/reserve` (default), Korea is `/tax-planning/reserve/korea`, Korea–US is `/tax-planning/reserve/cross-border`. The segment routes are not nav tabs: on all three, `PageTabs current="/tax-planning/reserve"`. Rationale: the routes already exist and nest, so the segments cost no redirect.
- **D9. Tab gating mirrors item gating.** `NavTab` gains `supplementary?: true` and `localPilot?: true`. The Pension tab is `supplementary` and the Spending tab is `localPilot`. `PageTabs` renders nothing when fewer than two tabs are visible.
- **D10. Settings is a pinned last section.** The section label is "Settings" / "설정", with one item, "Settings" / "설정", at `/tax-settings` (D1 and D2) and three tabs: Tax / Rebalancing / Total Assets. `NavSection` gains `pinned?: true`. The sidebar draws a pinned section at the bottom of the nav, under a divider and without its label (the item already says "Settings"). Pages still show the section as their eyebrow, so the header rule has no exception.
- **D11. Section labels.** Assets / 자산 (the sidebar copy already holds this pair as `assets`), Cash Flow / 현금 흐름, Taxes / 세금, Data / 데이터 (new), Settings / 설정. The Cash Flow section and its first item share one label, as the owner-accepted table has it. On `/cash-flow` the eyebrow therefore repeats the title, which is accepted.
- **D12. In-page links.** A link row that only duplicates the new tab row is removed: the By-tax-year / By-payment-date links in `app/taxes/view.tsx`, and the five sub-screen links in the `/tax-planning` header. A cross-reference that explains scope stays, with its href updated: Income's "see also" line, and the Summary tab's card actions to Inflow and Spending (their link text becomes `routeLabel`). A cross-page link to another section stays as one header action (Tax Planning's "Edit assumptions" → `/tax-settings`, and the Tax Records "Tax planning" link).
- **D13. Breadcrumbs know tabs.** When `PageHeader parent` is a non-default tab, the trail reads `Section › Page › Tab`: the page links to its default tab and the tab links to itself. For a default tab or a plain item it stays `Section › Page`. This applies to `/realized/cross-border` (`Taxes › Tax Lots › Realized`) and `/taxes/records/[id]` (`Taxes › Tax Records › By payment date`).
- **D14. Former titles' copy keys.** A key that loses its last reader is deleted in the same commit (`taxHistory.historyTitle`, the `back` keys). A key that still has a reader, such as a `generateMetadata`, a link text or a D6 section heading, stays. Copy values change in two places only, both new page labels: `taxHistory.title` ("Tax Records") and `accounts.title` ("Accounts & Sources"). In each place the old value carries on as a tab label in the sidebar copy.
- **D15. The page-shape lead limit stays at 840 px.** The tab row adds about 68 px above the lead. On `/tax-planning` the removed header link row offsets it. If `ui:shape` reports a lead over the limit on any route, the task reports it, and does not raise the limit or reorder blocks.

## Global Constraints

These bind every task (copied from the controller's constraints file):

- Worktree: the per-PR worktree the controller gives you.
- Never use the Fable model. Do not dispatch subagents at all.
- Never edit kit copies: `styles/jhp-app-theme.css`, `styles/jhp-nav.css`, `styles/jhp-ui.css`, `components/studio-ui/*`, `lib/studio-ui/*`. Do not import from `components/studio-ui/ui.tsx` (S5 owns kit adoption).
- Everything committed is in English, with no Hangul in code comments, docs, commit messages or PR text. Korean UI copy in `lib/ui-copy` and Korean test fixtures are data, and stay Korean. **New copy only where this plan lists it**, with both languages: new tab, page and section labels, and the 2027 segment labels. Every other `copy.*` expression moves with its element, unchanged.
- No real account names, numbers, amounts or dates. Fixtures use invented values.
- Never point a check at real data. Sample mode only. Never touch `.env.local`. Never run anything on the ops host, and never deploy.
- No new npm dependencies.
- **Do not change data logic.** S4 moves pages, links and headers. Adapters, calculators, server-action bodies and query parsing stay as they are. Only the paths in links, `basePath`s and `href()` helpers change, and only where D2 moves a route.
- Commit trailer: `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Conventional subjects (`feat(nav)`, `refactor(ia)`, `test(nav)`, `docs(ui)`).
- Do not push, and do not open PRs (the controller does that).
- Prefix shell commands with `export PATH=$HOME/.nvm/versions/node/v22.22.3/bin:$PATH`.
- Tests: `STOCK_ALLOW_NO_ACCOUNT_MAP=1 STOCK_PYTHON_BIN=$PWD/.venv/bin/python pnpm test` (this takes several minutes; iterate with `pnpm exec tsx --test tests/<file>.test.ts`). Known local-only flakes: the Toss Bank balance test and the `parseLlmJson` 200 ms timing test.
- `pnpm typecheck`; `pnpm lint` (fallback `pnpm exec eslint --no-eslintrc -c .eslintrc.json --ext .ts,.tsx app lib components` on `Plugin "@next/next" was conflicted`); `node scripts/ui-guardrails.mjs` exit 0 with the baseline still `{}` (any change to an allowed-hit count updates the zero-baseline pin in the same commit); `pnpm build`.
- Browser checks need the sample server the controller runs at `http://127.0.0.1:3143`. Implementers do NOT start servers. Each task ends with a "controller run" list.
- Recurring traps (each passes tsc and lint): two Tailwind utilities that set one property on one element; a default prop that silently picks a language; a refactor that quietly changes English copy; ugrep `grep` silently skipping files with NUL bytes or gitignored files (retry with `command grep -a`); never add `ring-*`/`shadow-*`, `outline-none` or `ring-offset-*` to a focusable element (G24).
- S4-specific rules:
  - **The nav model is the only list.** A page never writes its tab list. Tabs come from the item's `tabs` in `lib/ui-copy/pages/sidebar.ts`, through `<PageTabs page current language />`. Adding a tab route means adding it to `tabs` (both languages), to `ROUTE_HREFS`, to `COPY_FOR` in `tests/page-headings.test.ts`, and to `UI_ROUTES`.
  - **A tab's first entry is its item's href** (D1). A test enforces it.
  - **One block, one home.** A tab renders the blocks of the page it replaces, in the same order. Blocks never repeat across tabs or get copied into the default tab. `tests/page-blocks.test.ts` gains an entry for each moved file.
  - **Every old URL lands.** Each moved route's old `page.tsx` becomes a redirect with a test in `tests/redirects.test.ts`, and an entry in `NOT_VISITED` (`scripts/ui-routes.mjs`) reading `'redirects to <new path>'`. Every in-repo link to an old path is updated (find them with `command grep -rn -E "['\"\`]/old-path(['\"\`?#/])" app components lib scripts tests docs/operations`).
  - **Report visible changes.** Each task has a "visible changes" list. Anything else that moves in the screenshot compare is a bug. The screenshot net names files by route, so a moved route shows up as one missing and one new capture. Compare those two by eye, not by the tool's diff count.

## Route map

"Kept" means the path renders as before (now as a tab, or as a plain item). "Redirect" means the old path redirects with its query to the new path. The sidebar columns give the sidebar item before and after, with an em dash where the route has no sidebar item.

| Old path | New path · page › tab | Kept / redirect | Sidebar before | Sidebar after | Task |
|---|---|---|---|---|---|
| `/` | same | kept | Overview › Financial Overview | Overview › Financial Overview | – |
| `/daily-briefing` | same | kept | Overview › Today's Briefing | same | – |
| `/holdings` | same (own query tabs unchanged) | kept | Assets & Cash Flow › Holdings | Assets › Holdings | 2 |
| `/net-worth` | Total Assets › Trend (default) | kept | Assets & Cash Flow › Total Assets | Assets › Total Assets | 2, 3 |
| `/pension` | `/net-worth/pension` · Total Assets › Pension | redirect | Assets & Cash Flow › Pension | — | 3 |
| `/review` | same | kept | Review & Data › Portfolio Review | Assets › Portfolio Review | 3 |
| `/rebalance` | same | kept | Review & Data › Rebalancing | Assets › Rebalancing | 3 |
| `/rebalance/proposals/[id]` | same, breadcrumb unchanged | kept | — | — | – |
| `/cash-flow` | Cash Flow › Summary (default) | kept | Assets & Cash Flow › Cash Flow | Cash Flow › Cash Flow | 2 |
| `/cash-inflow` | `/cash-flow/inflow` · Cash Flow › Inflow | redirect | Assets & Cash Flow › Cash Inflow | — | 2 |
| `/spending` | `/cash-flow/spending` · Cash Flow › Spending | redirect | Assets & Cash Flow › Spending (pilot) | — | 2 |
| `/income` | `/cash-flow/dividends-interest` · Cash Flow › Dividends & Interest | redirect | Assets & Cash Flow › Dividends & Interest | — | 2 |
| `/dividends` | `/cash-flow/dividends-interest` (was `/income`) | redirect (retargeted) | — | — | 2 |
| `/transactions` | same | kept | Detailed Records › Transactions | Cash Flow › Transactions | 2 |
| `/fx` | same | kept | Detailed Records › FX Exchange & Gain | Cash Flow › FX Exchange & Gain | 2 |
| `/crypto-premium` | same | kept | Detailed Records › Korea Premium | Cash Flow › Korea Premium | 2 |
| `/taxes` | Tax Records › By tax year (default) | kept | Taxes › Tax Overview | Taxes › Tax Records | 1 |
| `/taxes/history` | Tax Records › By payment date | kept | Taxes › Tax History | — | 1 |
| `/taxes/records/[id]` | same; trail `Taxes › Tax Records › By payment date` | kept | — | — | 5 |
| `/taxes/evidence/[id]` (route handler) | same | kept | — | — | – |
| `/tax-planning` | Tax Planning › Sell plan (default) | kept | Taxes › Tax Planning | Taxes › Tax Planning | 1 |
| `/tax-planning/cash-raise` | Tax Planning › Cash raise | kept | — | — | 1 |
| `/tax-planning/reserve` | Tax Planning › 2027 estimate, segment US | kept | — | — | 1 |
| `/tax-planning/reserve/korea` | Tax Planning › 2027 estimate, segment Korea | kept | — | — | 1 |
| `/tax-planning/reserve/cross-border` | Tax Planning › 2027 estimate, segment Korea–US | kept | — | — | 1 |
| `/tax-planning/annual` | Tax Planning › Annual hypothetical estimate | kept | — | — | 1 |
| `/tax-planning/plans`, `/tax-planning/plans/[id]` | same | kept | — | — | – |
| `/lots` | Tax Lots › Holding (default) | kept | Taxes › Tax Lots | Taxes › Tax Lots | 1 |
| `/realized` | Tax Lots › Realized (non-nested, D2 exception) | kept | Taxes › Realized Lots | — | 1 |
| `/realized/cross-border` | same; trail `Taxes › Tax Lots › Realized` | kept | — | — | 5 |
| `/realized/export`, `/realized/export/notes` | same | kept | — | — | – |
| `/fbar` | same | kept | Taxes › FBAR / Form 8938 | same | – |
| `/data-ops` | Action Center › To do (default) | kept | Review & Data › Action Center | Data › Action Center | 3, 4 |
| `/reconciliation` | `/data-ops/reconciliation` · Action Center › Reconciliation | redirect | Review & Data › Reconciliation | — | 4 |
| `/accounts` | Accounts & Sources › Accounts & Coverage (default) | kept | Review & Data › Accounts & Coverage | Data › Accounts & Sources | 4 |
| `/data-connections` | `/accounts/connections` · Accounts & Sources › Connections | redirect | Review & Data › Data Connections | — | 4 |
| `/data-map` | `/accounts/sources` · Accounts & Sources › Source & Retention | redirect | Review & Data › Source & Retention | — | 4 |
| `/health` | same | kept | Review & Data › System Health | Data › System Health | 3 |
| `/tax-settings` | Settings › Tax (default) | kept | Settings › Tax Settings | Settings (pinned) › Settings | 4 |
| `/rebalance/settings` | Settings › Rebalancing (non-nested) | kept | Settings › Rebalancing Settings | — | 4 |
| `/net-worth/settings` | Settings › Total Assets (non-nested) | kept | Settings › Total Assets Settings | — | 4 |
| `/cost-basis`, `/positions`, `/positions/[market]` | unchanged redirects | redirect | — | — | – |
| `/positions/[market]/[ticker]` | same | kept | — | — | – |

The final sidebar has 18 links:

| Section | Items (href) | Tabs (href, default first) |
|---|---|---|
| Overview | Financial Overview `/`, Today's Briefing `/daily-briefing` | – |
| Assets | Holdings `/holdings`, Total Assets `/net-worth` (supplementary), Portfolio Review `/review`, Rebalancing `/rebalance` | Total Assets: Trend `/net-worth`, Pension `/net-worth/pension` (supplementary) |
| Cash Flow | Cash Flow `/cash-flow`, Transactions `/transactions`, FX Exchange & Gain `/fx`, Korea Premium `/crypto-premium` | Cash Flow: Summary `/cash-flow`, Inflow `/cash-flow/inflow`, Spending `/cash-flow/spending` (localPilot), Dividends & Interest `/cash-flow/dividends-interest` |
| Taxes | Tax Records `/taxes`, Tax Planning `/tax-planning`, Tax Lots `/lots`, FBAR / Form 8938 `/fbar` | Tax Records: By tax year `/taxes`, By payment date `/taxes/history`. Tax Planning: Sell plan `/tax-planning`, Cash raise `/tax-planning/cash-raise`, 2027 estimate `/tax-planning/reserve`, Annual hypothetical estimate `/tax-planning/annual`. Tax Lots: Holding `/lots`, Realized `/realized` |
| Data | Action Center `/data-ops`, Accounts & Sources `/accounts`, System Health `/health` | Action Center: To do `/data-ops`, Reconciliation `/data-ops/reconciliation`. Accounts & Sources: Accounts & Coverage `/accounts`, Connections `/accounts/connections`, Source & Retention `/accounts/sources` |
| Settings (pinned) | Settings `/tax-settings` | Tax `/tax-settings`, Rebalancing `/rebalance/settings`, Total Assets `/net-worth/settings` |

## Review Focus

- Every task: no data logic changed; every old path either renders or redirects with its query (`tests/redirects.test.ts`); the sidebar and every tab row come from `sections`, so no page lists its own tabs; the page-names, page-headings, page-blocks, page-tabs, nav, sidebar-nav and ui-routes tests pass; English `textContent` changes only where the task's "visible changes" list says.
- Task 1: `activeHref` is tab-aware (D4); `routeName`/`routeSection`/`routeLabel` cover tab routes (D5); `PageTabs` gating (D9); the S2 "no real page has tabs yet" test is deleted; the 2027 segments use `LinkSegmentedControl`, with `PageTabs current` fixed at `/tax-planning/reserve`; three `copy.back` links are gone.
- Task 2: the three moved pages are byte-for-byte the old pages, apart from the header, `PageTabs`, `basePath`/href constants and (for spending) the segmented control; `NavGroup` and the `<details>` allow marker are gone, and the G20 allowed pin drops by 1.
- Task 3: Review and Rebalancing change section only (their eyebrow text changes); Pension is a tab hidden without supplementary data.
- Task 4: the pinned Settings section renders last inside the one `<nav>` landmark; the three settings `actions.ts` files are untouched; `/accounts/connections` keeps `?country=kr`.
- Task 5: the `eyebrow` prop is gone; every page header passes `route` or `parent`; breadcrumbs follow D13; no "back" link remains anywhere; every sidebar route's heading has an emphasis.

## Delivery

Five stacked PRs, one task each, opened by the controller:

| PR | Task | Base | Branch | Visible change |
|---|---|---|---|---|
| S4-1 | Task 1, Taxes section and tab infrastructure | `main` | `claude/gui-refactor-3-s4-1-taxes` | sidebar Taxes; `/taxes*`, `/tax-planning*`, `/lots`, `/realized` headers and tab rows |
| S4-2 | Task 2, Cash Flow section | S4-1 | `claude/gui-refactor-3-s4-2-cash-flow` | sidebar sections; cash-flow tabs; three routes moved |
| S4-3 | Task 3, Assets section | S4-2 | `claude/gui-refactor-3-s4-3-assets` | sidebar; `/net-worth` tab row; `/pension` moved; review and rebalance eyebrows |
| S4-4 | Task 4, Data section and Settings | S4-3 | `claude/gui-refactor-3-s4-4-data-settings` | sidebar; data and settings tab rows; three routes moved |
| S4-5 | Task 5, header normalization | S4-4 | `claude/gui-refactor-3-s4-5-headers` | breadcrumbs on two detail routes; nothing else |

Shared files: `lib/nav.ts`, `lib/page-names.ts`, `lib/ui-copy/pages/sidebar.ts`, `components/PageTabs.tsx`, `components/SidebarNav.tsx`, `components/PageHeader.tsx`, `scripts/ui-routes.mjs`, `scripts/page-shape.mjs`, `tests/nav.test.ts`, `tests/sidebar-nav.test.ts`, `tests/page-names.test.ts`, `tests/page-headings.test.ts`, `tests/page-tabs.test.ts`, `tests/page-blocks.test.ts`, `tests/redirects.test.ts`, `docs/ui-guide.md` ("Information architecture"). Rebases are mechanical. PR bodies describe routes, tabs and visible changes. They never quote Korean text or real data, and each one carries the route-map rows its task changes.

**Phase acceptance (controller, after S4-5):** the sidebar shows 18 links with every gate on, and 17 with supplementary data off (Total Assets hides); every row of the route map behaves as stated at `http://127.0.0.1:3143` (each redirect keeps a test query); browser titles read `<page> · <app>` on default tabs and `<tab> · <page> · <app>` on the others; `pnpm test`, typecheck, lint, `ui:guardrails` (baseline `{}`) and `pnpm build` pass; `ui:a11y` shows 0 violations in both themes; `ui:mobile` and `ui:shape` show no new findings (D15); `ui:snap` light and dark against `main@896f459` differ only on the screens the five tasks list.

---

### Task 1: The Taxes section and the shared tab infrastructure (PR S4-1)

**Goal:** Build the parts every later task uses (tab-aware active item, tab names, tab gating), then merge Tax Overview and Tax History into Tax Records, turn the tax-planning sub-screens into tabs (with the 2027 estimate's three screens as segments), and merge Tax Lots and Realized Lots.

**Files:**

- Modify: `lib/nav.ts`, `lib/page-names.ts`, `components/PageTabs.tsx`, `app/layout.tsx`
- Create: `lib/nav-gates.ts`, `components/EstimateSegments.tsx`
- Modify: `lib/ui-copy/pages/sidebar.ts`, `lib/ui-copy/pages/taxHistory.ts`, `lib/ui-copy/pages/taxPlanning.ts`, `lib/ui-copy/pages/investmentTaxReserve.ts`, `lib/ui-copy/pages/krOverseasStockTax.ts`, `lib/ui-copy/pages/crossBorderSaleTax.ts`, `lib/ui-copy/pages/hypotheticalTax.ts`
- Modify: `app/taxes/view.tsx`, `app/taxes/page.tsx`, `app/taxes/history/page.tsx`, `app/tax-planning/page.tsx`, `app/tax-planning/cash-raise/page.tsx`, `app/tax-planning/reserve/page.tsx`, `app/tax-planning/reserve/korea/page.tsx`, `app/tax-planning/reserve/cross-border/page.tsx`, `app/tax-planning/annual/page.tsx`, `components/HypotheticalTaxPlanning.tsx`, `app/lots/page.tsx`, `app/realized/page.tsx`
- Tests: `tests/nav.test.ts`, `tests/sidebar-nav.test.ts`, `tests/page-names.test.ts`, `tests/page-headings.test.ts`, `tests/page-tabs.test.ts`, `tests/page-blocks.test.ts`, `tests/ui-routes.test.ts` (only if a listed route changes; none does in Task 1)
- Docs: `docs/ui-guide.md` ("Information architecture", Layout row for `PageTabs`)

**Step A: the nav model** (commit 1, `feat(nav): let tabs carry gates and light their page in the sidebar`):

- [ ] In `lib/nav.ts`:
  ```ts
  /** A tab of a page: a sibling view with its own route. The first tab of a page is the page's own href. */
  export type NavTab = { href: RouteHref; label: string; supplementary?: true; localPilot?: true }
  export type NavSection = { label: string; items: NavEntry[]; pinned?: true }   // pinned used from Task 4
  export type NavOptions = { supplementary: boolean; localPilot?: boolean }      // exported (was a local type)

  /** One route the nav names: a sidebar item or one of its tabs, with the item it belongs to. Ungated. */
  export type NavRoute = { href: RouteHref; item: RouteHref; itemLabel: string; tabLabel: string | null; section: string; isDefault: boolean }
  export function navRoutes(sections: readonly NavSection[]): NavRoute[]
  /** The tabs of a page the reader can see, gated like the sidebar's links. */
  export function visibleTabs(tabs: readonly NavTab[], options: NavOptions): NavTab[]
  /** The sidebar item a path lights: the longest item or tab href that prefixes it (after ACTIVE_ALIASES), mapped to its item. */
  export function activeItem(pathname: string, sections: readonly NavSection[], options: NavOptions): RouteHref | null
  ```
  `navRoutes` yields an item's own entry (`tabLabel` is the first tab's label when it has tabs, otherwise `null`, and `isDefault: true`), then one entry per non-first tab (`isDefault: false`). `NavTab.href` narrows from `string` to `RouteHref`: no tab carries a query. `showNavLink` accepts a `NavTab` as well. `activeItem` builds its candidates from the **gated** items plus all of their tabs, calls the existing `activeHref`, and maps the hit to its `item`. `activeHref` and `ACTIVE_ALIASES` keep their signatures. `navItems` is unchanged, so tabs never reach the sidebar.
- [ ] `components/SidebarNav.tsx`: `const active = activeItem(pathname, sections, options)` replaces the `activeHref(...)` line. No markup changes.
- [ ] Create `lib/nav-gates.ts` (server only): `export function navGates(): NavOptions`, which moves the `hasSupplementaryAssets()` try/catch from `app/layout.tsx` and adds `localPilot: spendingPilotEnabled()`. `app/layout.tsx` reads both props from it. The rendered output is identical.
- [ ] `components/PageTabs.tsx`: the signature becomes `{ page: RouteHref; current: RouteHref; language: Language; sections?: readonly NavSection[]; options?: NavOptions }`, where `options` defaults to `navGates()`. It renders `visibleTabs(found.tabs, options)`, and nothing when fewer than two are visible. Check that `tests/page-tabs.test.ts` still runs without a database: the tests always pass `options`. If importing `lib/nav-gates.ts` touches the database at module load, make `options` required and pass `navGates()` at each call site instead, and say so in the report.
- [ ] `lib/page-names.ts`:
  - `routeName(href)` reads `navRoutes(sidebar sections)`: the item label for an item href, `${tabLabel} · ${itemLabel}` for a non-default tab (D5).
  - `routeSection(href)` returns the owning item's section.
  - New `routeLabel(href, language)`: the tab label for a tab route, the item label otherwise.
  - New `routePage(href)`: the owning item's href.
  - Update the doc comments: routes now include tabs.
- [ ] Tests, written first:
  - `tests/nav.test.ts`: an `activeItem` table on the real sidebar after Step B: `/taxes/history` → `/taxes`, `/taxes/records/us-2025` → `/taxes`, `/tax-planning/reserve/korea` → `/tax-planning`, `/tax-planning/annual` → `/tax-planning`, `/realized` → `/lots`, `/realized/cross-border` → `/lots`, `/positions/KR/005930` → `/holdings`, `/rebalance/settings` → `/rebalance/settings` (still an item until Task 4), `/nope` → `null`. Keep the `activeHref` unit tests and change their `ACTIVE` rows to the plain prefix behaviour on an invented href list, since that function no longer reads the sidebar.
  - `tests/page-tabs.test.ts`: delete `no real page has tabs yet` (S2 asked for this deletion in S4). Add these:
    - Every real `tabs` list starts with its item's href (D1).
    - No href appears twice across all items and tabs.
    - The en and ko sidebars have the same hrefs in the same order, tabs included.
    - `visibleTabs` drops a `supplementary` tab when `supplementary: false` and a `localPilot` tab when `localPilot` is off.
    - `PageTabs` renders nothing when one tab is visible (invented fixture).
    - The fixture's `/taxes?tab=records` href is no longer a valid `RouteHref`. Give the fixture's tabs real hrefs (`/taxes` and `/taxes/history`) with invented labels, and update the assertions that quote the old href.
  - `tests/page-names.test.ts`: iterate `navRoutes` in place of section entries. Every tab route has a non-empty `routeName` and `routeSection` in both languages; names stay distinct; `routeName('/realized', 'en')` is `'Realized · Tax Lots'`; `routeLabel('/realized', 'en')` is `'Realized'`. `every sidebar entry is covered by ROUTE_HREFS` also covers every tab href.

**Step B: the Taxes section data** (commit 2, `refactor(ia): merge the tax pages into three tabbed pages`):

- [ ] `lib/ui-copy/pages/sidebar.ts`, the Taxes section (both languages). Items: `/taxes`, `/tax-planning`, `/lots`, `/fbar`. Remove the `/taxes/history` and `/realized` items.
  - `/taxes`: label `'Tax Records'` / `'세금 기록'` (new page label); `tabs: [{ href: '/taxes', label: taxHistory.en.yearView }, { href: '/taxes/history', label: taxHistory.en.cashView }]` (import `taxHistory`; ko uses `taxHistory.ko.*`). These reuse `'By tax year'`/`'귀속연도별'` and `'By payment date'`/`'납부일별'`.
  - `/tax-planning`: `tabs: [{ '/tax-planning', 'Sell plan' / '매도 계획' }, { '/tax-planning/cash-raise', 'Cash raise' / '현금 마련' }, { '/tax-planning/reserve', '2027 estimate' / '2027년 추산' }, { '/tax-planning/annual', 'Annual hypothetical estimate' / '연간 가상 추산' }]`, all new.
  - `/lots`: `tabs: [{ '/lots', 'Holding' / '보유 중' }, { '/realized', 'Realized' / '실현' }]`, both new.
- [ ] `lib/page-names.ts` `ROUTE_HREFS`: add `/tax-planning/cash-raise`, `/tax-planning/reserve`, `/tax-planning/annual`. `/taxes/history` and `/realized` stay. The two segment routes stay out: they are not nav routes (D8).
- [ ] `lib/ui-copy/pages/taxHistory.ts`: `title` `'Tax Overview'` → `'Tax Records'`, `'세금 개요'` → `'세금 기록'`. Add `emphasis: 'Records'` / `'기록'`. Delete `historyTitle` (D14).
- [ ] `lib/ui-copy/pages/taxPlanning.ts`: new `estimateSegments: { us: 'US', kr: 'Korea', both: 'Korea–US' }` / `{ us: '미국', kr: '한국', both: '한미' }`, and `estimateSegmentsLabel: 'Tax country'` / `'과세 국가'` (the group's accessible name).

**Step C: the pages** (same commit as B, or a follow-up `refactor(ia)` commit):

- [ ] Tax Records. `app/taxes/view.tsx`: the header becomes `eyebrow={routeSection('/taxes', language)} title={copy.title} emphasis={copy.emphasis}`, with subtitle and `autoRefresh` unchanged, followed by `<PageTabs page="/taxes" current={cash ? '/taxes/history' : '/taxes'} language={language} />`. Delete the `<nav>` with the By-tax-year / By-payment-date links (D12). The `copy.planning` link (→ `/tax-planning`) moves into the header `actions`. The `href` constant and every filter form stay. `app/taxes/history/page.tsx`: `routeMetadata('/taxes/history')`, unchanged.
- [ ] Tax Planning. `app/tax-planning/page.tsx`: delete the five sub-screen links from `actions`, and keep only `<TextLink href="/tax-settings">{copy.page.editAssumptions}</TextLink>`. Add `<PageTabs page="/tax-planning" current="/tax-planning" … />` after the header. Drop the `investmentTaxReserve`, `krOverseasStockTax` and `crossBorderSaleTax` imports if nothing else in the file reads them.
- [ ] `app/tax-planning/cash-raise/page.tsx`: `parent="/tax-planning"` becomes `eyebrow={routeSection('/tax-planning/cash-raise', language)} title={taxPlanning.page.title} emphasis={taxPlanning.page.emphasis}`, with subtitle `copy.subtitle` and `autoRefresh={false}` kept. Add `<PageTabs page="/tax-planning" current="/tax-planning/cash-raise" />`, then `<SectionHeading>{copy.title}</SectionHeading>` (D6) above the existing first block. `generateMetadata = routeMetadata('/tax-planning/cash-raise')`.
- [ ] Create `components/EstimateSegments.tsx` (server component): `EstimateSegments({ current: 'us' | 'kr' | 'both', language })` renders `<LinkSegmentedControl label={copy.estimateSegmentsLabel} current={current} items={[us → '/tax-planning/reserve', kr → '/tax-planning/reserve/korea', both → '/tax-planning/reserve/cross-border']} />` with the `estimateSegments` labels, inside a `mb-5` wrapper (or the primitive's spacing key, if it has one).
- [ ] The three segment pages (`reserve`, `reserve/korea`, `reserve/cross-border`): the header becomes the Tax Planning header (as on cash-raise; the subtitle is the segment copy's `subtitle`, `autoRefresh={false}`). Then `<PageTabs page="/tax-planning" current="/tax-planning/reserve" />`, `<EstimateSegments current=… />`, `<SectionHeading>{copy.title}</SectionHeading>`, and the existing component. **Delete the `copy.back` links**: `reserve` and `korea` render them below the component, and `cross-border` renders one in `actions`. Delete the `back` key from `investmentTaxReserve`, `krOverseasStockTax` and `crossBorderSaleTax` (D14; first check with `command grep -rn "copy.back\b"` that nothing else reads it). Metadata:
  - `reserve`: `routeMetadata('/tax-planning/reserve')`.
  - `korea` and `cross-border`: `generateMetadata` returns `{ title: \`${taxPlanning[language].estimateSegments.kr} · ${routeName('/tax-planning/reserve', language)}\` }` (`.both` for cross-border), which gives `Korea · 2027 estimate · Tax Planning · <app>`.
- [ ] `app/tax-planning/annual/page.tsx` follows the same header pattern, then `<PageTabs current="/tax-planning/annual" />`, then `<SectionHeading>{copy.title}</SectionHeading>`, then `HypotheticalTaxPlanning`. Metadata: `routeMetadata('/tax-planning/annual')`. `components/HypotheticalTaxPlanning.tsx`: delete the trailing `<TextLink href="/tax-planning">{copy.back}</TextLink>`. Its form `action="/tax-planning/annual"` stays. Delete `hypotheticalTax.back`.
- [ ] Tax Lots. `app/lots/page.tsx`: add `<PageTabs page="/lots" current="/lots" />` after the header; the header is unchanged (it already reads `lots.title`/`emphasis`). `app/realized/page.tsx`: the header becomes `eyebrow={routeSection('/realized', language)}` (now "Taxes" through Tax Lots), `title={lots.title}`, `emphasis={lots.emphasis}`, with subtitle `copy.subtitle` and the `actions` link to `/realized/cross-border` kept. Then `<PageTabs page="/lots" current="/realized" />`. `realized.title`/`realized.emphasis` lose their heading role: keep them if anything else reads them (for example, an export file name), otherwise delete them.

**Step D: tests and docs** (commit 3, `test(nav): pin the tax tabs, names and blocks`):

- [ ] `tests/page-headings.test.ts` `COPY_FOR`:
  - `'/taxes/history'` → `'taxHistory'` (the object form goes away).
  - Add `'/tax-planning/cash-raise'`, `'/tax-planning/reserve'`, `'/tax-planning/annual'` → `'taxPlanning'`.
  - `'/realized'` → `'lots'`.
  - `the heading matches the sidebar label` compares with `routeName(routePage(href), language)`: the page's name, not the tab's.
- [ ] `tests/page-blocks.test.ts`: add `BLOCKS` entries:
  - `app/taxes/view.tsx`: absent `href="/taxes/history">`; present `<PageTabs page="/taxes"`.
  - `app/tax-planning/page.tsx`: absent `href="/tax-planning/reserve"`, `href="/tax-planning/annual"`, `href="/tax-planning/cash-raise"`; present `<PageTabs page="/tax-planning"`.
  - Each of the four sub-tab pages: absent `copy.back`; present `<PageTabs page="/tax-planning"`, plus its component (`<InvestmentTaxReserve`, `<KrOverseasStockTax`, `<CrossBorderSaleTax`, `<HypotheticalTaxPlanning`).
  - `app/realized/page.tsx`: present `<PageTabs page="/lots" current="/realized"`.
  - `app/lots/page.tsx`: absent `getRealizedLots` (the two tabs keep their own blocks).
- [ ] `tests/page-tabs.test.ts`: a source test. For every non-default tab in `navRoutes`, the page file that serves it contains `<PageTabs page="<item>"` and `current="<tab>"`. A small `PAGE_FILE: Record<string, string>` maps each tab href to its file. The three segment files must contain `current="/tax-planning/reserve"`.
- [ ] `docs/ui-guide.md` "Information architecture":
  - Rewrite the table's Taxes row.
  - Add a paragraph on tab routes: D1, the D2 URL rule, D4 lighting and D5 names, in four sentences.
  - Breadcrumbs: no change yet (Task 5).

**New copy keys (Task 1):**

| Module.key | en | ko |
|---|---|---|
| `sidebar` `/taxes` label (value change) | Tax Records | 세금 기록 |
| `sidebar` tab `/tax-planning` | Sell plan | 매도 계획 |
| `sidebar` tab `/tax-planning/cash-raise` | Cash raise | 현금 마련 |
| `sidebar` tab `/tax-planning/reserve` | 2027 estimate | 2027년 추산 |
| `sidebar` tab `/tax-planning/annual` | Annual hypothetical estimate | 연간 가상 추산 |
| `sidebar` tab `/lots` | Holding | 보유 중 |
| `sidebar` tab `/realized` | Realized | 실현 |
| `taxHistory.title` (value change) | Tax Records | 세금 기록 |
| `taxHistory.emphasis` | Records | 기록 |
| `taxPlanning.estimateSegments` | US / Korea / Korea–US | 미국 / 한국 / 한미 |
| `taxPlanning.estimateSegmentsLabel` | Tax country | 과세 국가 |

Reused: `taxHistory.yearView`, `taxHistory.cashView` (as the Tax Records tab labels). Deleted: `taxHistory.historyTitle`, and `back` in `investmentTaxReserve`, `krOverseasStockTax`, `crossBorderSaleTax` and `hypotheticalTax`.

**Guardrails, a11y, mobile:**

- `node scripts/ui-guardrails.mjs` exits 0 with no allowed-count change.
- Each tabbed page has exactly one tab `<nav>`, named by the page label, distinct from "Main navigation" and the breadcrumb.
- The segment group is `role="group"` with `aria-label` set to `estimateSegmentsLabel`, and its current link has `aria-current="true"`.
- At 375 px the 4-tab Tax Planning row scrolls sideways (the `Tabs` `tab-scroll-hint`) and the page does not overflow.
- `SectionHeading` keeps one `h1` per page.

**Visible changes:**

1. Sidebar Taxes: four items (Tax Records, Tax Planning, Tax Lots, FBAR); Tax History and Realized Lots are gone.
2. `/taxes` and `/taxes/history`: heading "Tax Records" with the gradient on "Records"; a tab row (By tax year · By payment date) in place of the three text links; "Tax planning…" is now a header action.
3. `/tax-planning`: the five run-together header links are gone and a four-tab row replaces them; "Edit assumptions" stays.
4. `/tax-planning/cash-raise`: the eyebrow "Taxes" replaces the breadcrumb; heading "Tax Planning"; "Cash raise planner" is the first section heading.
5. The three `/tax-planning/reserve*` routes: Tax Planning heading and tab row (2027 estimate current), a US · Korea · Korea–US segment control, the old title as a section heading, and no "Back to investment planning" link.
6. `/tax-planning/annual`: the same header pattern; the back link is gone.
7. `/lots` and `/realized`: the "Tax Lots" heading on both, with a Holding · Realized tab row; `/realized` keeps its "by country" action.
8. Browser titles: `/taxes/history` reads "By payment date · Tax Records · …"; `/realized` reads "Realized · Tax Lots · …"; the sub-tabs follow D5.
9. The sidebar lights Tax Records on `/taxes/history` and `/taxes/records/*`, Tax Lots on `/realized*`, and Tax Planning on every `/tax-planning/*`.

**Verification:**

```bash
export PATH=$HOME/.nvm/versions/node/v22.22.3/bin:$PATH
pnpm exec tsx --test tests/nav.test.ts tests/sidebar-nav.test.ts tests/page-names.test.ts tests/page-headings.test.ts tests/page-tabs.test.ts tests/page-blocks.test.ts tests/copy-registry.test.ts tests/ui-routes.test.ts
pnpm typecheck && pnpm lint && node scripts/ui-guardrails.mjs
STOCK_ALLOW_NO_ACCOUNT_MAP=1 STOCK_PYTHON_BIN=$PWD/.venv/bin/python pnpm test
pnpm build
```

**Controller run** (`http://127.0.0.1:3143`, ko and en, light and dark, 1440 px and 375 px):

- `/taxes`, `/taxes/history`, `/taxes/records/us-2025`: one tab row, with the right tab current; the sidebar lights Tax Records; the filters still work (`/taxes/history?year=2025`).
- `/tax-planning`, `/tax-planning/cash-raise`, `/tax-planning/reserve`, `/tax-planning/reserve/korea`, `/tax-planning/reserve/cross-border`, `/tax-planning/annual?example=us-ordinary`: 2027 estimate is current on all three segment routes; the segment control moves between them; no back links remain.
- `/lots`, `/realized`, `/realized/cross-border`: the sidebar lights Tax Lots; `/realized` export links still download.
- `document.title` on each of the above.
- `ui:a11y` and `ui:mobile` on `UI_ROUTES`; `ui:shape` on `/tax-planning` (D15); `ui:snap` compare against `main`.

---

### Task 2: The Cash Flow section and the end of the collapsible group (PR S4-2)

**Goal:** Cash Flow, Cash Inflow, Spending and Dividends & Interest become one page with four tabs. The Assets & Cash Flow section splits into Assets and Cash Flow. The Detailed Records group dissolves into the Cash Flow section, and the `NavGroup` model goes away.

**Files:**

- Move (with `git mv`): `app/cash-inflow/page.tsx` → `app/cash-flow/inflow/page.tsx`; `app/spending/page.tsx` and `app/spending/loading.tsx` → `app/cash-flow/spending/`; `app/income/page.tsx` → `app/cash-flow/dividends-interest/page.tsx`
- Create (redirects): `app/cash-inflow/page.tsx`, `app/spending/page.tsx`, `app/income/page.tsx`; modify `app/dividends/page.tsx`
- Modify: `lib/nav.ts`, `components/SidebarNav.tsx`, `components/Sidebar.tsx`, `lib/ui-copy/pages/sidebar.ts`, `lib/page-names.ts`, `app/cash-flow/page.tsx`
- Modify (links to the old paths): `lib/spending-links.ts` (`BASE`), `lib/overview-flow.ts`, `components/SpendingAccountPanel.tsx`, plus every other hit of the grep in Global Constraints for `/cash-inflow`, `/spending` and `/income` under `app components lib`
- Modify: `scripts/ui-routes.mjs`, `scripts/page-shape.mjs`, `docs/operations/spending-pilot.md`
- Tests: `tests/redirects.test.ts`, `tests/nav.test.ts`, `tests/sidebar-nav.test.ts`, `tests/page-names.test.ts`, `tests/page-headings.test.ts`, `tests/page-tabs.test.ts`, `tests/page-blocks.test.ts`, `tests/ui-routes.test.ts`, `tests/ui-guardrails.test.ts` (the allowed-count pin), plus every test the grep finds that reads `app/(cash-inflow|spending|income)/` or asserts on `/spending?…` hrefs (`tests/spending-links.test.ts`, `tests/spending-header-status.test.ts`, `tests/overview-flow.test.ts`, `tests/header-status.test.ts`, `tests/page-shape.test.ts`, and whichever of `tests/ui-primitives.test.ts`, `tests/table-priority.test.ts`, `tests/chart-format.test.ts`, `tests/token-contrast.test.ts`, `tests/count-agreement.test.ts`, `tests/work-queue.test.ts` read the moved files)
- Docs: `docs/ui-guide.md`

**Steps:**

- [ ] Redirect tests first (`tests/redirects.test.ts`, using the file's `redirectDigest` helper):
  - `/cash-inflow` with `{ category: 'unclassified', year: '2026' }` → digest has `/cash-flow/inflow?`, `category=unclassified` and `year=2026`.
  - `/spending` with `{ view: 'transactions', month: '2026-01', account: 'x' }` → `/cash-flow/spending?` with all three.
  - `/income` with `{}` → `;/cash-flow/dividends-interest;`.
  - `/dividends` → `;/cash-flow/dividends-interest;`. Its old `/income` assertion changes.
- [ ] Move the three pages with `git mv`, so history follows. In each moved file, change only what is listed here:
  - **Header** (D6): `eyebrow={routeSection('<new path>', language)} title={cashFlow.title} emphasis={cashFlow.emphasis}` (import `getPageCopy('cashFlow', language)`), keeping the tab's own `subtitle` and `status`. Inflow keeps `cashInflowHeaderStatus(...)`, and Spending keeps `status` and its `source` line. Then `<PageTabs page="/cash-flow" current="<new path>" language={language} />`.
  - **Metadata:** `routeMetadata('<new path>')`.
  - **Base paths:** every `'/cash-inflow'`, `'/spending'` and `'/income'` literal used as a `basePath`, `href()` base or `FilterBar basePath` becomes the new path. Use the grep; `lib/spending-links.ts` `BASE` covers most Spending hrefs.
  - **Spending's view row** (D7): `<Tabs label={copy.title} … />` becomes `<LinkSegmentedControl label={copy.title} current={view} items={SPENDING_VIEWS.map(item => ({ key: item, href: href(item), label: copy.views[item] }))} />`. The current view's description stays as one line under it, with the caption recipe `Tabs` uses (`mt-2 text-role-ui text-ink-2`; prefer `Note` if it renders the same). If a guardrail check fires on it, stop and report instead of adding an allow marker.
  - **Income's subtitle** keeps both "see also" links (D12); the Cash Inflow one points to `/cash-flow/inflow` and its text becomes `routeLabel('/cash-flow/inflow', language)`.
  - **Former titles:** the old `title`/`emphasis` keys of `cashInflow` and `income` stop being headings. Delete them where nothing else reads them (check with grep; `copy-registry` only flags distinctive keys). `spendingTitles` stays, because the sidebar tab reads it.
- [ ] Create the three redirect pages as in D3, copying `app/cost-basis/page.tsx` (doc comment: "<Old name> is the <tab> tab of Cash Flow now; the query is kept."). `app/dividends/page.tsx` targets `/cash-flow/dividends-interest`. Delete `app/spending/loading.tsx` from the old folder (it moved).
- [ ] `app/cash-flow/page.tsx`: add `<PageTabs page="/cash-flow" current="/cash-flow" />` after the header. The two card actions keep their position: `href="/cash-inflow"` becomes `"/cash-flow/inflow"` with text `routeLabel('/cash-flow/inflow', language)`, and the same for Spending. The `BASE` constant is unchanged.
- [ ] `lib/ui-copy/pages/sidebar.ts`, both languages:
  - Section `'Assets & Cash Flow'` / `'자산 · 현금 흐름'` → `'Assets'` / `'자산'`, with items `/holdings` and `/net-worth` (supplementary), plus `/pension` (supplementary; it stays an item until Task 3).
  - New section `'Cash Flow'` / `'현금 흐름'`, directly after it, with items:
    - `{ href: '/cash-flow', label: 'Cash Flow' / '현금 흐름', tabs: [{ '/cash-flow', 'Summary' / '요약' }, { '/cash-flow/inflow', 'Inflow' / '유입' }, { '/cash-flow/spending', spendingTitles.en / .ko, localPilot: true }, { '/cash-flow/dividends-interest', 'Dividends & Interest' / '배당·이자' }] }`
    - then `/transactions`, `/fx`, `/crypto-premium` as plain items.
  - Remove the `/income`, `/cash-inflow` and `/spending` items and the `group` entry.
- [ ] `lib/page-names.ts` `ROUTE_HREFS`: remove `/income`, `/cash-inflow`, `/spending`; add `/cash-flow/inflow`, `/cash-flow/spending`, `/cash-flow/dividends-interest`.
- [ ] Remove the group model:
  - `lib/nav.ts`: delete `NavGroup`; `NavEntry = NavLink`; drop the `'group' in entry` branches in `navItems`, `navTabs` and `navRoutes`; drop `NavItem.group`; update the doc comments that mention groups.
  - `components/SidebarNav.tsx`: delete the `<details>` branch and its `guardrail:allow raw-details` marker; drop `openGroups`/`onToggle` from the props.
  - `components/Sidebar.tsx`: delete the `openGroups` state and the props it passes.
  - The G20 allowed count drops by 1: update the zero-baseline pin in `tests/ui-guardrails.test.ts`.
  - Delete the group tests in `tests/sidebar-nav.test.ts` (`Detailed Records is open by default…`, `a closed group is forced open…`, `the group summary is styled as an item…`) and the group case in `tests/nav.test.ts` and `tests/page-names.test.ts`. Their subject no longer exists.
- [ ] `scripts/ui-routes.mjs` `UI_ROUTES`: replace `/cash-inflow`, `/spending` and `/income` with the new paths, keeping each comment with its route (the Spending 404 note moves to `/cash-flow/spending`). `NOT_VISITED`: add `'/cash-inflow': 'redirects to /cash-flow/inflow'`, `'/spending': 'redirects to /cash-flow/spending'`, `'/income': 'redirects to /cash-flow/dividends-interest'`; change `/dividends` to read `'redirects to /cash-flow/dividends-interest'`. `scripts/page-shape.mjs`: `/cash-inflow` → `/cash-flow/inflow` and `/spending` → `/cash-flow/spending`, with the same leads.
- [ ] Tests:
  - `tests/nav.test.ts`:
    - Sections are `['Overview', 'Assets', 'Cash Flow', 'Taxes', 'Review & Data', 'Settings']` / `['개요', '자산', '현금 흐름', '세금', '검토 · 데이터', '설정']`.
    - `activeItem` rows: `/cash-flow/spending` → `/cash-flow`, `/fx` → `/fx`, `/income` → `null` (it is a redirect page now, not a nav route).
    - Without supplementary data, `/holdings` stays and Assets is not empty.
  - `tests/sidebar-nav.test.ts`: `/cash-flow/inflow` lights exactly `/cash-flow`; no `<details>` is rendered.
  - `tests/page-headings.test.ts` `COPY_FOR`: the three new paths → `'cashFlow'`.
  - `tests/page-blocks.test.ts` `BLOCKS`:
    - `app/cash-flow/inflow/page.tsx`: present `id="cash-inflow-lead"`, `<PageTabs page="/cash-flow"`.
    - `app/cash-flow/spending/page.tsx`: present `id="spending-lead"`, `<LinkSegmentedControl`; absent `<Tabs `.
    - `app/cash-flow/dividends-interest/page.tsx`: present `getIncomeReview`.
    - `app/cash-flow/page.tsx`: absent `getIncomeReview` and `id="cash-inflow-lead"` (no block copied into Summary).
  - Fix every test the grep finds that reads a moved file path or asserts an old href. Change only the path; assertions about content stay.
- [ ] `docs/operations/spending-pilot.md`: the URL becomes `/cash-flow/spending`, and "Spending in Assets & Cash Flow" becomes the Spending tab of Cash Flow. `docs/ui-guide.md` "Information architecture": the Assets and Cash Flow rows; delete the Detailed Records wording; one line saying `/cash-inflow`, `/spending` and `/income` redirect with their query.
- [ ] Commits: `refactor(ia): merge cash flow, inflow, spending and dividends into one tabbed page`, then `refactor(nav): drop the collapsible group`.

**New copy keys (Task 2):**

| Module.key | en | ko |
|---|---|---|
| `sidebar` section label (value change) | Assets | 자산 |
| `sidebar` new section label | Cash Flow | 현금 흐름 |
| `sidebar` tab `/cash-flow` | Summary | 요약 |
| `sidebar` tab `/cash-flow/inflow` | Inflow | 유입 |

Reused: `spendingTitles` (Spending tab), "Dividends & Interest" / "배당·이자" (the old sidebar label becomes the tab label), "Cash Flow" / "현금 흐름" (item label). Deleted when unread: `cashInflow.title`/`emphasis`, `income.title`/`emphasis`.

**Guardrails, a11y, mobile:**

- `ui-guardrails` exits 0, with G20 allowed down by 1 and the pin updated.
- One tab `<nav>` per Cash Flow tab. The spending view group is `role="group"`.
- With the pilot off, the Spending tab is absent, the row shows 3 tabs, and `/cash-flow/spending` 404s as `/spending` did.
- At 375 px the 4-tab row scrolls sideways without page overflow.

**Visible changes:**

1. Sidebar: the "Assets" section (Holdings, Total Assets, Pension) and the "Cash Flow" section (Cash Flow, Transactions, FX, Korea Premium); no Dividends & Interest, Cash Inflow or Spending items; no Detailed Records toggle.
2. `/cash-flow`: the tab row (Summary · Inflow · Spending · Dividends & Interest); the card actions read "Inflow" and "Spending".
3. `/cash-flow/inflow`, `/cash-flow/spending`, `/cash-flow/dividends-interest`: heading "Cash Flow" with that tab's subtitle and status, and the tab row. The content is identical to the old page.
4. Spending: its Summary / Transactions / Data review switch is a segmented control instead of a second underline tab row.
5. Dividends & Interest: the Cash Inflow "see also" link text reads "Inflow".
6. The eyebrow on Holdings and Total Assets reads "Assets"; on Transactions, FX and Korea Premium it reads "Cash Flow".
7. `/cash-inflow`, `/spending`, `/income` and `/dividends` redirect.

**Verification:** as in Task 1, plus `pnpm exec tsx --test tests/redirects.test.ts tests/spending-links.test.ts tests/overview-flow.test.ts tests/page-shape.test.ts`.

**Controller run:**

- `/cash-inflow?category=unclassified` → `/cash-flow/inflow?category=unclassified` with the filter applied; `/spending?view=transactions&period=12` → `/cash-flow/spending?…` with the view kept; `/income` and `/dividends` → `/cash-flow/dividends-interest`.
- Each Cash Flow tab: one tab row, the right tab current; the sidebar lights Cash Flow; the Overview's cash-flow link (`lib/overview-flow.ts`) lands on the Spending tab.
- The sidebar at 1440 px and in the 375 px drawer: no group toggle.
- `ui:a11y`, `ui:mobile`; `ui:shape` (`/cash-flow/inflow`, `/cash-flow/spending`); `ui:snap` compare (the three moved routes appear as missing plus new captures).

---

### Task 3: The Assets section (PR S4-3)

**Goal:** Pension becomes the second tab of Total Assets. Portfolio Review and Rebalancing move from Review & Data to Assets, and the remaining section becomes Data.

**Files:**

- Move: `app/pension/page.tsx` → `app/net-worth/pension/page.tsx`; create a redirect at `app/pension/page.tsx`
- Modify: `lib/ui-copy/pages/sidebar.ts`, `lib/page-names.ts`, `app/net-worth/page.tsx`, `components/WrapperReviewCard.tsx` (`href="/pension"`), plus any other `/pension` link the grep finds
- Modify: `scripts/ui-routes.mjs`
- Tests: `tests/redirects.test.ts`, `tests/nav.test.ts`, `tests/sidebar-nav.test.ts`, `tests/page-names.test.ts`, `tests/page-headings.test.ts`, `tests/page-tabs.test.ts`, `tests/page-blocks.test.ts`, `tests/ui-routes.test.ts`
- Docs: `docs/ui-guide.md`

**Steps:**

- [ ] Redirect test: `/pension` with `{ account: 'x' }` → `/net-worth/pension?account=x` (whether or not the page reads that parameter, the redirect keeps it).
- [ ] `git mv` the page. Header: `eyebrow={routeSection('/net-worth/pension', language)} title={netWorth.title} emphasis={netWorth.emphasis}`, subtitle `copy.subtitle(...)` kept. Then `<PageTabs page="/net-worth" current="/net-worth/pension" />`. `routeMetadata('/net-worth/pension')`. Delete `pension.title`/`emphasis` if unread.
- [ ] `app/pension/page.tsx` becomes a redirect (D3).
- [ ] `app/net-worth/page.tsx`: `<PageTabs page="/net-worth" current="/net-worth" />` after the header. The trend card stays the lead (`page-blocks` pins `id="net-worth-trend"`).
- [ ] Sidebar, both languages:
  - Assets: `/holdings`, `{ href: '/net-worth', label: 'Total Assets' / '총자산', supplementary: true, tabs: [{ '/net-worth', 'Trend' / '추이' }, { '/net-worth/pension', 'Pension' / '연금', supplementary: true }] }`, `/review`, `/rebalance`.
  - `'Review & Data'` / `'검토 · 데이터'` → `'Data'` / `'데이터'`, keeping `/data-ops`, `/reconciliation`, `/accounts`, `/data-connections`, `/health`, `/data-map` (Task 4 merges them).
  - Remove the `/pension` item.
  - Update the Sidebar comment about gates: Total Assets hides without supplementary data, and so does the Pension tab.
- [ ] `ROUTE_HREFS`: `/pension` → `/net-worth/pension`. `UI_ROUTES`: the same; `NOT_VISITED`: `'/pension': 'redirects to /net-worth/pension'`.
- [ ] Tests:
  - `tests/nav.test.ts`:
    - Sections are `['Overview', 'Assets', 'Cash Flow', 'Taxes', 'Data', 'Settings']` / `['개요', '자산', '현금 흐름', '세금', '데이터', '설정']`.
    - `without supplementary data…`: Total Assets drops, and Holdings, Review and Rebalancing stay.
    - `activeItem('/net-worth/pension')` → `/net-worth`; `activeItem('/net-worth/settings')` → `/net-worth/settings` (still an item until Task 4).
    - `routeSection('/review', 'en')` is `'Assets'`.
  - `tests/page-tabs.test.ts`: with `supplementary: false` the Total Assets tabs reduce to one, and `PageTabs` renders nothing.
  - `COPY_FOR`: `'/net-worth/pension'` → `'netWorth'`.
  - `page-blocks`: `app/net-worth/pension/page.tsx` present `<PageTabs page="/net-worth"`; `app/net-worth/page.tsx` absent any pension adapter call the pension page makes (name it from the moved file).
- [ ] `docs/ui-guide.md`: the Assets and Data rows; `/pension` redirects.
- [ ] Commit: `refactor(ia): make pension a tab of total assets and move review and rebalancing to assets`.

**New copy keys (Task 3):**

| Module.key | en | ko |
|---|---|---|
| `sidebar` tab `/net-worth` | Trend | 추이 |
| `sidebar` section label (value change) | Data | 데이터 |

Reused: "Pension" / "연금" (the old sidebar label becomes the tab label).

**Guardrails, a11y, mobile:** no guardrail count changes; one tab `<nav>` on both Total Assets tabs; with supplementary data off, no Total Assets item and no tab row (the page itself already 404s or empties as before; do not change that).

**Visible changes:**

1. Sidebar Assets: Holdings, Total Assets, Portfolio Review, Rebalancing; the next section is titled "Data"; no Pension item.
2. `/net-worth`: the tab row (Trend · Pension).
3. `/net-worth/pension`: heading "Total Assets", the pension subtitle, and the tab row; content identical.
4. The eyebrow on Portfolio Review and Rebalancing reads "Assets"; on Action Center, Reconciliation, Accounts, Data Connections, System Health and Source & Retention it reads "Data".
5. `/pension` redirects.

**Verification:** as in Task 1, plus `tests/redirects.test.ts`.

**Controller run:** `/pension` → `/net-worth/pension`; both Total Assets tabs (the sample has supplementary data; also check with the asset view switched); `/review` and `/rebalance` eyebrows; the sidebar lights Total Assets on `/net-worth/pension`; `ui:a11y`, `ui:mobile`, `ui:shape` (`/net-worth`), `ui:snap` compare.

---

### Task 4: The Data section and the single Settings item (PR S4-4)

**Goal:** Action Center absorbs Reconciliation (To do · Reconciliation). Accounts & Coverage, Data Connections and Source & Retention become one item, Accounts & Sources, with three tabs. System Health stays. The three settings screens become one pinned Settings item with three tabs.

**Files:**

- Move: `app/reconciliation/page.tsx` → `app/data-ops/reconciliation/page.tsx`; `app/data-connections/page.tsx` → `app/accounts/connections/page.tsx`; `app/data-map/page.tsx` → `app/accounts/sources/page.tsx`. Create redirects at the three old paths.
- Modify: `app/data-ops/page.tsx`, `app/accounts/page.tsx`, `app/tax-settings/page.tsx`, `app/rebalance/settings/page.tsx`, `app/net-worth/settings/page.tsx` (only the header and the tab row; **do not touch any `actions.ts`**)
- Modify: `lib/ui-copy/pages/sidebar.ts`, `lib/ui-copy/pages/accounts.ts`, `lib/ui-copy/pages/netWorthSettings.ts`; create `lib/ui-copy/pages/settings.ts` and register it in `lib/ui-copy/pages/index.ts`
- Modify: `lib/nav.ts` (the `pinned` render rule lives in the component, but its doc comment goes here), `components/SidebarNav.tsx`, `components/Sidebar.tsx` (only if the footer spacing needs it)
- Modify (links to the old paths): `lib/adapters/portfolio-db.ts` (the `position_breaks: '/reconciliation#reconciliation-breaks'` link target string only; this is a link, not logic), `components/AccountInventoryReview.tsx`, `components/AssetCoverageNote.tsx`, plus everything else the grep finds for `/reconciliation`, `/data-connections`, `/data-map`
- Modify: `scripts/ui-routes.mjs`
- Tests: `tests/redirects.test.ts`, `tests/nav.test.ts`, `tests/sidebar-nav.test.ts`, `tests/page-names.test.ts`, `tests/page-headings.test.ts`, `tests/page-tabs.test.ts`, `tests/page-blocks.test.ts` (`operator detail sits behind OperatorDetails` reads `app/data-map/page.tsx`), `tests/ui-routes.test.ts` (`SEVEN_MISSED` lists `/data-connections`), `tests/data-connections.test.ts`, `tests/work-queue.test.ts`, `tests/account-coverage-summary.test.ts`, `tests/asset-coverage-display.test.ts`, `tests/header-status.test.ts`, and whatever else the grep finds
- Docs: `docs/ui-guide.md`

**Steps:**

- [ ] Redirect tests: `/reconciliation` with `{ account: 'x' }` → `/data-ops/reconciliation?account=x`; `/data-connections` with `{ country: 'kr' }` → `/accounts/connections?country=kr`; `/data-map` with `{}` → `;/accounts/sources;`.
- [ ] Move and port the three pages:
  - **Reconciliation:** header `eyebrow={routeSection('/data-ops/reconciliation', language)} title={dataOps.title} emphasis={dataOps.emphasis}`, keeping `subtitle` and `status={breaks.status}`; then `<PageTabs page="/data-ops" current="/data-ops/reconciliation" />`. Element ids such as `reconciliation-breaks` stay, so `#` links keep working.
  - **Data Connections:** header `eyebrow={routeSection('/accounts/connections', language)} title={accounts.title} emphasis={accounts.emphasis}`, keeping `subtitle` and `autoRefresh={false}`. This gives the page the section eyebrow it lacked (source "rule breaks"). Its `HREF` constant becomes `/accounts/connections`. Its country `<Tabs>` becomes `<LinkSegmentedControl label={copy.marketNav} current={market} items={[us → HREF, kr → \`${HREF}?country=kr\`]} />` (D7). Then `<PageTabs page="/accounts" current="/accounts/connections" />` goes between the header and the segment control.
  - **Source & Retention:** header with `title={accounts.title} emphasis={accounts.emphasis}`, keeping `subtitle` and `status={reviewQueue.status}`; `<PageTabs page="/accounts" current="/accounts/sources" />`. `OperatorDetails` and `copy.dataDir(...)` are unchanged (the page-blocks test follows the file).
  - **Metadata:** `routeMetadata('<new path>')` in each. Delete the old `title`/`emphasis` keys in `reconciliation`, `dataConnections` and `dataMap` if nothing else reads them.
- [ ] `app/data-ops/page.tsx`: `<PageTabs page="/data-ops" current="/data-ops" />` after the header. `app/accounts/page.tsx`: `<PageTabs page="/accounts" current="/accounts" />`. Its header already reads `accounts.title`/`emphasis`, which change value below.
- [ ] `lib/ui-copy/pages/accounts.ts`: `title` `'Accounts & Coverage'` → `'Accounts & Sources'`, `emphasis` `'Coverage'` → `'Sources'`; ko `'계좌 · 데이터 범위'` → `'계좌 · 원본'`, `emphasis` `'데이터 범위'` → `'원본'` (D14; the old value lives on as the tab label).
- [ ] Settings:
  - Create `lib/ui-copy/pages/settings.ts`: `defineCopy({ en: { title: 'Settings', emphasis: 'Settings' }, ko: { title: '설정', emphasis: '설정' } })`, registered in `PAGE_COPY`.
  - In each of the three settings pages, the header title becomes `settings.title` / `settings.emphasis`, with `eyebrow={routeSection('<own path>', language)}`. Keep `subtitle`, `status` (saved / reset pills) and `autoRefresh={false}`. Then `<PageTabs page="/tax-settings" current="<own path>" />`.
  - `app/tax-settings/page.tsx` keeps its "Open planner" action.
  - `app/net-worth/settings/page.tsx`: **delete the `<TextLink href="/net-worth#net-worth-history">{copy.back}</TextLink>`** and the `netWorthSettings.back` key (if `copy.back` is read nowhere else).
  - The former titles (`taxSettings.page.title`, `rebalanceSettings.title`, `netWorthSettings.title`) stop being headings; delete them where unread. `taxSettings.page.title` sits under `page`, so check its readers by grep.
  - `generateMetadata`: `routeMetadata('/tax-settings')`, `routeMetadata('/rebalance/settings')`, `routeMetadata('/net-worth/settings')`. These now read "Settings", "Rebalancing · Settings" and "Total Assets · Settings".
- [ ] Sidebar, both languages:
  - Data: `{ href: '/data-ops', label: 'Action Center' / '조치 센터', tabs: [{ '/data-ops', 'To do' / '할 일' }, { '/data-ops/reconciliation', 'Reconciliation' / '정합성' }] }`; `{ href: '/accounts', label: 'Accounts & Sources' / '계좌 · 원본', tabs: [{ '/accounts', 'Accounts & Coverage' / '계좌 · 데이터 범위' }, { '/accounts/connections', 'Connections' / '연동' }, { '/accounts/sources', 'Source & Retention' / '원본 · 보존' }] }`; `/health`.
  - Settings: `{ label: 'Settings' / '설정', pinned: true, items: [{ href: '/tax-settings', label: 'Settings' / '설정', tabs: [{ '/tax-settings', 'Tax' / '세금' }, { '/rebalance/settings', 'Rebalancing' / '리밸런싱' }, { '/net-worth/settings', 'Total Assets' / '총자산' }] }] }`.
  - The ko tab label for `/accounts` is the old item label, spelled exactly `'계좌 · 데이터 범위'`; the source table abbreviates it, and the existing label is reused.
- [ ] `components/SidebarNav.tsx` (D10): render non-pinned sections as now. Then, still inside the same `<nav>`, render each pinned section in a `<div className="mt-auto border-t border-line-subtle pt-3">` with its `<ul>` and **no label `div`**. The `<nav>` gains `flex-1` so `mt-auto` pushes the pinned block to the bottom of the nav, above the existing footer. Check in the 375 px drawer that the footer (switchers, status lines) still follows and that the drawer scrolls. If the sidebar footer's own `mt-auto` now double-spaces, change only that wrapper's margin, and note it under visible changes.
- [ ] `ROUTE_HREFS`: remove `/reconciliation`, `/data-connections`, `/data-map`; add `/data-ops/reconciliation`, `/accounts/connections`, `/accounts/sources`. `UI_ROUTES` likewise; `NOT_VISITED` gets three `'redirects to …'` entries. `tests/ui-routes.test.ts` `SEVEN_MISSED`: `/data-connections` → `/accounts/connections` (comment: "moved in S4").
- [ ] Tests:
  - `tests/nav.test.ts`:
    - `routeSection('/rebalance/settings', 'en')` is still `'Settings'`.
    - `activeItem`: `/rebalance/settings` → `/tax-settings`, `/net-worth/settings` → `/tax-settings`, `/rebalance/proposals/abc` → `/rebalance`, `/data-ops/reconciliation` → `/data-ops`, `/accounts/sources` → `/accounts`.
    - `navItems(sections, all gates on)` has length 18, and 17 with `supplementary: false`.
  - `tests/sidebar-nav.test.ts`:
    - The old `Data Connections remains…` test becomes: `/accounts/connections` with `showAllAssets: false` lights exactly `/accounts`.
    - The Settings link is the last `<a>` in the `<nav>` and has no section label text before it.
    - `/rebalance/settings` lights exactly `/tax-settings`.
  - `COPY_FOR`: `/data-ops/reconciliation` → `'dataOps'`; `/accounts/connections` and `/accounts/sources` → `'accounts'`; `/tax-settings` → `'settings'`, and also `/rebalance/settings` and `/net-worth/settings` → `'settings'`.
  - `tests/page-headings.test.ts` `no page puts a back link in its header`: add `app/net-worth/settings/page.tsx`.
  - `page-blocks`:
    - `app/data-ops/page.tsx`: absent the reconciliation page's adapter call (name it from the moved file).
    - `app/data-ops/reconciliation/page.tsx`: present `breaks.status`.
    - `app/accounts/connections/page.tsx`: present `<LinkSegmentedControl`; absent `<Tabs `.
    - `app/accounts/sources/page.tsx`: the `OperatorDetails` assertions (moved path).
  - Fix the other tests the grep finds, changing only the path.
- [ ] `docs/ui-guide.md`: the Data and Settings rows (Settings is pinned at the bottom; D10), the redirects, and a line that the settings tabs keep their old paths because their server actions post there (D2).
- [ ] Commits: `refactor(ia): merge the data screens into action center and accounts & sources`, then `refactor(ia): one settings item with three tabs, pinned to the sidebar bottom`.

**New copy keys (Task 4):**

| Module.key | en | ko |
|---|---|---|
| `sidebar` tab `/data-ops` | To do | 할 일 |
| `sidebar` tab `/data-ops/reconciliation` | Reconciliation (reused) | 정합성 |
| `sidebar` `/accounts` label (value change) | Accounts & Sources | 계좌 · 원본 |
| `sidebar` tab `/accounts/connections` | Connections | 연동 |
| `sidebar` Settings item label | Settings | 설정 |
| `sidebar` tab `/tax-settings` | Tax | 세금 |
| `accounts.title` (value change) | Accounts & Sources | 계좌 · 원본 |
| `accounts.emphasis` (value change) | Sources | 원본 |
| `settings.title`, `settings.emphasis` (new module) | Settings | 설정 |

Reused: "Accounts & Coverage" / "계좌 · 데이터 범위", "Source & Retention" / "원본 · 보존", "Rebalancing" / "리밸런싱", "Total Assets" / "총자산", "Settings" / "설정" (section label).

**Guardrails, a11y, mobile:**

- `ui-guardrails` exits 0; no allowed-count change (the sidebar footer's G11 marker stays).
- The sidebar keeps one `<nav aria-label="Main navigation">` holding every link, Settings included.
- The data-connections country group is `role="group"`, named by `marketNav`.
- The 375 px drawer reaches Settings by scrolling, and the footer switchers still render after it.

**Visible changes:**

1. Sidebar Data: Action Center, Accounts & Sources, System Health. The Settings section header and its three items are gone; one "Settings" link sits at the bottom of the nav under a divider.
2. `/data-ops` and `/data-ops/reconciliation`: heading "Action Center", the tab row (To do · Reconciliation); Reconciliation keeps its subtitle and status pill.
3. `/accounts`, `/accounts/connections`, `/accounts/sources`: heading "Accounts & Sources" (the gradient on "Sources"), a 3-tab row; Connections gains the "Data" eyebrow, and its US/Korea switch becomes a segmented control.
4. The three settings routes: heading "Settings", the tab row (Tax · Rebalancing · Total Assets), each with its own subtitle and saved pill; Total Assets settings loses its back link.
5. Browser titles per D5 (for example "Reconciliation · Action Center · …", "Rebalancing · Settings · …").
6. `/reconciliation`, `/data-connections` and `/data-map` redirect, keeping `?country=kr`.

**Verification:** as in Task 1, plus `tests/redirects.test.ts`, `tests/data-connections.test.ts`, `tests/work-queue.test.ts`.

**Controller run:**

- The three redirects with queries.
- A reconciliation break link from a position page or the Action Center lands on `/data-ops/reconciliation#reconciliation-breaks`.
- All 5 Data tab routes and all 3 settings tabs. **Do not submit any settings form**: the sample server is read-only for these, and the forms are unchanged.
- The sidebar at 1440 px (Settings at the bottom; the sidebar lights Settings on `/rebalance/settings` and `/net-worth/settings`) and in the 375 px drawer.
- Count the sidebar links: 18.
- `ui:a11y`, `ui:mobile`, `ui:snap` compare.

---

### Task 5: Header normalization and the guard tests (PR S4-5)

**Goal:** Make the header rules mechanical. Every page names its route (eyebrow) or its parent (breadcrumb), never both and never free text. Breadcrumbs understand tabs. No "back" link remains. Every sidebar route's heading has an emphasis. Tasks 1 to 4 already fixed the cases the source counted (six eyebrow sub-pages, three back links, `/data-connections` without a section, and eight headings without emphasis, of which three are data-driven detail headings that are emphasis-free by design and tested). This task removes the ability to regress.

**Files:**

- Modify: `components/PageHeader.tsx`, every `app/**/page.tsx` that renders `PageHeader` (about 40), `app/taxes/view.tsx`, `app/realized/cross-border/page.tsx`, `lib/ui-copy/pages/realizedCrossBorder.ts`
- Tests: `tests/page-headings.test.ts`, `tests/ui-primitives.test.ts` (or wherever the `PageHeader` breadcrumb render test lives; find it with `command grep -rln "parent=\"/holdings\"" tests`)
- Docs: `docs/ui-guide.md` ("Page header", "Breadcrumbs")

**Steps:**

- [ ] Tests first:
  - **Header trail:** `PageHeader` with `route="/cash-flow/inflow" language="en"` renders the eyebrow "Cash Flow". With `parent="/realized"` it renders `Taxes › Tax Lots › Realized`, where "Tax Lots" links to `/lots` and "Realized" links to `/realized`. With `parent="/taxes/history"` it renders `Taxes › Tax Records › By payment date`. With `parent="/holdings"` it renders `Assets › Holdings` (one link, unchanged shape).
  - **Source scan:** every `app/**/page.tsx` (and `app/taxes/view.tsx`) that contains `<PageHeader` passes exactly one of `route=` or `parent=`, and none passes `eyebrow=`. For every `ROUTE_HREFS` route, its page file passes `route="<that href>"`, and the segment pages pass `route="/tax-planning/reserve"`. Use the `PAGE_FILE` map from `tests/page-tabs.test.ts`; export it from a tiny `tests/helpers/route-files.ts` if both tests need it.
  - **No back links:** replace the hard-coded file list in `no page puts a back link in its header` with a walk of `app/` and `components/`. No source renders `copy.back}`, `copy.backToPlanner` or `copy.backToHoldings`, and no copy module under `lib/ui-copy/pages` has a top-level `back` key.
  - **Emphasis:** a new test asserts that for every `ROUTE_HREFS` route the heading's `emphasis` is non-null in both languages (strengthening `every emphasis is a trailing substring…`, which skips null). The three data-driven detail headings keep their own "no emphasis" test.
  - **Titles:** every `ROUTE_HREFS` page file exports `generateMetadata = routeMetadata('<its href>')`. This is the done-when "tab titles read `<page> · <app>`", made mechanical. The segment routes and the detail routes are listed exceptions, each with a one-line reason.
- [ ] `components/PageHeader.tsx`: `HeaderTrail` becomes `{ route: RouteHref; language: Language; parent?: never } | { parent: RouteHref; language: Language; route?: never }`. `route` renders `<div className="t-eyebrow mb-1">{routeSection(route, language)}</div>`. Delete the free-form `eyebrow` prop. `Breadcrumb` follows D13, using `routePage`, `routeName` (of the page) and `routeLabel` (of the tab), with `›` separators. The existing link recipe is unchanged and repeats for the tab link. Update the doc comments.
- [ ] Mechanical migration: each `eyebrow={routeSection('<x>', language)}` becomes `route="<x>" language={language}`. In `app/taxes/view.tsx` it becomes `route={href}`. `app/page.tsx` has two headers (both `'/'`), and `app/daily-briefing/page.tsx` has two; migrate both in each.
- [ ] `app/realized/cross-border/page.tsx`: `eyebrow={routeSection('/realized', language)}` becomes `parent="/realized" language={language}`. Delete `actions={<TextLink href="/realized">{copy.back}</TextLink>}` and the `realizedCrossBorder.back` key. Its title and emphasis are unchanged.
- [ ] Run `command grep -rn "eyebrow=" app components`. The only hits left must be non-`PageHeader` components with their own `eyebrow` prop (`MetricHeroCard`, the cash-raise result card); leave those alone.
- [ ] `docs/ui-guide.md`:
  - "Page header": a page passes `route` (its own href, the owning page's section is shown) or `parent`, never both. There is no free-form eyebrow.
  - "Breadcrumbs": the D13 three-part trail for a tab parent.
  - The source's "rule breaks" list is now enforced by the tests named above.
- [ ] Commit: `refactor(ui): headers name their route or parent; breadcrumbs know tabs`.

**New copy keys (Task 5):** none. Deleted: `realizedCrossBorder.back`.

**Guardrails, a11y, mobile:**

- `ui-guardrails` exits 0. G25 still excludes `components/PageHeader.tsx`, whose breadcrumb links are its own control.
- The breadcrumb `<nav>` keeps its `common.breadcrumb` label. Each link is at least 24 px tall (`min-h-6`).
- At 375 px a three-part trail wraps (`flex-wrap`) without overflow.

**Visible changes:**

1. `/realized/cross-border`: the trail `Taxes › Tax Lots › Realized` replaces the "Taxes" eyebrow, and "Back to Realized Lots" is gone.
2. `/taxes/records/[id]`: the trail gains a third part (`Taxes › Tax Records › By payment date`).
3. Nothing else: the `route` migration renders the same eyebrow markup. The screenshot compare must show no other change.

**Verification:**

```bash
export PATH=$HOME/.nvm/versions/node/v22.22.3/bin:$PATH
pnpm exec tsx --test tests/page-headings.test.ts tests/page-tabs.test.ts tests/page-names.test.ts tests/ui-primitives.test.ts tests/copy-registry.test.ts
pnpm typecheck && pnpm lint && node scripts/ui-guardrails.mjs
STOCK_ALLOW_NO_ACCOUNT_MAP=1 STOCK_PYTHON_BIN=$PWD/.venv/bin/python pnpm test
pnpm build
```

**Controller run:**

- `/realized/cross-border?year=2025` and `/taxes/records/us-2025`: the trails and their links; `/positions/KR/005930`, `/tax-planning/plans/none` and `/rebalance/proposals/*` (pinned markup) are unchanged.
- English `textContent` of every `UI_ROUTES` route identical to S4-4, except the two trails.
- `ui:a11y` in both themes, `ui:mobile`, `ui:snap` compare against S4-4 (two screens change).
- The phase acceptance list in "Delivery".
