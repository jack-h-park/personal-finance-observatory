# GUI Refactor 3, S2: Shared Primitives Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. Each task below is handed to a separate implementer and is self-contained.

**Goal:** Build the shared components the pages keep re-implementing by hand (a disclosure, a textarea, a labelled-control wrapper, page tabs read from the nav model, a colour swatch, a hero figure, an empty-cell placeholder, card spacing, a neutral callout, table densities, one label+value atom), so that S3 can move the bypass markup counted by G18–G21 and G27–G29 onto them with no visual change for the common cases. Existing screens do not change, except the trend period control (an intended change) and two defect fixes that sample screenshots do not capture.

**Architecture:** Four stacked PRs, one task each, on top of S1-5. Each new primitive emits, as static lookup tables, the class strings of the copies it is meant to replace, and is pinned by a `renderToStaticMarkup` class-string test in the style of `tests/ui-primitives.test.ts`. S2 moves call sites only where a component in the source plan's "changed components" table absorbs them: `OperatorDetails` (now a wrapper over `Disclosure`), `MetricHeroCard` (over `HeroFigure`), `PrivateAccessNotice` and the twin boxes in `app/error.tsx` and `app/not-found.tsx` (over `Callout tone="neutral"`), `MiniStat`, `Total` and `MetaItem` (over the new atom), `TrendRangeLinks` (over `LinkSegmentedControl`) and the dead `FormSaved`. Every page-level port (33 raw `<details>`, 70 labels, 3 textareas, 10 tables, 7 swatches, 3 hero copies, 9 empty spans, 76 card margins) is S3; this plan gives S3 the mapping.

**Tech Stack:** Next.js 15 app router, React 19 server components (`useId` is allowed in them; `components/Tabs.tsx` already uses it), Tailwind 3 with the tokenized theme, `node:test` through `tsx --test`, the S0 guardrail script and screenshot net.

**Spec:** The third GUI refactoring plan (2026-12-10, base `0fd07b1`): "shared component consistency" (the bypass table, "new shared components", "shared components to change", "difference from the shared kit (D22)") and the S2 row (four PR groups; done when every component has tests and existing screens show no screenshot change). Shared guidelines D22 (kit primitives) and D25 (surfaces and boundaries). The S0 plan (`docs/superpowers/plans/2026-12-11-gui-refactor-3-s0-safety-net.md`, G17–G29 and their allow lists) and the S1 plan (five PRs, S1-1 to S1-5) land first. This file is the authority for the implementer. Every file:line below was verified on the S0 worktree (`0fd07b1` plus S0 work); line numbers drift, so match on the quoted string.

## Global Constraints

Binding for every task (copied from the controller's constraints file):

- Worktree: the per-PR worktree the controller gives you.
- Never use the Fable model. Do not dispatch subagents at all.
- Never edit kit copies: `styles/jhp-app-theme.css`, `styles/jhp-nav.css`, `styles/jhp-ui.css`, `components/studio-ui/*`, `lib/studio-ui/*`. Do not import from `components/studio-ui/ui.tsx` either: it is `'use client'` and its `Field` takes a function child, which a server component cannot pass. Prop names follow the kit where that costs nothing (noted per component), so S5 can swap implementations.
- Everything committed is English. No Hangul in code comments, docs, commit messages. Korean UI copy in `lib/ui-copy` and Korean test fixtures are data and stay Korean. Do not change any copy (no new copy keys either; none is needed).
- No real account names, numbers, amounts or dates. Fixtures use invented values.
- Never point a check at real data. Sample mode only. Never touch `.env.local`. Never run anything on the ops host; never deploy.
- No new npm dependencies.
- Commit trailer: `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Conventional subjects.
- Do not push, do not open PRs (the controller does that).
- Prefix shell commands with `export PATH=$HOME/.nvm/versions/node/v22.22.3/bin:$PATH`.
- Tests: `STOCK_ALLOW_NO_ACCOUNT_MAP=1 STOCK_PYTHON_BIN=$PWD/.venv/bin/python pnpm test` (several minutes; iterate with `pnpm exec tsx --test tests/<file>.test.ts`). Known local-only flakes: the Toss Bank balance test and the `parseLlmJson` 200 ms timing test.
- `pnpm typecheck`; `pnpm lint` (fallback `pnpm exec eslint --no-eslintrc -c .eslintrc.json --ext .ts,.tsx app lib components` on `Plugin "@next/next" was conflicted`); `node scripts/ui-guardrails.mjs` exit 0; `pnpm build`.
- Browser checks (`ui:a11y`, `ui:snap`, `ui:mobile`, `ui:shape`) need the sample server the controller runs at `http://127.0.0.1:3143`; implementers do NOT start servers. Each task ends with a "controller run" list.
- Recurring traps (each passes tsc and lint): two Tailwind utilities setting one property on one element (later-emitted wins silently); a default prop that silently picks a language (no new primitive here has a `language` prop, because none renders copy of its own; `OperatorDetails` keeps its required `language`); a refactor that quietly changes English copy; ugrep `grep` silently skipping files with NUL bytes or gitignored files (retry with `command grep -a`).
- S2-specific rules:
  - **S1 owns tokens and states.** Do not touch `bg-sunken`, `bg-row-hover`, `info-text`, disabled or focus classes. Where a new primitive shares a recipe (Textarea and `CONTROL_BASE`, `Tr`'s hover, `TONE_STYLES.neutral`), reference the existing constant instead of copying its string, so the value is whatever S1 left it.
  - **No primitive takes `className` for size, colour or padding.** Margins are a bounded `spacing` value. The only `className` allowed on a new primitive is placement in a parent's flex or grid (`basis-*`, `flex-1`, `min-w-0`, `max-w-*`, `w-*`), and its doc comment says so.
  - **Primitives stay importable from `'use client'` files**: no `'use client'` of their own unless stated, no server-only imports (`lib/adapters/*`, `lib/i18n-server`).
  - **Guardrail baselines only go down.** Run `node scripts/ui-guardrails.mjs --update-baseline` only where the task says a count drops, and confirm with `git diff scripts/ui-guardrails.baseline.json` that nothing rose.

## Review Focus

- Every task: a "no visual change" claim is backed by a test that pins the exact class string (or full markup) the replaced copy emitted; existing exact-string tests in `tests/ui-primitives.test.ts` pass unedited (they are the zero-change proof for `OperatorDetails`, `MiniStat`, `Total`, `MetricHeroCard`).
- Task 1: the summary 24px recipe lives only in `components/Disclosure.tsx`; `OperatorDetails` renders byte-identical markup; `LabeledControl` ties hint and error to the control with `aria-describedby`, keeps them out of the label's accessible name, and works in a server component; `Textarea` reuses `CONTROL_BASE`.
- Task 2: the sidebar renders identically with a `tabs` field present; no real nav entry gains tabs; `PageTabs` marks exactly one tab `aria-current="page"`.
- Task 3: `Callout tone="neutral"` reproduces the error and not-found boxes' classes (the added `text-ink-2` is inherited by nothing that renders); `Table` densities reproduce today's `Th`/`Td` strings at the default; G27 drops by exactly three.
- Task 4: `TrendRangeLinks` is the only visible change in the phase, on `/` and `/holdings`; `FormSaved` has zero references left outside old plan docs.

## Delivery

Four stacked PRs, one task each, opened by the controller:

| PR | Task | Base | Suggested branch | Visible change |
|---|---|---|---|---|
| S2-1 | Task 1, disclosure, textarea, labelled control | S1-5 | `claude/gui-refactor-3-s2-1-disclosure-fields` | none |
| S2-2 | Task 2, page tabs and nav model | S2-1 | `claude/gui-refactor-3-s2-2-page-tabs` | none |
| S2-3 | Task 3, display primitives | S2-2 | `claude/gui-refactor-3-s2-3-display-primitives` | none in sample captures (private-mode notice: defect fix) |
| S2-4 | Task 4, label+value atom, trend period, dead code | S2-3 | `claude/gui-refactor-3-s2-4-atoms-trend-range` | trend period control on `/`, `/holdings` |

Shared files: `components/ui.tsx` (barrel; Tasks 1, 3, 4), `tests/ui-primitives.test.ts`, `docs/ui-guide.md` (Layout table, import paragraph, guardrail table), `scripts/ui-guardrails.mjs` (allow lists, Tasks 1 and 3). Rebases are mechanical. PR bodies describe components, recipes and counts; they never quote Korean text or real data. Each PR body lists the screens expected to change (from the task's controller run) and every allow-list entry it changes.

**Phase acceptance (controller, after S2-4):** `ui:snap` light and dark against S1-5 differs only on the TrendRangeLinks cards; `ui:a11y` 0 violations both themes; `ui:mobile` no new findings (the segmented track wraps inside itself at 375 px); guardrails exit 0 with G27 lowered by 3 and nothing raised.

## Open decisions

None blocks starting; each has a recommended default that the plan follows. The controller confirms with the owner before the PR that applies it merges.

- **O1. A fourth Disclosure variant, `card`.** The source names three (plain, boxed, link). Four raw disclosures are page-level cards (`rounded-md border border-line bg-card`, summary `px-4 py-2.5|py-3`: daily briefing ×2, cash-raise, tax-planning opportunity analysis). Default: add `card` so S3 ports them with at most a 2 px summary-height shift. Alternative: three variants, and S3 turns those four into `Card`s with a disclosure inside (bigger visual change, and they then count toward the card budget).
- **O2. `defaultOpen`, not `open`.** The source says `open`. The kit's `Disclosure` calls the same thing (the initial `open` attribute of a server-rendered `<details>`) `defaultOpen`. Default: `defaultOpen`, so S5 is a rename-free swap. Alternative: `open`.
- **O3. Where the 76 `<Card className="mb-5|mt-5">` move.** Default: S2-3 adds `Card spacing` only; the mechanical codemod is S3-5 (with boxes and legends), keeping S2 to primitives. Alternative: a separate commit in S2-3.
- **O4. Atom call sites.** Default: `MiniStat`, `Total`, `MetaItem` stay as named one-line wrappers over `LabeledValue` (36 call sites untouched, existing exact tests unchanged). Alternative: migrate the 36 sites and delete the three exports.
- **O5. Table density lives on `Th`/`Td`, not on `Table`.** Server components cannot read context, and a `Table`-level descendant variant (`[&_td]:p-2`) would win over `Td`'s own padding only by selector specificity. Default: a `density` prop on `Th` and `Td` (S3 sets it per cell; the raw tables have 4–9 cells each). Alternative: `Table density` through descendant variants with a test on compiled order.
- **O6. Underlined summaries.** Six tax-calculator disclosures underline their summary in body ink. Default: S3 maps them to `link` (info colour, medium; one link look). Alternative: keep an underline as a fifth look.
- **O7. TrendRangeLinks group name.** The chips are bare links today, so the segmented control gets no `label` (no `role="group"`), and no copy key is added. Alternative: add a common "Period" copy key and pass it, which names the group for screen readers.

---

### Task 1: Disclosure, Textarea, LabeledControl (PR S2-1)

**Background (verified):**
- `components/OperatorDetails.tsx:12–13`: `<details className="rounded-md border border-line-subtle p-3 text-label text-ink-3">`, `<summary className="min-h-6 cursor-pointer font-medium leading-6 text-ink-2">`, then `<div className="mt-3 space-y-3">{children}</div>`. Tests at `tests/ui-primitives.test.ts:982–1000` pin the summary text and the 24px recipe (`min-h-6`, `leading-6`, no `flex`).
- The 24px rule for a summary is `min-h-6 … leading-6`, never `flex` (`docs/ui-guide.md` "Phone width" and "Accessibility and phone width").
- Raw `<details>`: 33 outside `OperatorDetails` in 22 files. Raw `<textarea>`: `app/rebalance/settings/page.tsx:180`, `app/rebalance/proposals/[id]/page.tsx:246`, `components/SpendingOwnerReview.tsx:35`. Raw `<label>`: 70 outside `components/form.tsx` and the kit.
- `components/form.tsx`: `CONTROL_BASE` (line 19, S1-2 removes its ring and opacity), `CONTROL_SIZE` `sm`/`md`/`lg` (line 38), `Input`/`Select`/`Checkbox` spread `...rest` onto the native element, `Field` (line 86) wraps a label around a suffixed input and cannot take a `Select` or `Checkbox`. `components/form.tsx` is already the G18 and G21 allow-listed file.
- `Label` (`components/metric.tsx:254`) takes `as?: 'div' | 'span'`.

**Disclosure API** (new `components/Disclosure.tsx`, hook-free, exported from `components/ui.tsx`):

```ts
export type DisclosureVariant = 'plain' | 'boxed' | 'link' | 'card' // 'card' per O1
const DISCLOSURE_BOX = { plain: '', boxed: 'rounded-md border border-line-subtle p-3', link: '', card: 'rounded-md border border-line bg-card' } as const
const DISCLOSURE_TEXT = { none: '', 'label-2': 'text-label text-ink-2', 'label-3': 'text-label text-ink-3', caption: 'text-caption', 'caption-3': 'text-caption text-ink-3' } as const
const DISCLOSURE_SPACING = { 'mt-1': 'mt-1', 'mt-2': 'mt-2', 'mt-3': 'mt-3', 'mt-4': 'mt-4', 'mb-3': 'mb-3', 'mb-5': 'mb-5', inset: 'mx-4 mb-3' } as const
const SUMMARY_SIZE = { body: 'text-body', caption: 'text-caption', label: 'text-label', micro: 'text-micro' } as const
const SUMMARY_TONE = { ink: 'text-ink', 'ink-2': 'text-ink-2' } as const

export function Disclosure(props: {
  summary: ReactNode            // kit name
  children: ReactNode           // rendered as-is after the summary: no wrapper, the caller owns body spacing
  variant?: DisclosureVariant   // default 'plain'
  size?: keyof typeof SUMMARY_SIZE   // summary text size; omitted inherits
  tone?: keyof typeof SUMMARY_TONE   // summary ink; ignored by 'link' (always text-info); omitted inherits
  weight?: 'regular' | 'medium'      // default 'medium' for boxed, link, card; 'regular' for plain
  text?: keyof typeof DISCLOSURE_TEXT // body text on the <details>; default 'none'
  spacing?: keyof typeof DISCLOSURE_SPACING
  defaultOpen?: boolean         // kit name (O2); sets the initial open attribute
  id?: string                   // anchor target
}): JSX.Element
```

Class composition (order matters only for the byte-identical `OperatorDetails` test):
- `<details>`: `clsx(spacing && DISCLOSURE_SPACING[spacing], DISCLOSURE_BOX[variant], DISCLOSURE_TEXT[text])`, `open={defaultOpen || undefined}`, `id`.
- `<summary>`: `clsx('min-h-6 cursor-pointer', variant === 'card' && 'px-4 py-2.5', size && SUMMARY_SIZE[size], weight === 'medium' && 'font-medium', 'leading-6', variant === 'link' ? 'text-info' : tone && SUMMARY_TONE[tone])`.

`OperatorDetails` becomes `<Disclosure variant="boxed" text="label-3" tone="ink-2" summary={common.operatorDetails}><div className="mt-3 space-y-3">{children}</div></Disclosure>`, which yields exactly `<details class="rounded-md border border-line-subtle p-3 text-label text-ink-3"><summary class="min-h-6 cursor-pointer font-medium leading-6 text-ink-2">…`.

**S3 mapping of the 33 raw disclosures** (exact = same classes apart from adding the missing 24px recipe):

| Variant | Sites | Notes for S3 |
|---|---|---|
| `boxed` | `components/SnapshotTaxContext.tsx:56` (`spacing="mt-3"`, `size="body"`), `components/AssetCoverageNote.tsx:32` (`tone="ink"`, `defaultOpen`), `components/PeriodChangeCard.tsx:362` (`spacing="inset"`, `text="label-2"`, `tone="ink-2"`) | exact |
| `boxed` | `components/SavedSaleComparisons.tsx:199, 305` | border `line` → `line-subtle`; `space-y-3` moves to a body div; summary gains the 24px target (defect) |
| `card` (O1) | `app/daily-briefing/page.tsx:401, 450` (`spacing="mb-5"`, `size="body"`, `tone="ink-2"`) | exact apart from `leading-6` |
| `card` (O1) | `app/tax-planning/cash-raise/page.tsx:89` (`id`, `defaultOpen`), `app/tax-planning/page.tsx:342` | summary `py-3` → `py-2.5`, `text-body-lg` → `body` at cash-raise; drop `shadow-card` at tax-planning |
| `link` | `app/net-worth/page.tsx:631`, `app/cash-inflow/page.tsx:369` (`size="label"`), `components/AccountInventoryReview.tsx:48` | exact; AccountInventoryReview gains the 24px target (defect) |
| `link` (O6) | `components/InvestmentTaxReserve.tsx:238`, `components/KrOverseasStockTax.tsx:137`, `components/CrossBorderSaleTax.tsx:190`, `components/HypotheticalTaxPlanning.tsx:39, 58, 61` | underline in body ink → info, medium |
| `plain` | `app/tax-planning/page.tsx:276` (`size="body"`, `tone="ink"`, `weight="medium"`; keep `mt-4 border-t border-line-subtle pt-3` on a wrapper div), `app/cash-inflow/page.tsx:295, 613`, `app/net-worth/page.tsx:447`, `app/rebalance/proposals/[id]/page.tsx:696`, `app/cash-flow/page.tsx:92`, `app/realized/page.tsx:234` (`defaultOpen`), `components/AssetCoverageNote.tsx:53`, `components/SpendingAnalytics.tsx:80, 114`, `components/TaxPlanTimeline.tsx:74` | exact or gains the 24px target; TaxPlanTimeline drops `flex items-center` (rule fix) |
| `plain` | `app/net-worth/page.tsx:383` (card-footer toggle, `-mx-4 -mb-4 mt-4 border-t`, summary `px-4 py-3`) | S3 keeps the bleed and rule on a wrapper and accepts a 4 px shorter summary |
| stays bespoke | `components/SidebarNav.tsx:71` (client nav group, S4), `components/FilterBar.tsx:83` and `app/cash-inflow/page.tsx:596` (flex summary with the marker hidden on purpose, `list-none`), `app/spending/page.tsx:217` (44px list rows), `app/data-connections/page.tsx:97` (CSS module, S3-4) | S3 decides per site; each needs either a variant or a named allow-list entry before G20 reaches 0 |

**Textarea API** (in `components/form.tsx`, next to `Input`):

```ts
export function Textarea({ size = 'lg', mono = false, className, ...rest }:
  Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'size'> & { size?: ControlSize; mono?: boolean })
// <textarea className={clsx(CONTROL_BASE, CONTROL_SIZE[size], 'w-full', mono && 'font-mono', className)} {...rest} />
```
`w-full` but not `block`: the three raw ones are inline-block, and `block` would remove the descender gap under them. S3 mapping: buy lists (`px-3 py-2 font-mono text-label`) → `size="sm" mono` (padding 12/8 → 8/4); outlook answer (`px-3 py-2 text-caption`) → `size="md"`; owner review (`p-2`, no size) → `size="md"`. The S1 ring and disabled states come with `CONTROL_BASE`.

**LabeledControl API** (in `components/form.tsx`; name avoids the existing `Field`; kit-aligned `label`/`hint`/`error`):

```ts
export function LabeledControl(props: {
  label: ReactNode
  children: ReactElement         // exactly one control element that forwards id and aria-* to the focusable node
                                 // (Input, Select, Textarea, Checkbox, or a raw native element); not form.tsx's Field
  layout?: 'stacked' | 'inline' | 'checkbox'   // default 'stacked'
  labelStyle?: 'caps' | 'caps-micro' | 'muted' // stacked only; default 'caps'
  size?: 'label' | 'caption' | 'body'          // inline and checkbox row text; default 'label'
  align?: 'center' | 'start'                   // checkbox only; 'start' for a wrapping description
  hint?: ReactNode
  error?: ReactNode
  info?: ReactNode                             // stacked only: a HelpPopover after the label
  className?: string                           // placement only (basis-*, flex-1, min-w-0, max-w-*)
}): JSX.Element
```

How it links without a render prop (the kit's `Field` needs a function child, which a server component cannot pass): `const auto = useId()`; `const child = Children.only(children)`; `id = child.props.id ?? auto`; `hintId = `${id}-hint``, `errorId = `${id}-error``; `cloneElement(child, { id, 'aria-describedby': clsx(child.props['aria-describedby'], hint != null && hintId, error != null && errorId) || undefined, 'aria-invalid': error != null ? true : child.props['aria-invalid'] })`. `useId` and `cloneElement` both work in server and client components. Hint and error render outside the `<label>`, so they describe the control without joining its name.

Markup and class strings:
- `stacked`: `<div className={clsx('block', className)}>` + label + control + hint + error. `caps`: `<Label as="label" htmlFor={id} className="mb-1 block">` (identical classes to today's dominant `<Label as="span" className="mb-1 block">` inside `<label className="block">`, 17 sites plus 18 with a `basis-*`/`max-w-*` width); `caps-micro`: the same with `size="micro"`; `muted`: `<label htmlFor={id} className="block text-label text-ink-3">` (the rebalance fill fields, `RangeSelectForm`). With `info`: `<div className="mb-1.5 flex items-center"><Label as="label" htmlFor={id} size="micro">…</Label><HelpPopover align="left">{info}</HelpPopover></div>` (the four tax-planning settings, popover now outside the label).
- `inline` (label text, then control): `<label className={clsx('flex items-center gap-1.5', SIZE[size], className)}>{label}{control}</label>` (`app/realized/page.tsx:206`).
- `checkbox` (control, then text): `<label className={clsx('flex gap-2', align === 'start' ? 'items-start' : 'min-h-6 items-center', SIZE[size], className)}>{control}{label}</label>` (`KrOverseasStockTax.tsx:74`, `SnapshotTaxEstimates.tsx:121`, `SavedSaleComparisons.tsx:292`, rebalance settings `:156, :163` with `align="start" size="caption"`; their `text-ink-2` row colour becomes inherited ink, a change S3 lists).
- With `hint` or `error`, `inline` and `checkbox` render `<div className={className}>` holding the `<label>` row (without `className`) and the messages.
- Hint: `<span id={hintId} className="mt-1 block text-label leading-snug text-ink-3">` (Field's recipe); error: `<span id={errorId} className="mt-1 block text-label leading-snug text-danger">`; in `checkbox` layout both add `pl-6` (16px box + 8px gap).
- `Label` gains `as: 'label'` and an optional `htmlFor` (`as?: 'div' | 'span' | 'label'`); its class order is unchanged.

S3 mapping of the 70 labels: `stacked caps` ≈ 37 (the `block` family, the two `block text-micro … uppercase` labels, one at `app/tax-planning/plans/[id]/page.tsx:113`, as `caps-micro`), `stacked muted` ≈ 9 (rebalance fills, `RangeSelectForm`), `checkbox` ≈ 9, `inline` ≈ 3; the 8 `grid gap-1 text-body` labels in `app/taxes/records/[id]/page.tsx` and `app/taxes/view.tsx` go to `stacked caps` as part of S3-1's rewrite of those two files (visible: sentence case body → caps label); `CompactCheck`, `CheckField` and `Field` in `form.tsx` stay.

**Files:**
- Create: `components/Disclosure.tsx`, `tests/labeled-control.test.ts`
- Modify: `components/OperatorDetails.tsx`, `components/form.tsx`, `components/metric.tsx` (`Label` `as`/`htmlFor` only), `components/ui.tsx`, `tests/ui-primitives.test.ts`, `scripts/ui-guardrails.mjs` (G20 exclude and doc comment), `tests/ui-guardrails.test.ts` (only if it pins G20's exclude), `docs/ui-guide.md`

**Steps:**

- [ ] Before editing, capture the golden: `renderToStaticMarkup(h(OperatorDetails, { language: 'en', children: h('p', null, 'x') }))` and `… 'ko' …`; paste both strings into a new test `OperatorDetails markup is unchanged by the Disclosure wrapper` that asserts equality.
- [ ] Write the failing Disclosure tests in `tests/ui-primitives.test.ts`: one per variant asserting the exact `<details>` and `<summary>` class strings (plain with nothing set → details has no `class` attribute at all and summary is `min-h-6 cursor-pointer leading-6`; boxed; link with `size="label"` → `min-h-6 cursor-pointer text-label font-medium leading-6 text-info`; card → `min-h-6 cursor-pointer px-4 py-2.5 font-medium leading-6`); `Disclosure summary has a 24px target` (every variant: `min-h-6`, `leading-6`, no `flex`/`inline-flex`); `defaultOpen` emits `open=""` and its absence emits no `open`; `id` and `spacing="inset"` forwarded; children render directly after `</summary>` with no wrapper.
- [ ] Create `components/Disclosure.tsx` per the API (doc comment: owns the 24px summary recipe; prop names follow the kit's `Disclosure`; `card` per O1). Rewrite `OperatorDetails` over it. Run the tests; the golden and the two existing OperatorDetails tests pass unedited.
- [ ] Write the failing `Textarea` tests: the class string equals `clsx(CONTROL_BASE, CONTROL_SIZE.lg, 'w-full')` read from the rendered `Input` with `size="lg"` plus ` w-full` (so the test follows S1's `CONTROL_BASE` without restating it); `mono` adds `font-mono`; `rows`, `name`, `aria-label`, `defaultValue` forwarded; no `opacity-`, no `ring-`. Implement.
- [ ] Write `tests/labeled-control.test.ts` (render harness of `tests/sidebar-nav.test.ts`): stacked caps renders `<div class="block"><label for="ID" class="font-medium uppercase text-ink-3 text-label tracking-[0.08em] [&amp;:lang(ko)]:tracking-normal mb-1 block">`; the control carries the same `id`; an `Input` child with its own `id` keeps it; `hint` → the control's `aria-describedby` equals the hint span's `id`, and the hint is not inside `<label>`; `hint` + `error` → both ids in order and `aria-invalid="true"`; an existing `aria-describedby` on the child is kept first; each layout with a `Select`, a `Checkbox`, a `Textarea` and a raw `<input>` child; checkbox layout puts the control before the text and `items-start` drops `min-h-6`; inline/checkbox without messages render a root `<label>`, with messages a root `<div>`; `info` renders the popover outside the `<label>`; `Children.only` throws on two children. Implement in `form.tsx`; extend `Label`.
- [ ] `components/ui.tsx`: export `Disclosure`; update the header comment's module list. `Textarea` and `LabeledControl` are imported from `@/components/form` like `Input` (re-exporting `form.tsx` through the barrel would create an import cycle: `form.tsx` imports `Label` from `@/components/ui`).
- [ ] Guardrails: in `scripts/ui-guardrails.mjs`, G20 `raw-details` exclude changes from `['components/OperatorDetails.tsx', …KIT_COPIES]` to `['components/Disclosure.tsx', …KIT_COPIES]` (OperatorDetails no longer holds a `<details`); update G20's doc comment ("instead of `Disclosure`"). G18 and G21 allow lists are unchanged (Textarea and LabeledControl live in the already-excluded `components/form.tsx`). Run `node scripts/ui-guardrails.mjs`: exit 0 and no count changes; no `--update-baseline`.
- [ ] `docs/ui-guide.md`: Layout table rows `a section that opens on demand` → `<Disclosure>` — `variant` plain / boxed / link / card, `size`, `tone`, `text`, `spacing`, `defaultOpen`, `id`; owns the 24px summary; `a labelled control with a hint or an error` → `<LabeledControl>` — `layout` stacked / inline / checkbox, any single control child, hint and error tied by `aria-describedby`; `a multi-line text field` → `<Textarea>`. Import paragraph: `components/form.tsx` (`Input`, `Select`, `Textarea`, `Checkbox`, `LabeledControl`, `Field`) is imported from its own file; `Disclosure` from `@/components/ui`. "Phone width" and "Accessibility and phone width": the summary recipe is owned by `Disclosure` (`Disclosure summary has a 24px target`). "Operator detail": `OperatorDetails` is `Disclosure variant="boxed"` with the operator summary. Guardrail table: G20 row "use `Disclosure`", G21 row "use `LabeledControl` (or `Field` for a suffixed number)", G18 row unchanged; the allow-list paragraph names `components/Disclosure.tsx` for G20 instead of `components/OperatorDetails.tsx`.
- [ ] Run touched tests, `pnpm typecheck`, lint, guardrails, `pnpm build`, full `pnpm test`.
- [ ] Controller run: `ui:snap` light and dark against S1-5: **no changes** (OperatorDetails renders on `/data-map`, `/health` and the position page; identical markup). `ui:a11y` both themes: 0.
- [ ] Commit: `feat(ui): add Disclosure, Textarea and LabeledControl primitives`

---

### Task 2: PageTabs and the nav model's `tabs` (PR S2-2)

**Background (verified):**
- `lib/nav.ts:8` `NavLink = { href: RouteHref; label: string; supplementary?: true; localPilot?: true }`; `NavGroup` (line 11) holds plain `{ href, label }` items; `navItems` (line 39) flattens links and group items for the sidebar, `lib/page-names.ts` (lines 59, 82) and `components/SidebarNav.tsx:33`. The model's data is `lib/ui-copy/pages/sidebar.ts` (`sections: navSections([...])`, en and ko), so labels are already per-language strings there, not keys.
- `components/Tabs.tsx:22`: server component, `label`, `items: { key, href, label, description? }[]`, `current`, marks the current link `aria-current="page"`, wraps in `mb-6`. Tests at `tests/ui-primitives.test.ts:326–361`.
- S4 (waiting on owner decisions Q1–Q6) is what will move pages under tabs. S2 must not change the sidebar or any page.

**API:**

```ts
// lib/nav.ts
/** A tab of a page: a sibling view reached from that page's header, not from the sidebar. */
export type NavTab = { href: string; label: string }   // href may carry a query (`/taxes?tab=history`)
export type NavLink = { href: RouteHref; label: string; supplementary?: true; localPilot?: true; tabs?: readonly NavTab[] }
/** The page's name and tabs, or null when the page has none. Reads NavLinks only; group items carry no tabs. */
export function navTabs(sections: readonly NavSection[], page: RouteHref): { label: string; tabs: readonly NavTab[] } | null

// components/PageTabs.tsx (server component, no hooks of its own)
export function PageTabs(props: {
  page: RouteHref                    // the page's own sidebar href
  current: string                    // the href of the tab being shown; matched exactly
  language: Language
  sections?: readonly NavSection[]   // defaults to getPageCopy('sidebar', language).sections; tests pass a fixture
}): JSX.Element | null
// renders <Tabs label={found.label} items={found.tabs.map((t) => ({ key: t.href, href: t.href, label: t.label }))} current={current} />
// returns null when navTabs is null or tabs is empty
```

`navItems` must ignore `tabs` (it already copies only `href`/`label`, so no code change; a test pins it). No real entry gains `tabs`.

**Files:**
- Create: `components/PageTabs.tsx`, `tests/page-tabs.test.ts`
- Modify: `lib/nav.ts`, `docs/ui-guide.md`

**Steps:**

- [ ] Write `tests/page-tabs.test.ts` with an invented fixture (`[{ label: 'Area', items: [{ href: '/taxes', label: 'Taxes', tabs: [{ href: '/taxes', label: 'Overview' }, { href: '/taxes?tab=records', label: 'Records' }] }, { href: '/holdings', label: 'Holdings' }] }]`, typed with `navSections`):
  - `navTabs` returns the label and both tabs for `/taxes`, null for `/holdings` and for an href not in the fixture.
  - `PageTabs` with `current: '/taxes?tab=records'` renders one `<nav aria-label="Taxes">`, two links in fixture order, exactly one `aria-current="page"` on the Records link; with a `current` that matches no tab, none; for `/holdings`, `''`.
  - Sidebar unchanged: `navItems(fixture, opts)` deep-equals `navItems(fixtureWithoutTabs, opts)`; `renderToStaticMarkup(SidebarNav)` (harness of `tests/sidebar-nav.test.ts`) with the fixture equals the render without `tabs`.
  - No real page has tabs yet: for `en` and `ko`, every NavLink in `getPageCopy('sidebar', language).sections` has no `tabs` (comment: S4 populates them after the menu decisions; delete this assertion then), and `PageTabs` for every `ROUTE_HREFS` entry renders `''`.
- [ ] Add `NavTab`, the optional `tabs`, and `navTabs` to `lib/nav.ts` (doc comments as above). Create `components/PageTabs.tsx`. Run the test.
- [ ] `docs/ui-guide.md`: Layout table row `tabs between a page's sibling views` → `<PageTabs page current language>` — reads the page's `tabs` from the nav model (`lib/nav.ts`, data in the sidebar copy); the sidebar never shows them; keep `<Tabs>` for tabs that switch a view inside one page. "Information architecture": one sentence that a page's tabs live on its sidebar entry, so the sidebar and the tab row cannot disagree. Import paragraph: `components/PageTabs.tsx`.
- [ ] Run the test, `tests/nav.test.ts`, `tests/sidebar-nav.test.ts`, `tests/page-names.test.ts`, typecheck, lint, guardrails (no change), build, full `pnpm test`.
- [ ] Controller run: `ui:snap` against S2-1: **no changes**.
- [ ] Commit: `feat(ui): read page tabs from the nav model`

---

### Task 3: Swatch, HeroFigure, EmptyCell, Card spacing, Callout neutral, Table density (PR S2-3)

**Background (verified):**
- Swatch copies (G28): `h-2 w-2 rounded-pill` with `style={{ backgroundColor }}` at `app/cash-inflow/page.tsx:519`, `app/holdings/WeightsView.tsx:201, 212`, `app/holdings/MarketMixView.tsx:113`, `components/ShareSummary.tsx:33`; `h-2 w-2 rounded-full` at `components/SnapshotTrendCard.tsx:129`; `mr-2 inline-block h-2.5 w-2.5 rounded-full align-middle` with `style={{ background }}` at `components/AllocationShares.tsx:59`. Their parents are `inline-flex items-center gap-1.5` (holdings legends), `flex min-w-0 items-center gap-1.5 text-ink-3` (ShareSummary, cash-inflow) and a `flex items-center gap-1.5 text-label text-ink-3` div (SnapshotTrendCard). S1-4 adds a module-private `SeriesName` in `components/charts.tsx` (an 8 px SVG dot, `gap: 6`, `var(--text-secondary)`).
- Hero copies: `mt-2 text-hero-sm font-medium leading-none tracking-normal text-ink sm:text-hero` at `components/card.tsx:278` (MetricHeroCard, after `<Label variant="eyebrow">`, with an optional `mt-2 text-body text-ink-3` hint), `app/cash-inflow/page.tsx:414`, `app/net-worth/page.tsx:257`, `app/spending/page.tsx:154`.
- Empty spans: `<span className="text-ink-3">` holding `EMPTY_VALUE` at `app/rebalance/proposals/[id]/page.tsx:481, 625, 629, 694, 717, 729`, or `copy.none` at `app/net-worth/page.tsx:575`, `app/accounts/page.tsx:60, 161` (nine; the source counted eight). `EMPTY_VALUE` is re-exported by `lib/format.ts:5`.
- `CardRow`'s spacing (`components/layout.tsx:39`): `{ below: 'mb-5', above: 'mt-5', none: '' }`, written first in the class list. `Card` (`components/card.tsx:39–61`) takes `className`; `<Card className="mb-5">` ×46 and `"mt-5"` ×14 on one line, 76 in G29's count.
- `Callout` (`components/card.tsx:184`): tones info/success/warning/danger; `emphasis` strong (`TONE_STYLES`, which already has `neutral`, `controls.tsx:31`), soft (`CALLOUT_SOFT`), rule; non-rule boxes are `rounded-md border px-3 py-2`; `as` div/p; `spacing` mb-3/mb-4/mt-3; `layout` aside.
- Boxes to absorb: `components/PrivateAccessNotice.tsx` `<aside aria-label={title} className="mb-5 rounded-lg border border-line bg-card px-4 py-3 text-sm text-ink-2">` (renders only in private mode; `text-sm` is Tailwind's default 14 px, off the app's type scale, and `rounded-lg` is off the box radius); `app/error.tsx:30` and `app/not-found.tsx:14` `<div className="mx-auto max-w-xl rounded-md border border-line bg-card px-5 py-6 shadow-card">`. Each holds 1 in the G27 `hand-built-box` baseline.
- `Th` `pb-2 pr-3 font-medium` + align, `Td` `py-2 pr-3` + align, `Tr` `align-top` + S1's row-hover class (`components/table.tsx:59–89`). Raw tables' cells (10 tables, 7 files): `p-3` (`app/taxes/view.tsx`, `app/taxes/records/[id]/page.tsx`), `p-2` (`components/SavedSaleComparisons.tsx`), `py-2` row headers with `px-1` cells (`InvestmentTaxReserve`, `KrOverseasStockTax`, `CrossBorderSaleTax`), `py-1` headers with `py-2` cells (`AllocationShares`). None hovers.

**APIs:**

```ts
// components/Swatch.tsx (new; exported from components/ui.tsx)
const SWATCH_SIZE = { sm: 'h-2 w-2', md: 'h-2.5 w-2.5' } as const
export function Swatch({ color, size = 'sm', placement = 'flex' }: { color: string; size?: keyof typeof SWATCH_SIZE; placement?: 'flex' | 'text' })
// <span aria-hidden="true" className={clsx('inline-block shrink-0 rounded-pill', SWATCH_SIZE[size], placement === 'text' && 'mr-2 align-middle')} style={{ backgroundColor: color }} />
const LEGEND_TONE = { inherit: '', secondary: 'text-ink-2', muted: 'text-ink-3' } as const
export function LegendItem({ color, children, as = 'span', tone = 'inherit', size = 'sm' }:
  { color: string; children: ReactNode; as?: 'span' | 'li' | 'div'; tone?: keyof typeof LEGEND_TONE; size?: keyof typeof SWATCH_SIZE })
// <as className={clsx('inline-flex items-center gap-1.5', LEGEND_TONE[tone])}><Swatch color={color} size={size} />{children}</as>

// components/card.tsx
const HERO_VALUE = 'mt-2 text-hero-sm font-medium leading-none tracking-normal text-ink sm:text-hero'
export function HeroFigure({ eyebrow, value, hint, children }: { eyebrow: ReactNode; value: ReactNode; hint?: ReactNode; children?: ReactNode })
// <div><Label variant="eyebrow">{eyebrow}</Label><div className={HERO_VALUE}>{value}</div>{hint ? <div className="mt-2 text-body text-ink-3">{hint}</div> : null}{children}</div>
// Card gains: spacing?: keyof typeof BLOCK_SPACING (default 'none'); className list becomes clsx(BLOCK_SPACING[spacing], 'relative rounded-md border border-line bg-card', …)
// Callout: tone: Tone (adds 'neutral'); CALLOUT_SOFT.neutral = 'border-line bg-card text-ink-2'; CALLOUT_RULE.neutral = 'border-line';
//   strong neutral = TONE_STYLES.neutral (S1's sunken fill); as?: 'div' | 'p' | 'aside'; label?: string (aria-label, for an aside);
//   spacing adds 'mb-5'; size adds 'body'; layout?: 'aside' | 'page' where 'page' = padding 'px-5 py-6' INSTEAD of 'px-3 py-2', plus 'mx-auto max-w-xl shadow-card'

// components/spacing.ts (new, no JSX): export const BLOCK_SPACING = { below: 'mb-5', above: 'mt-5', none: '' } as const
// components/layout.tsx: CardRow's local SPACING is replaced by BLOCK_SPACING (one source for both; card.tsx cannot import layout.tsx, which imports the barrel)

// components/table.tsx
const TH_DENSITY = { flush: 'pb-2 pr-3', padded: 'p-2', spacious: 'p-3' } as const
const TD_DENSITY = { flush: 'py-2 pr-3', padded: 'p-2', spacious: 'p-3' } as const
export type TableDensity = keyof typeof TH_DENSITY   // 'flush' (default, today's), 'padded', 'spacious' (O5)
// Th: clsx(TH_DENSITY[density], 'font-medium', CELL_ALIGN[align], className); Td: clsx(TD_DENSITY[density], CELL_ALIGN[align], className)
// Tr gains hover?: boolean (default true); false drops S1's row-hover class (the raw tables do not hover)
export function EmptyCell({ children = EMPTY_VALUE }: { children?: ReactNode }) // <span className="text-ink-3">{children}</span>
// EMPTY_VALUE is a dash in every language, so the default picks no language; a word such as copy.none is passed as children.
```

Callout `layout="page"` composes `clsx(spacing, 'rounded-md border', 'px-5 py-6', size…, relaxed…, CALLOUT_SOFT.neutral, 'mx-auto max-w-xl shadow-card')`: the error box's classes plus `text-ink-2`, which no child inherits (its `h1` is `text-ink`, its `p` `text-ink-2`, `Note` `text-ink-3`, both `Button`s set their own colour). One padding pair is emitted, never two (trap 1).

S3 mapping: Swatch/LegendItem for the seven dots (holdings legends → `LegendItem as="li"` exact; ShareSummary and cash-inflow keep their `flex min-w-0` span and use `Swatch`; SnapshotTrendCard → `LegendItem as="div" tone="muted"` with `text-label` from its parent; AllocationShares → `Swatch size="md" placement="text"`); HeroFigure for the three page copies (net-worth passes its coverage block as `children`, spending its `Note` as `children`); `EmptyCell` for the nine spans; `Card spacing` for the 76 margins (O3); raw tables → `Table`/`Th`/`Td` with `density="spacious"` (taxes view and record), `"padded"` (saved sale comparisons), `"flush"` (the three tax result tables and allocation shares: their `px-1` cells become `pr-3`, and allocation's `py-1` header becomes `pb-2`), `Tr hover={false}`; S3 also decides whether their headers take `Thead`'s uppercase label style.

**Files:**
- Create: `components/Swatch.tsx`, `components/spacing.ts`
- Modify: `components/card.tsx`, `components/layout.tsx` (`SPACING` → `BLOCK_SPACING` only), `components/table.tsx`, `components/ui.tsx`, `components/PrivateAccessNotice.tsx`, `app/error.tsx`, `app/not-found.tsx`, `components/charts.tsx` (only `SeriesName`, if S1-4 added it)
- Modify: `tests/ui-primitives.test.ts`, `tests/private-access-notice.test.ts` (assertions on content stay; add one on the classes), `scripts/ui-guardrails.mjs` (G28 exclude), `scripts/ui-guardrails.baseline.json`, `docs/ui-guide.md`

**Steps:**

- [ ] Goldens first. `app/error.tsx` is a client component that reads the page language and `app/not-found.tsx` is async and reads cookies, so pin them statically: a test reads both sources and asserts each contains `<Callout tone="neutral" emphasis="soft" layout="page">` and no `rounded-md border` literal; a render test of `Callout tone="neutral" emphasis="soft" layout="page"` asserts its class set equals `mx-auto max-w-xl rounded-md border border-line bg-card px-5 py-6 shadow-card` plus `text-ink-2` (compare as sets of tokens).
- [ ] Failing tests in `tests/ui-primitives.test.ts`:
  - `Swatch` sm/md and `placement="text"`: exact class strings, `aria-hidden="true"`, `style="background-color:var(--x)"`; `LegendItem` as li/div, tones.
  - `HeroFigure` exact markup; `MetricHeroCard` output unchanged (the existing MetricHeroCard tests pass unedited; add one exact-markup test captured before the change).
  - `Card spacing="below"` → section class starts `mb-5 relative rounded-md border border-line bg-card`; `above` → `mt-5 …`; default → no margin token; `BLOCK_SPACING` equals the values `CardRow` renders (render `CardRow spacing="below"|"above"` and compare the leading token).
  - `Callout tone="neutral"` soft, strong (class contains `TONE_STYLES.neutral` imported from `components/controls`), rule (`border-l-2 border-line px-3 py-1`); `layout="page"` emits `px-5 py-6` and not `px-3`/`py-2`; `as="aside" label="L"` emits `<aside aria-label="L"`; `spacing="mb-5"`, `size="body"`.
  - `Th`/`Td` default strings unchanged (`pb-2 pr-3 font-medium`, `py-2 pr-3`); `density="padded"` → `p-2 font-medium` / `p-2`; `"spacious"` → `p-3`; never both `p-*` and `py-*` on one cell; `Tr hover={false}` → `align-top` only; `EmptyCell` default renders `<span class="text-ink-3">—</span>` with `EMPTY_VALUE` imported, and children replace it.
- [ ] Implement `components/spacing.ts`, `components/Swatch.tsx`, the `card.tsx` and `table.tsx` changes; switch `CardRow` to `BLOCK_SPACING`; export `Swatch`, `LegendItem`, `HeroFigure`, `EmptyCell` from `components/ui.tsx` (update its header comment). `MetricHeroCard` renders `<HeroFigure eyebrow={eyebrow} value={value} hint={hint} />` in place of its inner div.
- [ ] Absorb the three boxes: `PrivateAccessNotice` → `<Callout tone="neutral" emphasis="soft" as="aside" label={title} spacing="mb-5" size="body">` around the same two paragraphs (`font-medium text-ink` title, `mt-1 leading-relaxed` description). Intended change, private mode only: 14 px → 13 px (`text-body`), radius `lg` → `md`, padding 16/12 → 12/8 px (defect: off-scale size and radius). `app/error.tsx` and `app/not-found.tsx` → `<Callout tone="neutral" emphasis="soft" layout="page">` around their unchanged children.
- [ ] If `components/charts.tsx` has S1-4's `SeriesName`, make its body `<LegendItem color={color} tone="secondary">{children}</LegendItem>` (same 8 px dot, 6 px gap, secondary ink; one legend look for charts and tables). Its own file then holds no swatch markup.
- [ ] Guardrails: G28 `inline-swatch` exclude becomes `['components/Swatch.tsx', …KIT_COPIES]` (doc comment: "use `Swatch`"); G19 (`components/table.tsx`) and G27 (`components/card.tsx`, `components/LinkChips.tsx`) unchanged. Run `node scripts/ui-guardrails.mjs --update-baseline`; expected diff: `hand-built-box` loses `app/error.tsx`, `app/not-found.tsx`, `components/PrivateAccessNotice.tsx` (3 → 0 for those files) and nothing else moves.
- [ ] `docs/ui-guide.md`: Layout table rows `a colour dot in a legend` → `<Swatch>` / `<LegendItem>`; `a page's lead figure outside MetricHeroCard` → `<HeroFigure>`; `a missing value in a table cell` → `<EmptyCell>` (dash by default; pass a word such as `copy.none`); `a card's distance from the next block` → `Card spacing` below / above / none (the same values as `CardRow`); extend the Callout row: `tone` adds neutral, `layout="page"` for a boundary page's box, `as="aside"` with `label`; extend the table row: `Th`/`Td` `density` flush / padded / spacious, `Tr hover`. Import paragraph: `components/spacing.ts` is internal. Guardrail table: G28 "use `Swatch`", G29 "use `Card spacing`"; the allow-list paragraph adds `components/Swatch.tsx` for G28 (and drops it from the "no file exclusion" list).
- [ ] Run touched tests, typecheck, lint, guardrails, build, full `pnpm test`.
- [ ] Controller run: `ui:snap` light and dark against S2-2: **no changes** (`/` and `/holdings` MetricHeroCards identical; the not-found page, if captured, identical). `ui:a11y` both themes: 0. Not captured: the private-mode notice (intended change above) and chart tooltips.
- [ ] Commit: `feat(ui): add Swatch, HeroFigure, EmptyCell, Card spacing, a neutral Callout and table densities`

---

### Task 4: One label+value atom, TrendRangeLinks on the segmented control, FormSaved removed (PR S2-4)

**Background (verified):**
- The three exported label+value atoms account for exactly the source's 36 places: `<MiniStat` ×17, `<Total` ×15, `<MetaItem` ×4, in `app/health/page.tsx` (11), `app/holdings/page.tsx` (7), `app/daily-briefing/page.tsx`, `app/positions/[market]/[ticker]/page.tsx`, `app/realized/page.tsx` (4 each), `app/lots/page.tsx`, `app/page.tsx` (3 each). Their markup, pinned by exact tests at `tests/ui-primitives.test.ts:158–170, 229–240`:
  - `MiniStat` (`components/layout.tsx:197`): `<div><div class="text-caption text-ink-3">L</div><div class="font-medium tabular-nums text-{tone}">V</div></div>`.
  - `Total` (`components/layout.tsx:228`): the same with the `Label` recipe on the label.
  - `MetaItem` (`components/metric.tsx:290`): `<span><span class="text-ink-3">{label} </span>{children}</span>`.
  The source's other two kinds are hand-built: 32 `<dt>`/`<dd>` pairs (`text-ink-3` term over a `text-ink` description, e.g. `app/rebalance/page.tsx:348–350`, `app/tax-planning/plans/[id]/page.tsx:183–186`, `components/AssetCoverageNote.tsx:38–50`), which the atom's `dl` form covers for S3. `Stat` (27) and `MetricField` (100) are larger metric blocks and are out of scope.
- `components/TrendRangeLinks.tsx:9–16` renders `LinkChips` (`info` chips: `rounded-sm border px-2 py-1 text-label font-medium`, active `border-line-selected bg-selected text-info`) over `TREND_RANGES` (nine periods). Callers: `components/SnapshotTrendCard.tsx:115` (on `/` and `/holdings`), `app/holdings/WeightsView.tsx:143`, `app/holdings/MarketMixView.tsx:61`, each in a `Card`'s `action`. `LinkSegmentedControl` (`components/LinkChips.tsx:159`) is the guide's card-toolbar single choice ("Chip groups": "Inside a card toolbar, a single choice is a `<LinkSegmentedControl>` … period, view, scope, metric"); it wraps inside its track below `sm`.
- `FormSaved` (`components/FormNotice.tsx:14`): zero callers in `app/`, `components/`, `lib/`, `scripts/`; referenced by `components/ui.tsx:7, 10`, `tests/ui-primitives.test.ts:12, 786–792`, `docs/ui-guide.md:104, 221`, and old plan docs (history; leave them).

**API:**

```ts
// components/metric.tsx (exported from components/ui.tsx)
export function LabeledValue(props: {
  label: ReactNode
  value: ReactNode
  /** 'stacked': label over value (MiniStat, Total); 'inline': "label value" in running text (MetaItem). */
  layout?: 'stacked' | 'inline'              // default 'stacked'
  /** stacked only: 'caption' = caption ink-3 (MiniStat); 'caps' = the Label recipe (Total). */
  labelStyle?: 'caption' | 'caps'            // default 'caption'
  /** stacked only: the value's tone; the value is medium weight, tabular. Inline values inherit. */
  tone?: Tone                                // default 'neutral'
  /** stacked only: 'div' renders two divs; 'dl' renders <div><dt>…</dt><dd>…</dd></div> for a caller's <dl>. */
  as?: 'div' | 'dl'                          // default 'div'
}): JSX.Element
```

Markup: stacked div → `<div><div class={LABEL}>{label}</div><div class={clsx('font-medium tabular-nums', VALUE_TONE[tone])}>{value}</div></div>` where `LABEL` is `text-caption text-ink-3` or `<Label>`; `as="dl"` swaps the inner divs for `dt`/`dd` with the same classes; inline → `<span><span className="text-ink-3">{label} </span>{value}</span>`. `VALUE_TONE` moves from `layout.tsx` to `metric.tsx` (or `METRIC_VALUE_TONE`, already identical there, is reused; check both maps are equal and keep one). Wrappers (O4): `MiniStat = (p) => <LabeledValue {...p} labelStyle="caption" />`, `Total = (p) => <LabeledValue {...p} labelStyle="caps" />`, `MetaItem = ({ label, children }) => <LabeledValue layout="inline" label={label} value={children} />`, each with a one-line doc comment naming its role.

TrendRangeLinks:

```tsx
export function TrendRangeLinks({ selected, hrefFor }: { selected: TrendRange; hrefFor: (key: TrendRange['key']) => string }) {
  return (
    <LinkSegmentedControl
      items={TREND_RANGES.map((range) => ({ key: range.key, href: hrefFor(range.key), label: range.key === 'all' ? <CommonLabel label="all" /> : range.label }))}
      current={selected.key}
    />
  )
}
```
No `label` (O7): today's chips form no group either. Signature unchanged, so the three callers do not change. **Intended visible change** on every card that shows it (the snapshot trend card on `/` and `/holdings`, the weights and market-mix cards on `/holdings`), light and dark, both languages: nine separate bordered chips (24 px, 11 px text, info-coloured current) become one bordered track (32 px options, 12 px text, ink current on `bg-selected`), the same control the cards' own view and scope rows already use; the card header grows by about 8 px; at 375 px the options wrap inside the track.

**Files:**
- Modify: `components/metric.tsx`, `components/layout.tsx`, `components/ui.tsx`, `components/TrendRangeLinks.tsx`, `components/card.tsx` (comment at line 46 only), `components/FormNotice.tsx`
- Modify: `tests/ui-primitives.test.ts`, `tests/link-segmented.test.ts` (add the TrendRangeLinks case), `docs/ui-guide.md`

**Steps:**

- [ ] Failing tests: `LabeledValue` stacked caption, stacked caps, tone, `as="dl"` (exact markup with `dt`/`dd`), inline (exact `MetaItem` markup); `MetaItem` exact markup test (none exists yet: capture it before the change). The existing `MiniStat` and `Total` exact tests must pass unedited after the wrappers land.
- [ ] Implement `LabeledValue`; rewrite the three as wrappers; dedupe the tone map; export `LabeledValue` from `components/ui.tsx`.
- [ ] Failing test in `tests/link-segmented.test.ts`: `TrendRangeLinks renders one segmented track`: the output contains exactly one `rounded-md border border-line-control` track, nine links, `aria-current="true"` only on the selected key, the `min-h-8` option class, and no `rounded-sm border px-2 py-1` chip class. `tests/enum-code-labels.test.ts` ("the All trend range reads the shared word") must pass unedited.
- [ ] Rewrite `TrendRangeLinks` (doc comment: a card-toolbar period is a segmented control, see the guide's Chip groups). Update the comment at `components/card.tsx:46` (the action box keeps a fragment of links as one header item; it no longer names TrendRangeLinks). The `Card header wraps, and a fragment action stays one header item` test keeps its own fragment fixture and needs only its comment updated.
- [ ] Delete `FormSaved` from `components/FormNotice.tsx` (and its now-unused `Badge` import; update the file's header comment: one shape, the error alert), from `components/ui.tsx` (export and header comment), the `FormSaved` import and the `FormSaved renders the success Badge` test in `tests/ui-primitives.test.ts`. Confirm: `command grep -rn FormSaved app components lib scripts tests docs/ui-guide.md` prints nothing after the doc edit.
- [ ] `docs/ui-guide.md`: Layout table row "a boxed strip of figures" names `LabeledValue` as the atom (`MiniStat`, `Total`, `MetaItem` are its named forms; `as="dl"` inside a `<dl>`); row "the result of a form post" drops `<FormSaved>` (header `status` for a saved notice; `FormError` above the first card); line 221's paragraph drops the `FormSaved` sentence; the import paragraph's `metric.tsx` list adds `LabeledValue`; "Chip groups": one sentence that `TrendRangeLinks` is a `LinkSegmentedControl`.
- [ ] Run touched tests, typecheck, lint, guardrails (no change expected; G16's planted `TrendRangeLinks` case in `tests/ui-guardrails.test.ts` is source-text only and unaffected), build, full `pnpm test`.
- [ ] Controller run: `ui:snap` light and dark against S2-3. Expected changes, **light and dark**, `ko` and `en`: `/` (snapshot trend card header) and `/holdings` (snapshot trend, weights and market-mix card headers), and anything below them that shifts by the taller header. The sample has no snapshot history, so if a card renders its empty state without the action, say which cards showed no diff. Everything else: no change (the 36 atom sites are byte-identical). `ui:mobile` at 375 px: no sideways scroll on `/` and `/holdings`; `ui:a11y` both themes: 0.
- [ ] Commit: `refactor(ui): unify label+value atoms, segment the trend period, drop FormSaved`

---

## Phase acceptance (controller)

After S2-4, on the top of the stack:

- [ ] `ui:snap` light and dark against S1-5: differences only on the Task 4 cards.
- [ ] `ui:a11y` 0 violations on every `UI_ROUTES` entry, `ko` and `en`, light and dark; `ui:mobile` and `ui:shape` in both themes: no new findings.
- [ ] `node scripts/ui-guardrails.mjs`: exit 0; against S1-5's baseline, `hand-built-box` is 3 lower and no check is higher.
- [ ] `docs/ui-guide.md` Layout table has a row for `Disclosure`, `LabeledControl`, `Textarea`, `PageTabs`, `Swatch`/`LegendItem`, `HeroFigure`, `EmptyCell`, `Card spacing`, and the extended `Callout`, table and atom rows; the guardrail allow-list paragraph names `components/Disclosure.tsx` (G20) and `components/Swatch.tsx` (G28).
- [ ] Hand S3 the mapping tables in Tasks 1 and 3 and the bespoke-disclosure list.
