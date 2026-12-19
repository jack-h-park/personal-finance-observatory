# GUI Refactor 3, S5: Studio Kit Primitives Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. Each task below is handed to a separate implementer and is self-contained.

**Goal:** Bring the app in line with Studio guideline D22: the UI primitives the kit owns (button, icon button, field, badge, status line, inline confirmation, skeleton, disclosure, segmented control) come from the kit's `react/ui.tsx` and `jhp-ui.css`, not from app-written look-alikes. The app already carries byte-identical copies of the kit (`components/studio-ui/*`, `lib/studio-ui/*`, `styles/jhp-*.css`), but nothing imports `components/studio-ui/ui.tsx`, and the app's own primitives serve about 300 call sites. S5 turns each app primitive into a thin local wrapper over its kit counterpart, so the call sites stay as they are, and proposes the kit extensions the rest needs.

**Architecture:** Two repositories. Task 1 is one pull request in `jack-h-park/workspace-governance` that extends the kit (a new `ui-version` 3). Tasks 2 to 4 are stacked app PRs that move the primitives that fit the kit as it is today. Task 5 is gated on Task 1: it copies the released kit files unchanged into the app and moves the rest, as stacked sub-PRs, then points `docs/ui-guide.md` at the kit. Every app primitive keeps its name, its import path (`@/components/ui` and the files the guide lists) and its props, so no call site changes unless a task lists it.

**Tech Stack:** Next.js 15 app router, React 19 (server components plus `'use client'` islands), Tailwind 3.4, `node:test` through `tsx --test`, `scripts/ui-guardrails.mjs`, the S0 screenshot net (`scripts/ui-routes.mjs`, `ui:snap`, `ui:compare`, `ui:a11y`, `ui:mobile`, `ui:shape`). Task 1 adds Python (`pytest`), the kit's Vitest suite (`scripts/ux/test-react-kit.sh`) and `scripts/ux/check_conformance.py` / `check_contrast.py` in the governance repo.

**Spec:** The third GUI refactoring plan (2026-12-10), section "Shared component consistency", subsection "Differences from the shared kit (D22)" (the per-primitive gap table and the nine kit extensions it names), and the S5 row of its phase table: (1) kit extension proposal in workspace-governance, (2) IconButton, SegmentedControl, Skeleton, (3) Badge with a full-screen screenshot review, (4) Button and its wrappers, (5) the rest, after the kit extension lands. Prerequisites: S1 and the kit decision. Done when the conformance check passes and the app guide points at the kit. Kit sources of truth: `workspace-governance` `origin/main` at `00aa41d` (`docs/ux/README.md`, `guidelines.md` D22–D26, `architecture.md` "Changing the kit" and "React console kit", `refactor-prompts.md` §11 and §14, `kit/react/ui.tsx` at `ui-version: 2`, `kit/jhp-ui.css`, `scripts/ux/check_conformance.py`, `tests/test_ux_kit_ui_css.py`, `tests/ux/react/ui.test.tsx`). The app is on kit v4 (PR #589). Every app path and count below was checked on `main` at `141b3b55`; line numbers drift, so match on the quoted string.

**Owner rulings (2026-12-15; see the `gui-refactor-3-decisions` memory):**

- **Q7** Kit primitives move in steps: the five that fit now go first, the rest after the kit is extended, each behind a local wrapper so the ~300 call sites stay unchanged.
- **Q8** Badges take the kit look: transparent fill with a border.

## What the code says (verified on `141b3b55`)

- `components/studio-ui/ui.tsx`, `console.tsx`, `display-settings.tsx`, `studio-app-bar.tsx`, `lib/studio-ui/format.ts`, `lib/studio-ui/preferences.ts` and `styles/jhp-app-theme.css`, `jhp-ui.css`, `jhp-nav.css` are byte-identical to the governance kit. `ui.tsx` is imported by nothing; `console.tsx` already supplies `PageHeader`, `EmptyState` and `FilterBar`.
- `check_conformance.py --app "Personal Finance Observatory" --verbose` (run from `origin/main` of governance) passes every check today, including `ui-kit` (a byte compare only). Its one notice: `navigation: bundled directory v3, canonical v4`. The check does not measure whether the kit primitives are used, which is why this plan adds an app-side guardrail (G30).
- `kit/react/ui.tsx` starts with `"use client"`. Everything it exports is a client reference in a server component: a server component may render `<Badge>` with element children, but it cannot pass a function (an `onChange`, a render prop, a `Link` component) to it, and it cannot call a non-component helper exported from it.
- `app/layout.tsx` imports `jhp-app-theme.css`, `jhp-ui.css`, `jp-theme.css`, `globals.css`, `jhp-nav.css` in that order, and `globals.css` opens with `@tailwind base`. Tailwind 3.4's preflight is unlayered and ships `button, [type='button'], [type='reset'], [type='submit'] { background-color: transparent; background-image: none; }`. `[type='button']` has the same specificity as `.jhp-btn` and loads later, so **every kit button rendered today would lose its fill** (the default button's card fill, the primary button's brand blue). Nothing shows it yet because no kit button is rendered.
- `@types/react` 19 does not add `ref` to a function component's props. The kit's `Button` and `IconButton` prop types have no `ref`, so a wrapper cannot pass one to them without a type error.

**Call sites** (JSX openings in `app`, `components`, `lib`; a wrapper's own use of a primitive counts once):

| App primitive | Opens | Files | Notes |
|---|---|---|---|
| `Badge` | 145 | 41 | props are only `tone` and `children` at every site; the source counted 134 |
| `Button` | 23 (+2 in wrappers) | 18 | `size="md"` 9; default `sm` 10; `variant="link"` 2; `href` 2 (both `sm`) |
| `SubmitButton` | 20 | 9 | `size="md"` 6, `sm` 14 |
| `ConfirmSubmitButton` | 5 | 1 | all `sm`; `app/rebalance/proposals/[id]/page.tsx` |
| `SegmentedControl` | 2 | 1 | `components/LanguageSwitcher.tsx`, string labels |
| icon-only raw `<button>` | 2 | 1 | `components/Sidebar.tsx` drawer open and close, each allowed under G17 "S5 moves it to the kit IconButton" |
| `PageSkeleton` | 1 | 1 | `app/loading.tsx` |
| `Disclosure` | 36 | 24 | variants: plain 14, link 9, boxed 6, row 4, card 3 |
| `OperatorDetails` | 6 | 4 | a `Disclosure variant="boxed"` |
| `FormError` | 9 | 6 | a `Callout tone="danger" emphasis="strong" role="alert"` |
| `Callout` | 27 | 12 | 12 carry a `role` |
| `LabeledControl` / `Field` | 70 / 36 | 19 / 3 | plus `Input` 42, `Select` 34, `Checkbox` 16, `Textarea` 3 |
| `LinkSegmentedControl` | 13 | 8 | plus `TrendRangeLinks` 3, a server component of links |

## Primitive mapping

Category **a**: fits the kit as it is now, so the app component becomes a thin wrapper over the kit component in Tasks 2 to 4. Category **b**: needs the kit extension of Task 1 first (Task 5). Category **c**: stays local, with the reason.

| App component | Kit component | Cat. | Call sites | Visible change | Task |
|---|---|---|---|---|---|
| `IconButton` (new wrapper; replaces 2 raw buttons) | `IconButton` + `.jhp-btn--ghost` | a | 2 | drawer icons in primary ink, a control edge on hover | 2 |
| `SegmentedControl` | `SegmentedControl` | a | 2 | native radios in a wrapping row, 36px options, 14px text; arrow keys change the value | 2 |
| `PageSkeleton` | `Skeleton` | a | 1 | route loading shows four shimmer lines in place of the header, hero and card blocks | 2 |
| `Badge` | `Badge` | a | 145 | Q8: transparent fill, a full-accent border, 12px text | 3 |
| `Button` `size="md"` (solid, outline neutral or danger, ghost) | `Button` (`primary`, default, `danger`, `ghost`) | a | 9 + 6 through `SubmitButton` | 44px tall, 10px radius; solid becomes brand blue (ruling R11) | 4 |
| `Button` `size="sm"` | `Button size="sm"` (K1) | b | 10 + 14 through `SubmitButton` | 32px kit compact button | 5a |
| `Button href` | `.jhp-btn` classes on the app's `Link` (K3) | b | 2 | kit compact look | 5a |
| `Button variant="link"` | none | c | 2 | none. It is `TextLink`'s action look on a `<button>`, and `TextLink` is app-local (the kit has no link primitive), so the two must stay one recipe | – |
| `ConfirmSubmitButton` | `ConfirmButton` with `submit` (K4) | b | 5 | in-place question with Confirm and Cancel; no 6-second timeout (guidelines §5 forbids one) | 5b |
| `Disclosure`, `OperatorDetails` | `Disclosure` with `id` and `variant` (K6) | b | 36 + 6 | kit chevron and summary type; see Task 5c's mapping | 5c |
| `FormError`; a `Callout` with `role="status"` or `role="alert"` | `StatusLine` with node text (K5) | b | 9 + 12 | kit status line: icon, accent bar, card fill | 5d |
| `Callout` without a role | none | c | 15 | none. It is an explanatory content box (soft, strong, rule and page emphases), not a notice; D22 does not list content boxes, and `Card` and `Panel` stay local for the same reason | – |
| `LabeledControl`, `Field`, `Input`, `Select`, `Textarea`, `Checkbox`, `CheckField`, `CompactCheck` | `Field` with element children (K7), `Input`, `Select`, `Textarea`, `Check` (K8) | b | about 200 | kit label and control boxes (owner question QB) | 5e |
| `LinkSegmentedControl`, `TrendRangeLinks` | `.jhp-segmented` link classes (K3) | b | 13 + 3 | kit segmented look as links | 5f |
| `Tabs`, `PageTabs`, `TextLink`, `LinkChips`, `ChipGroup` | none | c | 3, 23, 134, 3 | navigation and link patterns; D22 lists none of them | – |
| `Card`, `Panel`, `MetricHeroCard`, `HeroFigure`, `Table`, `DataTable`, `Swatch`, `HelpPopover`, the chart and bar components | none | c | – | content and data-display components, not D22 primitives; `HelpPopover` is a domain control (inline help at text size) | – |
| `PageHeader`, `EmptyState`, `FilterBar` | `console.tsx` | done | – | already the kit's | – |
| `AutoRefresh` toggle, `TaxPlanTimeline` month tile | none | c | 1, 1 | domain controls (a status readout that toggles; a chart bar tile with `aria-pressed`); they keep their G17 allow markers, with the reason updated | 2 |

**The five that fit now.** The owner's count of five holds, with one qualification: IconButton, SegmentedControl, Skeleton and Badge fit completely, while Button fits only for `size="md"` (15 of the 48 Button-family sites), because the kit has no compact size. The app's default size is `sm`, so the rest of Button waits for K1 (Task 5a). If Task 1 has merged and been released before Task 4 starts, Task 4 takes Task 5a's steps as well (ruling R10).

## Rulings made in this plan

Each ruling binds the implementers. If the owner overturns one, the controller adjusts the affected task before it starts.

- **R1. Wrappers stay where the primitives live.** `Badge`, `Button`, `SegmentedControl` and the new `IconButton` live in `components/controls.tsx`, `PageSkeleton` in its own file, and so on, so every import path stays. Rationale: the barrel `components/ui.tsx` and the guide's import paragraph stay true.
- **R2. A wrapper keeps its app API exactly, and narrows a type only where `tsc` proves no call site uses the dropped part.** Rationale: Q7's "call sites unchanged", with the type checker as the proof.
- **R3. Kit primitives reach app code only through the wrappers.** New counted check **G30 `kit-bypass`** (0, pinned, `allow: true`): an import from `@/components/studio-ui/ui`, or a string literal holding a kit primitive class (`jhp-btn`, `jhp-badge`, `jhp-segmented`, `jhp-skeleton`, `jhp-status`, `jhp-field`, `jhp-input`, `jhp-check`, `jhp-disclosure`, `jhp-confirm`, `jhp-dialog`), outside the wrapper files. Rationale: one place per primitive to change when the kit moves, the same reason G17 to G29 exist.
- **R4. Kit copies are pinned by hash.** `tests/kit-copies.test.ts` records the SHA-256 of every kit copy and its version header. The only sanctioned change is copying a released kit file unchanged from governance `origin/main`, in its own commit that updates the pins. Rationale: the conformance check runs outside CI, and an edit to a copy should fail here first.
- **R5. Preflight loads before the kit.** `@tailwind base` moves out of `styles/globals.css` into a new `styles/tw-base.css`, imported in `app/layout.tsx` after `jhp-app-theme.css` and before `jhp-ui.css`; `globals.css` keeps `@tailwind components` and `@tailwind utilities`, which still load after the kit. Rationale: the kit then wins its ties with preflight (`[type='button']`), and a utility passed for placement still wins over a kit class. Reordering is not an edit to a kit copy, and architecture.md only requires `jhp-ui.css` after the theme. The move lands as its own commit with a screenshot compare showing no change. The order lives in one entry, `styles/app.css`, whose `@import` list is the six files in this order; `app/layout.tsx` imports only that entry. Six separate imports in the layout did not hold: Next.js orders the chunks of separately imported global stylesheets by its own rules, and a production build served the utilities chunk before the kit, so `.lg:hidden` lost to `.jhp-btn` on desktop.
- **R6. A wrapper passes Tailwind classes to a kit component for placement only** (margins, position, display at a breakpoint, width in a parent's layout), never a property the kit class sets (padding, height, font, colour, border, radius). Rationale: utilities load after the kit and would win silently (the recurring "two utilities on one element" trap, across two stylesheets).
- **R7. `SegmentedControl`** takes `name` from `useId()`, and its option `label` narrows from `ReactNode` to `string` (both sites pass strings). Its semantics change from `aria-pressed` buttons to native radios, so arrow keys move the choice and each move persists it and refreshes the route. Accepted: that is the kit's native behaviour, and the sites have two or three options.
- **R8. `PageSkeleton` renders one kit `Skeleton`** with four lines, labelled by `common.loading`, and drops its header, hero and card blocks. Rationale: one loading look across Studio apps (D22). The block shapes cannot be drawn with the kit primitive, and several `role="status"` regions on one page would be worse.
- **R9. No kit `--accent-info-text` token in S5.** Dark kit info text (`#529CCA`) measures 5.09:1 on `--bg-card` and 4.51:1 on `--bg-hover`, but 4.17 to 4.39:1 on a 10% tone tint and 3.68:1 on `--bg-selected`. No badge sits on a tint or a selected fill today (checked: no `Badge` inside a strong `Callout` or a `bg-selected` element; the one inside a `Panel` sits on a sunken fill). Task 3 pins the backdrops a badge may sit on in `tests/token-contrast.test.ts`, and the guide records the rule. The app's `--accent-info-text` stays an app token (`jp-theme.css`) and a kit candidate.
- **R10. Button moves in two steps.** Task 4 routes `size="md"` (solid, outline neutral, outline danger, ghost) to the kit and leaves `size="sm"`, `href` and `variant="link"` on the local markup, pinned by golden output. Task 5a moves `sm` and `href` after K1 and K3. If Task 1 is released before Task 4 starts, Task 4 includes 5a. Rationale: `sm` is the app's default and is used in dense rows; drawing it 44px tall would break those rows.
- **R11. `variant="solid"` maps to the kit's `primary` (brand blue fill, brand-blue-ink text); outline neutral maps to the kit default; outline danger to `danger`; ghost to `ghost`.** Rationale: D22 makes the kit's button the Studio button, and Q8 already chose the kit look over the app's for badges. This changes the app's black primary buttons to brand blue, so the controller confirms it with the owner before Task 4 merges (question QA).
- **R12. `Button` `tone` narrows to `'neutral' | 'danger'`.** Info, success and warning outlines have no kit form and no call site; `app/error.tsx`'s `tone="info"` on a solid button already draws nothing (solid ignores tone) and is removed. Rationale: no silent remap.
- **R13. Busy state needs no kit change.** The wrapper passes `disabled={disabled || loading}` and `aria-busy={loading || undefined}`; the kit's `Button` forwards both, and `.jhp-btn:disabled` draws the busy look. The source's "button pending state" extension is dropped.
- **R14. `Button variant="link"` stays local** (category c above).
- **R15. Callouts:** `FormError` and every `Callout` with `role="status"` or `role="alert"` become kit `StatusLine`s in Task 5d; a `Callout` without a role stays local (category c above).
- **R16. The source's ninth extension, a static table, is not proposed.** Tables are not a D22 primitive; `Table` and `DataTable` stay local. If a second app needs one, it goes through governance on its own.
- **R17. Link-shaped primitives come from the kit as classes, not React.** A server component cannot pass next/link's `Link` to a client module, and a plain `<a>` would lose client navigation. So K3 documents `class="jhp-btn …"` on a link (which the CSS already supports) and adds `.jhp-segmented__link`. The app's wrappers render `Link` with those classes. D22 allows "the same classes from `kit/jhp-ui.css`".
- **R18. The bundled service directory moves to v4 in Task 2**, as the source plan placed it in S5 (2). It is a straight copy of `tailnet-gateway` `service-directory.json` and adds one app to the switcher.
- **R19. The `AutoRefresh` pause toggle and the `TaxPlanTimeline` month tile stay raw buttons**, with their G17 markers reworded to name the domain-control reason and drop "S5 decides".
- **R20. `ConfirmSubmitButton` becomes the kit's in-place confirmation (Task 5b).** The 6-second disarm timer goes, because guidelines §5 forbids a time limit on a confirmation (WCAG 2.2.1). The form guard against submissions with no submitter stays, in the wrapper.
- **R21. The governance change is one release, `ui-version: 3`, for `ui.tsx` and `jhp-ui.css` together**, with no `kit-version` bump (no theme value or token changes; architecture.md step 3). `check_conformance.py` learns to read `ui-version`, so a copy one version behind becomes a notice, not a finding.

## Owner questions

Neither blocks starting. Each has the default this plan follows; the controller confirms before the PR that applies it merges.

- **QA (before Task 4 merges).** The app's solid buttons are black (`bg-ink`). The kit's primary button is brand blue. Default: take the kit look (R11), as Q8 did for badges. Alternative: keep black primaries through a local modifier, and record an exception to D22 in the app guide.
- **QB (before Task 5e starts).** The app's stacked field label is an uppercase 11px tertiary caption ("caps"). The kit's `Field` label is 14px medium primary ink, and kit controls are 44px (32px compact). Default: take the kit label and controls, which makes forms visibly taller. Alternative: keep the caps label as an app exception (D22 allows app-local pieces only for domain controls, so this exception needs the owner's word).

## Global Constraints

These bind every app task (Tasks 2 to 5). Task 1 has its own list.

- Worktree: the per-PR worktree the controller gives you.
- Never use the Fable model. Do not dispatch subagents at all.
- **Never edit kit copies:** `styles/jhp-app-theme.css`, `styles/jhp-ui.css`, `styles/jhp-nav.css`, `components/studio-ui/*`, `lib/studio-ui/*`. The only sanctioned change is to copy a released kit file unchanged from governance `origin/main` (`git -C ~/workspace/common/workspace-governance fetch -q origin && git -C ~/workspace/common/workspace-governance show origin/main:docs/ux/kit/<path> > <app path>`), in a commit of its own that also updates the pins in `tests/kit-copies.test.ts` (R4). Never read governance rules from its working tree; it may be behind.
- **Wrappers keep call-site APIs** (R1, R2). A call site changes only where the task lists it.
- **Kit primitives only through wrappers** (R3, G30). Placement-only classes on kit components (R6).
- **Server and client.** `components/studio-ui/ui.tsx` is a client module. Never pass a function or a component type from a server component into it, and never call a helper exported from it on the server. A wrapper file used by server pages (`components/controls.tsx`, `components/PageSkeleton.tsx`) stays free of `'use client'`; `useId` is allowed there.
- **Visible changes only where listed.** Each task has a "visible changes" list. Anything else that moves in the screenshot compare is a bug.
- **Screenshot compare per task**, light and dark, both languages, base and head captured back to back in one worktree on one sample seed (the `screenshot-net-baselines` memory: `rm -rf .next` and a server restart when switching commits). Diff the English text per route first; pixel-diff only captures whose text did not change.
- Everything committed is in English, with no Hangul in code comments, docs, commit messages or PR text. Korean UI copy in `lib/ui-copy` and Korean test fixtures are data and stay Korean. **New copy only where a task lists it**, in both languages.
- No real account names, numbers, amounts or dates. Fixtures use invented values.
- Never point a check at real data. Sample mode only. Never touch `.env.local`. Never run anything on the ops host, and never deploy.
- No new npm dependencies.
- **Do not change data logic.** S5 changes primitives, their markup and their tests.
- Commit trailer: `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Conventional subjects (`refactor(ui)`, `chore(kit)`, `test(ui)`, `docs(ui)`).
- Do not push, and do not open PRs (the controller does that).
- Prefix shell commands with `export PATH=$HOME/.nvm/versions/node/v22.22.3/bin:$PATH`.
- Tests: `STOCK_ALLOW_NO_ACCOUNT_MAP=1 STOCK_PYTHON_BIN=$PWD/.venv/bin/python pnpm test` (several minutes; iterate with `pnpm exec tsx --test tests/<file>.test.ts`). Known local-only flakes: the Toss Bank balance test and the `parseLlmJson` 200 ms timing test.
- `pnpm typecheck`; `pnpm lint` (fallback `pnpm exec eslint --no-eslintrc -c .eslintrc.json --ext .ts,.tsx app lib components` on `Plugin "@next/next" was conflicted`); `node scripts/ui-guardrails.mjs` exit 0 with the baseline still `{}` (an allowed-hit count change updates the zero-baseline pin in the same commit); `pnpm build` (the only gate that catches a server component passing a function to a client module).
- Browser checks need the sample server the controller runs at `http://127.0.0.1:3143`. Implementers do NOT start servers. Each task ends with a "controller run" list.
- Recurring traps (each passes `tsc` and lint): two utilities, or a utility and a kit class, setting one property on one element; a default prop that silently picks a language; a refactor that quietly changes English copy; ugrep `grep` silently skipping files with NUL bytes or gitignored files (retry with `command grep -a`); never add `ring-*`, `shadow-*`, `outline-none` or `ring-offset-*` to a focusable element (G24; the kit draws the ring).
- Golden pins: where a task says markup must stay identical, assert the full `renderToStaticMarkup` string captured on the base commit before the change. Where markup changes, assert the new structure (tag, attributes, class list) and review the first green output by eye before pinning it.

## Delivery

| PR | Task | Repo | Base | Branch | Visible change |
|---|---|---|---|---|---|
| K | Task 1, kit `ui-version` 3 | workspace-governance | `main` | `claude/ux-kit-ui-3` | none in apps until each copies it |
| S5-2 | Task 2, IconButton, SegmentedControl, Skeleton | app | `main` | `claude/gui-refactor-3-s5-2-small-primitives` | drawer buttons, sidebar segmented controls, route loading, app switcher |
| S5-3 | Task 3, Badge | app | S5-2 | `claude/gui-refactor-3-s5-3-badge` | every badge |
| S5-4 | Task 4, Button `md` | app | S5-3 | `claude/gui-refactor-3-s5-4-button` | form submit buttons |
| S5-5a…5g | Task 5, the rest | app | S5-4, then each other | `claude/gui-refactor-3-s5-5<x>-<topic>` | per sub-task |

Task 1 runs in parallel with Tasks 2 to 4. Task 5 starts only after Task 1 is merged on governance `main`.

Shared app files: `components/controls.tsx`, `components/ui.tsx` (barrel), `tests/ui-primitives.test.ts`, `tests/kit-copies.test.ts`, `tests/ui-guardrails.test.ts`, `scripts/ui-guardrails.mjs` (G30's wrapper list grows per task), `docs/ui-guide.md` (Layout table, the D22 paragraph, the guardrail table). Rebases are mechanical. PR bodies describe primitives, recipes and visible changes; they never quote Korean text or real data, and each lists the screens expected to change.

**Phase acceptance (controller, after the last Task 5 PR):** `python3 ~/workspace/common/workspace-governance/scripts/ux/check_conformance.py --fetch --app "Personal Finance Observatory" --verbose --strict` passes with no notices (ui-kit at `ui-version` 3, navigation at directory v4); `docs/ui-guide.md` sends every D22 primitive to the kit; G30 reports 0 with the wrapper list final; `pnpm test`, typecheck, lint, `ui:guardrails` (baseline `{}`) and `pnpm build` pass; `ui:a11y` shows 0 violations in both themes; `ui:mobile` and `ui:shape` show no new findings; `ui:snap` differs from `main@141b3b55` only on the screens the tasks list.

## Review Focus

- Every app task: no call site edited unless listed; no kit copy edited; G30 stays 0; the screenshot compare moves only the listed screens; `pnpm build` passes (the client-boundary gate).
- Task 1: the kit stays React-only with no Tailwind; every addition is optional, so existing copies keep working; the 44px default stays and the compact size is a modifier; `ui-version` and the changelog move together in both files; the checker treats one version of lag as a notice; the conformance entry lists every app with a `ui_kit` entry as needing a follow-up.
- Task 2: the preflight move changes no pixel on its own; the IconButton labels are the existing copy; the segmented control is a radio group with one shared name; the skeleton is one status.
- Task 3: the badge markup is the kit's exactly; the contrast pins cover every backdrop a badge sits on.
- Task 4: `sm`, `href` and `link` buttons are byte-identical to `main`; `md` buttons render `jhp-btn` with the mapped modifier; `ref` never reaches the kit branch.
- Task 5: each sub-PR starts from the released kit copy; `ConfirmSubmitButton` keeps its form guard; the guide's D22 paragraph is rewritten.

---

### Task 1: Kit extension proposal, `ui-version` 3 (governance PR K)

**Goal:** Add to the Studio kit exactly what this app (and, per the source audit, other Console apps) needs to take every D22 primitive from the kit, without changing anything an existing copy relies on.

**Where:** `~/workspace/common/workspace-governance` (`jack-h-park/workspace-governance`). Create the worktree with the platform's managed worktree tool (a Claude Code worktree under the repo's `.claude/worktrees/`); check `git worktree list` first and reuse one for the same work. Branch `claude/ux-kit-ui-3` from `origin/main`.

**Constraints for this task:**

- workspace-governance is listed in `docs/repo-inventory.md` as private by design. Write as if it were public anyway: no product codenames, no private repo names, no real figures, no account data. Check `docs/public-safe-aliases.md` before writing PR text. Name apps by the names `config/ux-apps.json` already uses.
- Follow `docs/ux/refactor-prompts.md` §11 and `docs/ux/architecture.md` "Changing the kit". Add the decision to `guidelines.md` in the same PR as the kit change.
- Kit rules that still bind (header of `jhp-ui.css`): tokens only (no colour literals), weights 400 and 500, type from the `--t-*` scale, borders before fills, no bare element selectors, and 44px targets for the default button. The React modules import only React, carry every label as a prop, and render the CSS classes.
- Everything is additive. No existing prop, class, default or selector changes meaning, so a copy that stays on `ui-version` 2 keeps rendering the same.
- English only. Commit trailer `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Before committing, run the `portfolio-watched.py` step from the global instructions; if it lists a page section for a changed doc, follow the `Portfolio-Impact` rule (read the live section first) or leave the trailer off.
- Do not push or open the PR; the controller does. The PR body is one line per paragraph and lists the follow-up PR each app with a `ui_kit` entry needs.

**The additions** (K1 to K9; the PR body uses these names):

- [ ] **K1. Compact button.** `Button`, `IconButton` and `ConfirmButton` take `size?: "md" | "sm"` (default `md`, the current look). CSS:
  ```css
  /* Compact button for dense rows and toolbars: 32px, the filter control's height. */
  .jhp-btn--sm { min-block-size: 32px; padding: 0 var(--space-3); font-size: var(--t-meta); }
  .jhp-btn--icon.jhp-btn--sm { min-block-size: 32px; min-inline-size: 32px; padding: 0; }
  ```
  `Button` and `IconButton` also declare `ref?: React.Ref<HTMLButtonElement>` in their props (React 19 passes it through the existing spread; the type only makes it legal). `ConfirmButton` puts `jhp-btn--sm` on its resting, confirm and cancel buttons when `size="sm"`.
- [ ] **K2. Ghost icon button.** `IconButton` takes `variant?: "default" | "ghost"`, adding `jhp-btn--ghost` (the class exists; only the prop is new).
- [ ] **K3. Link-shaped primitives, as classes.** Document in `jhp-ui.css` (the comment above the button rules) and in `architecture.md` that a link that should look like a button carries `class="jhp-btn [modifiers]"` on the router's own link element; the existing rules already style `<a class="jhp-btn">` (`text-decoration: none` is set). Add a link form of the segmented control for a choice that lives in the URL:
  ```css
  /* Segmented control as links: <div class="jhp-segmented" role="group" aria-label="…">
     <a class="jhp-segmented__link" aria-current="true">…</a> … </div> */
  .jhp-segmented__link { display: inline-flex; align-items: center; min-block-size: 36px; padding: 0 var(--space-3); color: var(--text-secondary); text-decoration: none; border: 1px solid transparent; border-radius: var(--radius-sm); font: 500 var(--t-ui)/var(--lh-ui) var(--font-sans); }
  .jhp-segmented__link:hover:not([aria-current]) { color: var(--text-primary); background: var(--bg-hover); }
  .jhp-segmented__link[aria-current] { color: var(--text-primary); background: var(--bg-selected); border-color: var(--border-selected); }
  .jhp-segmented__link:focus-visible { outline: none; box-shadow: var(--focus-ring); }
  .jhp-segmented--sm .jhp-segmented__link, .jhp-segmented--sm .jhp-segmented__option input + span { min-block-size: 32px; font-size: var(--t-meta); }
  ```
  plus the forced-colors outline for `.jhp-segmented__link:focus-visible` and `border-color: Highlight` for the current link. No React component: a React app renders its router's link with these classes (a client module cannot receive a server's link component). `SegmentedControl` takes `size?: "md" | "sm"` for `.jhp-segmented--sm`.
- [ ] **K4. Confirmation that submits a form.** `ConfirmButton` takes `submit?: boolean`, `pending?: boolean`, `pendingLabel?: string` and K1's `size`. With `submit`, the resting button stays `type="button"`, and the armed confirm button is `type="submit"`, so it submits its form as the submitter. `onConfirm` becomes optional when `submit` is set. `pending` disables every control in the group and shows `pendingLabel` on the confirm button. For every caller, a press on the confirm button within 400 ms of arming, or a click with `detail > 1`, is ignored (a double click or a held key must not arm and confirm at once). No timer is added (guidelines §5).
- [ ] **K5. Status line with rich text.** `Notice.text` and `Notice.detail` widen from `string` to `React.ReactNode` (a list of form errors, a link inside a notice). Type-only; the markup does not change.
- [ ] **K6. Disclosure id and variants.** `Disclosure` takes `id?: string` (on the `<details>`, for hash targets) and `variant?: "default" | "boxed" | "inline"`:
  ```css
  /* Boxed: a bordered panel, no rule above. */
  .jhp-disclosure--boxed { padding: var(--space-3); border: 1px solid var(--border-default); border-radius: var(--radius-md); }
  /* Inline: inside text or a card body, no rule, a 24px summary in the surrounding type. */
  .jhp-disclosure--inline { border-block-start: 0; }
  .jhp-disclosure--inline > .jhp-disclosure__summary { min-block-size: 24px; font: inherit; }
  ```
  The default keeps the rule above and the 44px summary.
- [ ] **K7. Field for server components.** `Field`'s `children` may also be a single React element. Then `Field` clones it with `id` (unless the element already has one, which then names the label's `htmlFor`), `aria-describedby` and `aria-invalid`. Function children work as before. A server component can then render `<Field label="…"><Input name="x" /></Field>`, which the render prop cannot do across the client boundary.
- [ ] **K8. Standalone controls.** `Input`, `Select`, `Textarea` and `Check` React components, and the class they render:
  ```css
  /* Text input, select or textarea outside .jhp-field: <input class="jhp-input"> */
  .jhp-input { /* the declarations of .jhp-field :where(input…) above, moved here */ }
  .jhp-input--sm { min-block-size: 32px; padding: var(--space-1) var(--space-2); font-size: var(--t-meta); }
  ```
  Move the declarations: `.jhp-field :where(input:not([type="checkbox"], [type="radio"]), select, textarea)` and `.jhp-input` share one rule list (selector list), so the field's controls do not change. Hover, focus-visible, `aria-invalid` and forced-colors rules extend to `.jhp-input` the same way. `Input`, `Select` and `Textarea` take `size?: "md" | "sm"` and forward every native attribute. `Check` renders `<label class="jhp-check"><input type="checkbox" …/>{label}</label>` with `label` as a prop.
- [ ] **K9. Versioning and the conformance check.**
  - `ui.tsx` header: `ui-version: 3 (<date>)` with the changelog line `3  Compact size, ghost icon button, form-submit confirmation, rich status text, disclosure id and variants, element children for Field, standalone controls (D27).`
  - `jhp-ui.css` header gains the same `ui-version: 3 (<date>)` line and a one-line changelog. The two files move together from now on.
  - `check_conformance.py` `check_ui_kit`: read `ui-version: N` from the canonical files and from each copy (a copy with no version line in `jhp-ui.css` counts as 2). Same version: byte compare as today ("modified" on a mismatch). One version behind: a notice, `ui kit v2, current v3 (refactor-prompts.md §17)`. Older or unreadable: a finding. Add tests for the three cases next to the existing conformance tests (`tests/test_ux_conformance_css.py` or a new `tests/test_ux_conformance_ui_kit.py`).
  - No `kit-version` or `kit_version` change: no theme value or token changes.

**Docs in the same PR:**

- [ ] `guidelines.md`: new decision **D27 "Primitive extensions for dense screens and server rendering"**: what K1 to K8 add, that the 44px button stays the default and primary-control size while the 32px compact size is for secondary controls in dense rows (§9 already sets a 24px floor and 44px for primary controls), that link-shaped primitives come as classes because a client module cannot take a server's link component, and that a confirmation that submits a form keeps the no-timer rule. Reason: a Console audit found apps writing their own compact buttons, link segments, form confirmations and server-side fields because the kit had none. Amend the header's "Amended" line.
- [ ] `architecture.md` "React console kit": the new props and components in the primitive list; the K3 class recipes; the K9 version rule.
- [ ] `refactor-prompts.md`: new **§17 "Adopt UI kit 3"** (copy `ui.tsx` and `jhp-ui.css` unchanged; optional adoption of the new pieces; verify with the conformance check).
- [ ] `conformance.md`: new top section "UI kit 3, <date> (D27)", with the check output and a table of the apps with a `ui_kit` entry (PM Console, Personal Finance Observatory, Meetings, WiseFrame, LingoJam, and Media Search for the CSS only), each "copy pending", so the notice each will show is explained.
- [ ] `README.md` Files table: mention `ui-version` beside `kit/react/` if the table describes versions.

**Tests:**

- [ ] `tests/test_ux_kit_ui_css.py`: `test_targets` keeps the 44px default and adds `.jhp-btn--sm` at 32px (at least 24px, §9); the forced-colors focus test covers `.jhp-segmented__link:focus-visible` and `.jhp-input:focus-visible`; the token-only, weight and bare-selector tests cover the new rules unchanged.
- [ ] `tests/ux/react/ui.test.tsx`: compact and ghost class names; `ref` reaches the `<button>`; `ConfirmButton submit` (resting `type="button"`, armed confirm `type="submit"` submits its form with itself as submitter, pending disables the group, a press within 400 ms of arming is ignored, Escape still disarms without closing an enclosing `Dialog`); `StatusLine` renders an element `text`; `Disclosure` `id` and both variants; `Field` with an element child wires `id`, `aria-describedby` (hint and error) and `aria-invalid`, and keeps an element's own `id`; `Input`/`Select`/`Textarea` sizes and attribute forwarding; `Check` label association.

**Verification:**

```bash
cd <governance worktree>
python3 -m pytest -q tests/test_ux_kit_ui_css.py tests/test_ux_conformance_css.py tests/test_ux_kit_theme.py tests/test_ux_kit_nav.py
bash scripts/ux/test-react-kit.sh            # borrows WiseFrame's installed dependencies
python3 scripts/ux/check_contrast.py         # 0 failing (no token changed; the run proves it)
python3 scripts/ux/check_conformance.py --verbose   # every ui_kit app shows the v2-behind notice, not a finding
```

**Controller run:** open the PR with the follow-up list; after merge, record the merge SHA here and tell the S5 controller that Task 5 is unblocked. No app is changed by this PR.

---

### Task 2: IconButton, SegmentedControl, Skeleton (PR S5-2)

**Goal:** The kit's three small primitives replace the app's versions, with the safety pieces every later task relies on: preflight before the kit (R5), the kit-copy pins (R4), the G30 guardrail (R3), and the directory copy (R18).

**Files:**

- Create: `styles/tw-base.css`, `tests/kit-copies.test.ts`
- Modify: `styles/globals.css`, `app/layout.tsx`, `components/controls.tsx`, `components/ui.tsx`, `components/Sidebar.tsx`, `components/PageSkeleton.tsx`, `components/AutoRefresh.tsx` and `components/TaxPlanTimeline.tsx` (marker text only), `lib/studio-service-directory.json` (copy), `scripts/ui-guardrails.mjs`, `tests/ui-primitives.test.ts`, `tests/ui-guardrails.test.ts`, `tests/token-contrast.test.ts` (comment), `docs/ui-guide.md`

**Step A: preflight before the kit** (commit 1, `refactor(ui): load Tailwind preflight before the kit primitives`):

- [ ] Create `styles/tw-base.css` holding only `@tailwind base;` and a two-line comment pointing at R5 (preflight's `[type='button']` ties `.jhp-btn` and must load first).
- [ ] Delete `@tailwind base;` from `styles/globals.css`.
- [ ] `styles/app.css` `@import`s, in order: `jhp-app-theme.css`, `tw-base.css`, `jhp-ui.css`, `jp-theme.css`, `globals.css`, `jhp-nav.css`; `app/layout.tsx` imports only `styles/app.css` (see R5 for why one entry). `app/global-error.tsx` is unchanged (it loads only the theme).
- [ ] Test (in `tests/ui-primitives.test.ts` or a new `tests/css-order.test.ts`): the layout imports only `styles/app.css`, whose `@import` order is exactly that list; `globals.css` holds no `@tailwind base`; `tw-base.css` holds it. `tests/token-contrast.test.ts` reads the order from the same `@import` list; run it.
- [ ] Controller: `ui:snap` both themes against the parent commit shows **no change** on any route. If anything moves, stop and report it: a kit-classed element with a `hidden` attribute, or a `[type=…]` tie, is the likely cause.

**Step B: kit-copy pins and G30** (commit 2, `test(kit): pin the kit copies and keep kit primitives behind wrappers`):

- [ ] `tests/kit-copies.test.ts`: for each kit copy (`styles/jhp-app-theme.css`, `styles/jhp-ui.css`, `styles/jhp-nav.css`, `components/studio-ui/{ui,console,display-settings,studio-app-bar}.tsx`, `lib/studio-ui/{format,preferences}.ts`), assert the SHA-256 against a pinned table, and assert `ui.tsx` carries `ui-version: 2` and the theme `kit-version: 4`. The file's header comment says the pins change only in a commit that copies released kit files unchanged.
- [ ] `scripts/ui-guardrails.mjs`: add `findKitBypass(source, file)` and the check
  ```js
  {
    code: 'G30',
    allow: true,
    id: 'kit-bypass',
    title: 'kit primitive imported or its class written outside the app wrappers',
    // The wrappers are the one place each kit primitive enters app code (S5, R3).
    exclude: [...KIT_WRAPPERS, ...KIT_COPIES],
    find: findKitBypass,
  },
  ```
  with `const KIT_WRAPPERS = ['components/controls.tsx', 'components/PageSkeleton.tsx']`. A hit is an `import … from '@/components/studio-ui/ui'` (or a relative path to it), or a string or template literal containing `jhp-` followed by one of `btn`, `badge`, `segmented`, `skeleton`, `status`, `field`, `input`, `check`, `disclosure`, `confirm`, `dialog`. `jhp-nav`, `jhp-app`, `jhp-page-header`, `jhp-empty`, `jhp-filter` are not hits (console and nav kit pieces).
- [ ] `tests/ui-guardrails.test.ts`: finder cases (an import, a relative import, a class literal, a template literal, `jhp-nav-*` and `jhp-filter-control` not counted, a marker with a reason allows one); add `kit-bypass` to the `the S0 bypass checks carry no baseline` pin list.
- [ ] `docs/ui-guide.md`: the guardrail table gains the G30 row; the exclusion paragraph names `KIT_WRAPPERS`.

**Step C: the three primitives** (commit 3, `refactor(ui): take IconButton, SegmentedControl and Skeleton from the kit`):

- [ ] `components/controls.tsx`:
  ```ts
  import { IconButton as KitIconButton, SegmentedControl as KitSegmentedControl } from '@/components/studio-ui/ui'

  /** An icon-only button: the kit's IconButton (44px square). `label` is its accessible name; the icon is decoration. `className` is placement only. */
  export function IconButton({
    label,
    children,
    variant = 'ghost',
    className,
    ...rest
  }: {
    label: string
    children: ReactNode
    /** `ghost` (default) has no edge until hover; `default` is the kit's bordered button. */
    variant?: 'default' | 'ghost'
    className?: string
  } & Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'aria-label' | 'children' | 'className'>) {
    return (
      <KitIconButton label={label} className={clsx(variant === 'ghost' && 'jhp-btn--ghost', className) || undefined} {...rest}>
        {children}
      </KitIconButton>
    )
  }

  /** A row of mutually exclusive options: the kit's SegmentedControl (native radios in a labelled radio group). */
  export function SegmentedControl<T extends string>({
    value,
    options,
    onChange,
    label,
    className,
  }: {
    value: T
    options: { value: T; label: string }[]
    onChange: (value: T) => void
    label: string
    className?: string
  }) {
    const name = useId()
    return <KitSegmentedControl label={label} name={name} options={options} value={value} onChange={onChange} className={className} />
  }
  ```
  (`useId` from `react`; keep the existing doc comment's history paragraph, reworded to say the control is now the kit's.) When K2 lands (Task 5a), `variant` passes through as the kit prop and the class string goes.
- [ ] `components/ui.tsx`: export `IconButton` from `./controls` beside `Button`; update the header comment's controls list.
- [ ] `components/Sidebar.tsx`: replace the two raw buttons and their `guardrail:allow raw-button` markers:
  ```tsx
  <IconButton label={copy.openMenu} aria-expanded={open} aria-controls="app-sidebar" onClick={() => setOpen(true)} className="-ml-2">
    {/* the existing 20px svg, unchanged */}
  </IconButton>
  …
  <IconButton label={copy.closeMenu} onClick={() => setOpen(false)} className="absolute right-1.5 top-1.5 lg:hidden">
    {/* the existing 18px svg, unchanged */}
  </IconButton>
  ```
  Placement only (R6): the old `h-11 w-11 inline-flex items-center justify-center rounded-sm text-ink-* hover:*` classes go, because the kit draws them.
- [ ] `components/PageSkeleton.tsx`:
  ```tsx
  import { Skeleton } from '@/components/studio-ui/ui'

  /** Route loading state: the kit's Skeleton, one status named by the loading copy. Its shimmer stops under reduced motion (the theme's rule). */
  export function PageSkeleton({ language }: { language: Language }) {
    return <Skeleton label={getUiCopy(language).common.loading} lines={4} />
  }
  ```
  `language` stays required. The `CardRow` import goes.
- [ ] `components/AutoRefresh.tsx` and `components/TaxPlanTimeline.tsx`: reword the two G17 markers to state the domain-control reason without "S5 decides" (R19), for example `guardrail:allow raw-button: a status readout that toggles auto-refresh; a domain control, not a kit button`.
- [ ] `lib/studio-service-directory.json`: replace with `git -C ~/workspace/code/core/tailnet-gateway show origin/HEAD:service-directory.json` after a fetch, unchanged (v4; adds one app to the switcher). If `components/StudioAppNavigation.tsx` or a test reads a count of services, update it.

**Tests** (in `tests/ui-primitives.test.ts` unless noted):

- [ ] `IconButton renders the kit icon button`: `<button>` with `type="button"`, `aria-label` set to the label, class list exactly `jhp-btn jhp-btn--icon jhp-btn--ghost` plus the placement class; `variant="default"` drops `jhp-btn--ghost`; the child svg is inside.
- [ ] `SegmentedControl is a kit radio group`: `role="radiogroup"` with `aria-label`; one `input type="radio"` per option, all sharing one `name`; only the `value` option is `checked`; class `jhp-segmented`. No `aria-pressed` remains.
- [ ] Replace `PageSkeleton announces loading without motion by default` and `PageSkeleton blocks use bg-hover, never bg-surface` with `PageSkeleton is one kit skeleton`: one `role="status"` element with class `jhp-skeleton` and `aria-label` equal to `common.loading` (assert both `en` and `ko` against the copy module, not a literal); four `jhp-skeleton__line` spans, each `aria-hidden="true"`; no `animate-pulse` and no `bg-` class anywhere.
- [ ] Any sidebar test that matched the old drawer button classes: change it to assert the label and `aria-controls`, not classes.
- [ ] `tests/token-contrast.test.ts`: remove the `PageSkeleton.tsx` line from the comment that lists `bg-hover` users (no assertion changes).
- [ ] Run the language-switcher and sidebar tests (`pnpm exec tsx --test tests/sidebar-nav.test.ts` and any test importing `LanguageSwitcher`).

**Docs:**

- [ ] `docs/ui-guide.md`: Layout table "a route's loading state" row (kit `Skeleton` through `PageSkeleton`); new row "an icon-only button → `<IconButton label>` (the kit's, 44px; `variant` ghost or default)"; the "Loading" section rewritten (one kit status, shimmer lines, reduced motion stops them; the test name); the G17 allowed list (four hits become two: the auto-refresh toggle and the timeline tile, both domain controls); the D22 paragraph gains one sentence: "S5 is moving the primitives to the kit; IconButton, SegmentedControl and Skeleton are the kit's."

**Visible changes:**

1. Phone width (below `lg`): the drawer's open and close buttons are the kit's ghost icon button. The icon draws in primary ink (was secondary and tertiary), and hover shows a control edge as well as the hover fill. Size is unchanged (44px).
2. Sidebar footer: the currency and asset-view controls are kit segmented controls: options sized to their labels in a wrapping row (they were equal columns), 36px tall (was 32), 14px text (was 12). The chosen option keeps the selected fill and edge.
3. Route loading (`app/loading.tsx`, seen during navigation): four shimmer lines, the last one shorter, in place of a header bar, a hero block and two card blocks.
4. The app switcher (Studio bar, Apps panel) lists one more app (directory v4).
5. Nothing else. Step A alone changes no pixel.

**Verification:**

```bash
export PATH=$HOME/.nvm/versions/node/v22.22.3/bin:$PATH
pnpm exec tsx --test tests/ui-primitives.test.ts tests/kit-copies.test.ts tests/ui-guardrails.test.ts tests/token-contrast.test.ts tests/sidebar-nav.test.ts
pnpm typecheck && pnpm lint && node scripts/ui-guardrails.mjs
STOCK_ALLOW_NO_ACCOUNT_MAP=1 STOCK_PYTHON_BIN=$PWD/.venv/bin/python pnpm test
pnpm build
```

**Controller run** (`http://127.0.0.1:3143`, ko and en, light and dark, 1440 px and 375 px):

- After Step A alone: `ui:snap` compare against the parent, **no change**.
- At 375 px: open and close the drawer by mouse and keyboard; focus returns as before; the kit focus ring shows on both buttons; computed background of the open button is transparent at rest and `--bg-hover` on hover (proves R5).
- Sidebar footer: Tab reaches each segmented control once; arrow keys move the choice; the currency and asset view change and persist across a reload; `document.cookie` holds the new values.
- Throttle the network and navigate between two routes to see the loading skeleton; with `prefers-reduced-motion: reduce` emulated, the shimmer stops.
- The Apps panel lists the directory v4 apps.
- `ui:a11y` both themes (0), `ui:mobile` (no new findings), `ui:snap` compare against `main`: only the visible changes above (the drawer button appears only in the 375 px captures).
- Once merged: `check_conformance.py --fetch --app "Personal Finance Observatory" --verbose` shows `navigation` ok at directory v4.

---

### Task 3: Badge (PR S5-3)

**Goal:** Every badge is the kit's (Q8): transparent fill, a border in the tone's accent, the tone's text colour, 12px medium text. The full-screen screenshot review is part of the task.

**Files:**

- Modify: `components/controls.tsx`, `components/card.tsx`, `scripts/ui-guardrails.mjs` (nothing to add: `controls.tsx` is already a wrapper), `tests/ui-primitives.test.ts`, `tests/token-contrast.test.ts`, `docs/ui-guide.md`

**Steps** (commit `refactor(ui): take Badge from the kit`):

- [ ] `components/controls.tsx`:
  ```ts
  import { Badge as KitBadge } from '@/components/studio-ui/ui'

  /** A status chip: the kit's Badge (transparent fill, a border in the tone's accent; owner decision Q8). Tone only: no className. */
  export function Badge({ children, tone = 'neutral' }: { children: ReactNode; tone?: Tone }) {
    return <KitBadge tone={tone}>{children}</KitBadge>
  }
  ```
  The app `Tone` and the kit `Tone` are the same five names; if `tsc` treats them as distinct types, they are structurally equal and assign without a cast.
- [ ] `TONE_STYLES` loses its last badge reader. Move it to `components/card.tsx` as `CALLOUT_STRONG` (same values, its doc comment says it is the strong Callout's fill, border and text), delete it from `controls.tsx`, and update `tests/ui-primitives.test.ts`'s import and the two Callout tests that named "the Badge triplet" (rename them to say "the strong triplet"; the asserted class strings do not change).
- [ ] Callouts do not change: their strong fill is not a badge, and Q8 covers badges only.

**Tests:**

- [ ] Replace `the info badge uses the info text token` with `Badge is the kit badge`: for each of the five tones, `renderToStaticMarkup(h(Badge, { tone, children: 'x' }))` equals `` `<span class="jhp-badge" data-tone="${tone}">x</span>` ``; with no tone, `data-tone="neutral"`.
- [ ] The `PageHeader status …` tests compare against `renderToStaticMarkup(h(Badge, …))` and keep passing unchanged; run them.
- [ ] `Note forwards title and keeps a Badge child inside the paragraph` keeps passing (a `span` in a `p`).
- [ ] `tests/token-contrast.test.ts`, new block `kit badge text on every backdrop a badge sits on` (R9): text colours `var(--text-secondary)` (neutral), `var(--accent-info)`, `var(--accent-success)`, `var(--accent-warning-text)`, `var(--accent-danger)`, on `--bg-card`, `--bg-surface`, `--bg-page`, the sunken fill (`bg-sunken`) and the table row hover (`bg-row-hover`), in light and dark, each at least `TEXT` (4.5). Record in the test's comment the two backdrops a badge must not sit on (a 10% tone tint and `--bg-selected`, where dark info text falls below 4.5).
- [ ] G13 `raw-enum-badge` tests pass unchanged (the check reads `<Badge` source text).

**Docs:**

- [ ] `docs/ui-guide.md`: the import paragraph says `Badge` is the kit's through `components/controls.tsx`; the tone section (search "Badge" in the guide) describes the kit look; add the rule "A badge never sits on a tinted or selected fill" with the reason (R9).

**Visible changes:**

1. Every badge on every screen (145 sites: market, status, severity, count and category chips, page-header status pills): no fill (was a 10% tint, or the sunken fill for neutral); the border is the full accent colour (was the accent at 30%), and neutral's border is the control edge; text is 12px (was 11px) with the kit's line height, so a badge is about 1px taller; warning text is the warning text token, unchanged in colour.
2. Info badge text in dark is `--accent-info` (was the app's lighter `--accent-info-text`).
3. Nothing else: Callouts, chips and links do not change.

**Verification:** as Task 2, with `pnpm exec tsx --test tests/ui-primitives.test.ts tests/token-contrast.test.ts tests/ui-guardrails.test.ts`.

**Controller run (full-screen review, the source plan's requirement):**

- `ui:snap` both themes, both languages, 1440 px and 375 px, against S5-2. Every route in `UI_ROUTES` changes where it shows a badge, so review each capture by eye rather than by diff count, and list in the PR body the routes reviewed with "badges only" or the other change found.
- Close looks: the page-header status pill linking to its card (`/data-ops/reconciliation`), market badges in the holdings table and the position page, the daily briefing's activity badges, the tax-plan timeline's instruction count, badges inside a hovered table row (dark), and a badge in a `Note` line.
- `ui:a11y` both themes: 0 violations (color-contrast in particular). `ui:mobile`: badges do not wrap or push a row wider at 375 px (they stay `nowrap`).

---

### Task 4: Button `md` and its wrappers (PR S5-4)

**Goal:** `Button` becomes a wrapper whose `size="md"` buttons are the kit's, mapped per R11, while `sm`, `href` and `variant="link"` keep today's markup byte for byte until K1 and K3 are in the app (R10). `SubmitButton` and `ConfirmSubmitButton` pass through unchanged.

If Task 1 is merged and released when this task starts, the controller tells the implementer to do Task 5's step 0 and Task 5a in this PR instead, and this task's "local `sm` branch" does not exist.

**Files:**

- Modify: `components/controls.tsx`, `app/error.tsx` (drop `tone="info"`), `tests/ui-primitives.test.ts`, `docs/ui-guide.md`

**Steps** (commit `refactor(ui): take the md Button from the kit`):

- [ ] `components/controls.tsx`, in `Button`:
  - `tone?: 'neutral' | 'danger'` (R12). The local `BTN_OUTLINE_TONE` keeps only `neutral` and `danger`.
  - Before the existing `cls` computation:
    ```ts
    const KIT_VARIANT = { solid: 'primary', outline: undefined, ghost: 'ghost' } as const
    if (variant !== 'link' && size === 'md' && !href) {
      const kitVariant = variant === 'outline' ? (tone === 'danger' ? 'danger' : 'default') : KIT_VARIANT[variant]
      return (
        <KitButton
          {...rest}
          type={type}
          variant={kitVariant}
          disabled={disabled || loading}
          aria-busy={loading || undefined}
          className={className}
        >
          {children}
        </KitButton>
      )
    }
    ```
    (`KitButton` is the kit's `Button`.) `ref` must not reach this branch: destructure `ref` out of the props before `...rest` and pass it only to the local `<button>`; a type comment says why (the kit's props have no `ref` until K1). No call site passes `ref` with `size="md"` (only `ConfirmSubmitButton`, which is `sm`).
  - Everything after stays as it is, so `sm`, `href` and `link` render exactly as on `main`.
  - Update the doc comment's variant list: which variants and sizes are the kit's, and that `sm`, `href` and `link` are local until the kit's compact size lands.
- [ ] `app/error.tsx`: delete `tone="info"` from the solid retry button (it had no effect; R12).
- [ ] `components/SubmitButton.tsx`, `components/ConfirmSubmitButton.tsx`: no change. Read both and confirm they only pass `variant`, `size`, `loading`, `type`, `className`, `ref`, `onClick`, `onBlur`.

**Tests:**

- [ ] `S33_BUTTON_GOLDENS` and `Button solid, outline and ghost markup is unchanged by the link variant` stay byte for byte (all four are `sm`). Add `md` cases to a new golden list only for the kit branch:
  - `{ variant: 'solid', size: 'md' }` → `<button type="button" class="jhp-btn jhp-btn--primary">B</button>`
  - `{ size: 'md' }` → `<button type="button" class="jhp-btn">B</button>`
  - `{ size: 'md', tone: 'danger' }` → `<button type="button" class="jhp-btn jhp-btn--danger">B</button>`
  - `{ variant: 'ghost', size: 'md' }` → `<button type="button" class="jhp-btn jhp-btn--ghost">B</button>`
  - `{ size: 'md', type: 'submit', loading: true }` → has `disabled=""`, `aria-busy="true"`, class `jhp-btn`
  Attribute order follows the kit's spread; capture the strings from the first green run and review them before pinning.
- [ ] `Button disabled uses the kit recipe, not opacity` keeps its `sm` assertions; add that an `md` disabled button carries `disabled=""` and class `jhp-btn` and no `disabled:` utility.
- [ ] A typecheck-only test (`// @ts-expect-error`): `tone="info"` on `Button` is rejected.
- [ ] `href` and `variant="link"` tests pass unchanged.

**Docs:**

- [ ] `docs/ui-guide.md`: Layout table rows for "a submit button" and "an action that … reads as a link" say which sizes are the kit's; the D22 paragraph lists Button `md` as the kit's.

**Visible changes:**

1. Every `size="md"` button: the direct ones (the submit buttons of the tax planning, cash-raise, hypothetical tax, tax records filter, investment tax reserve, Korean overseas stock tax, cross-border sale tax, spending owner review and range forms) and the six `md` `SubmitButton`s (`app/tax-settings/page.tsx`, `app/tax-planning/components.tsx`, `app/tax-planning/plans/[id]/page.tsx`, and three in `app/taxes/records/[id]/page.tsx`): 44px tall (was about 38), 10px radius (was 6), 14px text unchanged.
2. Solid `md` buttons are brand blue with brand-blue-ink text (were black with card text), pending QA. Solid `sm` buttons (the rebalance proposal confirm buttons, the one `sm` solid `SubmitButton`) stay black until Task 5a. The controller lists any page that shows both looks at once.
3. Outline `md` buttons: hover edge and fill are the kit's (the same tokens as before).
4. Nothing else; `sm`, link and `href` buttons are unchanged.

**Verification:** as Task 2, with `pnpm exec tsx --test tests/ui-primitives.test.ts`.

**Controller run:**

- Each route with an `md` button: `/tax-planning`, `/tax-planning/cash-raise`, `/tax-planning/reserve` (and its two segments), `/tax-planning/annual?example=us-ordinary`, `/tax-planning/plans/<a sample plan id>`, `/taxes`, `/taxes/records/<a sample record id>`, `/cash-flow/spending` (pilot on), `/tax-settings`: submit each form once in sample mode; the pending state disables the button and shows the saving copy; the focus ring is the kit's.
- Find any page holding an `md` solid and an `sm` solid button together, and note it in the PR body for QA.
- `ui:snap` compare against S5-3: only the buttons above; `ui:a11y` both themes 0.

---

### Task 5: The rest, after the kit extension (PRs S5-5a to S5-5g)

**Gate:** do not start until Task 1 is merged on governance `main`. Each sub-task is its own PR, stacked in order; sub-tasks 5c to 5f do not depend on each other and may be reordered by the controller. Before 5e starts, the controller has the owner's answer to QB.

**Step 0, in the first sub-PR (5a)** (commit `chore(kit): take UI kit 3`):

- [ ] Copy `docs/ux/kit/react/ui.tsx` to `components/studio-ui/ui.tsx` and `docs/ux/kit/jhp-ui.css` to `styles/jhp-ui.css` from governance `origin/main`, unchanged (the Global Constraints command). Update the pins in `tests/kit-copies.test.ts` (`ui-version: 3`). Change nothing else in this commit.
- [ ] `pnpm typecheck && pnpm build`, and `ui:snap` compare against the parent: **no change** (every K item is additive).

**5a. Button `sm`, `href`, IconButton props** (`refactor(ui): take the compact Button from the kit`):

- [ ] `Button`: the kit branch now covers every non-link variant and both sizes: `size="sm"` passes `size="sm"` to the kit. `href` renders next/link's `Link` with `className={clsx('jhp-btn', variantClass, size === 'sm' && 'jhp-btn--sm', className)}` (K3); `components/controls.tsx` is a G30 wrapper, so the class literal is allowed there. `ref` now passes to the kit (K1). `variant="link"` stays local (R14). Delete the local size, tone and disabled recipes that no branch uses any more (`BTN_SIZE`, `BTN_OUTLINE_TONE`, the solid and ghost class strings), keeping what the link variant reads.
- [ ] `IconButton`: `variant` passes to the kit prop (K2); the `jhp-btn--ghost` class string goes.
- [ ] `app/realized/page.tsx` passes `className="min-h-8"` to an `sm` button: delete it (the kit's compact size is 32px, which `min-h-8` restated; R6). This is the one call-site edit in 5a.
- [ ] Tests: the `S33_BUTTON_GOLDENS` list is replaced by kit goldens for `sm` (`jhp-btn jhp-btn--sm`, plus the variant modifier); the link-variant tests stay byte for byte; an `href` button renders `<a href="/" class="jhp-btn jhp-btn--sm">`.
- [ ] Visible: every `sm` button is the kit's compact button (32px, 10px radius, 12px text; was about 26px, 6px, 11px); solid `sm` buttons turn brand blue (QA); the error and not-found pages' "home" link is the kit's compact button.

**5b. ConfirmSubmitButton** (`refactor(ui): confirm in place with the kit's ConfirmButton`):

- [ ] `components/ConfirmSubmitButton.tsx` becomes a client wrapper over the kit's `ConfirmButton` with `submit`, `size="sm"` (or `md` from its prop), `pending` from `useFormStatus()`, `pendingLabel` from `copy.form.saving`, and `tone` `danger` for a reject or close, `info` otherwise (prop `tone?: 'danger' | 'info'`, default `info`). The confirm control is then the kit's primary button for `info`, its danger button for `danger`.
- [ ] Keep the app's form guard: a `ref` on a wrapping `<span>` finds `closest('form')` on mount and cancels any `submit` event whose `submitter` is not the armed confirm button. Delete the timer (`ARMED_MS`), `confirmStep` and `MIN_CONFIRM_MS` (K4 carries the 400 ms guard), and their tests; keep a test that a submitter-less submission is cancelled.
- [ ] New props on `ConfirmSubmitButton`: `question: string` (required; the kit's group is named by it). Call sites (`app/rebalance/proposals/[id]/page.tsx`, five): pass the new copy below. The `variant` prop goes (the kit decides the look); the four `variant="solid"` sites drop it. These are the call-site edits of 5b.
- [ ] New copy keys:

  | Module.key | en | ko |
  |---|---|---|
  | `common.form.cancel` | Cancel | 취소 |
  | `common.form.confirm` (value change: now the confirm button's label) | Confirm | 확정 |
  | `rebalanceProposal.targets.approveQuestion` | Write these targets to the allocation policy? | 이 목표를 자산 배분 정책에 저장할까요? |
  | `rebalanceProposal.plan.approveQuestion` | Fix this plan? It cannot be edited after approval. | 이 매매안을 고정할까요? 승인 후에는 바꿀 수 없습니다. |
  | `rebalanceProposal.plan.closeNoTradesQuestion` | Close this proposal with nothing to trade? | 매매 없이 이 제안을 종료할까요? |
  | `rebalanceProposal.statusCard.closeQuestion` | Close this proposal? | 이 제안을 종료할까요? |
  | `rebalanceProposal.statusCard.rejectQuestion` | Reject this proposal? | 이 제안을 거부할까요? |

  Check the `en` wording against what each action does in its server action before committing, and say in the report if a question overstates it.
- [ ] Tests: resting `type="button"`; after a press the group shows the question, a submit-type confirm and a cancel; Escape and Cancel disarm and return focus; pending disables the group; the form guard. G14 `form-page-polls` keeps passing (the component name is unchanged).
- [ ] Visible: on a rebalance proposal, pressing Approve, Close or Reject shows the question beside Confirm and Cancel in place of the label swap, and it no longer disarms after six seconds.

**5c. Disclosure** (`refactor(ui): take Disclosure from the kit`):

- [ ] `components/Disclosure.tsx` wraps the kit's `Disclosure`, keeping its props (`summary`, `children`, `variant`, `size`, `tone`, `text`, `spacing`, `weight`, `defaultOpen`, `id`, `className`). Mapping: `row` → kit `default` (44px, rule above); `boxed` and `card` → kit `boxed`; `plain` and `link` → kit `inline`. `size`, `tone`, `weight` and the `link` variant's info ink style a `<span>` the wrapper puts around `summary` (the kit summary inherits the type in `inline`); `text` and `spacing` go on the kit's `className` as today (placement and body text only, R6). `OperatorDetails` is unchanged (it passes `variant="boxed"`).
- [ ] The wrapper file joins `KIT_WRAPPERS` in G30.
- [ ] Tests: replace `Disclosure summary has a 24px target` and `OperatorDetails summary has a 24px target` with assertions on the kit classes per variant (`jhp-disclosure`, `--boxed`, `--inline`) and the summary's span classes; `row` keeps a 44px summary; `id` lands on the `<details>`; `defaultOpen` sets `open`. G20's tests are unchanged.
- [ ] Visible: every disclosure's marker is the kit's chevron at the start (the `row` variant's end chevron and the native triangle both go); `row` disclosures gain the kit's rule above; `card` disclosures lose the card fill (kit boxed has none) and take the default panel edge; summaries keep their size and ink. Review the daily briefing, the tax pages, `/health`, `/accounts/sources` and the position page by eye.

**5d. StatusLine for notices** (`refactor(ui): show form errors and notices as kit status lines`):

- [ ] `components/FormNotice.tsx` `FormError` keeps its props and renders the kit's `StatusLine` with `tone="danger"` and `text` set to the title plus the message list (K5); the `mb-4` spacing goes on `className`. The file joins `KIT_WRAPPERS`.
- [ ] `Callout`: when `role` is `status` or `alert` (12 sites; list them with `command grep -rn "<Callout[^>]*role=" app components`), the wrapper renders `StatusLine` with the Callout's `tone` and `children` as `text`. Without a role it renders as today (R15). `emphasis` and `size` do not apply to the status-line branch; if a role'd site passes `emphasis="rule"` or `layout="page"`, keep that site on the content branch and list it in the report.
- [ ] Tests: `FormError` renders `role="alert"`, `data-tone="danger"`, the list; a role'd Callout renders `jhp-status`; the existing Callout goldens for role-less callouts stay byte for byte.
- [ ] Visible: form errors and the role'd notices become kit status lines (icon, 3px accent bar, card fill, 12px text).

**5e. Form fields** (`refactor(ui): take Field and the form controls from the kit`), after QB:

- [ ] `components/form.tsx`: `Input`, `Select`, `Textarea` wrap the kit's (K8), mapping `size` `sm` and `md` → kit `sm`, `lg` → kit `md`; `Checkbox` keeps a bare checkbox (`.jhp-check`'s input rule) where it has no label, and `CheckField`/`CompactCheck` wrap `Check`. `LabeledControl` wraps the kit's `Field` with an element child (K7) for `layout="stacked"`; `inline` and `checkbox` layouts and the `labelStyle` options follow QB (default: the kit label for all, and `labelStyle` is then accepted and ignored, with a deprecation note, so call sites stay). `Field` (the suffixed number) keeps its suffix box as an app control inside the kit `Field` (category c for the suffix only). The file joins `KIT_WRAPPERS`; G18 and G21 keep `components/form.tsx` excluded.
- [ ] Tests: each control's kit class and size; `LabeledControl` wires `id`, `aria-describedby` and `aria-invalid` through the kit `Field`; hint and error ids; the settings forms post the same field names (a source test over `name=` attributes is unchanged).
- [ ] Visible: per QB. List the routes: `/tax-settings`, `/rebalance/settings`, `/net-worth/settings`, the tax planning forms, the filter bars on `/transactions`, `/realized`, `/taxes`.

**5f. Link segmented controls** (`refactor(ui): draw link segments with the kit classes`):

- [ ] `components/LinkChips.tsx` `LinkSegmentedControl` keeps its props and renders the kit's link form (K3): a `div` with `jhp-segmented jhp-segmented--sm`, `role="group"` and `aria-label` when `label` is given, and next/link `Link`s with `jhp-segmented__link` and `aria-current="true"` on the current one. Keep `scroll={false}` and `title`. Keep the "wraps inside the track below `sm`" behaviour only if the kit's `flex-wrap` gives it (it does: `.jhp-segmented` wraps). `TrendRangeLinks` is unchanged (it calls `LinkSegmentedControl`). `components/LinkChips.tsx` joins `KIT_WRAPPERS`; its G27 exclusion stays for the chips.
- [ ] Tests: `tests/link-segmented.test.ts` updated to the kit classes; `aria-current` on the current link only; no `aria-current` when `current` matches nothing.
- [ ] Visible: the period and scope segments (13 sites, including the trend range on the overview and holdings and the 2027 estimate segments) take the kit look: 32px links (was 32), 12px text (was 12), kit radius and selected pair.

**5g. The guide and the conformance check** (`docs(ui): point the guide at the Studio kit`):

- [ ] `docs/ui-guide.md`: replace the D22 paragraph ("Guidelines D22 asks React apps … Until then the rule above stands.") with the rule as it now stands: the D22 primitives come from the kit's `components/studio-ui/ui.tsx` and `styles/jhp-ui.css` through the app wrappers named per primitive; the wrappers keep the app's props; app code never imports the kit module or writes a kit class outside them (G30); kit copies are never edited, only replaced by a released copy (the pins test); the category-c components and why they stay local (the mapping table's reasons, one line each). Every Layout-table row for a D22 primitive says "the kit's".
- [ ] Remove the stale "S5" mentions from the guide and from code comments (`command grep -rn "S5" app components lib docs/ui-guide.md`).
- [ ] Final G30 wrapper list in `scripts/ui-guardrails.mjs`.
- [ ] Controller, after merge: the phase acceptance above, including the strict conformance check with no notices.

**Verification for each sub-PR:** as Task 2, plus the tests the sub-task names. **Controller run for each:** `ui:snap` compare against the previous sub-PR, both themes and languages, 1440 and 375 px, only the sub-task's visible list moving; `ui:a11y` both themes 0; keyboard pass over the changed controls (Tab order, focus ring, Escape where it applies); for 5b, arm, cancel, confirm and the pending state on a sample proposal; for 5e, submit each settings form once in sample mode.
