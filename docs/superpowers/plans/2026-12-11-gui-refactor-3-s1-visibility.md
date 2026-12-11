# GUI Refactor 3, S1: Light and Dark Visibility Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. Each task below is handed to a separate implementer and is self-contained.

**Goal:** Fix the 26 visibility defects the third refactor found (V1–V11 in both themes, D1–D10 in dark, L1–L5 in light) by changing which tokens the app combines, never the kit, so that axe reports zero violations on every route in both languages and both themes and `tests/token-contrast.test.ts` has an empty `KNOWN_FAILURES`.

**Architecture:** The defects come from how the app combines kit tokens, not from the kit's values (the kit's own 156 pairs all pass). Five PRs, one concern each: (1) surface roles: a small set of app tokens that alias kit values per theme (`--bg-sunken`, `--bg-row-hover`) replaces every `bg-surface` fill on a card; (2) focus and disabled: delete every Tailwind focus ring so the kit's `:focus-visible` ring applies, and replace every opacity fade with the kit's disabled recipe; (3) info text and selection: an `--accent-info-text` token (the info analogue of the kit's `--accent-warning-text`), selected marks that reach 3:1, and the HelpPopover ARIA pattern; (4) charts: series colours only as marks, body-colour tooltip and legend text with an SVG dot, chart-shade tokens that clear 3:1 on the card, and the 24 series hex literals moved into the app's token file; (5) the error page and the manifest/theme-color follow the theme. Every task updates the S0 contrast pairs it touches to model the new code, removes the `KNOWN_FAILURES` entries it fixes, and lowers the guardrail baselines it reduces.

**Tech Stack:** Next.js app router, Tailwind 3.4 (`themeColor()` = `color-mix`), Recharts 2.15, `node:test` through `tsx --test`, `lib/contrast.ts` from S0-2, `scripts/ui-guardrails.mjs` from S0-3.

**Spec:** The third GUI refactoring plan (2026-12-10, base `0fd07b1`): "light and dark visibility" tables V1–V11, D1–D10, L1–L5, "how to fix", the S1 row, and the note that S1-4 moves the 24 series hex literals in `styles/globals.css` into a token file the conformance check accepts. Shared guidelines §8, §10, §11, D2, D7, D25. This file is the authority for the implementer; every file:line below was re-verified on the S0 branch (same tree as `0fd07b1` plus S0 work). Line numbers drift; match on the quoted class string, not the number.

## Global Constraints

Binding for every task (copied from the controller's constraints file):

- Worktree: the per-PR worktree the controller gives you.
- Never use the Fable model. Do not dispatch subagents at all.
- Never edit kit copies: `styles/jhp-app-theme.css`, `styles/jhp-nav.css`, `styles/jhp-ui.css`, `components/studio-ui/*`, `lib/studio-ui/*`. Never redeclare a kit token in an app file (`tests/chip-group.test.ts` "the app does not redefine a D25 boundary or surface token" enforces it for the D25 names). App tokens are new names only.
- **App colour tokens live in `styles/jp-theme.css`** (see "Token file" below). Every app token is declared in the kit's three-block shape: light in `:root { … }`, dark in `@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) { … } }` and again, identical, in `:root[data-theme="dark"], :root.dark { … }`. Tailwind names go in `tailwind.config.ts` through `themeColor()`.
- Everything committed is English. No Hangul in code comments, docs, commit messages. Korean UI copy in `lib/ui-copy` and Korean test fixtures are data and stay Korean. Do not change any copy.
- No real account names, numbers, amounts or dates. Fixtures use invented values.
- Never point a check at real data. Sample mode only. Never touch `.env.local`. Never run anything on the ops host; never deploy.
- No new npm dependencies.
- Commit trailer: `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Conventional subjects.
- Do not push, do not open PRs (the controller does that).
- Prefix shell commands with `export PATH=$HOME/.nvm/versions/node/v22.22.3/bin:$PATH`.
- Tests: `STOCK_ALLOW_NO_ACCOUNT_MAP=1 STOCK_PYTHON_BIN=$PWD/.venv/bin/python pnpm test` (several minutes; iterate with `pnpm exec tsx --test tests/<file>.test.ts`). Known local-only flakes: the Toss Bank balance test and the `parseLlmJson` 200 ms timing test.
- `pnpm typecheck`; `pnpm lint` (fallback `pnpm exec eslint --no-eslintrc -c .eslintrc.json --ext .ts,.tsx app lib components` on `Plugin "@next/next" was conflicted`); `node scripts/ui-guardrails.mjs` exit 0; `pnpm build`.
- Browser checks (`ui:a11y`, `ui:snap`, `ui:mobile`, `ui:shape`) need the sample server the controller runs at `http://127.0.0.1:3143`; implementers do NOT start servers. Each task ends with a "controller run" list.
- Recurring traps (each passes tsc and lint): two Tailwind utilities setting one property on one element (later-emitted wins silently); a default prop that silently picks a language; a refactor that quietly changes English copy; ugrep `grep` silently skipping files with NUL bytes or gitignored files (retry with `command grep -a`). S1-specific: **any Tailwind `ring-*` or `shadow-*` utility on a focusable element overrides the kit focus ring** (both set `box-shadow`; utilities load after the kit and the kit selector is `:where(…):focus-visible`, specificity 0,1,0). Never add one to a link, button, input, summary or `[tabindex]`.
- Contrast numbers in this plan were computed with WCAG 2.x relative luminance (sRGB threshold 0.03928) and source-over compositing, the same rules as `lib/contrast.ts`. If the test's number differs by more than 0.02, trust the test and report the difference.

### Token file

`check_conformance.py` (workspace-governance `scripts/ux/check_conformance.py`, origin/main) runs a `hex` usage check over every tracked `*.css` except `jhp-*.css`; a hex value inside a custom-property declaration is allowed only in files listed in the app's `css_tokens` (`config/ux-apps.json`). For this app `css_tokens` is `["styles/jp-theme.css"]`. Run against `0fd07b1` it reports exactly one finding: `[hex] 24 hex literals: styles/globals.css:21…` (the series blocks). So the app's token file is `styles/jp-theme.css`: it already loads after the kit (`app/layout.tsx` order: `jhp-app-theme.css`, `jhp-ui.css`, `jp-theme.css`, `globals.css`, `jhp-nav.css`), it is already accepted, and no cross-repo change is needed. Task 1 adds an "App colour tokens" section at the end of `jp-theme.css`; later tasks append to it. Hex values in `styles/globals.css` declarations are forbidden from Task 4 on (Task 4 adds a unit test mirroring the check, because the checker itself only reads `origin/HEAD`). A dedicated file is an open decision (O1).

### Kit values used below (from `styles/jhp-app-theme.css`, kit v3)

| token | light | dark |
|---|---|---|
| `--bg-page` / `--bg-surface` / `--bg-card` | `#FFFFFF` / `#F7F6F3` / `#FFFFFF` | `#191919` / `#252525` / `#252525` |
| `--bg-raised` / `--bg-control` / `--bg-hover` / `--bg-selected` | `#FFFFFF` / `#FFFFFF` / `#F1F0EC` / `#E8EFFD` | `#2C2C2C` / `#1E1E1E` / `#2E2E2E` / `#313C51` |
| `--text-primary` / `-secondary` / `-tertiary` | `#37352F` / `#6B6A65` / `#72716B` | `#F2F0EA` / `#B4B2A9` / `#9B9A97` |
| `--border-default` / `-control` / `-selected` | `#D9D8D3` / `#8A8984` / `#3B6FD8` | `#454545` / `#807F79` / `#5B8DEF` |
| `--accent-info` | `#0B6E99` | `#529CCA` |
| `--brand-blue` / `-cyan` / `-purple` / `-pink` | `#5b8def` / `#4dd0e1` / `#b439df` / `#f06292` (both themes) | |
| `--dialog-scrim` | `rgba(25,25,25,0.55)` (both themes) | |

The body paints `--bg-surface`; cards `--bg-card`. Floors from S0: `TEXT` 4.5, `NON_TEXT` 3.0, `STEP` 1.04.

## Review Focus

- Every task: the contrast pairs it touches now model the code after the change (fg/layers/backdrop match the new classes, with the source comment updated), the `KNOWN_FAILURES` entries it names are gone, and no pair fails outside the list. The guardrail baseline was regenerated with `--update-baseline`, only went down, and the PR body lists each lowered `Gnn id: before → after`.
- Task 1: no `bg-surface` fill remains on a card except the four raw submit buttons S2 converts; every new token is a `var()` alias of a kit value (no new hex); light screenshots are unchanged except the selected tax scenario row; dark insets, tracks, open rows and skeletons are visible.
- Task 2: no Tailwind focus ring or `outline-none` remains in `app/` or `components/` (the widened G24 is 0); the composite field in `form.tsx` shows the kit ring on its wrapper; nothing focusable carries a `ring-*`/`shadow-*` utility; disabled and loading states use the kit's disabled recipe and no opacity.
- Task 3: `--accent-info-text` is light `var(--accent-info)` (unchanged) and dark `#74B6DE`; the sidebar current item's mark does not shift layout; HelpPopover has no `aria-hidden` subtree containing focusable content, and the overview at 1440 px no longer scrolls sideways.
- Task 4: no series or brand colour is ever text (static test), the chart shades clear 3:1 on the card in both themes, light series 3–5 are the new values and still separate under colour-vision deficiency, and `styles/globals.css` holds no hex.
- Task 5: the error page carries no hex and follows `prefers-color-scheme`; theme-color matches the Studio app bar (`--bg-page`) in both themes.

## Delivery

Five stacked PRs, one task each, on top of S0-4, opened by the controller:

| PR | Task | Base | Suggested branch |
|---|---|---|---|
| S1-1 | Task 1, surface role tokens | S0-4 | `claude/gui-refactor-3-s1-1-surface-roles` |
| S1-2 | Task 2, focus ring and disabled states | S1-1 | `claude/gui-refactor-3-s1-2-focus-disabled` |
| S1-3 | Task 3, info text and selected states | S1-2 | `claude/gui-refactor-3-s1-3-info-selected` |
| S1-4 | Task 4, chart palette and tooltips | S1-3 | `claude/gui-refactor-3-s1-4-charts` |
| S1-5 | Task 5, error page and manifest | S1-4 | `claude/gui-refactor-3-s1-5-error-manifest` |

Shared files: `styles/jp-theme.css` (Tasks 1, 3, 4 append to one section), `tailwind.config.ts` (Tasks 1, 2, 3), `tests/token-contrast.test.ts`, `scripts/ui-guardrails.baseline.json`, `tests/ui-primitives.test.ts`, and a few component lines (`controls.tsx`, `HelpPopover.tsx`, `DataTable.tsx`) that two tasks edit for different reasons; rebases are mechanical. PR bodies describe roles, tokens and counts; they never quote real figures, Korean text or data. Each PR body lists the screens expected to change in light and in dark (from the task's controller-run step) so the reviewer can match the screenshot diff.

**Phase acceptance (checked by the controller after S1-5):** `pnpm ui:a11y` reports 0 violations on every route in `UI_ROUTES`, both languages, both themes; `KNOWN_FAILURES` in `tests/token-contrast.test.ts` is `{}`; `node scripts/ui-guardrails.mjs` exits 0 with G23 and G24 at 0; the conformance check run on `main` after merge reports no `hex` finding.

## Open decisions

None blocks starting; each has a recommended default that the plan follows. The controller confirms with the owner before the PR that applies it merges.

- **O1. Token file.** Default: `styles/jp-theme.css` (already in `css_tokens`). Alternative: a new `styles/app-tokens.css` imported in `app/layout.tsx` right after `jp-theme.css`, which needs a one-line governance PR adding it to `css_tokens` in `config/ux-apps.json` (and the note in `docs/ux/conformance.md`). Recommend the default.
- **O2. Open table rows.** The source plan maps open/expanded rows to `bg-selected`. Rows render `text-ink-3` sub-lines, which fail on `bg-selected` (4.24 light, 3.94 dark; the same as V2). Default: the open row and its panel take `bg-sunken/60` (light pixel-identical to today's `bg-surface/60`; dark 1.09 against the card) and the open row is still told apart by the panel under it. Alternative: `bg-selected` plus every cell's tertiary text raised to `text-ink-2` when open.
- **O3. Chart tooltip edge (D6).** S0 models the tooltip edge at `NON_TEXT` (3:1). D25 assigns a panel edge `--border-default` with a 1.3:1 floor, and the kit's dialog and the app's HelpPopover use exactly that. Default: tooltips take `--bg-raised`, `--border-default` and `--shadow-popover`, and the `D6-tooltip-edge` pair's floor changes to a new `PANEL_EDGE = 1.3` with a comment citing D25 (light 1.43, dark 1.60). Alternative: `--border-control` (3.50 / 3.82) and keep `NON_TEXT`. This relaxes a ratchet floor, hence an owner call.
- **O4. Chart shade direction.** Lighter mixes of a hue cannot reach 3:1 on a white card when the hue itself is near 3:1 (brand blue 3.23). Default: the second and third shades of a family step away from the card's lightness (darker in light, lighter in dark; cyan in dark steps toward the card because it has room), so "salary / bonus / expense" stays one hue family but the lesser parts are no longer the fainter ones in light. Alternative: give bonus/expense and the country splits distinct hues.
- **O5. Light series 3–5.** The series set was validated externally (CVD separation and floor). The new light values (`#189D6E`, `#C48500`, `#E36192`) clear 3:1 and, on a Viénot simulation with CIE76 ΔE, keep the minimum pairwise distance at 9.1 (deuteranopia) and 9.9 (protanopia) against 12.1 / 11.2 before. Default: adopt them and re-run the owner's validator if one exists. Dark values do not change.
- **O6. Kit focus ring on the body.** The kit ring's outer `--brand-blue` measures 2.99 against light `--bg-surface` (it is 3.23 against the white band it draws inside itself and against cards). S1 cannot change kit values; default: record it as a kit follow-up in the S1-2 PR body, no app change.

---

### Task 1: Surface role tokens (PR S1-1)

Fixes D3, D4, D5, V8, L3.

**Files:**
- Modify: `styles/jp-theme.css` (new "App colour tokens" section), `tailwind.config.ts`
- Modify: `components/card.tsx`, `components/DataTable.tsx`, `components/table.tsx`, `components/bars.tsx`, `components/RangeBreakdownPanel.tsx`, `components/charts.tsx` (cursor lines only), `components/Sidebar.tsx` (hover only), `components/SidebarNav.tsx` (hover only), `components/PageSkeleton.tsx`, `components/TaxPlanTimeline.tsx` (line 284 only), `components/metric.tsx`, `components/controls.tsx` (lines 31, 119), `components/LinkChips.tsx` (line 174), `components/form.tsx` (line 142), `components/layout.tsx` (line 218), `components/HelpPopover.tsx` (line 15 fill only)
- Modify: `app/daily-briefing/page.tsx` (147, 287), `app/net-worth/page.tsx` (445, 612), `app/accounts/page.tsx` (99), `app/data-map/page.tsx` (99), `app/data-ops/page.tsx` (270), `app/cash-inflow/page.tsx` (615), `app/spending/loading.tsx` (12), `app/tax-planning/components.tsx` (234), `app/review/page.tsx` (120, prop rename)
- Modify: `tests/token-contrast.test.ts`, `tests/ui-primitives.test.ts`, `tests/data-table-expanded.test.ts`, `scripts/ui-guardrails.baseline.json`, `docs/ui-guide.md` ("Light and dark" paragraph)

**Tokens (all `var()` aliases; no hex, so no conformance impact):**

| token | Tailwind | light | dark | role |
|---|---|---|---|---|
| `--bg-sunken` | `sunken` | `var(--bg-surface)` | `var(--bg-page)` | inset panels, bands, code blocks, segmented wells, neutral badge, bar tracks |
| `--bg-row-hover` | `row-hover` | `var(--bg-surface)` | `var(--bg-hover)` | table row hover (and the pinned cell's hover tint) |

Kit names already mapped in `tailwind.config.ts` and used as-is: `hover` (`--bg-hover`), `selected`, `raised`, `control`, `line-selected`. Do not name a colour `inset`: Tailwind derives `ring-<colour>` from colours, and `ring-inset` is an existing utility, so a colour named `inset` would silently add a ring colour wherever `ring-inset` is written (trap 1).

Why these values: `--bg-sunken` light equals today's `bg-surface`, so every light inset is pixel-identical; dark `#191919` on `#252525` is 1.15 (STEP passes) and every text token passes on it (ink-3 6.25, info 5.83). `--bg-row-hover` exists because the kit's `--bg-hover` puts tertiary text at 4.29 in light (L3); light `#F7F6F3` keeps ink-3 at 4.53, dark `#2E2E2E` keeps it at 4.83 and info at 4.51. Controls (sidebar items, chips, buttons) keep the kit `--bg-hover`: their text turns ink on hover.

**Role table (every G22 hit today; verified lines):**

| where | today | becomes |
|---|---|---|
| `components/card.tsx:153` `Panel` | `bg-surface` | `bg-sunken` |
| `components/TaxPlanTimeline.tsx:284` detail section | `bg-surface/60` | `bg-sunken/60` |
| `components/metric.tsx:54` `band === 'bottom'` | `bg-surface` | `bg-sunken` |
| `app/daily-briefing/page.tsx:147` quiet movers band, `:287` list item | `bg-surface` | `bg-sunken` |
| `app/net-worth/page.tsx:445, 612`, `app/accounts/page.tsx:99`, `app/data-map/page.tsx:99` bands | `bg-surface` | `bg-sunken` |
| `app/data-ops/page.tsx:270` code, `app/cash-inflow/page.tsx:615` pre | `bg-surface` | `bg-sunken` |
| `components/layout.tsx:218` totals strip, `components/form.tsx:142` label box | `bg-surface` | `bg-sunken` |
| `components/controls.tsx:119` SegmentedControl well, `components/LinkChips.tsx:174` LinkChips well | `bg-surface` | `bg-sunken` |
| `components/controls.tsx:31` `TONE_STYLES.neutral` | `bg-surface` | `bg-sunken` |
| `components/HelpPopover.tsx:15` trigger chip | `bg-surface` | `bg-sunken` (Task 2 removes its ring on the same line) |
| `components/bars.tsx:11` `TRACK.surface` | `bg-surface` | rename key to `sunken` → `bg-sunken`; default `track` prop `'sunken'` in `ShareBar` and `ProgressBar`; `app/review/page.tsx:120` `track="sunken"` |
| `components/RangeBreakdownPanel.tsx:231` diverging track | `bg-surface` | `bg-sunken` |
| `components/charts.tsx:167, 612, 696` bar cursor | `fill: 'var(--bg-surface)'` | `fill: 'var(--bg-hover)'` (a hover band: light 1.14, dark 1.13) |
| `components/DataTable.tsx:164` row | `expanded ? 'bg-surface/60' : 'hover:bg-surface/70'` | `expanded ? 'bg-sunken/60' : 'hover:bg-row-hover'` (O2) |
| `components/DataTable.tsx:186` expanded panel cell | `bg-surface/60` | `bg-sunken/60` |
| `components/DataTable.tsx:35` pinned tints | `color-mix(var(--bg-surface) N%)` | open: `inset 0 0 0 100vmax color-mix(in srgb, var(--bg-sunken) 60%, transparent)`; hover: `inset 0 0 0 100vmax var(--bg-row-hover)` (opaque, matches the row). Replace the `tint(pct)` helper with two constants; update its comment. |
| `components/table.tsx:76` `Tr` | `hover:bg-surface` | `hover:bg-row-hover` |
| `components/Sidebar.tsx:62, 86`, `components/SidebarNav.tsx:77` | `hover:bg-surface` | `hover:bg-hover` (matches the nav links, which already use it) |
| `components/PageSkeleton.tsx:10, 16` (on the body) | `bg-surface` | `bg-hover` (light 1.055 on `--bg-surface`, dark 1.13) |
| `app/spending/loading.tsx:12` (in a card) | `bg-surface` | `bg-hover` (light 1.14, dark 1.13) |
| `app/tax-planning/components.tsx:234` selected scenario row | `bg-surface` | `bg-sunken ring-1 ring-inset ring-line-selected` (a fill alone does not mark a selection, §8; `--border-selected` on sunken is 4.37 light, 5.44 dark; the div is not focusable, so the ring utility cannot mask a focus ring) |
| `app/taxes/records/[id]/page.tsx:128, 236, 300`, `app/taxes/view.tsx:129` raw submit buttons | `bg-surface` | **unchanged**: S2 replaces them with `Button` (G17). Their edge is `border-line-control`, visible in dark. |

**Steps:**

- [ ] Read `styles/jp-theme.css`, `tailwind.config.ts`, `tests/token-contrast.test.ts` (pair list and `KNOWN_FAILURES`), `scripts/ui-guardrails.mjs` G22, and every file in the role table. Re-run `command grep -rn "bg-surface\|var(--bg-surface)" app components lib --include='*.ts' --include='*.tsx' | grep -v studio-ui` and confirm the list matches the table (38 hits incl. the `card.tsx:114` comment, which stays). A new hit gets a role by the same rules; report it.
- [ ] Append to `styles/jp-theme.css` a section headed `/* App colour tokens. … */` explaining: app-only tokens, new names only, never a kit name; three blocks in the kit's shape; values alias kit tokens unless a kit value cannot serve (later tasks add the exceptions with a reason). Add the two tokens in all three blocks.
- [ ] `tailwind.config.ts`: add `sunken: themeColor('--bg-sunken')`, `'row-hover': themeColor('--bg-row-hover')` next to `hover`/`selected`.
- [ ] Apply the role table. Keep every other class on each line as it is.
- [ ] `tests/token-contrast.test.ts`:
  - Extend `the kit's two dark blocks agree` to also read `styles/jp-theme.css`.
  - Re-model these pairs (keep ids; update the source comment): `V8-skeleton` fg `bg-hover` on `--bg-surface` (STEP; light 1.055, dark 1.13); `D3-row-hover` fg `bg-row-hover` on `--bg-card` (1.08 / 1.13); `D3-row-open` fg `bg-sunken/60` on `--bg-card` (1.045 / 1.09); `D3-sidebar-hover` fg `bg-hover` on `--bg-card` (1.14 / 1.13); `D4-inset-panel` and `D5-bar-track` fg `bg-sunken` on `--bg-card` (1.08 / 1.15); `D5-chart-cursor` fg `var(--bg-hover)` on `--bg-card` (1.14 / 1.13); `L3-ink3-hover` fg `text-ink-3`, layers `bg-row-hover` on `--bg-card` (4.53 / 4.83).
  - Add pairs: `S1-sunken-ink3` (`text-ink-3` on `bg-sunken` over card, TEXT: 4.53 / 6.25), `S1-sunken-info` (`text-info` on `bg-sunken`, TEXT: 5.25 / 5.83), `S1-row-hover-info` (`text-info` on `bg-row-hover`, TEXT: 5.25 / 4.51), `S1-skeleton-card` (`bg-hover` on `--bg-card`, STEP: 1.14 / 1.13), `S1-scenario-selected` (`ring-line-selected` on `bg-sunken` over card, NON_TEXT: 4.37 / 5.44).
  - Remove from `KNOWN_FAILURES`: `V8-skeleton` (light, dark), `D3-row-hover`, `D3-row-open`, `D3-sidebar-hover`, `D4-inset-panel`, `D5-bar-track`, `D5-chart-cursor` (dark), `L3-ink3-hover` (light). Any of these the S0 run did not list: nothing to remove; say so in the report.
- [ ] Update the existing assertions that pin the old class strings to the new ones: `tests/ui-primitives.test.ts` lines ~89, 171, 376, 446, 538, 619, 625, 650 (`bg-surface` → `bg-sunken`), `tests/data-table-expanded.test.ts:59` (`bg-surface\/60` → `bg-sunken\/60`). Leave `tests/tailwind-theme-opacity.test.ts` (it tests the compile mechanism on arbitrary classes, not usage); add `bg-sunken/60` → `--bg-sunken`, `0.6` to its table.
- [ ] Add to `tests/ui-primitives.test.ts`: `PageSkeleton blocks use bg-hover, never bg-surface`; `Tr hovers with the row-hover token`; `ProgressBar and ShareBar default to the sunken track`; `the app colour tokens alias kit values in all three blocks` (read `jp-theme.css`; `--bg-sunken` and `--bg-row-hover` each declared three times, every value `var(--…)`, both dark blocks equal).
- [ ] `docs/ui-guide.md`, "Light and dark" paragraph (added in S0-4): replace "S1 assigns roles" with the role list: `bg-sunken` for an inset, band, well, neutral badge or bar track; `bg-row-hover` for a table row's hover; `bg-hover` for a control's hover and a skeleton; `bg-selected` with `line-selected` for a chosen option; app tokens live in `styles/jp-theme.css`, as new names that alias kit values.
- [ ] `node scripts/ui-guardrails.mjs --update-baseline`; confirm only G22 changed and only downward (expected after this task: G22 = 5, in `app/taxes/records/[id]/page.tsx` 3, `app/taxes/view.tsx` 1, `app/daily-briefing/page.tsx` 1 (line 167, Task 2)).
- [ ] Run `pnpm exec tsx --test tests/token-contrast.test.ts tests/ui-primitives.test.ts tests/data-table-expanded.test.ts tests/chip-group.test.ts tests/tailwind-theme-opacity.test.ts`, `pnpm typecheck`, lint, guardrails, `pnpm build`, full `pnpm test`.
- [ ] Controller run: `pnpm ui:a11y` (both themes), `pnpm ui:snap --out <dir>` and compare with the S0-4 capture. Expected changes, **dark**: every card with a `Panel` or bottom band (overview valuation-basis box, net worth, accounts, data map, daily briefing, tax planning timeline detail), segmented and chip wells, neutral badges, bar tracks (`/review`, share bars on overview and holdings), range breakdown tracks. **Light**: only `/tax-planning` (the selected scenario row gains its selected edge). Any other light diff is a bug. Hover states and loading skeletons are not captured.
- [ ] Commit: `fix(ui): give surfaces on cards a role token that shows in dark`

---

### Task 2: Focus ring and disabled states (PR S1-2)

Fixes V1, V3, V4, V7, V11, D8.

**Background (verified):**
- The kit draws focus as `:where(a, button, input, select, textarea, summary, [tabindex]):focus-visible { outline: none; box-shadow: var(--focus-ring); border-radius: var(--radius-sm) }` with `--focus-ring: 0 0 0 2px var(--bg-page), 0 0 0 4px var(--brand-blue)` and a forced-colors outline fallback. Tailwind `ring-*` sets `box-shadow` and wins (later, same specificity), so today 16 `focus-visible:ring-info/40` and 4 `ring-info/30` replace the kit ring with a 1.84 / 1.93 one, and `ring-offset-*` paints a white band (`--tw-ring-offset-color` defaults to `#fff`) in dark (D8). `focus:outline-none` / `focus-visible:outline-none` are redundant with the kit (which sets `outline: none` itself) and would override its forced-colors outline.
- Kit ring contrast: blue against the inner `--bg-page` band 3.23 light / 5.44 dark; against the card 3.23 / 4.75 (O6 for the body).
- Sites with a ring utility: `components/controls.tsx:21` (TextLink), `:134` (SegmentedControl), `:171` (Button); `components/LinkChips.tsx:24` and the LinkChips link; `components/table.tsx`; `components/DataTable.tsx:133`; `components/PageHeader.tsx` (two, incl. `:118`); `components/CoverageCalendar.tsx:53, 56`; `components/RangeBreakdownPanel.tsx`; `components/charts.tsx:539`; `components/LanguageSwitcher.tsx:67`; `components/form.tsx:21, 76, 112`; `app/cash-inflow/page.tsx:265`; `app/rebalance/settings/page.tsx:186`; `app/rebalance/proposals/[id]/page.tsx:253`; and solid `ring-info` at `app/layout.tsx:71` (skip link, `focus:`), `app/spending/page.tsx:218`, `components/AutoRefresh.tsx:152, 173`, `components/HelpPopover.tsx:11, 15`, `components/Sidebar.tsx:62, 86`, `components/SidebarNav.tsx:77`, `components/SpendingAnalytics.tsx:41, 51`, `components/TaxPlanTimeline.tsx:246`. The solid ones pass contrast today; they are removed too so that one indicator, the kit's, applies everywhere (guidelines §8).
- The kit's disabled button (`styles/jhp-ui.css` `.jhp-btn:disabled`): `--text-tertiary` text, `--bg-card` fill, `--border-default` edge, `cursor: not-allowed`, no opacity. S1 reuses that recipe through Tailwind; no new token.
- `--dialog-scrim` exists in the kit (`rgba(25,25,25,0.55)`, "dark in both themes, so it always dims").

**Files:**
- Modify: every file in the ring list above; `components/DataTable.tsx:135` (arrow), `app/daily-briefing/page.tsx:167` (pager), `components/CoverageCalendar.tsx:25-31`, `components/TaxPlanTimeline.tsx:262`, `components/Sidebar.tsx:72` and the `aside` at ~74
- Modify: `tailwind.config.ts` (`scrim`), `scripts/ui-guardrails.mjs` (G24 widened), `scripts/ui-guardrails.baseline.json`, `tests/ui-guardrails.test.ts`, `tests/token-contrast.test.ts`, `tests/ui-primitives.test.ts`, `docs/ui-guide.md`

**Steps:**

- [ ] Read the kit focus block (`styles/jhp-app-theme.css` "Focus"), `styles/jhp-ui.css` lines 105–125 and 200–206, and each site. Confirm with `command grep -rnE "(focus|focus-visible|focus-within):(ring|outline-none)|ring-offset" app components --include='*.tsx' | grep -v studio-ui` that the list is complete.
- [ ] V1/D8, rings: delete from each site every `focus:outline-none`, `focus-visible:outline-none`, `focus:ring-*`, `focus-visible:ring-*`, `ring-offset-*`. Keep non-ring focus cues that are not box-shadow (`focus-visible:border-info` on inputs, `focus-visible:underline` at `cash-inflow:265`). Update the `form.tsx` header comment (lines 13–18): the ring is the kit's `:focus-visible` ring; no control may set a ring or remove an outline.
- [ ] `components/form.tsx:112` (the field with a suffix): the input sits inside `overflow-hidden`, so its own kit ring is clipped. Put the ring on the wrapper for keyboard focus only: replace `focus-within:ring-2 focus-within:ring-info/30` with `has-[:focus-visible]:[box-shadow:var(--focus-ring)]` (keep `focus-within:border-info`). Leave the input's `outline-none` (line 122) with a one-line comment that the wrapper draws the ring.
- [ ] Widen G24 `faint-focus-ring` (keep id and code; update the doc comment and title to "self-styled focus"): a hit is any class token, with any variant prefix, matching `ring-info/NN`, or a `focus:`, `focus-visible:` or `focus-within:` variant on `ring`, `ring-N`, `ring-<colour>`, `ring-offset-*` or `outline-none`. Not a hit: `has-[:focus-visible]:[box-shadow:var(--focus-ring)]`, a bare `outline-none` without a focus variant, `ring-1 ring-inset ring-line-selected` without a focus variant. Tests in `tests/ui-guardrails.test.ts`: planted `focus:outline-none focus-visible:ring-2 focus-visible:ring-info`, `focus-visible:ring-offset-2`, `focus:ring-info`; negatives as listed; existing G24 tests unchanged.
- [ ] V3, `components/controls.tsx` Button: replace `disabled:opacity-50` with `disabled:cursor-not-allowed disabled:border-line disabled:bg-card disabled:text-ink-3 disabled:no-underline` (for `variant === 'ghost'` add `disabled:border-transparent disabled:bg-transparent`, as the kit does); delete `loading && 'opacity-60'` and pass `aria-busy={loading || undefined}` to the `<button>` (loading is already `disabled`). Tailwind emits `disabled:` after `hover:`, so a hovered disabled button keeps the disabled look; check one compiled rule order in the report.
- [ ] V3, `components/form.tsx:22` `CONTROL_BASE`: replace `disabled:opacity-60` with `disabled:border-line disabled:text-ink-3` (fill stays `bg-control`; `cursor-not-allowed` stays).
- [ ] V4: `components/DataTable.tsx:135` `text-ink-3/50` → `text-ink-3` (unsorted arrow, 4.90 / 5.45). `app/daily-briefing/page.tsx:167` disabled pager → `rounded-sm border border-line bg-card px-2 py-1 text-caption text-ink-3` (the kit's disabled look; light 4.90, dark 5.45).
- [ ] V7: `components/controls.tsx` `BTN_OUTLINE_TONE` info/success/warning/danger: `border-<tone>/30` → `border-line-control` (3.50 / 3.82 against the card); keep `bg-<tone>/10`, the tone text and `hover:border-<tone>`. Leave `TONE_STYLES` (badges are not controls) and do not touch the info text colour (Task 3).
- [ ] V11: `components/CoverageCalendar.tsx` `squareClass`: unavailable → `border border-dashed border-line-control bg-transparent` (no opacity); outside → `border border-line-control bg-line` (a filled grey square with a 3:1 edge) and drop `toneBgClass` for it; no `opacity-*` remains. Keep the doc comment's meaning ("nothing known" = dashed outline) and add "nothing owed = grey square". The legend at ~line 90 uses the same function, so it follows. `components/TaxPlanTimeline.tsx:262`: drop `${selected ? 'opacity-100' : 'opacity-60 group-hover:opacity-85'}` and `transition-all`; the bar is always full colour, and selection is carried by the card's `border-line-selected bg-selected` and the arrow.
- [ ] D8: `tailwind.config.ts` add `scrim: themeColor('--dialog-scrim')`. `components/Sidebar.tsx:72` `bg-black/30` → `bg-scrim`. The drawer `aside`: `bg-card` → `bg-raised lg:bg-card` (an overlay below `lg` is a raised surface, §11; light both `#FFFFFF`, so light is unchanged). Drawer against the scrimmed page: light 4.17, dark 1.19 (was 1.14), plus its `border-line` edge and `shadow-elevated`.
- [ ] `tests/token-contrast.test.ts`: re-model `V1-focus-ring` as fg `var(--brand-blue)` against `--bg-page` (the band the kit draws inside the ring; NON_TEXT, 3.23 / 5.44) and add `V1-focus-ring-card` (`var(--brand-blue)` on `--bg-card`, NON_TEXT, 3.23 / 4.75); `V3-button-disabled` fg `text-ink-3`, layers `bg-card` on `--bg-card`, no opacity (4.90 / 5.45); `V3-control-disabled` fg `text-ink-3`, layers `bg-control` on `--bg-card` (4.90 / 5.92); `V3-calendar-faded` fg `border-line-control` on `--bg-card` (3.50 / 3.82); `V3-timeline-bar-faded` fg `bg-success` on `--bg-card`, no opacity (6.21 / 7.56); `V4-sort-arrow` fg `text-ink-3` on `--bg-card` (4.90 / 5.45); `V4-pager-disabled` fg `text-ink-3`, layers `bg-card` on `--bg-surface` (4.90 / 5.45); `V7-edge-*` fg `border-line-control` on `--bg-card` (3.50 / 3.82). Add `D8-drawer-scrim` (fg `bg-raised`, against `bg-scrim` over `--bg-surface`, STEP: 4.17 / 1.19). Remove from `KNOWN_FAILURES`: `V1-focus-ring`, `V3-button-disabled`, `V3-control-disabled` (if listed), `V3-calendar-faded`, `V3-timeline-bar-faded`, `V4-sort-arrow`, `V4-pager-disabled`, `V7-edge-info`, `V7-edge-success`, `V7-edge-warning`, `V7-edge-danger`, all themes listed.
- [ ] `tests/ui-primitives.test.ts`: update the chip and PageHeader assertions that pin `focus-visible:ring-info/40` (lines ~253, ~823) to assert the class strings carry no `ring` and no `outline-none`; add `Button disabled uses the kit recipe, not opacity` (render `Button disabled`, `Button loading`: classes contain `disabled:text-ink-3 disabled:bg-card disabled:border-line`, no `opacity-`; loading carries `aria-busy="true"`); `Input disabled has no opacity`; `CoverageCalendar squares carry no opacity` (render the legend or call the exported square class if exported; otherwise assert on rendered markup).
- [ ] `docs/ui-guide.md`: in "Accessibility and phone width", one paragraph: focus is the kit's `:focus-visible` ring; never write a Tailwind ring, ring offset or `outline-none` on a focusable element, or a `ring-*`/`shadow-*` utility that would mask it (G24); disabled is `text-ink-3` on `bg-card` with `border-line`, never opacity (G23).
- [ ] `node scripts/ui-guardrails.mjs --update-baseline`. Expected: G24 → 0 (all files), G23 → 0 (all nine hits were in this task: `controls.tsx` 2, `form.tsx` 1, `CoverageCalendar.tsx` 2, `TaxPlanTimeline.tsx` 2, `DataTable.tsx` 1, `daily-briefing/page.tsx` 1), G22 `app/daily-briefing/page.tsx` → 0.
- [ ] Run the touched test files, typecheck, lint, guardrails, build, full `pnpm test`.
- [ ] Controller run: `pnpm ui:a11y` both themes; keyboard spot-check in the browser on `/`, `/holdings` (sort header, chip, segmented control, help "i"), `/tax-settings` (inputs, the suffixed field, checkbox), mobile drawer open at 375 px in dark: every focused element shows the blue kit ring with no white band; `ui:snap` compare. Expected **light and dark** changes: tone outline buttons get a grey control edge, unsorted sort arrows darken (DataTable pages), coverage calendar outside/unavailable squares (`/data-connections` and wherever `CoverageCalendar` renders), tax timeline bars at full colour (`/tax-planning`), the daily briefing's disabled pager. Focus and the open drawer are not captured.
- [ ] Commit: `fix(ui): use the kit focus ring and disabled recipe instead of faded overrides`

---

### Task 3: Info text and selected states (PR S1-3)

Fixes D1, D2, V2, L4, V9, V10.

**Tokens:**

| token | Tailwind | light | dark |
|---|---|---|---|
| `--accent-info-text` | `info-text` | `var(--accent-info)` (unchanged) | `#74B6DE` |

`#74B6DE` is `#529CCA` lightened in HSL, chosen to clear 4.5 with margin on every surface info text sits on in dark: info tint pill (`bg-info/10` over the card or body, `#2A3136`) 5.72; `bg-selected` 5.01; card 6.93; raised 6.31. Light `#0B6E99` already passes: pill on card 4.91, pill on body 4.55, on `bg-selected` 4.91. Declared in `jp-theme.css` with a comment: the info analogue of the kit's `--accent-warning-text` (D2), a kit candidate. The hex is allowed there (O1). Plain `text-info` on cards keeps `--accent-info` (5.67 / 5.09): only text on an info tint or a selected fill moves.

**Files:**
- Modify: `styles/jp-theme.css`, `tailwind.config.ts`, `components/controls.tsx` (32, 81), `components/LinkChips.tsx` (16), `components/TaxPlanTimeline.tsx` (255), `components/SidebarNav.tsx` (43–45), `app/daily-briefing/page.tsx` (130), `components/HelpPopover.tsx`
- Modify: `tests/token-contrast.test.ts`, `tests/ui-primitives.test.ts`, `tests/chip-group.test.ts` (only if it pins `text-info` on the active chip), `docs/ui-guide.md`

**Steps:**

- [ ] Add `--accent-info-text` to the three blocks in `jp-theme.css`; add `'info-text': themeColor('--accent-info-text')` to Tailwind.
- [ ] D1: `controls.tsx:32` `TONE_STYLES.info` and `:81` `BTN_OUTLINE_TONE.info`: `text-info` → `text-info-text` (the outline button is the same combination as the pill and fails the same way in dark). `PageHeader.tsx:112` renders a `Badge`, so it follows `TONE_STYLES`; no edit there.
- [ ] D2: `LinkChips.tsx:16` `active: 'border-line-selected bg-selected text-info'` → `text-info-text` (light 4.91, dark 5.01).
- [ ] V2 and the L3 case on the same element: `TaxPlanTimeline.tsx:255` `text-ink-3` → `text-ink-2` in every state (on `bg-selected`: 4.70 / 5.21; on `bg-hover` when hovered: 4.75 / 6.39; was 4.24 / 3.94 and 4.29).
- [ ] L4: `SidebarNav.tsx` current link: `current ? 'bg-selected font-medium' : …` → `current ? 'bg-selected font-medium outline outline-1 -outline-offset-1 outline-line-selected' : …`. An outline does not take layout space, so no item moves, and it is not `box-shadow`, so the kit focus ring still shows on top. Keep the gradient marker (brand, "active nav"). Edge: `--border-selected` on the card 4.72 / 4.75 (was a fill alone, 1.15 / 1.38).
- [ ] V9: `app/daily-briefing/page.tsx:130` (a link inside the `QuietLine` sentence) `text-info hover:underline` → `text-info underline decoration-1 underline-offset-2 hover:decoration-2`. `TickerLink` (line 47) is not in a text block (its own cell in a list) and stays.
- [ ] V10, `components/HelpPopover.tsx`: the panel is `role="tooltip"` with `aria-hidden={!open}` while hidden only by `opacity-0`, so its links stay focusable (axe `aria-hidden-focus`, 7 routes) and the `md:absolute` 288 px panel still counts in the page's scroll width. Change the pattern to a disclosure:
  - Panel: drop `role="tooltip"` and `aria-hidden`; closed is `hidden` (display none: out of the accessibility tree, out of the tab order, out of the scroll width), open is `block`. Mouse reveal stays with a named group so an ancestor's `group` (DataTable rows, TaxPlanTimeline buttons) cannot open it: root `group/help`, panel `group-hover/help:block`. Remove `transition-opacity duration-100`, `pointer-events-*` and the opacity classes.
  - Button: add `aria-controls={tooltipId}`; keep `aria-expanded` and `aria-describedby={open ? tooltipId : undefined}`. Rename `tooltipId` to `panelId`.
  - Keep every positioning class and the existing comment (update its first words: "the panel", not "tooltip").
- [ ] V10 overflow: after the change, report for the controller: measure `document.documentElement.scrollWidth` on `/` at 1440 px in both languages (expected 1440; the S0-era capture was 1464). If it still overflows, find the widest element with `[...document.querySelectorAll('body *')].filter(e => e.getBoundingClientRect().right > innerWidth)` and report it; do not fix an unrelated cause in this PR.
- [ ] `tests/token-contrast.test.ts`: `D1-info-pill-card` and `D1-info-pill-body` fg `text-info-text` (light 4.91 / 4.55; dark 5.72 / 5.72); `D2-info-on-selected` fg `text-info-text` (4.91 / 5.01); `V2-ink3-selected` re-modelled as fg `text-ink-2` on `bg-selected` (4.70 / 5.21); `L4-sidebar-current` fg `outline-line-selected` (or the expression `var(--border-selected)` if `classColor` does not parse `outline-`; extend `classColor` to accept `outline-` only if that is a one-line change) on `--bg-card`, NON_TEXT (4.72 / 4.75). Add `D1-info-button` (fg `text-info-text`, layers `bg-info/10` on card, TEXT). Remove from `KNOWN_FAILURES`: `D1-info-pill-card`, `D1-info-pill-body`, `D2-info-on-selected`, `V2-ink3-selected`, `L4-sidebar-current`.
- [ ] `tests/ui-primitives.test.ts`: update the info chip expectation (~line 256) to `text-info-text`; add `the info badge uses the info text token`, `the current sidebar item has a selected outline and no ring`, `HelpPopover renders its panel hidden with no aria-hidden and no tooltip role` (render closed: panel class contains `hidden` and `group-hover/help:block`, markup has no `aria-hidden` and no `role="tooltip"`, the button has `aria-controls` equal to the panel id).
- [ ] `docs/ui-guide.md`: in "Light and dark", one sentence: text on an info tint or a selected fill takes `text-info-text`; a selected option is marked by fill plus `line-selected` edge or outline.
- [ ] Guardrails: no baseline should change (G25 counts the daily-briefing link before and after). Run it; if a count rose, fix the code, not the baseline.
- [ ] Run touched tests, typecheck, lint, guardrails, build, full `pnpm test`.
- [ ] Controller run: `pnpm ui:a11y` both themes (expect the dark color-contrast findings for info badges on about 19 routes, selected chips on 8, the tax timeline count, `link-in-text-block` on `/daily-briefing` and `aria-hidden-focus` on 7 routes to be gone); `ui:snap` compare. Expected changes, **dark**: info badges and status pills (lighter blue text), selected info chips, info outline buttons. **Light and dark**: the sidebar current item gains its selected outline on every route; `/tax-planning` timeline month counts; `/daily-briefing` quiet-line links underlined; possibly the `/` capture width (1464 → 1440).
- [ ] Commit: `fix(ui): give info text and selected options their own contrast-safe marks`

---

### Task 4: Chart palette and tooltips (PR S1-4)

Fixes V5, V6, D6, D7, D9, L1, L2, L5, and the conformance `hex` finding.

**Background (verified, `components/charts.tsx`, 817 lines; Recharts is imported nowhere else):**
- Series colour as text, the eight V5 places: default `Tooltip` content (Recharts paints each item in `entry.color`) at 166, 235, 304, 611; custom contents `<span style={{ color: CHILDREN_COLOR }}>` 455, `{ color: s.color }` 461 and 708; right-axis ticks `rightTick = { ...AXIS, fill: rightSeries[0].color }` 277 (also used as the right axis label style). Also found: the default `<Legend>` at 309 paints names in the series colour (the legend at 621–628 already overrides it to `--text-secondary`). `SnapshotTrendCard.tsx:216` is the caller that puts `realized_gl` on the right axis; it needs no edit once 277 changes (the series name already says it is on the right axis).
- `TOOLTIP_SURFACE` (43–48): `background: var(--bg-card)`, `border: 1px solid var(--border-default)`.
- Line `dot={… { r: 2, strokeWidth: 1 } …}` at 246 and 319: Recharts fills dots `#fff`; `activeDot={{ r: 4 }}` 247 / 320 strokes `#fff`. Line tooltips at 235 and 304 have no `cursor`, so Recharts draws `#ccc`; the chart at ~796 already uses `{ stroke: 'var(--text-tertiary)', strokeDasharray: '3 3' }`.
- `lib/palette.ts`: card-mixed tints at 82–83 (`SPENDING_SHARE_COLORS[4]`, `[5]`), 99–100 (`bonus`, `expense`), 117–118 (`CASH_INFLOW_SPLIT_COLOR` US/none); brand cyan at 45 (`kr_equity`), 52 (`memberCapital`), 59 (`WRAPPER_COLOR.isa`), 64 (`CHILDREN_COLOR`), 101 (`dividend`). `styles/globals.css` 20–48: `--series-1..8`, light / system dark / forced dark.

**Tokens (in `jp-theme.css`, three blocks; ratios against the card `#FFFFFF` / `#252525`):**

| token | light | ratio | dark | ratio | replaces |
|---|---|---|---|---|---|
| `--chart-cyan` | `#1D9BAB` | 3.32 | `var(--brand-cyan)` | 8.34 | brand cyan as a mark (L1, was 1.84 light) |
| `--chart-cyan-2` | `#177B88` | 4.97 | `#21AFC1` | 5.82 | cyan 50% mix (spend 6, dividend US) |
| `--chart-cyan-3` | `#13646E` | 6.83 | `#1D9BAB` | 4.62 | cyan 25% mix (dividend, no country) |
| `--chart-blue-2` | `#2366EA` | 5.05 | `#93B4F4` | 7.35 | blue 55% / 50% mix (bonus, spend 5) |
| `--chart-blue-3` | `#1454D0` | 6.54 | `#B8CEF8` | 9.65 | blue 28% mix (expense) |
| `--chart-purple-2` | `#931EBC` | 6.66 | `#C86EE8` | 5.00 | purple 50% mix (interest US) |
| `--chart-purple-3` | `#781999` | 8.76 | `#D591ED` | 6.64 | purple 25% mix (interest, no country) |

Adjacent shades stay apart: base → -2 → -3 contrast is light blue 1.56 / 1.30, purple 1.46 / 1.31, cyan 1.50 / 1.37; dark blue 1.55 / 1.31, purple 1.49 / 1.33, cyan 1.43 / 1.26 (O4). Light `--chart-cyan` against `--accent-info` (bonds, same allocation chart as `kr_equity`) is 1.71: distinct in hue and lightness, but note it in the PR body. Brand blue (3.23 / 4.75), purple (4.57 / 3.35) and pink (3.06 / 5.01) already clear 3:1 as marks and stay.

Series (L2), light only: `--series-3` `#1baf7a` → `#189D6E` (2.82 → 3.45), `--series-4` `#eda100` → `#C48500` (2.17 → 3.13), `--series-5` `#e87ba4` → `#E36192` (2.69 → 3.29) (O5). Dark series are unchanged (3.89–4.99). Update the comment above the series: every light and dark slot now clears 3:1 against the card.

**Files:**
- Modify: `styles/jp-theme.css`, `styles/globals.css` (series blocks removed), `lib/palette.ts`, `components/charts.tsx`
- Create: `tests/chart-colors.test.ts`
- Modify: `tests/token-contrast.test.ts`, `docs/ui-guide.md`

**Steps:**

- [ ] Move the three `--series-*` blocks and their comment from `styles/globals.css` to the token section of `styles/jp-theme.css`, applying the three light changes above. `globals.css` keeps no hex in any declaration. Add the seven `--chart-*` tokens.
- [ ] `lib/palette.ts`: `kr_equity`, `memberCapital`, `WRAPPER_COLOR.isa`, `CHILDREN_COLOR`, `CASH_INFLOW_CATEGORY_COLOR.dividend`, `CASH_INFLOW_SPLIT_COLOR.dividend.KR` → `var(--chart-cyan)`; `SPENDING_SHARE_COLORS[4]` → `var(--chart-blue-2)`, `[5]` → `var(--chart-cyan-2)`, and `SPENDING_SHARE_COLORS[1]` (brand cyan) → `var(--chart-cyan)`; `bonus` → `var(--chart-blue-2)`, `expense` → `var(--chart-blue-3)`; split US → `-2`, none → `-3` for cyan and purple. Update the two family comments ("lighter shades" → "further shades of the same hue, each 3:1 on the card"). `charts.tsx:38` `BRAND_BARS` cyan → `var(--chart-cyan)`. Grep the tree for any other `var(--brand-cyan)` used as a chart mark and switch it; leave gradients (`--gradient-*`) alone.
- [ ] `components/charts.tsx`:
  - Add a module-private `SeriesName({ color, children })`: `<span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: 'var(--text-secondary)' }}><svg aria-hidden width={8} height={8} style={{ flex: 'none' }}><circle cx={4} cy={4} r={4} fill={color} /></svg>{children}</span>`. An SVG dot, not a styled `span`, so G28 (inline swatch) does not count it.
  - V5 / D9: custom contents 455, 461, 708 use `<SeriesName color={…}>{label}</SeriesName>`; values stay in body ink. Default tooltips 166, 235, 304, 611: pass `itemStyle={TOOLTIP_ITEM}` and `labelStyle={TOOLTIP_LABEL}` (`{ color: 'var(--text-primary)' }`, `{ color: 'var(--text-tertiary)' }`); the multi-series ones (304, 611) also wrap the name in `SeriesName` from their `formatter` (`(value, name, item) => [tooltipValue(…), <SeriesName color={item.color}>{name}</SeriesName>]`; widen `tooltipFormatter`'s return type to `[string, ReactNode]`). Single-series tooltips need no dot.
  - 277: `rightTick` is always `AXIS`; delete the comment about series-coloured ticks (the right axis label already names its series).
  - 309: give the `<Legend>` the same `formatter` the 621 legend uses (name in `var(--text-secondary)`, square keeps the colour).
  - D6: `TOOLTIP_SURFACE` → `background: 'var(--bg-raised)'`, `border: '1px solid var(--border-default)'`, `boxShadow: 'var(--shadow-popover)'` (O3; if the owner picks the alternative, `var(--border-control)`).
  - D7: dots at 246 / 319 → `{ r: 2, strokeWidth: 1, fill: <series colour> }`; activeDots at 247 / 320 → `{ r: 4, fill: <series colour>, stroke: 'var(--bg-card)', strokeWidth: 2 }`.
  - L5: add `const LINE_CURSOR = { stroke: 'var(--text-tertiary)', strokeDasharray: '3 3' }` (4.90 / 5.45), use it at 235, 304 and in place of the literal at ~796.
- [ ] Create `tests/chart-colors.test.ts` (static reads, the style of `tests/ui-routes.test.ts`):
  - `chart text never takes a series colour`: `components/charts.tsx` matches none of `/color:\s*(s\.color|CHILDREN_COLOR|item\.color|entry\.color)/`, `/fill:\s*rightSeries/`; every `<Tooltip` without `content=` carries `itemStyle=`; every `<Legend` carries `formatter=`.
  - `line dots and cursors are explicit`: every `dot={` object literal in `charts.tsx` contains `fill:`; every `activeDot={` contains `stroke:`; every `<Tooltip` inside a `LineChart` carries `cursor=`.
  - `palette marks clear 3:1 on the card in both themes`: for every string value exported by `lib/palette.ts` (`ASSET_CLASS_COLOR`, `WRAPPER_COLOR`, `CHILDREN_COLOR`, `SPENDING_SHARE_COLORS`, `CASH_INFLOW_CATEGORY_COLOR`, `CASH_FLOW_COLOR`, `CASH_INFLOW_SPLIT_COLOR`, `SERIES_COLORS`, `TONE_VAR` except `neutral`), resolve with `lib/contrast.ts` in both themes and assert ≥ 3.0 against `--bg-card`; message names the key and theme. No palette value contains `color-mix`.
  - `the app's CSS holds hex only in the token file` (mirrors `check_conformance.py` `hex`): for every tracked `styles/*.css` not named `jhp-*.css`, strip comments, and assert no `#hex` appears in a declaration value, except in `styles/jp-theme.css` inside a custom-property declaration. Use `git ls-files 'styles/*.css'`.
- [ ] `tests/token-contrast.test.ts`: the V6 and L1/L2 pairs read palette values and variables, so they now resolve to the new tokens; confirm and update their comments. Re-model `D9-purple-text`, `D9-series2-text`, `D9-series5-text` as fg `var(--text-secondary)` on `--bg-raised` (what tooltip and legend names now render; 5.42 / 6.57), comment pointing at `tests/chart-colors.test.ts` for the "never as text" rule. `D6-tooltip-edge` per O3. Add `L5-line-cursor` (`var(--text-tertiary)` on `--bg-card`, NON_TEXT, 4.90 / 5.45) and `D6-tooltip-text` (`var(--text-primary)` on `--bg-raised`, TEXT). Remove from `KNOWN_FAILURES`: all eight `V6-*`, `D6-tooltip-edge`, `D9-purple-text`, `D9-series2-text`, `D9-series5-text`, `L1-cyan-mark`, `L2-series3`, `L2-series4`, `L2-series5`. After this task `KNOWN_FAILURES` should be `{}`; if an entry remains, report it with its ratio instead of deleting it.
- [ ] `docs/ui-guide.md` "Type and colour": series colours and the `--chart-*` shades are marks only (lines, bars, dots, swatches); chart text is ink with an SVG dot; the app's colour tokens, including the series, live in `styles/jp-theme.css`, the only app CSS file where a hex value is allowed.
- [ ] Guardrails: expect no change (G28 must not rise: the dot is SVG). Run touched tests, typecheck, lint, guardrails, build, full `pnpm test`.
- [ ] Controller run: `pnpm ui:a11y` both themes; `ui:snap` compare; hover one tooltip per chart type on `/`, `/holdings` (weights, if the sample has history), `/cash-flow`, `/cash-inflow` in both themes and check: raised surface with an edge, names in grey with a coloured dot, no white dots in dark, a visible dashed cursor on line charts. Expected changes, **light**: every mark using cyan (overview allocation and asset-class swatches, ISA wrapper, children band, dividend category), cash-inflow shades, spending ranks 5–6, `/holdings` series 3–5; **dark**: the same shades (lighter in dark). The sample has no snapshot history, so trend charts are empty states and show no diff. Tooltips are not captured.
- [ ] Commit: `fix(ui): keep series colours to marks and give chart shades 3:1 in both themes`

---

### Task 5: Error page and manifest (PR S1-5)

Fixes D10.

**Background (verified):**
- `app/global-error.tsx:12–38`: renders its own `<html>`/`<body>` (the root layout failed, so none of its stylesheets apply) with inline hex: body `#faf9f7` / `#1c1b1a`, paragraphs `#57534e`, digest `#78716c`, button `border: 1px solid #d6d3d1`, `background: #fff`. Always light, and the button edge (`#d6d3d1` on `#faf9f7`, about 1.4) is under the 3:1 control floor. It is bilingual by design (`BILINGUAL_BY_DESIGN` in the guardrails) and excluded from G17/G18.
- `app/manifest.ts:13–14`: `background_color: '#F7F6F3'` (light `--bg-surface`, the body), `theme_color: '#FFFFFF'` (light `--bg-page`, which is also the Studio app bar's fill, `styles/jhp-nav.css:35`). A web manifest holds one value of each; there is no dark variant. `app/layout.tsx` exports `metadata` and no `viewport`.

**Files:**
- Modify: `app/global-error.tsx`, `app/manifest.ts` (comment only), `app/layout.tsx`
- Create: `lib/theme-color.ts`, `tests/theme-color.test.ts`
- Modify: `docs/ui-guide.md`

**Steps:**

- [ ] `app/global-error.tsx`: add `import '@/styles/jhp-app-theme.css'` (the kit copy only: it carries the tokens, the dark media query, `color-scheme` and the focus ring, and does not depend on Tailwind). Replace every hex with the kit token: body `background: 'var(--bg-surface)'`, `color: 'var(--text-primary)'`, `fontFamily: 'var(--font-sans)'`; paragraphs `var(--text-secondary)`; digest `var(--text-tertiary)`; button `border: '1px solid var(--border-control)'`, `background: 'var(--bg-card)'`, `color: 'var(--text-primary)'`, `borderRadius: 'var(--radius-sm)'`. Without the cookie-driven `data-theme` (the layout that reads it is what failed) the page follows `prefers-color-scheme`; say so in the header comment, and do not change any copy. If `pnpm build` rejects the CSS import in this file, fall back to an inline `<style>` element declaring the same six tokens in a `:root` block and a `@media (prefers-color-scheme: dark)` block with the kit's values (copied, with a comment naming `styles/jhp-app-theme.css` as their source), and report which path you took.
- [ ] Create `lib/theme-color.ts`, pure: `export const THEME_COLOR = { light: '#FFFFFF', dark: '#191919' } as const` (comment: the kit's `--bg-page` per theme, the Studio app bar's fill, so the browser chrome continues the bar), and `themeColorFor(theme: 'light' | 'dark' | undefined)`: a forced theme returns that one colour; `undefined` (follow the OS) returns `[{ media: '(prefers-color-scheme: light)', color: THEME_COLOR.light }, { media: '(prefers-color-scheme: dark)', color: THEME_COLOR.dark }]`.
- [ ] `app/layout.tsx`: add `export async function generateViewport(): Promise<Viewport>` returning `{ themeColor: themeColorFor(await getThemeAttribute()) }` (`import type { Viewport } from 'next'`). `getThemeAttribute()` (`lib/i18n-server.ts`) already returns `'light' | 'dark' | undefined`, so pass it straight through. The layout already reads cookies, so this adds no new dynamic rendering.
- [ ] `app/manifest.ts`: keep both values (light, because a manifest has one value and the app's default theme is the system's, which this file cannot know); replace the bare hex with a comment naming the tokens they equal (`--bg-surface` and `--bg-page`, light) and that `generateViewport` supplies the dark theme-color.
- [ ] `tests/theme-color.test.ts`: `THEME_COLOR` equals the kit's `--bg-page` light and dark values parsed with `readCustomProperties`/`themeVariables` from `lib/contrast.ts` (so a kit change fails here); `manifest().theme_color` equals light `--bg-page` and `background_color` equals light `--bg-surface`; `themeColorFor('dark')` is the dark colour, `themeColorFor(undefined)` has both media entries; `GlobalError` rendered with `renderToStaticMarkup` (props `{ error: Object.assign(new Error('x'), { digest: 'd1' }), reset: () => {} }`) contains no `#` followed by 3–8 hex digits in any `style` attribute and contains `var(--bg-surface)` and `var(--border-control)`; the source of `app/global-error.tsx` imports `@/styles/jhp-app-theme.css` (or, on the fallback path, contains both a `:root` and a `prefers-color-scheme: dark` block).
- [ ] `docs/ui-guide.md`: one sentence each: the error page carries the kit theme itself and follows the OS theme; the browser theme-color follows the shared theme preference, and the manifest stays light because it can hold one value.
- [ ] Run `pnpm exec tsx --test tests/theme-color.test.ts`, typecheck, lint, guardrails (no change expected), build, full `pnpm test`.
- [ ] Controller run: `pnpm ui:a11y` both themes (phase acceptance below); `ui:snap` compare (no route changes expected). Optional manual check: view the page source of `/` with the `jhp_theme` cookie set to `dark`, `light` and absent, and confirm one `<meta name="theme-color">` with `#191919`, one with `#FFFFFF`, or two with media queries.
- [ ] Commit: `fix(ui): let the error page and theme-color follow the theme`

---

## Phase acceptance (controller)

After S1-5, on the top of the stack:

- [ ] `pnpm ui:a11y` against the sample server: 0 violations on every `UI_ROUTES` entry plus the all-assets pass, in `ko` and `en`, in light and dark.
- [ ] `pnpm exec tsx --test tests/token-contrast.test.ts`: passes with `KNOWN_FAILURES = {}`.
- [ ] `node scripts/ui-guardrails.mjs`: exit 0; G23 = 0, G24 = 0, G22 = 4 (the raw buttons S2 converts).
- [ ] `pnpm ui:mobile` and `pnpm ui:shape` in both themes: no new findings against S0-4.
- [ ] `ui:snap` light capture against S0-4: differences only on the screens each task listed for light.
- [ ] After merge to `main`: the governance `check_conformance.py --app "Personal Finance Observatory" --verbose` reports `ok [hex]`.
