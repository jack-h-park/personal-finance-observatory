# GUI Refactor 3, S3: Page Ports Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. Each task below is handed to a separate implementer and is self-contained.

**Goal:** Move every piece of bypass markup S0 counted (G11 and G17–G29) onto the shared primitives S2 built, so that every one of those checks reads 0 and `scripts/ui-guardrails.baseline.json` holds no entry for them. A hit that cannot move without an owner decision or a visible change the source plan does not ask for is allow-listed on its own line with a `guardrail:allow <check>: <reason>` comment; nothing stays silently above zero.

**Architecture:** Five stacked PRs, one task each, in the source plan's grouping: (1) the two tax-record files, plus the per-line allow marker and the three small primitive extensions every later task uses; (2) every raw `<details>`; (3) labels, form controls and buttons; (4) raw tables and the `/data-connections` CSS module; (5) card margins, links, headings, boxes, swatches, footnotes and empty states, ending with a test that pins the S0 checks at zero. Each task lowers the baseline with `--update-baseline` and states every visible change it makes, by screen, for the controller's screenshot compare.

**Tech Stack:** Next.js 15 app router, React 19 server components, Tailwind 3.4, `node:test` through `tsx --test`, `scripts/ui-guardrails.mjs`, the S0 screenshot net.

**Spec:** The third GUI refactoring plan (2026-12-10, base `0fd07b1`): "shared component consistency" (bypass table, new and changed components) and the S3 row (five PR groups; done when the S0 baselines reach 0). The S0 plan (G17–G29, widened G11), the S1 plan and the S2 plan (`docs/superpowers/plans/2026-12-11-gui-refactor-3-s1-*.md`, `…-s2-*.md`) land first; S3 uses S2's mapping tables and follows S2's recommended defaults (O1 `card` disclosure variant, O2 `defaultOpen`, O5 density on `Th`/`Td`, O6 underlined summaries become `link`). If the owner overturned one of those, adjust the affected rows and say so in the report. This file is the authority for the implementer. Every file:line was verified on the S0 tree (`115c45c`); line numbers drift, so match on the quoted string.

**As landed (S1 and S2):** S1 changed state classes after this plan's line references were taken: insets and tracks use `bg-sunken`, table row hover is `bg-row-hover`, info text on tints is `text-info-text`, Tailwind focus rings and `outline-none` are banned by G24, and series colours are marks only. S2 landed as planned with three API corrections: `LegendItem` tones are `inherit | ink-2 | ink-3`; `LabeledControl` treats `false` and `''` hints and errors as absent; `Callout` accepts `label` only with `as="aside"`. Where a row below quotes a class string S1 changed, the current code is the truth. S3 allow-lists 11 hits, not 9: the two `/spending` analytics summaries stay raw 44 px list-row disclosures (G20 allowed 5, not 3).

## Global Constraints

Binding for every task (copied from the controller's constraints file):

- Worktree: the per-PR worktree the controller gives you.
- Never use the Fable model. Do not dispatch subagents at all.
- Never edit kit copies: `styles/jhp-app-theme.css`, `styles/jhp-nav.css`, `styles/jhp-ui.css`, `components/studio-ui/*`, `lib/studio-ui/*`. Do not import from `components/studio-ui/ui.tsx` (S5 owns kit adoption; owner decision Q7 is open). `EmptyState` keeps coming through `components/card.tsx`.
- Everything committed is English. No Hangul in code comments, docs, commit messages. Korean UI copy in `lib/ui-copy` and Korean test fixtures are data and stay Korean. **No copy changes and no new copy keys.** Every `copy.*` expression moves with its element, unchanged.
- No real account names, numbers, amounts or dates. Fixtures use invented values.
- Never point a check at real data. Sample mode only. Never touch `.env.local`. Never run anything on the ops host; never deploy.
- No new npm dependencies.
- Commit trailer: `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Conventional subjects.
- Do not push, do not open PRs (the controller does that).
- Prefix shell commands with `export PATH=$HOME/.nvm/versions/node/v22.22.3/bin:$PATH`.
- Tests: `STOCK_ALLOW_NO_ACCOUNT_MAP=1 STOCK_PYTHON_BIN=$PWD/.venv/bin/python pnpm test` (several minutes; iterate with `pnpm exec tsx --test tests/<file>.test.ts`). Known local-only flakes: the Toss Bank balance test and the `parseLlmJson` 200 ms timing test.
- `pnpm typecheck`; `pnpm lint` (fallback `pnpm exec eslint --no-eslintrc -c .eslintrc.json --ext .ts,.tsx app lib components` on `Plugin "@next/next" was conflicted`); `node scripts/ui-guardrails.mjs` exit 0; `pnpm build`.
- Browser checks need the sample server the controller runs at `http://127.0.0.1:3143`; implementers do NOT start servers. Each task ends with a "controller run" list.
- Recurring traps (each passes tsc and lint): two Tailwind utilities setting one property on one element; a default prop that silently picks a language; a refactor that quietly changes English copy; ugrep `grep` silently skipping files with NUL bytes or gitignored files (retry with `command grep -a`). S1 trap: never add a `ring-*`/`shadow-*` utility, `outline-none` or `ring-offset-*` to a focusable element (the widened G24 fails on it).
- S3-specific rules:
  - **S1 owns tokens, S2 owns primitive APIs.** S3 extends a primitive only where a task below says so (with the exact keys); every extension is additive, keeps existing output byte-identical (pin a golden before editing) and has a `tests/ui-primitives.test.ts` case.
  - **`className` on a primitive is placement only** (`basis-*`, `flex-1`, `min-w-*`, `max-w-*`, `w-*`, `shrink-0`, `justify-self-*`, `whitespace-nowrap`, `break-*`, `tabular-nums`, display on a link). Never a colour, size, weight, padding or margin; use the primitive's own keys or a wrapper `<div>`.
  - **Baselines only go down.** Run `node scripts/ui-guardrails.mjs --update-baseline` after each port; `git diff scripts/ui-guardrails.baseline.json` must show only removals and decreases. The PR body lists each `Gnn id: before → after`.
  - **Allow-list only the sites this plan names.** A marker is `{/* guardrail:allow <check-id>: <reason> */}` on the hit's line or the line above. A site that seems to need one and is not listed: stop and report.
  - **Report visible changes.** Each task has a "visible changes" list. Anything else that moves in the screenshot compare is a bug.

### Baseline at the start of S3 (after S1-5 and S2-4)

From the S0 baseline, minus S1 (G22 → 4, G23 → 0, G24 → 0) and S2-3 (G27 − 3). Owner of each count in S3:

| Check | Count | Task 1 (taxes) | Task 2 | Task 3 | Task 4 | Task 5 |
|---|---|---|---|---|---|---|
| G11 `bare-footnote` | 18 | – | – | – | – | 17 ported + 1 allowed |
| G17 `raw-button` | 12 | 4 | – | 4 ported + 4 allowed | – | – |
| G18 `raw-form-control` | 14 | 8 | – | 6 | – | – |
| G19 `raw-table` | 10 | 4 | – | – | 6 | – |
| G20 `raw-details` | 35 | – | 32 ported + 3 allowed | – | – | – |
| G21 `raw-label` | 70 | 8 | – | 62 | – | – |
| G22 `surface-fill` | 4 | 4 | – | – | – | – |
| G25 `self-styled-link` | 43 | 2 + 1 excluded (PageHeader) | – | – | – | 39 ported + 1 allowed |
| G26 `self-sized-heading` | 14 | – | – | – | – | 14 |
| G27 `hand-built-box` | 6 | – | – | – | – | 6 |
| G28 `inline-swatch` | 7 | – | – | – | – | 7 |
| G29 `card-margin` | 76 | 7 | – | – | – | 69 |

If the starting counts differ (S1 or S2 moved something), reconcile against `node scripts/ui-guardrails.mjs` before editing and report the difference.

## Review Focus

- Every task: no copy changed (English `textContent` diff is empty), every visible change is on the task's list, the baseline only went down, and each allow marker is one of the nine named in Open decisions O1 with its reason.
- Task 1: the allow marker needs a reason and the exact check id; `TextLink` default output is byte-identical; `Th scope="row"` pads like a body cell; the four tax-record submit buttons are `SubmitButton`/`Button` and G22 reaches 0.
- Task 2: every 24px summary comes from `Disclosure`; the two `page-blocks` source tests still guard the 24px rule; `.notes` rules are gone from the CSS module.
- Task 3: every `LabeledControl` child receives the `id` (the label's `for` points at a real control); hint ids still resolve; checkbox rows keep the control first.
- Task 4: `coverage.module.css` is deleted and `/data-connections` is pixel-identical in light at 1440 px apart from the listed radius; no table emits both `p-*` and `py-*` on one cell.
- Task 5: G29's 76 sites are a mechanical `className="mb-5"` → `spacing="below"` / `"mt-5"` → `"above"`; the zero-baseline test exists and passes.

## Delivery

Five stacked PRs, one task each, opened by the controller:

| PR | Task | Base | Branch | Visible change |
|---|---|---|---|---|
| S3-1 | Task 1, tax records | S2-4 | `claude/gui-refactor-3-s3-1-tax-records` | `/taxes`, `/taxes/history`, `/taxes/records/[id]` |
| S3-2 | Task 2, disclosures | S3-1 | `claude/gui-refactor-3-s3-2-disclosures` | small, listed |
| S3-3 | Task 3, labels, controls, buttons | S3-2 | `claude/gui-refactor-3-s3-3-form-controls` | form labels, listed |
| S3-4 | Task 4, tables | S3-3 | `claude/gui-refactor-3-s3-4-tables` | calculator and allocation table headers |
| S3-5 | Task 5, links, headings, boxes, the rest | S3-4 | `claude/gui-refactor-3-s3-5-links-headings-boxes` | listed |

Shared files: `components/controls.tsx`, `components/table.tsx`, `components/form.tsx`, `components/card.tsx`, `components/metric.tsx`, `tests/ui-primitives.test.ts`, `scripts/ui-guardrails.mjs`, `scripts/ui-guardrails.baseline.json`, `tests/ui-guardrails.test.ts`, `docs/ui-guide.md`. Rebases are mechanical. PR bodies describe components, counts and visible changes; they never quote Korean text or real data, and list every allow marker added.

**Phase acceptance (controller, after S3-5):** `node scripts/ui-guardrails.mjs` exits 0 with G11 and G17–G29 at 0 hits (allowed hits reported separately, 9 in total); `scripts/ui-guardrails.baseline.json` is `{}`; `ui:snap` light and dark against S2-4 differ only on the screens the five tasks list; `ui:a11y` 0 violations both themes; `ui:mobile` and `ui:shape` no new findings; English `textContent` of every `UI_ROUTES` route identical to S2-4.

## Open decisions

None blocks starting; each has a recommended default the plan follows. The controller confirms with the owner before the PR that applies it merges.

- **O1. The nine allow-listed sites.** Default: allow these, each with the reason shown, and port everything else.
  1. G11 `components/Sidebar.tsx:106`: the sidebar footer container (switchers and two status lines), not a footnote; S4 restructures the sidebar.
  2. G17 `components/Sidebar.tsx:56` and 3. `:82`: icon-only drawer open and close buttons; S5 moves them to the kit `IconButton` (owner decision Q7).
  4. G17 `components/AutoRefresh.tsx:141`: the refresh status is a toggle drawn as status text (tertiary, warning when paused) in exactly the box the old label used; no `Button` variant draws status text; S5 decides with the kit.
  5. G17 `components/TaxPlanTimeline.tsx:240`: a timeline month column (a chart bar tile with `aria-pressed`), not a button look.
  6. G20 `components/SidebarNav.tsx:71`: the nav group; S4 removes the collapsible group.
  7. G20 `app/cash-inflow/page.tsx:596` and 8. `app/spending/page.tsx:217`: list rows whose summary is a two-sided flex line with its own chevron, or a 44 px target; `Disclosure`'s summary is a 24 px block line (see O5).
  9. G25 `components/SpendingAnalytics.tsx:40`: a full-row list link with a 44 px target, a row control as DataTable's sort header is (already excluded).
  Plus one file exclusion: G25 excludes `components/PageHeader.tsx` (its breadcrumb link is the header's own control, as G26 already excludes the file; S4 normalises headers). Alternative for 2–3: a minimal local `IconButton` now (rejected: S5 replaces it within weeks).
- **O2. Four label looks.** 28 calculator labels are `mb-1 block text-label` in sentence case, which none of S2's three `LabeledControl` styles reproduces. Default: Task 3 adds `labelStyle="plain"` (same classes), so the tax calculators do not change; every other off-pattern label (taxes, buy lists, owner review, table search) moves to `caps`. Alternative: everything to `caps` (one look; about 30 more labels change on the tax-planning sub-screens).
- **O3. Ported tables take `Thead`.** Default: all ten ported tables use `Thead` (uppercase label header with a rule, as the 81 DataTables do), which is the source's "12 header styles" fix and a visible change on every one. Alternative: keep each table's header look with a raw `<thead>` (three looks remain).
- **O4. One in-text link look.** Default: `TextLink variant="inline"` is S1-3's in-text recipe (`text-info underline …`), so the tax source links and the record links that were underlined body ink turn info blue. Alternative: an inline look that inherits colour (two in-text looks).
- **O5. A row variant of `Disclosure`.** Default: none now; O1 items 7–8 stay allow-listed. Alternative: add `variant="row"` (44 px summary, chevron, two-sided content) and port both.
- **O6. Heading weight.** `AllocationShares` and `WashSaleBanner` headings are `font-semibold`; `SectionHeading` is `font-medium`. Default: medium (one heading weight). Alternative: a `weight` prop.
- **O7. `/data-connections` matrix.** Default: the box takes `rounded-md` (14 px → 10 px, the card radius, as S2 ruled for the private-access notice), the mobile breakpoint moves from 600 px to Tailwind's `sm` (640 px), and the header band takes `bg-sunken` (visible in dark, where `--bg-surface` vanished). Alternative: keep `rounded-lg` and an arbitrary `max-[600px]:` breakpoint.
- **O8. Hand-built empty blocks become `EmptyState`.** Six sites (centred, 14 px, 24 px block padding: a visible change the source asks for). Default: convert. Alternative: leave them (no check counts them).

---

### Task 1: The tax-record screens, the allow marker, three primitive extensions (PR S3-1)

**Files:**
- Modify: `scripts/ui-guardrails.mjs`, `tests/ui-guardrails.test.ts`, `components/controls.tsx` (`TextLink`), `components/table.tsx` (`Th`), `tests/ui-primitives.test.ts`, `docs/ui-guide.md`
- Modify: `app/taxes/view.tsx`, `app/taxes/records/[id]/page.tsx`, `scripts/ui-guardrails.baseline.json`

**Hits in the two files** (from the baseline; S1 left the four `bg-surface` fills, which sit on the buttons):

| File | G17 | G18 | G19 | G21 | G22 | G25 | G29 |
|---|---|---|---|---|---|---|---|
| `app/taxes/view.tsx` | 1 | 5 (select 1, input 4) | 3 | 5 | 1 | 1 | 2 |
| `app/taxes/records/[id]/page.tsx` | 3 | 3 (input 1, select 2) | 1 | 3 | 3 | 1 | 5 |

**Step A, the allow marker** (commit 1, `chore(ui): let a counted check be allowed on its line with a reason`):

- [ ] In `scripts/ui-guardrails.mjs` add, next to `isExcluded`:
  ```js
  /** `guardrail:allow <id>: <reason>` on a hit's line or the line above drops that hit; a marker without a reason does not. */
  export function withoutAllowed(hits, source, id) // returns { kept, allowed }
  ```
  A marker matches `new RegExp(`guardrail:allow ${id}:\\s*\\S.{2,}`)` on raw line `hit.line` or `hit.line - 1` (read from the raw source: `stripComments` blanks comments, as G4's `GRID_ALLOW` does). Mark G11 and G17–G29 with `allow: true` in `CHECKS`; `scanCounted` passes their hits through `withoutAllowed` and keeps the allowed ones aside. The summary line becomes `G20 raw-details: 0 hit(s) in 0 file(s), baseline 0, 3 allowed` (the `allowed` part only when non-zero). G4's `grid` and G15's `data-text` markers are unchanged. Update the `CHECKS` doc comment.
- [ ] `tests/ui-guardrails.test.ts`: `withoutAllowed` drops a hit with the marker on its line and on the line above; keeps it with the marker two lines above, with another check's id, and with `guardrail:allow raw-details:` and no reason; `every guardrail:allow marker names a check and a reason` (walk `app` and `components`, every `guardrail:allow (\S+)` is `grid`, `data-text` or a `CHECKS` id with `allow: true`, followed by `: ` and a reason).
- [ ] G25 `exclude` gains `components/PageHeader.tsx` with a one-line comment (O1). Extend the existing "G25 skips DataTable" exclusion test with it.
- [ ] `docs/ui-guide.md` "The guardrail baseline": one paragraph on the marker (format, placement, reason required, allowed hits printed in the summary, only for G11 and G17–G29), and add `components/PageHeader.tsx` to the G25 exclusions.

**Step B, primitive extensions** (same commit as C, or a separate `feat(ui)` commit):

- [ ] Before editing, capture goldens: `renderToStaticMarkup(h(TextLink, { href: '/x' }, 'x'))` and `h(Th, null, 'x')`; assert them unchanged at the end.
- [ ] `TextLink` (`components/controls.tsx`) gains, with every existing call unchanged:
  ```ts
  variant?: 'action' | 'underlined' | 'inline' | 'cell' | 'quiet'   // default 'action'
  size?: 'caption' | 'label' | 'body' | 'inherit'   // default 'caption' for action, 'inherit' for the rest
  mono?: boolean          // cell only: font-mono
  current?: boolean       // quiet and cell: 'font-medium text-info underline' and aria-current="true"
  tone?: 'muted'          // quiet only, ignored when current: text-ink-3
  // forwards scroll, target, rel, title, id, aria-label to next/link; className stays, placement only
  ```
  Looks (S1 has already removed the ring): `action` `inline-flex min-h-6 items-center {size} font-medium text-info hover:underline` (default call byte-identical to S1-2's string); `underlined` `inline-flex min-h-6 items-center underline underline-offset-4`; `inline` `text-info underline decoration-1 underline-offset-2 hover:decoration-2` (S1-3's in-text recipe, O4); `cell` `font-medium text-info hover:underline`; `quiet` `underline-offset-4 hover:underline`. Export `TEXT_LINK_ACTION` (the action string without size) for Task 3's `Button variant="link"`. Never two colours on one element (trap 1): `tone` is dropped when `current`.
- [ ] `Th` (`components/table.tsx`) gains `scope?: 'col' | 'row'`, emitted as the attribute. `scope="row"` uses the `Td` density string for its padding (a row header sits in a body row) and adds `text-left` (no `Thead` row sets the alignment there, and a `th` centres by default). Default output unchanged.
- [ ] Tests in `tests/ui-primitives.test.ts`: one exact class string per `TextLink` variant; `current` emits `aria-current="true"` and no `text-ink-3`; `target`/`rel`/`scroll` forwarded; `Th scope="col"` adds only the attribute; `Th scope="row"` with each density emits the `Td` padding plus `font-medium text-left`; no cell emits both `p-*` and `py-*`.

**Step C, the port** (commit 2, `refactor(ui): move the tax record screens onto the shared primitives`):

| Today (both files) | Becomes |
|---|---|
| `<label className="grid gap-1 text-body">{copy.x}<select|input …/></label>` (8) | `<LabeledControl label={copy.x}>` (stacked `caps`) around the control |
| `<select … className="rounded-sm border border-line-control bg-control p-2">` (3) | `<Select name … defaultValue …>` (size `lg`) |
| `<input … className="[w-28 |w-40 ]rounded-sm border border-line-control bg-control p-2">` (5) | `<Input …>` (size `lg`), `className="w-28"` / `"w-40"` kept; `type`, `min`, `max`, `required`, `maxLength`, `name`, `defaultValue` unchanged |
| view.tsx:129 filter `<button … type="submit">` (GET form) | `<Button type="submit" size="md">` |
| records:128, 234, 298 submit `<button className="justify-self-start rounded-sm border border-line-control bg-surface px-4 py-2 hover:border-line-strong">` (server action forms) | `<SubmitButton size="md" className="justify-self-start">` (pending wording from the shared form copy) |
| `<table className="w-full min-w-[NNrem] text-left text-body">` in `<div className="overflow-x-auto" tabIndex={0} role="region" aria-label>` (4) | `<Table scroll minWidth="NNrem">` (42, 46, 38, 48 rem) keeping the `sr-only` `<caption>`; the wrapper div goes (Table's scroller is keyboard-reachable and the Card heading names it) |
| `<thead><tr><th scope="col" className="[border-b border-line ]p-3">` | `<Thead>` with `<Th scope="col" density="spacious">` |
| `<tbody>`, `<tr>`, `<td className="[whitespace-nowrap ]p-3[ tabular-nums]">` | `<Tbody>`, `<Tr hover={false}>` (keep `id={`version-…`}` via a wrapper-free `id` only if `Tr` forwards it; otherwise add `id?: string` to `Tr`), `<Td density="spacious" className="whitespace-nowrap tabular-nums">` |
| view.tsx:192 `<Link className="underline" href=…>` | `<TextLink variant="inline" href=…>` |
| records:283 `<Link className="mt-2 inline-block text-body underline" href=…>` | `<div className="mt-2"><TextLink variant="inline" href=…>…</TextLink></div>` |
| `<Card … className="mt-5">` (7) | `<Card … spacing="above">` |
| view.tsx:70 `<Card><p className="p-4">{copy.empty}</p><p className="px-4 pb-4 text-body text-ink-2">{copy.importHint}</p></Card>` | `<Card><EmptyState hint={copy.importHint}>{copy.empty}</EmptyState></Card>` (O8) |

Not changed in these files (no check counts them and changing them is a visible change the source does not ask for): the `text-ink-2` body paragraphs (sample, revision, read-only, compare, missing-date notes), `copy.none` and `EMPTY_VALUE` as plain cell text, the `dl` in the basis card, inner `p-4` paddings, and the view-switch `<nav>` of `TextLink`s (S4 replaces it with `PageTabs`). Hidden inputs stay raw (G18 does not count them).

- [ ] Port both files per the table. Imports: `Input`, `Select`, `LabeledControl` from `@/components/form`; `Table`, `Thead`, `Th`, `Tbody`, `Tr`, `Td`, `TextLink`, `Button`, `EmptyState` from `@/components/ui`; `SubmitButton` from `@/components/SubmitButton`. `reason()` returns `<LabeledControl label={copy.reason}><Input required name="reason" maxLength={2000} /></LabeledControl>`.
- [ ] Tests: run `tests/annual-tax-review-journey.test.ts`, `tests/tax-history-display.test.ts`, `tests/page-headings.test.ts`, `tests/page-blocks.test.ts`; fix only assertions that pinned the removed raw markup, and say which.
- [ ] `node scripts/ui-guardrails.mjs --update-baseline`. Expected: both files leave G17, G18, G19, G21, G22, G25, G29; G22 is now absent from the baseline (0 everywhere).
- [ ] Run touched tests, typecheck, lint, guardrails, build, full `pnpm test`.
- [ ] Controller run: `ui:snap` light and dark against S2-4; English `textContent` diff on `/taxes`, `/taxes/history` and the first record linked from `/taxes`. **Visible changes**, those three screens only: field labels become caps labels (11 px uppercase tertiary) above the controls; controls take the form kit's `lg` look (radius `md`, 12 px side padding); the filter and record buttons take the outline `md` button (light: grey fill → card white, medium weight); table headers become `Thead` (uppercase label, rule under the header row, O3); row and record links turn info blue (O4); the empty tax store (if the sample has none) shows `EmptyState`. `ui:a11y` both themes: 0.

---

### Task 2: Every raw `<details>` onto `Disclosure` (PR S3-2)

**Hits (G20, 35 in 23 files):** `app/cash-inflow/page.tsx` 4, `app/net-worth/page.tsx` 3, `components/HypotheticalTaxPlanning.tsx` 3, 2 each in `app/daily-briefing/page.tsx`, `app/tax-planning/page.tsx`, `components/AssetCoverageNote.tsx`, `components/SavedSaleComparisons.tsx`, `components/SpendingAnalytics.tsx`, 1 each in `app/cash-flow/page.tsx`, `app/data-connections/page.tsx`, `app/realized/page.tsx`, `app/rebalance/proposals/[id]/page.tsx`, `app/spending/page.tsx`, `app/tax-planning/cash-raise/page.tsx`, `components/AccountInventoryReview.tsx`, `components/CrossBorderSaleTax.tsx`, `components/FilterBar.tsx`, `components/InvestmentTaxReserve.tsx`, `components/KrOverseasStockTax.tsx`, `components/PeriodChangeCard.tsx`, `components/SidebarNav.tsx`, `components/SnapshotTaxContext.tsx`, `components/TaxPlanTimeline.tsx`.

**Mapping:** S2's Task 1 table ("S3 mapping of the 33 raw disclosures") is the authority for 30 sites; copy each row's props exactly. The body that followed `</summary>` moves into `children` unchanged (Disclosure adds no wrapper; a `space-y-3` that lived on `<details>` moves to a body `<div className="space-y-3">`). Decisions for the five S2 left open:

| Site | Decision |
|---|---|
| `components/FilterBar.tsx:83` (`sm:hidden`, summary `flex min-h-6 list-none items-center text-caption font-medium text-ink-2`) | Port: `<div className="sm:hidden"><Disclosure size="caption" tone="ink-2" weight="medium" summary={<><CommonLabel label="filters" />{active ? ` (${active})` : ''}</>}><div className="mt-2">{chips}</div></Disclosure></div>`. Visible below 640 px: the native disclosure marker appears (it was hidden), which tells the reader it opens. Keep the comment about rendering twice. |
| `app/data-connections/page.tsx:97` (`styles.notes`) | Port: `<Disclosure spacing="mt-3" weight="medium" summary={copy.detail}><p className="mt-2 max-w-[72ch] text-ink-2">{copy.boundary}</p></Disclosure>` (`--space-3` = `mt-3`, `--space-2` = `mt-2`). Delete the three `.notes` rules from `coverage.module.css` (Task 4 removes the rest). Visible: none (the summary gains `leading-6` inside the same 24 px box). |
| `components/SidebarNav.tsx:71` | Allow (O1 item 6): `{/* guardrail:allow raw-details: nav group; S4 removes the collapsible group */}` on the line above. |
| `app/cash-inflow/page.tsx:596` | Allow (O1 item 7): `… raw-details: list row with a two-sided summary and its own chevron; Disclosure has no row variant (S3 O5) */`. Its nested rule disclosure (`:613`) is ported (`plain`, `spacing="mt-2"`, `size="micro"`, `tone="ink-2"`, `weight="medium"`). |
| `app/spending/page.tsx:217` | Allow (O1 item 8): `… raw-details: account row with a 44px summary target; Disclosure's summary is a 24px line (S3 O5) */`. S1-2 has already removed its ring. |

- [ ] Port the 32 sites, file by file; one sub-commit per directory is fine (`app/`, `components/`).
- [ ] Update the two source tests in `tests/page-blocks.test.ts` that read `<summary` (`gives the lot-candidates summary a 24px target`, `puts the view switch in the filter bar and folds the JSON rule`): assert the text is inside a `<Disclosure` and the file has no `<summary`; the 24px recipe itself is pinned by S2's `Disclosure summary has a 24px target`. `tests/hypothetical-tax-planning.test.ts` strips `<details…</details>` from rendered HTML; it still works (Disclosure renders `<details>`); confirm.
- [ ] `node scripts/ui-guardrails.mjs --update-baseline`: G20 leaves the baseline; the run prints `3 allowed`.
- [ ] Run touched tests, typecheck, lint, guardrails, build, full `pnpm test`.
- [ ] Controller run: `ui:snap` light and dark against S3-1; English `textContent` diff on `/`, `/accounts`, `/cash-flow`, `/cash-inflow`, `/daily-briefing`, `/data-connections`, `/health`, `/holdings`, `/net-worth`, `/realized`, `/spending`, `/tax-planning`, `/tax-planning/annual`, `/tax-planning/cash-raise`, `/tax-planning/reserve`, `/tax-planning/reserve/korea`, `/tax-planning/reserve/cross-border`. **Visible changes** (all from S2's mapping, reproduced here for the reviewer): summaries that lacked the 24 px recipe grow to 24 px (`SavedSaleComparisons`, `AccountInventoryReview` on `/accounts`, several plain ones); `SavedSaleComparisons` boxes take `line-subtle`; cash-raise and tax-planning card disclosures lose 2 px of summary height and the `shadow-card`; the six tax-calculator summaries become info links (S2 O6); the net-worth card-footer toggle is 4 px shorter; `TaxPlanTimeline`'s summary drops `flex` (marker returns); FilterBar's marker below 640 px (`ui:mobile`). `ui:a11y` both themes: 0.
- [ ] Commit: `refactor(ui): move every raw details element onto Disclosure`

---

### Task 3: Labels, form controls and buttons (PR S3-3)

**Hits after Task 1:** G21 62, G18 6, G17 8.

| File | G21 | G18 | G17 |
|---|---|---|---|
| `components/SavedSaleComparisons.tsx` | 11 | | |
| `components/CrossBorderSaleTax.tsx` | 7 | | |
| `app/rebalance/proposals/[id]/page.tsx` | 6 | 1 (textarea) | |
| `components/InvestmentTaxReserve.tsx` | 6 | | |
| `components/SnapshotTaxEstimates.tsx` | 6 | | |
| `app/tax-planning/cash-raise/page.tsx`, `app/tax-planning/page.tsx` | 4, 4 | | |
| `app/rebalance/settings/page.tsx` | 3 | 1 (textarea) | |
| `components/KrOverseasStockTax.tsx` | 3 | | |
| `app/realized/page.tsx` | 2 | 2 (select, checkbox) | 1 |
| `components/SpendingOwnerReview.tsx` | 2 | 2 (select, textarea) | 1 |
| `components/RangeSelectForm.tsx`, `app/tax-settings/page.tsx` | 2, 2 | | |
| `app/tax-planning/components.tsx`, `app/tax-planning/plans/[id]/page.tsx`, `components/HypotheticalTaxPlanning.tsx`, `components/TableSearch.tsx` | 1 each | | |
| `components/AutoRefresh.tsx`, `components/Sidebar.tsx` | | | 2, 2 |
| `components/LanguageSwitcher.tsx`, `components/TaxPlanTimeline.tsx` | | | 1, 1 |

**Primitive extensions** (sub-commit 3a):
- `LabeledControl` `labelStyle` gains `'plain'` (O2): `<label htmlFor={id} className="mb-1 block text-label">` (no colour, no weight; the calculators' `<span className="mb-1 block text-label">` exactly). Test in `tests/labeled-control.test.ts`.
- `Button variant="link"` (no callers today; `grep -rn 'variant="link"' app components` is empty) renders `TEXT_LINK_ACTION` plus `LINK_SIZE[linkSize]` with `linkSize?: 'caption' | 'label' | 'body'` (default `caption`), instead of `hover:underline` + tone colour; `tone` still picks `text-danger` for a destructive link. Test: exact class string per `linkSize`; `disabled` keeps S1's disabled recipe.

**Label families** (62; read each site, and if its markup differs from the family string, report it and use the nearest style; list the delta):

| Family today | Sites | Becomes | Delta |
|---|---|---|---|
| `<label className="block[ placement]"><span className="mb-1 block text-label">…` | CrossBorderSaleTax 84, 92, 99, 121, 133, 143; InvestmentTaxReserve 110, 127, 148, 173; KrOverseasStockTax 62, 84; SavedSaleComparisons 59, 160, 253, 260, 271, 281, 296, 309; SnapshotTaxEstimates 82, 91, 99, 148, 162 (25) | `labelStyle="plain"`, placement (`min-w-0 flex-1 basis-NN`, `max-w-sm|xl`, `min-w-0 max-w-full`) on `className` | none |
| same with `mb-2` | HypotheticalTaxPlanning 21, InvestmentTaxReserve 84, 92 (3) | `plain` | label gap 8 → 4 px |
| `<label className="block…"><Label as="span" className="mb-1 block">` | cash-raise 190, 194, 198; tax-settings 139, 311 (5) | `caps` | none |
| `<Label as="span" size="micro" className="mb-1.5 flex items-center">` + `HelpPopover` | tax-planning/page 169, 181, 192, 203 (4) | `caps-micro` with `info` (S2) | popover now outside the label |
| `block text-micro font-medium uppercase tracking-[0.08em] text-ink-3 …` | tax-planning/components 325 (`mt-3` moves to a wrapper div), plans/[id] 113 (2) | `caps-micro` | none |
| `text-label text-ink-3` (or `block …`) with `<span className="[mb-1 ]block">` | rebalance/proposals 857, 866, 870, 876, 880 (`min-w-[12rem] flex-1` placement), 1016 (6) | `muted` | 1016: label gap 4 → 0 px |
| `flex flex-col gap-1 text-label text-ink-3` | RangeSelectForm 45, 55 (2) | `muted` | label gap 4 → 0 px |
| checkbox rows `flex [min-h-6 ]items-(center|start) gap-2 text-(label|body|caption)` | CrossBorderSaleTax 79 (start, body); KrOverseasStockTax 74 (label); SavedSaleComparisons 175 (body, `min-w-0`), 292, 336 (body); SnapshotTaxEstimates 121 (label); rebalance/settings 156, 163 (start, caption); cash-raise 202 (caption) (9) | `layout="checkbox"` with `size`, `align` | cash-raise 202: `min-h-10` → `min-h-6` and its `text-ink-2` row text turns body ink; rebalance settings rows: none (their spans set their own ink) |
| `realized:216` `flex items-center gap-1.5` + raw checkbox | 1 | `layout="checkbox" size="caption"` with `<Checkbox name="exportAudit" value="1" defaultChecked>` | gap 6 → 8 px; the kit-sized 16 px checkbox |
| `realized:206` `flex items-center gap-1.5` text then select | 1 | `layout="inline" size="caption"` | none |
| off-pattern | rebalance/settings 178 (`mb-1 block text-label font-medium text-ink-2`), SpendingOwnerReview 29, 34 (bare `htmlFor` labels), TableSearch 58 (`flex … flex-col gap-1 text-caption font-medium text-ink-2`, placement `min-w-0 flex-1 sm:max-w-sm`) (4) | `caps` (O2) | caps label instead of the old look; TableSearch shows on every `FilterBar` with search |

A label span that carries an `id` used by another element's `aria-describedby` (`sale-tax-filing`, `sale-tax-authority`, `reserve-${key}-source`) keeps it: `label={<span id="…">{copy.x}</span>}`. If a child is a local component that does not forward `id` and `aria-*` to its focusable node, make it forward them (spread `...rest`) in the same commit.

**Controls (G18, 6):** `realized:208` select → `<Select size="sm" className="min-h-8">` (matches the 32 px download controls beside it); `realized:217` → `Checkbox` (above); `rebalance/proposals:246` textarea → `<Textarea size="md" …>` (S2: padding 12/8 → 8/6 px); `rebalance/settings:180` → `<Textarea size="sm" mono rows={3} …>` (S2); `SpendingOwnerReview:30` select and `:35` textarea → `<Select size="md" className="w-full">`, `<Textarea size="md" …>` (padding 8 → 8/6 px, 13 → 12 px text).

**Buttons (G17, 8):**

| Site | Becomes |
|---|---|
| `realized:220` `<button type="submit" className={downloadLinkClass}>` | `<Button type="submit" className="min-h-8">` (outline `sm`). The two `<a>` export links keep `downloadLinkClass` (a `Link` would prefetch the export route); change that constant's `text-ink-2 … hover:text-ink` to `text-ink` so the three controls in the row stay alike. |
| `AutoRefresh:170` refresh-now text button | `<Button variant="link" linkSize="label" onClick={refresh}>` |
| `LanguageSwitcher:65` `AssetViewLink` | `<Button variant="link" onClick={…}>` (caption) |
| `SpendingOwnerReview:37` submit (plain POST form) | `<Button type="submit" size="md" className="justify-self-start">` (44 → 33 px tall, radius `md` → `sm`) |
| `AutoRefresh:141`, `Sidebar:56`, `Sidebar:82`, `TaxPlanTimeline:240` | Allow (O1 items 2–5), marker on the line above each `<button` with the O1 reason |

- [ ] Sub-commits: 3a primitives + buttons + controls (`feat(ui): add a plain label look and a link button; port raw buttons and controls`), 3b the tax calculator components (SavedSaleComparisons, CrossBorderSaleTax, InvestmentTaxReserve, KrOverseasStockTax, SnapshotTaxEstimates, HypotheticalTaxPlanning), 3c the app pages plus RangeSelectForm, TableSearch, SpendingOwnerReview. Subject for 3b/3c: `refactor(ui): move raw labels onto LabeledControl`.
- [ ] Tests: `tests/cross-border-sale-tax.test.ts`, `tests/investment-tax-reserve.test.ts`, `tests/kr-overseas-stock-tax.test.ts`, `tests/hypothetical-tax-planning.test.ts`, `tests/range-select-form.test.ts`, `tests/filter-bar.test.ts`: they render and query by label text and roles; run them, and fix only assertions that pinned removed markup. Add one case per family to `tests/labeled-control.test.ts` using a real call site's props (invented values).
- [ ] `node scripts/ui-guardrails.mjs --update-baseline`: G18 and G21 leave the baseline; G17 leaves it with `4 allowed`.
- [ ] Run touched tests, typecheck, lint, guardrails, build, full `pnpm test`.
- [ ] Controller run: `ui:snap` light and dark against S3-2; English `textContent` diff on `/realized`, `/rebalance/settings`, the first `/rebalance/proposals/[id]` the sample lists, `/tax-planning`, `/tax-planning/cash-raise`, `/tax-settings`, `/data-ops`, `/net-worth`, `/holdings`, the three reserve calculators and `/tax-planning/annual`. Keyboard check on `/tax-settings` and `/tax-planning/cash-raise`: clicking each label focuses its control. **Visible changes:** the deltas column above; the realized export row (select height, button and links in body ink). Calculators: none (O2). `ui:a11y` both themes: 0 (watch `label` and `aria-describedby` rules).

---

### Task 4: Raw tables and the `/data-connections` CSS module (PR S3-4)

**Hits after Task 1 (G19, 6):** `components/SavedSaleComparisons.tsx` 2 (`:206`, `:349`), `components/AllocationShares.tsx:45`, `components/CrossBorderSaleTax.tsx:28`, `components/InvestmentTaxReserve.tsx:205`, `components/KrOverseasStockTax.tsx:110`. Plus `app/data-connections/coverage.module.css` (already rendered through `Table`, so not a G19 hit).

All six move to `Table`/`Thead`/`Th`/`Tbody`/`Tr hover={false}`/`Td`, not `DataTable` (static 3–9-row result tables need no sort, hover, pinning or column model). `<caption className="sr-only">` stays a raw child. Densities from S2 (`flush` default, `padded`, `spacious`):

| Table | Cells today | Becomes |
|---|---|---|
| CrossBorderSaleTax, InvestmentTaxReserve, KrOverseasStockTax result tables | header `th` unpadded (`text-left|text-right`, browser bold); row `th` `py-2 text-left font-medium`; `td` `whitespace-nowrap px-1 text-right tabular-nums`; rows `border-t border-line-subtle` | `Thead` + `Th scope="col" align=…` (flush); row header `Th scope="row"` (flush → `py-2 pr-3`); `Td align="right" className="whitespace-nowrap tabular-nums"` (flush) |
| AllocationShares | header `py-1 text-left|right font-normal` in `text-label text-ink-3` row; row `th` `py-2 text-left font-medium text-ink`; `td` `py-2 text-right tabular-nums` (+ `font-medium text-ink` on pct) | `Thead`; `Th scope="col"` (flush); `Th scope="row" className="text-ink"`; `Td align="right" className="tabular-nums[ font-medium text-ink]"`. The swatch inside stays for Task 5. |
| SavedSaleComparisons evidence (`:206`) and comparison (`:349`) | `p-2` cells, `th` `p-2 text-left`, row `th` `p-2 text-left` (browser bold), `min-w-28`, `break-all` | `density="padded"` on every cell; `Th scope="row"` (placement `min-w-28 break-all` on `className`); the `overflow-x-auto role="region"` wrappers stay (they name the scroller and are not cards) |

`Th`'s `className` here is placement and the `text-ink`/`font-medium` the source already had on that cell; nothing else.

**`/data-connections` (O7):** delete `coverage.module.css` and its import; port each rule:

| Rule | Tailwind on |
|---|---|
| `.matrix` (border-default, radius-lg, card, overflow hidden) | wrapper `<div className="overflow-hidden rounded-md border border-line bg-card">` (no padding, so not G27) |
| `.coverage` (`table-layout: fixed`; cells `overflow-wrap: anywhere; word-break: keep-all`, both inherited) | `<Table className="table-fixed break-keep [overflow-wrap:anywhere]">` |
| `th, td` padding `--space-2 --space-4`, mobile `--space-2`; `text-align: start; vertical-align: middle` | new density `grid` on `Th`/`Td`: `TH_DENSITY.grid = TD_DENSITY.grid = 'p-2 align-middle sm:px-4'`; header row `<tr className="text-left">` in a raw `<thead className="bg-sunken">` (not `Thead`: this matrix keeps its sentence-case header) |
| `thead th` `--t-ui` (14 px / 1.5), mobile `--t-meta`, `vertical-align: top`; first column 25 % (mobile 26 %) | `Th scope="col" density="grid" className="align-top text-role-meta sm:text-role-ui"` (first: add `w-[26%] sm:w-1/4`); `Th` keeps `font-medium` (`th { font-weight: 500 }`) |
| `tbody tr` top border subtle; inner cell borders `border-inline-start` subtle | `<Tr hover={false} className="border-t border-line-subtle">` (raw `<tbody>`: `Tbody`'s `divide-y` drops the first row's top border); every non-first `Th`/`Td` gets `border-s border-line-subtle` |
| `.cellDetail` | `<span className="block text-role-meta font-normal text-ink-2">` |
| `.status` (inline-flex, baseline, gap 4, ink-2, medium, `--lh-ui`; mobile inline, `--t-meta`) and the per-status colours | `<span className={clsx('inline font-medium text-role-meta sm:inline-flex sm:items-baseline sm:gap-1 sm:text-body sm:leading-normal', STATUS_TEXT[status])}>` with `STATUS_TEXT: Record<ConnectionStatus, string>` (`shadow|pilot|existing` → `text-info-text` (S1: text on an info tint), `required` → `text-warning`, the rest `text-ink-2`). The `original` rule matches no `ConnectionStatus` and is dropped. |
| `td[data-coverage=…]` fills `color-mix(… 7%, var(--bg-card))` | `STATUS_FILL`: `bg-info/[0.07]` and `bg-warning/[0.07]` (same composite over the card); keep `data-coverage` as a hook for tests |
| `.mark` (flex none; mobile hidden) | `<span aria-hidden="true" className="hidden flex-none sm:inline">` |
| `.matrixNote` | `<div className="flex flex-wrap justify-between gap-x-4 gap-y-1 border-t border-line-subtle px-2 py-2 sm:px-4">` |
| `.empty` | `<EmptyState>{copy.empty}</EmptyState>` (O8) |

Use maps, not ternaries between tone literals (G5).

- [ ] Add `grid` to `TH_DENSITY`/`TD_DENSITY` with a test (`p-2 align-middle sm:px-4`, no `py-*`).
- [ ] Port the six tables (sub-commit 4a), then `/data-connections` (sub-commit 4b). Check every result table's header text still reads as before in `en` (`textContent`; `Thead` uppercases by CSS only).
- [ ] Tests: the four calculator tests (render and read cells), `tests/page-blocks.test.ts`, `tests/ui-routes.test.ts`; add `tests/data-connections.test.ts` (render the page body with an invented scope fixture if the page's data read can be injected; otherwise a source test): no `module.css` import; a `shadow` cell carries `bg-info/[0.07]` and `text-info-text`, a `required` cell `bg-warning/[0.07]` and `text-warning`; header row `text-left`.
- [ ] `node scripts/ui-guardrails.mjs --update-baseline`: G19 leaves the baseline.
- [ ] Run touched tests, typecheck, lint, guardrails, build, full `pnpm test`.
- [ ] Controller run: `ui:snap` light and dark against S3-3, `ui:mobile` at 375 px on `/data-connections`; English `textContent` diff on `/net-worth`, `/data-connections` (both country tabs), the reserve calculators. **Visible changes:** the ten result and allocation tables take the `Thead` header (O3); their numeric cells move from 4/4 px to 0/12 px side padding; row headers that relied on the browser's bold become medium; `/net-worth` allocation shares header (label case, rule); `/data-connections`: corner radius 14 → 10 px, header band visible in dark, status text a lighter blue in dark; the 600–640 px band (not captured). Light `/data-connections` otherwise pixel-identical. `ui:a11y` both themes: 0.
- [ ] Commit (4a/4b): `refactor(ui): move raw tables onto Table`, `refactor(ui): replace the data-connections CSS module with tokens`

---

### Task 5: Card margins, links, headings, boxes, swatches, footnotes, empty states (PR S3-5)

Five sub-commits, in this order. Run guardrails with `--update-baseline` after each.

**5a. Card margins (G29, 69 after Task 1), `refactor(ui): space cards with Card spacing`.** Every hit's `className` is exactly `"mb-5"` (61) or `"mt-5"` (8); four tags wrap over lines (`app/data-ops/page.tsx:101`, `app/net-worth/page.tsx:391`, `app/tax-planning/opportunity-analysis.tsx:353`, `components/SnapshotTrendCard.tsx:108`). Replace `className="mb-5"` with `spacing="below"` and `className="mt-5"` with `spacing="above"` on `<Card` only. Files: `app/rebalance/proposals/[id]/page.tsx` 13, `app/page.tsx` 5, `app/tax-planning/page.tsx` 5, `app/daily-briefing/page.tsx` 4, `app/tax-planning/components.tsx` 4, 3 each in `accounts`, `data-ops`, `fx`, `health`, `net-worth`, `pension`, `tax-planning/plans/[id]`, 2 each in `data-map`, `tax-planning/cash-raise`, `tax-planning/opportunity-analysis`, `components/SpendingAccountPanel.tsx`, 1 each in `app/holdings/WeightsView.tsx`, `reconciliation`, `review`, and `components/` `FinanceTaxSummary`, `PeriodChangeCard`, `SnapshotTrendCard`, `SpendingOwnerReview`, `TaxPlanTimeline`, `WrapperReviewCard`. Verify with `command grep -rn '<Card[^>]*className="m[bt]-5"' app components` (empty) and G29 = 0. Visible: none.

**5b. Links (G25, 40 after Task 1), `refactor(ui): route self-styled links through TextLink`.** `Link`/`a` props (`href`, `scroll`, `target`, `rel`, `aria-label`, `aria-current` → `current`, `title`, `key`) move over; external URLs work through `next/link`.

| Look today | Sites | `TextLink` |
|---|---|---|
| `inline-flex min-h-6 items-center text-caption font-medium text-info hover:underline` | `components/charts.tsx:537` | default |
| same family, other size or no min height | `app/cash-inflow/page.tsx:360` (label), `app/rebalance/page.tsx:168` (label; `mt-1` → wrapper div), `app/daily-briefing/page.tsx:267` (caption, `target="_blank" rel="noreferrer"`), `app/tax-planning/components.tsx:239, 356` (body) | `size=…` (cash-inflow 360 gains the 24 px box; daily-briefing 267 gains medium weight) |
| `font-mono[ text-caption] font-medium text-info hover:underline` | `daily-briefing:47`, `reconciliation:137, 187`, `cash-inflow:552`, `rebalance:341` (caption); `rebalance:373`, `TaxPlanTimeline:328` (inherit) | `variant="cell" mono[ size="caption"]` |
| `shrink-0 font-medium text-info hover:underline` | `tax-planning/plans/[id]:162` | `variant="cell" className="shrink-0"` |
| in-text `underline` / `text-info underline hover:no-underline` / S1-3's recipe | `AnnualTaxSummary:52`, `CrossBorderSaleTax:193–195`, `HypotheticalTaxPlanning:63`, `InvestmentTaxReserve:241, 242`, `KrOverseasStockTax:141`, `rebalance/proposals:205`, `daily-briefing:130` | `variant="inline"` (O4) |
| `inline-flex min-h-6 items-center underline[ underline-offset-4]` | `AnnualTaxSummary:45–47`, `AssetCoverageNote:70`, `ValuationBasisStrip:72` (`mt-2` → wrapper), `ReturnReportedAmounts:30, 31` | `variant="underlined"` (ReturnReportedAmounts gains offset 4) |
| ink row links `[block|flex …] hover:underline` | `holdings/page:158`, `lots:69`, `realized:64` (`className="block min-w-[NNrem]"`), `WeightsView:111` (`flex min-w-[10rem] items-center gap-1.5`), `RankedBars:20` (`min-w-0 truncate`, `size="caption"`; its `text-ink` is the inherited ink, check the parent), `RangeBreakdownPanel:201` (`flex min-w-0 items-baseline`), `CoverageLine:33` (`inline-flex min-h-6 items-center gap-1.5`) | `variant="quiet"` |
| matrix cell link with current / muted / plain states | `cash-inflow:260` | `variant="quiet" current={current} tone={muted ? 'muted' : undefined}` (keep `scroll={false}`, `aria-label`; the `focus-visible:underline` cue becomes `hover:underline` plus the kit ring) |
| full-row list link | `SpendingAnalytics:40` | allow (O1 item 9) |
| breadcrumb | `PageHeader:101` | excluded in Task 1 |

**5c. Headings, boxes, swatches, `refactor(ui): move headings, boxes and swatches onto shared primitives`.**

Primitive extensions (tests first, existing output byte-identical):
- `SectionHeading`: `HEADING_SIZE` gains `caption: 'text-caption'`; `tone` gains `'faint'` (`text-ink-3`), `'inherit'` (no colour class) and `'danger'` (`text-danger`).
- `Panel`: `fill?: 'sunken' | 'faint' | 'none'` (default `'sunken'`; `faint` = `bg-sunken/60`); `edge?: 'subtle' | 'default'` (default `'subtle'`; `default` = `border-line`); `PANEL_PAD` gains `lg: 'p-4'`, `row: 'px-3 py-1'`, `responsive: 'p-3 sm:p-4'`; `PANEL_TEXT` gains `label: 'text-label'`; `PANEL_LAYOUT` gains `'stack-3': 'space-y-3'`, `row: 'flex flex-wrap items-center justify-between gap-2'`; `as` gains `'section'`; new `label?: string` (aria-label) and `live?: 'polite'`.

Headings (G26, 14), all `<SectionHeading level={3|2} …>`:

| Site (classes today) | Props |
|---|---|
| `cash-inflow:366` `mb-2 text-label font-medium text-ink-3`; `:379` `mb-1 …` | `size="minor" tone="faint" spacing="mb-2|mb-1"` |
| `PeriodChangeCard:330, 346` `mb-1 text-label font-medium text-ink-2` | `size="minor" tone="muted" spacing="mb-1"` |
| `PeriodChangeCard:207`, `RangeBreakdownPanel:110`, `ShareSummary:17` `text-caption font-medium text-ink-2` | `size="caption" tone="muted"` |
| `AnnualTaxSummary:20` `text-caption font-medium text-ink` | `size="caption"` |
| `AssetCoverageNote:36, 43` `text-caption font-medium` (inherits ink-2) | `size="caption" tone="inherit"` |
| `SnapshotTaxContext:60`, `SnapshotTaxEstimates:79` `text-body font-medium` | `size="sub" tone="inherit"` |
| `AllocationShares:40` `text-label font-semibold text-ink-2` | `size="minor" tone="muted"` (semibold → medium, O6) |
| `WashSaleBanner:31` `h2 … text-body-lg font-semibold tracking-tight text-danger`, `id` | `level={2} size="section" tracking tone="danger" id="wash-sale-title"` (O6) |

Boxes (G27, 6):

| Site | `Panel` |
|---|---|
| `app/rebalance/page.tsx:337` `rounded-md border border-line-subtle px-3 py-3` | `fill="none" pad="tall"` |
| `app/tax-planning/page.tsx:397` `rounded-sm border border-line bg-card px-2.5 py-2 text-label` | `fill="none" edge="default" pad="sm" text="label"` (radius `sm` → `md`, side padding 10 → 12 px) |
| `components/SavedSaleComparisons.tsx:143` `section … space-y-3 rounded-md border border-line-subtle p-4`, `aria-label` | `as="section" label={copy.title} fill="none" pad="lg" layout="stack-3"` |
| `SavedSaleComparisons:174` `flex flex-wrap items-center justify-between gap-2 rounded-md border border-line-subtle px-3 py-1` | `fill="none" pad="row" layout="row"` |
| `components/SnapshotTaxEstimates.tsx:129` `space-y-3 rounded-md border border-line-subtle p-4` | `fill="none" pad="lg" layout="stack-3"` |
| `components/TaxPlanTimeline.tsx:284` `section mt-1 rounded-md border border-line bg-sunken/60 p-3 sm:p-4`, `aria-live="polite"` | `as="section" fill="faint" edge="default" pad="responsive" live="polite"` in a `<div className="mt-1">` |

Swatches (G28, 7): S2's mapping ("holdings legends → `LegendItem as="li"` exact; ShareSummary and cash-inflow keep their `flex min-w-0` span and use `Swatch`; SnapshotTrendCard → `LegendItem as="div" tone="ink-3"` (S2's final-review fix renamed LegendItem tones to `inherit | ink-2 | ink-3`); AllocationShares → `Swatch size="md" placement="text"`"). Sites: `app/cash-inflow/page.tsx:519`, `app/holdings/MarketMixView.tsx:113`, `app/holdings/WeightsView.tsx:201, 212`, `components/AllocationShares.tsx:59`, `components/ShareSummary.tsx:33`, `components/SnapshotTrendCard.tsx:129` (`rounded-full` → `rounded-pill`: same circle).

**5d. Footnotes and empty states, `refactor(ui): write footnotes and empty states with Note and EmptyState`.**

`Note` gains `NOTE_SPACING['below-2'] = 'mb-2'`. Footnotes (G11, 18; `Note` is a `<p>`: its children must be phrasing, which every site below is):

| Site | Becomes |
|---|---|
| `health:118, 127`, `tax-settings:260` (`mt-3 text-label leading-relaxed text-ink-3`) | `<Note spacing="above-3" relaxed>` |
| `health:238`, `income:144`, `tax-planning/page:270` (no margin) | `<Note relaxed>` |
| `data-map:146` (in a DataTable cell, `mt-1`) | `<Note spacing="above-1" relaxed>` |
| `AssetEventList:85` (`mb-2`) | `<Note spacing="below-2" relaxed>` |
| `tax-planning/components:338` (`mt-2 text-micro`) | `<Note size="micro" spacing="above-2" relaxed>` |
| `data-ops:155` (`mt-1 max-w-[15rem]`, `title`), `tax-planning/components:248` (`mt-1 max-w-[34rem]`), `TaxPlanTimeline:333` (`mt-1 max-w-[28rem] text-micro`) | `<div className="max-w-[NNrem]"><Note [size="micro"] spacing="above-1" relaxed title=…>` |
| `opportunity-analysis:444` (`mt-auto pt-3 text-micro`) | `<div className="mt-auto pt-3"><Note size="micro" relaxed>` |
| `tax-planning/plans/[id]:129` (`mt-3 border-t border-line-subtle pt-2 text-micro`, holds `<br />`) | `<div className="mt-3 border-t border-line-subtle pt-2"><Note size="micro" relaxed>` |
| `data-map:99`, `net-worth:612` (bottom bands, `border-b border-line-subtle bg-sunken px-4 py-3 text-label leading-relaxed text-ink-3`) | `<Note band="bottom" relaxed>`; net-worth's inner `<p>` is unwrapped (a `<p>` cannot hold a `<p>`) |
| `daily-briefing:390` (`<p className={\`text-label text-ink-3 ${… ? 'mt-3' : ''}\`}>`) | `<Note spacing={review.activity.length > 0 ? 'above-3' : 'none'}>` |
| `components/Sidebar.tsx:106` | allow (O1 item 1) |

Empty states (O8; no check counts them, found with `command grep -rnE '<(p|div)[^>]*>\{[a-zA-Z.]+\.(empty|none|emptyCash)\}' app components`): `components/AnnualTaxSummary.tsx:16`, `components/PeriodChangeCard.tsx:230`, `components/SpendingOwnerReview.tsx:17`, `components/TaxHistoryDisplay.tsx:31` → `<EmptyState>{…}</EmptyState>` (Task 1 and Task 4 did the taxes view and `/data-connections`). Empty cells: the nine `<span className="text-ink-3">` holding `EMPTY_VALUE` or `copy.none` (S2: `app/rebalance/proposals/[id]/page.tsx:481, 625, 629, 694, 717, 729`, `app/net-worth/page.tsx:575`, `app/accounts/page.tsx:60, 161`) → `<EmptyCell />` or `<EmptyCell>{copy.none}</EmptyCell>` (identical markup). Report any further hand-built empty block or cell the grep finds instead of porting it silently.

**5e. Lock, `test(ui): pin the S0 bypass checks at zero`.**
- [ ] `tests/ui-guardrails.test.ts`: `the S0 bypass checks carry no baseline`: `scripts/ui-guardrails.baseline.json` has no key among `bare-footnote`, `raw-button`, `raw-form-control`, `raw-table`, `raw-details`, `raw-label`, `surface-fill`, `faded-state`, `faint-focus-ring`, `self-styled-link`, `self-sized-heading`, `hand-built-box`, `inline-swatch`, `card-margin` (comment: a new hit is fixed or allowed on its line with a reason, never re-baselined).
- [ ] `docs/ui-guide.md`: the `TextLink` row lists its five variants and when each applies; the `Panel`, `SectionHeading`, `Note` rows gain the new keys; the guardrail table's G11 and G17–G29 rows say "0, pinned; allow on the line with a reason"; "The guardrail baseline" says the baseline file is empty after S3 and names the nine allowed sites' reasons by check.

- [ ] Tests for 5a–5d: `tests/ui-primitives.test.ts` (new keys), `tests/annual-tax-summary.test.ts`, `tests/tax-history-display.test.ts`, `tests/page-blocks.test.ts`, `tests/spending-links.test.ts`, `tests/enum-code-labels.test.ts`; fix only assertions on removed markup.
- [ ] After each sub-commit `node scripts/ui-guardrails.mjs --update-baseline`; after 5d the baseline file is `{}` and the run prints `1 allowed` for G11, `4` for G17, `3` for G20, `1` for G25.
- [ ] Run touched tests, typecheck, lint, guardrails, build, full `pnpm test`.
- [ ] Controller run: `ui:snap` light and dark against S3-4; English `textContent` diff on every `UI_ROUTES` route. **Visible changes:** 5a none; 5b the tax source and record links turn info blue (O4), `/cash-inflow` "show all" link gains a 24 px box, daily briefing archive link gains medium weight, ReturnReportedAmounts underline offset; 5c AllocationShares and WashSaleBanner heading weight (O6), the tax-planning market tiles (radius, padding); 5d `EmptyState` on `/holdings` (period change with no markets), the annual tax summary with no years, the spending owner review with no holds, the empty cash history (O8). Footnotes, swatches, boxes other than the tiles, headings other than the two, margins: none. `ui:a11y` both themes: 0; `ui:shape` no new findings.

## Phase acceptance (controller)

After S3-5, on the top of the stack:

- [ ] `node scripts/ui-guardrails.mjs`: exit 0; G11 and G17–G29 each `0 hit(s)`; allowed: G11 1, G17 4, G20 3, G25 1; `scripts/ui-guardrails.baseline.json` is `{}`.
- [ ] `ui:snap` light and dark against S2-4: differences only on the screens Tasks 1–5 list.
- [ ] English `textContent` of every `UI_ROUTES` route identical to S2-4 (no copy change).
- [ ] `ui:a11y` 0 violations on every `UI_ROUTES` entry, `ko` and `en`, light and dark; `ui:mobile` and `ui:shape` in both themes: no new findings.
- [ ] Hand S4 the allow-list items it owns (O1 items 1, 6 and the PageHeader exclusion) and S5 items 2–4.
