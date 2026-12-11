# GUI Refactor 3, S0: Safety Net Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. Each task below is handed to a separate implementer and is self-contained.

**Goal:** Before the third refactor changes any visible UI, make the checks see what it is about to fix: dark mode in every browser check, every page in one route list, token contrast as a unit test, and the bypass patterns (raw elements, surface-on-card fills, opacity fades) as counted guardrails with a recorded baseline.

**Architecture:** Four independent nets. (1) A shared module `scripts/ui-routes.mjs` owns the route list, the theme dimension and the screenshot file name; the four browser scripts import it. (2) `lib/contrast.ts` parses the real theme CSS and Tailwind mapping, composites translucent colours onto their real backdrop, and `tests/token-contrast.test.ts` checks every pair the app combines against a ratcheted `KNOWN_FAILURES` list. (3) `scripts/ui-guardrails.mjs` gains G17–G29 and widens G11 and G14; `scripts/ui-guardrails.baseline.json` records today's counts. (4) `docs/ui-guide.md` stops describing the pre-kit-v3 world.

**Tech Stack:** Node 22 ESM scripts, Playwright (already a dev dependency), `node:test` through `tsx --test`, TypeScript, Next.js app router, Tailwind 3.

**Spec:** The third GUI refactoring plan (2026-12-10, base commit `0fd07b1`), phase S0 row, the "light and dark visibility" tables (V1–V11, D1–D10, L1–L5) and the "shared component consistency" bypass table. This file is the authority for the implementer; the spec is not needed to execute it.

## Global Constraints

Binding for every task (copied from the controller's constraints file):

- Worktree: run everything in `/Users/jackpark/workspace/code/core/jackhpark-stock-observatory/.claude/worktrees/gui-refactor-3-s0-15147a` (or the per-PR worktree the controller gives you).
- Never use the Fable model. Do not dispatch subagents at all.
- Never edit kit copies: `styles/jhp-app-theme.css`, `styles/jhp-nav.css`, `styles/jhp-ui.css`, `components/studio-ui/*`, `lib/studio-ui/*`. App-level tokens go in the app's own token files (`styles/globals.css`, `styles/jp-theme.css`, `tailwind.config.ts`). S0 adds no tokens at all.
- Everything committed is English. No Hangul in code comments, docs, commit messages. Korean UI copy in `lib/ui-copy` and Korean test fixtures are data and stay Korean.
- No real account names, numbers, amounts or dates. Fixtures use invented values.
- Never point a check at real data. Sample mode only. Never touch `.env.local` (do not read, copy or write it). Never run anything on the ops host; never deploy.
- No new npm dependencies.
- Commit trailer: `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Conventional subjects (`chore(ui): …`, `fix(ui): …`, `test(ui): …`, `feat(ui): …`, `docs(ui): …`).
- Do not push, do not open PRs (the controller does that).
- Prefix shell commands with `export PATH=$HOME/.nvm/versions/node/v22.22.3/bin:$PATH`.
- Tests: `STOCK_ALLOW_NO_ACCOUNT_MAP=1 STOCK_PYTHON_BIN=$PWD/.venv/bin/python pnpm test` (several minutes; while iterating run `pnpm exec tsx --test tests/<file>.test.ts`). Known local-only flakes: the Toss Bank balance test and the `parseLlmJson` 200 ms timing test.
- `pnpm typecheck`; `pnpm lint`, and if it fails with `Plugin "@next/next" was conflicted` use `pnpm exec eslint --no-eslintrc -c .eslintrc.json --ext .ts,.tsx app lib components`.
- `node scripts/ui-guardrails.mjs` must exit 0.
- Browser checks (`ui:a11y`, `ui:snap`, `ui:mobile`, `ui:shape`) need a sample server. The controller runs one at `http://127.0.0.1:3143`; implementers do NOT start servers. If a task needs a browser run, say so in the report and the controller runs it.
- Recurring traps (each passes tsc and lint): two Tailwind utilities setting one property on one element; a default prop that silently picks a language; a refactor that quietly changes English copy (do not change copy); ugrep `grep` silently skipping files with NUL bytes or gitignored files (retry with `command grep -a`).
- S0 changes no rendered markup. If a step seems to need a component change, stop and report instead.

## Review Focus

- Task 1: every route in `app/**/page.tsx` is either in `UI_ROUTES` or in `NOT_VISITED` with a reason, and a test enforces it; the four scripts have no route list of their own; dark captures carry `data-theme="dark"` on `<html>` (cookie) and `prefers-color-scheme: dark` (context); `ui:compare` still pairs files by name and a light file never pairs with a dark one.
- Task 2: the parser reads the CSS the app actually loads, in load order, and fails loudly on syntax it cannot resolve; translucent classes are composited onto the backdrop the component really sits on (`body` is `--bg-surface`, not `--bg-page`); the ratchet fails both on a new failure and on a known failure that now passes.
- Task 3: each new check has a planted positive and a legitimate negative; allow lists name exact primitive files; the baseline is generated once, is byte-stable on a second run, and its totals match the expected orders of magnitude; G11 and G14 widen without dropping a hit they had before.
- Task 4: every corrected statement matches the file it describes (hex values, file names, test names); the guardrail table lists G1–G29 with G16; the D22 note does not change the rule at lines 120–126.

## Delivery

Four stacked PRs, one task each, opened by the controller:

| PR | Task | Base | Suggested branch |
|---|---|---|---|
| S0-1 | Task 1, dark pass and one route list | `main` | `claude/gui-refactor-3-s0-1-routes-themes` |
| S0-2 | Task 2, contrast unit test | S0-1 | `claude/gui-refactor-3-s0-2-contrast` |
| S0-3 | Task 3, new guardrails and baseline | S0-2 | `claude/gui-refactor-3-s0-3-guardrails` |
| S0-4 | Task 4, ui-guide corrections | S0-3 | `claude/gui-refactor-3-s0-4-guide` |

The tasks touch disjoint files except `docs/ui-guide.md` (Task 1 edits only "The screenshot net"; Task 4 everything else), so a rebase after a review fix is mechanical. PR bodies describe checks and counts; they never quote real figures, Korean text or real data. S0-1's body says that screenshot baselines captured before it cannot be compared with captures after it (file names gain the theme); re-capture both sides.

---

### Task 1: Dark pass and one route list (PR S0-1)

**Files:**
- Create: `scripts/ui-routes.mjs`
- Modify: `scripts/a11y-audit.mjs`, `scripts/mobile-audit.mjs`, `scripts/snap-ui.mjs`, `scripts/page-shape.mjs`
- Create: `tests/ui-routes.test.ts`
- Modify: `docs/ui-guide.md` (section "The screenshot net", around lines 596–638, only)

**Background (verified at `0fd07b1`):**
- All four scripts call `browser.newContext({...})` with no `colorScheme`, so every check runs light only.
- The app follows the OS when no theme cookie is set: `app/layout.tsx` renders `<html data-theme={theme}>` from `getThemeAttribute()` in `lib/i18n-server.ts`, which reads the `jhp_theme` cookie (`THEME_COOKIE` in `lib/studio-ui/preferences.ts`; values `light` | `dark`, anything else means system). The kit applies dark under `@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) }` and under `:root[data-theme="dark"]`.
- Route lists today: `a11y-audit.mjs` and `mobile-audit.mjs` each declare the same 30-entry `ROUTES` (including `/cash-flow`); `snap-ui.mjs` declares 29 (no `/cash-flow`); `page-shape.mjs` declares `SHAPE_ROUTES` (seven `{ path, lead, optional? }` entries, imported by `tests/page-shape.test.ts`).
- `app/**/page.tsx` has 43 files. Five only redirect: `/positions`, `/positions/[market]`, `/dividends`, `/cost-basis`, `/tax-planning/plans`. One dynamic route has no sample data: `/rebalance/proposals/[id]` (see `docs/ui-guide.md` "The screenshot net"). The remaining 37 are visited: the 29 in `snap-ui.mjs`, plus `/cash-flow`, plus the seven missing everywhere: `/tax-planning/annual`, `/tax-planning/cash-raise`, `/tax-planning/reserve`, `/tax-planning/reserve/korea`, `/tax-planning/reserve/cross-border`, `/net-worth/settings`, `/data-connections`. Re-run the listing before you start; if a page was added since, it joins `UI_ROUTES` (or `NOT_VISITED` with a reason).

**Steps:**

- [ ] Read the four scripts, `tests/page-shape.test.ts`, `app/layout.tsx`, `lib/i18n-server.ts`, `lib/studio-ui/preferences.ts`. Run `find app -name page.tsx | sort` and confirm the 43 / 5 / 1 / 37 split above.
- [ ] Create `scripts/ui-routes.mjs`, side-effect free (no Playwright import, no top-level work), exporting:
  - `UI_ROUTES`: the 37 visited paths, in `snap-ui.mjs`'s current order, then `/cash-flow`, then the seven new routes in the order listed above. Carry over the explanatory comments that sit in the current lists (why `/fx`, the detail routes, the R2 surfaces, `/spending` as a 404) next to their entries.
  - `NOT_VISITED`: an object mapping each excluded route pattern (as written in the folder tree, e.g. `/positions/[market]`) to a one-line reason (`redirects to /holdings`, `no proposal in the sample state`, …).
  - `ROUTE_SAMPLES`: for the three visited dynamic routes, the folder pattern each sample path stands for (`/positions/[market]/[ticker]` → `/positions/KR/005930`, `/tax-planning/plans/[id]` → `/tax-planning/plans/none`, `/taxes/records/[id]` → `/taxes/records/us-2025`), so the coverage test can map folders to paths.
  - `THEMES = ['light', 'dark']` and `THEME_COOKIE = 'jhp_theme'` (a `.mjs` cannot import the TS constant; the test pins equality).
  - `parseThemes(argv)`: reads `--theme light|dark|both`, default `both`; returns `['light']`, `['dark']` or `THEMES`; throws `Error('--theme must be light, dark or both')` on anything else.
  - `themeContextOptions(theme)`: returns `{ colorScheme: theme }`, to spread into `newContext`.
  - `themeCookie(theme, domain)`: returns `{ name: THEME_COOKIE, value: theme, domain, path: '/' }`. Both the cookie and `colorScheme` are set: the cookie makes `data-theme` explicit in the server render (so the dark block that a later app override may key on `[data-theme="dark"]` applies), and `colorScheme` covers what only the media query reaches (native controls, scrollbars, `color-scheme`).
  - `snapFileName(route, language, viewport, theme, view = null)`: `${name}--${language}--${viewport}--${theme}${view ? `--${view}` : ''}.png`, where `name` is `overview` for `/` and otherwise the path without its leading slash with `/` replaced by `_` (today's `slug` rule plus the theme).
- [ ] `scripts/snap-ui.mjs`: delete `ROUTES` and `slug`; import `UI_ROUTES`, `parseThemes`, `themeContextOptions`, `themeCookie`, `snapFileName`. Add a theme loop (outermost inside `viewport`, or wherever keeps one context per viewport × language × pass × theme); spread `themeContextOptions(theme)` into `newContext`; add `themeCookie(theme, hostname)` to `addCookies`. File names come from `snapFileName`. `compare()` is unchanged: it pairs by file name, and the theme is in the name, so light and dark never pair. Update the header comment's example to mention `--theme`. `--compare` must keep working with no other flags.
- [ ] `scripts/a11y-audit.mjs`: delete `ROUTES`; import from `ui-routes.mjs`; add the theme loop around the existing language × view loops; context gets `themeContextOptions(theme)`, cookies get `themeCookie`. The `where` label becomes `${route} (${language}, ${theme}${view ? `, ${view}` : ''})`. Fix the final count line to `(UI_ROUTES.length + 1) * LANGUAGES.length * themes.length` route-language-themes.
- [ ] `scripts/mobile-audit.mjs`: delete `ROUTES`; build `PASSES` from `UI_ROUTES` as today; loop themes outside the passes, one context per theme with `themeContextOptions(theme)`; re-add `themeCookie` after each `clearCookies` call (it clears only the asset-view cookie today; keep that). The route label gains the theme; the summary line reports `PASSES.length * themes.length`.
- [ ] `scripts/page-shape.mjs`: keep `SHAPE_ROUTES`, `CARD_SELECTOR`, `shapeVerdict` exports unchanged. Import `parseThemes`, `themeContextOptions`, `themeCookie` from `./ui-routes.mjs` and run every `SHAPE_ROUTES` entry in both languages and each selected theme; label `${route.path} ${language} ${theme}`.
- [ ] Write `tests/ui-routes.test.ts`:
  - `the seven routes the nets missed are listed`: each of the seven paths is in `UI_ROUTES`; `/cash-flow` too.
  - `every page is visited or excused`: walk `app/` for `page.tsx`, turn each folder into a route pattern (`app/page.tsx` → `/`, strip route groups `(x)` if any appear), and assert each pattern is in `UI_ROUTES`, is a key of `ROUTE_SAMPLES` whose sample is in `UI_ROUTES`, or is a key of `NOT_VISITED`. Assert the reverse too: every `UI_ROUTES` entry maps back to a folder, and every `NOT_VISITED` key is a folder that exists. Message names the route.
  - `UI_ROUTES has no duplicates`.
  - `the four browser scripts read the shared list`: static read of each script (`fs.readFileSync`); each contains `from './ui-routes.mjs'`; none of `a11y-audit`, `mobile-audit`, `snap-ui` contains `const ROUTES` or a string literal `'/net-worth'` (a hand list would include it); `page-shape.mjs` still declares `SHAPE_ROUTES`. Every `SHAPE_ROUTES` path is in `UI_ROUTES`.
  - `the theme cookie is the kit's`: `THEME_COOKIE` equals `THEME_COOKIE` from `@/lib/studio-ui/preferences`.
  - `parseThemes`: no flag → `['light','dark']`; `--theme light` → `['light']`; `--theme dark`; `--theme both`; `--theme blue` throws.
  - `snapFileName keeps themes and views apart`: `/` light desktop en → `overview--en--desktop--light.png`; `/taxes/records/us-2025` dark mobile ko → `taxes_records_us-2025--ko--mobile--dark.png`; `/` with view `all` → `overview--en--desktop--dark--all.png`; light and dark names differ.
- [ ] In `docs/ui-guide.md` "The screenshot net" only: replace the counts paragraph with: 37 routes × two languages × two widths × two themes, plus the all-assets Overview pass per language, width and theme (`--all` files): 304 files; `--theme light|dark|both` (default both). Replace "The 29 are every page …" so it says the list lives in `scripts/ui-routes.mjs` (`UI_ROUTES`), routes not visited live in `NOT_VISITED` with their reason, and `tests/ui-routes.test.ts` fails when a new `page.tsx` is in neither. Replace "`a11y-audit` and `mobile-audit` keep the same list in the same order; add a new page to all three." with "All four browser scripts read that one list; add a new page there." Keep the three warnings that follow unchanged. Do not touch other sections (Task 4 owns them).
- [ ] Run `pnpm exec tsx --test tests/ui-routes.test.ts tests/page-shape.test.ts`, `node scripts/snap-ui.mjs --compare <dirA> <dirB>` on two empty scratch dirs (exit 0, "0 baseline"), `node --check` on the four scripts, `pnpm typecheck`, lint, `node scripts/ui-guardrails.mjs`, full `pnpm test`.
- [ ] Report for the controller's browser run: `pnpm ui:a11y`, `pnpm ui:mobile`, `pnpm ui:shape` and `pnpm ui:snap --out <dir>` against `http://127.0.0.1:3143`. Expected: the dark pass surfaces the spec's dark findings (about four axe colour-contrast rule groups, the dark info badge on about 19 routes); these are findings for S1, not failures of this PR. A new route that 404s or 500s under sample data is reported; a 404 stays in the list (captured as that page, as `/spending` is), a 500 is a bug to file, not a reason to drop the route. Spot-check one dark capture: `<html data-theme="dark">` and a dark page background.
- [ ] Commit: `test(ui): run the browser checks in light and dark from one route list`

---

### Task 2: Token contrast unit test (PR S0-2)

**Files:**
- Create: `lib/contrast.ts`
- Create: `tests/token-contrast.test.ts`

**Background (verified at `0fd07b1`):**
- Load order (`app/layout.tsx` imports): `styles/jhp-app-theme.css`, `styles/jhp-ui.css`, `styles/jp-theme.css`, `styles/globals.css`, `styles/jhp-nav.css`. Colour tokens live in the kit copy `styles/jhp-app-theme.css` (kit v3): light in `:root { … }`, dark twice with identical values, in `@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) { … } }` and in `:root[data-theme="dark"], :root.dark { … }`. `styles/globals.css` adds `--series-1..8` in the same three-block shape. `styles/jp-theme.css` defines no colour tokens today (aliases under `[data-jp]`).
- Values use hex (`#F7F6F3`, `#b439df`), `rgba(…)` (`--border-subtle`), `var(--x)` chains (`--border-strong: var(--text-tertiary)`, dark `--border-selected: var(--brand-blue)`, `--accent-link`), and `linear-gradient` (gradients; never resolved). `color-mix(in srgb, A p%, B)` appears in `lib/palette.ts` strings (V6) and in `tailwind.config.ts`.
- `tailwind.config.ts` maps every colour name through `themeColor('--x')` = `color-mix(in srgb, var(--x) calc(<alpha-value> * 100%), transparent)`, so `bg-info/10` is `--accent-info` at alpha 0.10. Note `warning` maps to `--accent-warning-text`, not `--accent-warning`.
- The body background is `var(--bg-surface)` (`styles/globals.css`), so a page-level element sits on `--bg-surface`; cards are `--bg-card`; the sidebar `aside` is `bg-card`. In dark, `--bg-surface` = `--bg-card` = `#252525`.
- Two tests already carry private luminance helpers (`tests/chip-group.test.ts`, `tests/ui-primitives.test.ts`). Leave them; do not refactor them in this PR.

**`lib/contrast.ts` (pure, no Node imports, so a later page could reuse it):**

- [ ] `type Rgba = { r: number; g: number; b: number; a: number }` (channels 0–255, alpha 0–1).
- [ ] `parseColor(text)`: `#rgb`, `#rrggbb`, `#rrggbbaa`, `rgb()/rgba()` (comma or space syntax), `transparent`. Anything else throws `Error('unsupported colour: …')`.
- [ ] `readCustomProperties(css)`: returns `{ light: Record<string,string>, dark: Record<string,string>, systemDark: Record<string,string> }` of raw declaration values, from (a) every top-level `:root {` block → `light`; (b) every block whose selector list includes `:root[data-theme="dark"]` → `dark`; (c) every `:root:not([data-theme="light"])` block inside `@media (prefers-color-scheme: dark)` → `systemDark`. Strip comments first. A small brace-matching scanner is enough; do not add a CSS parser dependency.
- [ ] `themeVariables(cssTextsInLoadOrder)`: merges files in order, later wins; `dark` starts from the merged `light` and overlays the dark declarations (dark blocks only override). Returns `{ light, dark }` plus `systemDark` for the equality test.
- [ ] `resolveColor(expr, vars, depth = 0)`: resolves `var(--x)` and `var(--x, fallback)` recursively (throw at depth 20: cycle), `color-mix(in srgb, A [p%], B [q%])` with the CSS rule (missing percentage = remainder; both missing = 50/50; mixing with `transparent` scales alpha, premultiplied as the spec says), and `calc(<n> * 100%)` inside a percentage. Anything else (including `linear-gradient`) throws with the token name in the message, so new syntax fails the test loudly instead of passing silently.
- [ ] `over(top, bottom)`: source-over alpha composite; `flatten(layers)`: composite a bottom-to-top list onto an opaque backdrop.
- [ ] `fade(element, alpha, backdrop)`: what CSS `opacity` does to an element painted on `backdrop` (`over({…element, a: element.a * alpha}, backdrop)`).
- [ ] `relativeLuminance(rgb)` (WCAG 2.x; sRGB threshold `0.03928`, the one axe and the existing tests use) and `contrastRatio(a, b)` on opaque colours.
- [ ] `tailwindColorVars(configSource)`: regex `/['"]?([\w-]+)['"]?\s*:\s*themeColor\('(--[\w-]+)'\)/g` → `{ info: '--accent-info', … }`; throws if it finds none.
- [ ] `classColor(cls, map)`: parses `(?:bg|text|border|ring)-NAME(?:/(\d+))?` into `{ variable, alpha }` (alpha = NN/100, default 1); throws on an unknown name.

**Pair model in `tests/token-contrast.test.ts`:**

- [ ] Build `vars` from the five CSS files in the order `app/layout.tsx` imports them (read the import lines with a regex, so the order cannot drift) and `map` from `tailwind.config.ts`.
- [ ] Requirements: `TEXT = 4.5`, `NON_TEXT = 3.0` (WCAG 1.4.11 marks, focus indicators, control edges, large text), `STEP = 1.04` (app floor, not WCAG: a fill that marks hover, an open row, an inset panel, a bar track or a skeleton must differ from what it sits on at all; light `bg-surface/70` on white is about 1.06, identical colours are 1.00). Each pair declares one.
- [ ] A pair is `{ id, spec, fg, bg, on, opacity?, min }`: `fg` a Tailwind class, a CSS expression or a `lib/palette.ts` value; `bg` a bottom-to-top list of layers above the backdrop (classes or expressions, may be empty); `on` the backdrop token (`'--bg-card'`, `'--bg-surface'` for the body, `'--bg-control'`, `'--bg-selected'`); `opacity` applies `fade` to the whole element (fg and its bg) over `on`. Import palette values from `@/lib/palette` rather than copying them.
- [ ] The pair list (ids are stable; the comment beside each names the source file and line it models):

| id | models | fg | layers / backdrop | min |
|---|---|---|---|---|
| `base-ink-body`, `base-ink2-body`, `base-ink3-body` | body text | `text-ink`, `-ink-2`, `-ink-3` | on `--bg-surface` | TEXT |
| `base-ink-card`, `base-ink2-card`, `base-ink3-card` | card text | same | on `--bg-card` | TEXT |
| `base-ink3-raised` | popover text | `text-ink-3` | on `--bg-raised` | TEXT |
| `V1-focus-ring` | `focus-visible:ring-info/40` (controls.tsx, LinkChips, table, DataTable) | `ring-info/40` composited | on `--bg-card` | NON_TEXT |
| `V2-ink3-selected` | TaxPlanTimeline.tsx:248,255 | `text-ink-3` | `bg-selected` on `--bg-card` | TEXT |
| `V3-button-disabled` | controls.tsx:171 `disabled:opacity-50` (wins over `opacity-60` when loading) | `text-ink` | `bg-card` on `--bg-card`, opacity 0.5 | TEXT |
| `V3-control-disabled` | form.tsx:22 `disabled:opacity-60` | `text-ink` | `bg-control` on `--bg-card`, opacity 0.6 | TEXT |
| `V3-calendar-faded` | CoverageCalendar.tsx:28-29 `opacity-30` | `bg-success` | on `--bg-card`, opacity 0.3 | NON_TEXT |
| `V3-timeline-bar-faded` | TaxPlanTimeline.tsx:262 `opacity-60` | `bg-success` | on `--bg-card`, opacity 0.6 | NON_TEXT |
| `V4-sort-arrow` | DataTable.tsx:135 `text-ink-3/50` | `text-ink-3/50` | on `--bg-card` | NON_TEXT |
| `V4-pager-disabled` | daily-briefing/page.tsx:167 `text-ink-3/60` on `bg-surface` | `text-ink-3/60` | `bg-surface` on `--bg-card` | TEXT |
| `V6-bonus`, `V6-expense` | palette.ts `CASH_INFLOW_CATEGORY_COLOR` | palette value | on `--bg-card` | NON_TEXT |
| `V6-spend-5`, `V6-spend-6` | `SPENDING_SHARE_COLORS[4]`, `[5]` | palette value | on `--bg-card` | NON_TEXT |
| `V6-div-us`, `V6-div-none`, `V6-int-us`, `V6-int-none` | `CASH_INFLOW_SPLIT_COLOR` | palette value | on `--bg-card` | NON_TEXT |
| `V7-edge-info`, `-success`, `-warning`, `-danger` | controls.tsx:81-87 `border-<tone>/30` over `bg-<tone>/10` | `border-<tone>/30` | `bg-<tone>/10` on `--bg-card` | NON_TEXT |
| `V8-skeleton` | PageSkeleton.tsx:10,16 | `bg-surface` | on `--bg-surface` | STEP |
| `D1-info-pill-card`, `D1-info-pill-body` | controls.tsx:32, PageHeader.tsx:112 | `text-info` | `bg-info/10` on `--bg-card` / `--bg-surface` | TEXT |
| `D2-info-on-selected` | LinkChips.tsx:16 | `text-info` | `bg-selected` on `--bg-card` | TEXT |
| `D3-row-hover`, `D3-row-open` | DataTable.tsx:164,186, table.tsx:76 | `bg-surface/70`, `bg-surface/60` | on `--bg-card` | STEP |
| `D3-sidebar-hover` | Sidebar.tsx:62,86 `hover:bg-surface` | `bg-surface` | on `--bg-card` | STEP |
| `D4-inset-panel` | card.tsx `Panel`, TaxPlanTimeline.tsx:284 | `bg-surface` | on `--bg-card` | STEP |
| `D5-bar-track`, `D5-chart-cursor` | bars.tsx:11 `TRACK.surface`, charts.tsx `var(--bg-surface)` | `bg-surface`, `var(--bg-surface)` | on `--bg-card` | STEP |
| `D6-tooltip-edge` | charts.tsx:43-45 tooltip on a card | `var(--border-default)` | on `--bg-card` | NON_TEXT |
| `D9-purple-text`, `D9-series2-text`, `D9-series5-text` | brand purple and series as tooltip text | `var(--brand-purple)`, `var(--series-2)`, `var(--series-5)` | on `--bg-card` | TEXT |
| `L1-cyan-mark` | palette.ts brand cyan swatches and bands | `var(--brand-cyan)` | on `--bg-card` | NON_TEXT |
| `L2-series3`, `-series4`, `-series5` | globals.css `--series-3..5` as marks | `var(--series-N)` | on `--bg-card` | NON_TEXT |
| `L3-ink3-hover` | ink-3 on a hovered chip or row | `text-ink-3` | `bg-hover` on `--bg-card` | TEXT |
| `L4-sidebar-current` | SidebarNav.tsx:44-51, current item boundary (today the fill alone) | `bg-selected` | on `--bg-card` | NON_TEXT |

- [ ] For a fill pair (fg is a `bg-*` class or a mark colour), the ratio is fg-composited-on-backdrop against the backdrop. For a text or ring pair, it is fg composited on the flattened layers against the flattened layers. For an `opacity` pair, both sides are faded over `on` first.
- [ ] `KNOWN_FAILURES`: `Record<string, { light?: true; dark?: true }>` keyed by pair id, each entry with a comment giving the measured ratio per theme and the S1 PR expected to fix it. Fill it from the first run, not from this table. Hand-computed expectations to sanity-check against (differences under 0.05 are rounding):
  - Light fails: V1 1.84, V2 4.24, V3-button-disabled about 2.8, V4 1.98 / 2.26, all eight V6 (1.17–2.10), all four V7 (about 1.7–1.9), V8 1.00, D6 1.43, D9-series2 3.20, D9-series5 2.69, L1 1.84, L2 2.82 / 2.17 / 2.69, L3 4.29, L4 1.15. Light passes: D1 (4.94 card, 4.55 body), D2 4.91, D3–D5 (1.05–1.08, over STEP), D9-purple 4.57.
  - Dark fails: V1 1.94, V2 3.94, V4 2.43 / 2.88, V6 except `spend-6` and `div-us` (3.16), all four V7, V8, D1 4.38, D2 3.68, D3/D4/D5 1.00, D6 1.60, D9 purple 3.35 / series-2 3.95 / series-5 3.89, L4 1.38. Dark passes: base pairs, L1 8.34, L2, L3 4.83. `V3-button-disabled` lands at about 4.50 in dark; record whichever side the exact value falls on (the computation is deterministic).
  - V3 note in the comment: WCAG 1.4.3 exempts disabled controls; the pair is kept because S1 replaces opacity with disabled tokens and wants the number to move.
- [ ] Tests:
  - `the kit's two dark blocks agree`: for `jhp-app-theme.css` and `globals.css`, `systemDark` equals `dark` declaration by declaration (catches a half-edited override).
  - `every pair resolves in both themes`: no throw, every ratio finite, between 1 and 21.
  - `no pair fails outside KNOWN_FAILURES`: one assertion message listing every new failure as `id theme ratio < min`.
  - `KNOWN_FAILURES holds only real failures`: a listed pair/theme that now passes fails the test with `id theme now passes at X; remove it from KNOWN_FAILURES`. Every key in `KNOWN_FAILURES` is a pair id.
  - Helper unit tests in the same file: `#fff` vs `#000` is 21; `parseColor('#0B6E99')`; `color-mix(in srgb, #000 50%, #fff)` → `#808080` (±1); `color-mix(in srgb, var(--x) calc(0.1 * 100%), transparent)` → alpha 0.1; a 50% black layer over white → `#808080`; `var()` cycle throws; `linear-gradient(…)` throws; `classColor('bg-info/10', map)` → `{ variable: '--accent-info', alpha: 0.1 }`; `classColor('text-warning', map).variable` is `--accent-warning-text`.
- [ ] Run `pnpm exec tsx --test tests/token-contrast.test.ts`; delete one `KNOWN_FAILURES` entry and confirm the test fails naming it; add a fake entry for a passing pair and confirm the ratchet message; restore. Run `pnpm typecheck`, lint, `node scripts/ui-guardrails.mjs` (the new `lib/contrast.ts` must add no G15 hit: it holds no sentences), full `pnpm test`.
- [ ] Commit: `test(ui): check token contrast in light and dark with a ratchet`

---

### Task 3: New guardrails with a baseline (PR S0-3)

**Files:**
- Modify: `scripts/ui-guardrails.mjs`
- Modify: `scripts/ui-guardrails.baseline.json` (today `{}`; regenerated)
- Modify: `tests/ui-guardrails.test.ts`

**Background (verified at `0fd07b1`):** the highest check is G16 `bare-chip-label` (`findBareChipLabel`); G7 is retired. Checks live in `CHECKS` (around line 1069), each `{ code, id, title, roots?, exclude?, include?, group?, find }`; `roots` default `['app', 'components']`; `exclude` holds exact paths; `include` a regex. Helpers to reuse: `stripComments`, `hit(file, line, snippet)`, `eachLine`, `CLASS_NAME_LITERAL`, `STRING_LITERAL`, and the tag-reading idiom in `findBareFootnote` (from `<p ` to the first `>` not preceded by `=`). Today every check reports 0 hits, so the baseline is empty. The default roots include `components/studio-ui/` (kit copies); no current check hits them, but the new ones would.

**Steps:**

- [ ] Read `scripts/ui-guardrails.mjs` and `tests/ui-guardrails.test.ts` in full. Change nothing about G1–G16 except G11 and G14 below.
- [ ] Runner: let an `exclude` entry that ends in `/` exclude every path under it. Add `const KIT_COPIES = ['components/studio-ui/']` and put it in `exclude` for G17–G29. Add a shared `tagsOf(text, tagPattern)` helper extracted from `findBareFootnote`'s idiom that yields `{ index, line, tag, className }` (`className` = the `CLASS_NAME_LITERAL` capture or `null`); refactor `findBareFootnote` to use it only if its tests stay green unchanged. A class token test is always whole-token: `(?:^|[\s"'\`])(?:[\w-]+:)*TOKEN(?![\w-])` so variant prefixes count and `bg-surface-x` does not.
- [ ] Add the checks below. Each is an exported `find…` function, appended to `CHECKS` in this order. Expected counts are from the spec's audit at `0fd07b1`, as orders of magnitude; a total off by more than about 50% means the rule is wrong or the tree moved, so read the hits before baselining.

| code | id | exported function | rule | allowed (excluded) files | expected |
|---|---|---|---|---|---|
| G17 | `raw-button` | `findRawButton` | every `<button` followed by whitespace, `>` or `/` | `components/controls.tsx`, `components/HelpPopover.tsx`, `app/global-error.tsx`, kit | about 13 |
| G18 | `raw-form-control` | `findRawFormControl` | every `<input`, `<select`, `<textarea` tag; an `<input` whose tag contains `type="hidden"` (or `type='hidden'`) is not a hit; snippet starts with the tag name | `components/form.tsx`, `app/global-error.tsx`, kit | input 6, select 5, textarea 3 |
| G19 | `raw-table` | `findRawTable` | every `<table` | `components/table.tsx`, kit | about 10 |
| G20 | `raw-details` | `findRawDetails` | every `<details` | `components/OperatorDetails.tsx`, kit (S2's Disclosure file joins this list in its own PR) | about 34 |
| G21 | `raw-label` | `findRawLabel` | every `<label` | `components/form.tsx`, kit | about 70 |
| G22 | `surface-fill` | `findSurfaceFill` | every class token `bg-surface` (any variant prefix, any `/NN`) in a string literal, and every `var(--bg-surface)` in a string literal. Rationale (put it in the doc comment): the body paints `--bg-surface` from `styles/globals.css`, so any TSX use is a fill on top of something, almost always a card, and dark kit v3 makes `--bg-surface` equal `--bg-card` (contrast 1.00): row hover, open rows, insets, bar tracks, chart cursors, neutral badges, skeletons. One rule, no component-tree inference | kit | about 40 |
| G23 | `faded-state` | `findFadedState` | class tokens `opacity-N` and `opacity-[…]` with any variant prefix (`disabled:`, `group-hover:`), except `opacity-0` and `opacity-100` (show/hide, not fading); and `text-ink/NN`, `text-ink-2/NN`, `text-ink-3/NN` | kit | about 8 |
| G24 | `faint-focus-ring` | `findFaintFocusRing` | class token `ring-info/NN` with any variant prefix (covers `ring-info/40` and form.tsx's `ring-info/30`); the kit's `--focus-ring` is the replacement | kit | about 17 |
| G25 | `self-styled-link` | `findSelfStyledLink` | an `<a ` or `<Link ` tag whose `className` literal holds a colour token `text-(info|ink|ink-2|ink-3|success|warning|danger)` or `underline` (with any variant, e.g. `hover:underline`); a className built by `clsx` is not read | `components/controls.tsx` (TextLink, Button href), `components/LinkChips.tsx`, `app/layout.tsx` (skip link), kit | about 41 |
| G26 | `self-sized-heading` | `findSelfSizedHeading` | an `<h2 ` or `<h3 ` tag whose `className` literal holds a size token `text-(micro|label|caption|body|body-lg|title|metric|hero-sm|hero|role-…|[…])` | `components/metric.tsx` (SectionHeading), `components/card.tsx` (Card title), `components/PageHeader.tsx`, kit | about 15–17 |
| G27 | `hand-built-box` | `findHandBuiltBox` | a `<div `, `<section ` or `<aside ` tag whose `className` literal holds all three: a `rounded` or `rounded-*` token, a `border` or `border-line*` token, and a `p-N`, `px-N` or `py-N` token | `components/card.tsx`, kit | about 10–12 |
| G28 | `inline-swatch` | `findInlineSwatch` | a `<span ` tag with `style={{ background:` or `style={{ backgroundColor:` (not `backgroundImage`) whose `className` literal holds `rounded-pill` or `rounded-full` | kit | about 7 |
| G29 | `card-margin` | `findCardMargin` | a `<Card` tag (followed by whitespace or `>`) whose `className` literal holds a bare `mb-5` or `mt-5` token (no variant prefix) | kit | about 76 |

- [ ] Widen **G11 `bare-footnote`** (keep id, code and the `components/metric.tsx` exclusion): besides `<p` with `text-ink-3`, a hit is a `<div ` or `<span ` tag whose `className` literal holds `text-ink-3`, a small size (`text-caption`, `text-label` or `text-micro`) and `leading-relaxed`, and holds none of `flex`, `inline-flex`, `grid` (layout containers are not footnotes). This set was about 16 extra hits at `0fd07b1` with no noise in a read of twelve. Update the doc comment.
- [ ] Widen **G14 `form-page-polls`** (keep id, code, route grouping and reporting line): a file "submits" when it contains `<SubmitButton` or `<ConfirmSubmitButton` (today's rule), or it contains a mutating `<form` tag (a tag with `action={…}`, `method="post"` or `onSubmit=`, and without `method="get"`) and the same file contains `type="submit"` on a `<button` or `<Button` tag, or a `<button` tag with no `type` attribute (an untyped button in a form submits). A GET form stays exempt, as the comment explains today. Update the comment's blind-spot paragraph: forms rendered by shared components under `components/` (KrOverseasStockTax, CrossBorderSaleTax, InvestmentTaxReserve, TaxPlanTimeline, SpendingOwnerReview) are still not seen.
- [ ] Tests in `tests/ui-guardrails.test.ts`, following the existing style (import the `find…` function, assert hits and lines). Per check, at least:
  - G17: planted `<button type="button" onClick={x}>`; negatives `<Button>`, `<ButtonGroup>`, `'<button'` inside a comment.
  - G18: planted `<input name="q" />`, a multi-line `<input\n  name="a"\n/>`, `<select>`, `<textarea>`; negatives `<input type="hidden" name="id" value={id} />` and `<Input />`, `<Select>`.
  - G19–G21: planted raw tag; negatives `<Table>`, `<OperatorDetails>`, `<Label>`, `<labelText>` (no false prefix hit).
  - G22: planted `className="hover:bg-surface"`, `'bg-surface/60'`, `background: 'var(--bg-surface)'`; negatives `bg-surface-raised` (hypothetical token), `bg-card`, `--bg-surface` inside a comment.
  - G23: planted `disabled:opacity-50`, `opacity-60 group-hover:opacity-85`, `text-ink-3/50`; negatives `opacity-0`, `group-hover:opacity-100`, `text-info/10` (tone tint, not an ink fade), `bg-ink/5`.
  - G24: planted `focus-visible:ring-info/40`; negatives `ring-info`, `ring-2`.
  - G25: planted `<Link href="/x" className="text-info hover:underline">`, `<a className="underline">`; negatives `<TextLink href="/x">`, `<Link href="/x" className="block">`, `<a className={clsx(...)}>`.
  - G26: planted `<h3 className="text-caption font-medium">`; negatives `<h3 className="mt-2">`, `<SectionHeading>`.
  - G27: planted `<div className="rounded-md border border-line-subtle p-4">`; negatives the same without padding, `<Card>`, `<div className="rounded-pill bg-info">`.
  - G28: planted `<span className="h-2 w-2 rounded-pill" style={{ backgroundColor: color }} />`; negatives `style={{ backgroundImage: 'var(--gradient-mini)' }}`, a bar `<div style={{ background: c, width }}>`.
  - G29: planted `<Card className="mb-5">`, `<Card title={t} className="mt-5 lg:col-span-2">`; negatives `<Card className="sm:mb-5">`, `<CardRow className="mb-5">`.
  - G11 widened: planted `<div className="mt-3 text-label leading-relaxed text-ink-3">`; negatives the same with `flex`, and `<span className="text-label text-ink-3">` without `leading-relaxed`; all existing G11 tests unchanged.
  - G14 widened: planted route with `<form action={save}>` + `<button type="submit">` and no `autoRefresh={false}` → one hit; `<form action={save}>` + untyped `<button>` → one hit; negatives the same with `method="get"`, the same with `autoRefresh={false}` in a sibling file; all existing G14 tests unchanged.
  - Runner: an `exclude` entry ending in `/` excludes a nested path (export the path filter as a function, e.g. `isExcluded(rel, exclude)`, and test it).
- [ ] Run `node scripts/ui-guardrails.mjs` and read the summary lines. Spot-check ten hits each for G20, G21, G22, G25, G29 and every hit for G17, G18, G26, G27, G28: if more than one in ten is not the pattern, tighten the rule and add the noise case as a negative test.
- [ ] Run `node scripts/ui-guardrails.mjs --update-baseline`, then run it again and confirm `git diff --stat` shows no further change and exit 0. Do not lower or hand-edit any count.
- [ ] Record in the report (for the PR body) one line per check: `Gnn id: total in files`, including G11 and G14 before and after widening. Totals only, no file contents.
- [ ] Run `pnpm exec tsx --test tests/ui-guardrails.test.ts`, `pnpm typecheck`, lint, full `pnpm test`.
- [ ] Commit: `chore(ui): count raw elements, surface fills and faded states in the guardrails`

---

### Task 4: Correct docs/ui-guide.md (PR S0-4)

**Files:**
- Modify: `docs/ui-guide.md`
- Modify: `tailwind.config.ts` (the top comment only; no code)

**Background (verified at `0fd07b1`; re-read each before editing, line numbers drift):**
- Line ~418–419: "Colours are tokens (`text-ink-3`, `bg-surface`, `border-line`) bound to CSS variables in `styles/jp-theme.css`." False: colour tokens come from the kit copy `styles/jhp-app-theme.css` (kit v3, read-only); app additions are `--series-1..8` in `styles/globals.css`; `styles/jp-theme.css` holds aliases and type classes only; `tailwind.config.ts` binds names through `themeColor()` (`color-mix`, so `/NN` works on a `var()` colour).
- Lines ~440–447 "Warning contrast": says `--accent-warning` is `#8F570A`. Actual: `--accent-warning` is `#BA7517` light / `#FFA344` dark (fills, dots, borders); `--accent-warning-text` is `#8F5A0E` light / `#FFA344` dark, and Tailwind's `warning` maps to `--accent-warning-text`. Hand-computed ratios for the text token (recompute with `lib/contrast.ts` from S0-2 and use those): light 10% pill on surface 4.66, pill on card 5.04, plain on card 5.77, plain on surface 5.34; dark pill 6.32, plain 7.72. The test `the warning token clears AA inside its own pill` (`tests/ui-primitives.test.ts`) still exists and reads `--accent-warning-text`.
- Lines ~449–453 "Already decided": "there are no dark tokens (decision 8)". Superseded: kit v3 ships dark (guidelines §10, D7: `prefers-color-scheme` plus `data-theme`, dark surface `#252525`; D25 surfaces and boundaries), and the app renders `data-theme` from the shared `jhp_theme` cookie.
- Lines ~496–500: "`styles/jp-theme.css` is shared with `nextjs-react-notion-x`" and two items "waiting on that decision". False: the file is this app's own copy (sibling projects hold diverged copies; nothing is shared at runtime). Both waiting items are done: `--text-tertiary` is `#72716B` (in the kit now), and `.t-emph-gradient` is solid `var(--accent-info)`, not a gradient-clipped `h1`. `tailwind.config.ts` lines 3–4 repeat the "copied from nextjs-react-notion-x so both projects share" claim.
- The guardrail table (~line 527) lists G1–G15 and omits G16 `bare-chip-label` (which exists in `CHECKS`).
- Lines ~120–126 tell readers to import primitives from `@/components/ui`; guidelines D22 asks React apps to take primitives from the kit's `react/ui.tsx`. The decision belongs to S5. Do not change that rule.

**Steps:**

- [ ] Read `docs/ui-guide.md` in full, `scripts/ui-guardrails.mjs` `CHECKS`, `scripts/ui-routes.mjs`, `tests/token-contrast.test.ts`, `styles/jhp-app-theme.css` lines 53–194, `styles/jp-theme.css` `.t-emph-gradient`.
- [ ] "Type and colour": rewrite the "Colours are tokens…" sentence per the background. Add a short "Light and dark" paragraph after it: every page must read in both themes; the kit defines both; a fill that marks a state on a card must not be `bg-surface` (dark `--bg-surface` equals `--bg-card`; G22 counts them; S1 assigns roles); `tests/token-contrast.test.ts` computes WCAG contrast for the token pairs the app combines in both themes, compositing `/NN` tints onto their real backdrop, with `KNOWN_FAILURES` as a ratchet: a new failure fails, and a fixed pair must be removed from the list in the same PR.
- [ ] "Warning contrast": correct the token names, hex values and ratios per the background (use your recomputed numbers), keep the test names and the "do not lighten the token" advice.
- [ ] "Already decided": replace the decision 8 clause with "dark mode is supported (decision 8 is superseded by kit v3: guidelines §10, D7, D25)"; keep decisions 7 and 10 as they are.
- [ ] Replace the jp-theme paragraph (~496–500) with one or two sentences: `styles/jp-theme.css` is this app's own file (sibling apps hold diverged copies; nothing is shared), so change it here; colour tokens belong to the kit copy, which is never edited (put app tokens in `styles/globals.css`). Remove the two "waiting" items. Fix the `tailwind.config.ts` top comment to say the utilities bind to the theme kit's CSS variables (`styles/jhp-app-theme.css`, plus app tokens in `styles/globals.css`); comment only.
- [ ] After the primitives import paragraph (~120–126), add one sentence, without changing the rule: "Guidelines D22 asks React apps to take these primitives from the kit's `react/ui.tsx`; reconciling this app's primitives with it is decided in phase S5 of the third refactor. Until then the rule above stands."
- [ ] "The guardrail baseline": add rows for G16 `bare-chip-label` and G17–G29 with one plain line each (what it catches and what to use instead: `Button`/`SubmitButton`, `Input`/`Select`, `Table`/`DataTable`, the coming `Disclosure`, `Field`, a role token instead of `bg-surface`, a disabled token instead of opacity, the kit focus ring, `TextLink`, `SectionHeading`, `Card`/`Panel`/`Callout`, the coming `Swatch`, Card spacing), and say G11 now also reads `<div>`/`<span>` footnotes and G14 any mutating form with a submit control. Add one paragraph naming each raw-element check's allowed primitive files, and that `components/studio-ui/` is never scanned by G17–G29. Keep the baseline rules text as it is.
- [ ] "Accessibility and phone width": state that `ui:a11y`, `ui:mobile` and `ui:shape` run each route in light and dark (`--theme light|dark|both`, default both; dark sets `colorScheme` and the `jhp_theme` cookie) from the shared route list, and that "zero violations" means in both themes. Fix the sentence "The a11y and mobile audits cover `/net-worth` and `/pension`…" so it no longer implies a hand list. "Never point any of this at real data": add `page-shape` to the list of scripts.
- [ ] Do not touch "The screenshot net" (S0-1 updated it) beyond fixing a sentence that now contradicts the sections above.
- [ ] Check every hex value, file name, test name and check id you wrote against the source with a grep. Run `pnpm typecheck` (the comment edit), `node scripts/ui-guardrails.mjs`, `pnpm exec tsx --test tests/token-contrast.test.ts tests/ui-routes.test.ts`.
- [ ] Commit: `docs(ui): correct stale theme statements and list the new guardrails`
