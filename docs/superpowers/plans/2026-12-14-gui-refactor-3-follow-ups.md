# GUI refactor 3: S0–S3 follow-ups (F1–F5)

Date: 2026-12-14. Starts on the scanner fix (#578, head `35651f4`), which sits on top of the S0–S3 stack (#558–#577).

Each task is one stacked PR. The work clears the follow-ups that the S0–S3 reviews deferred. S4 and S5 still wait on owner decisions Q1–Q8, and nothing here anticipates them.

**Out of scope:** the kit focus ring reaches only 2.99:1 on the light surface (S1 ruling O6). The fix belongs in a theme-kit release, because `styles/jhp-app-theme.css` is a kit copy that this repository never edits.

## Global constraints

- Never edit kit copies: `styles/jhp-app-theme.css`, `styles/jhp-nav.css`, `styles/jhp-ui.css`, `components/studio-ui/*`, `lib/studio-ui/*`.
- Write everything that is committed in English. Korean UI copy in `lib/ui-copy` is data.
- Add no new copy strings unless a task says so. Where a control needs an accessible name, reuse copy that already exists, such as the visible heading.
- Run checks in sample mode only. Never touch `.env.local`.
- Every PR passes all of these:
  - `pnpm test`, typecheck and lint;
  - `node scripts/ui-guardrails.mjs`, with the baseline still `{}`;
  - `pnpm build`;
  - `ui:a11y` in both themes with 0 violations.
- Every PR also gets a back-to-back screenshot-net compare. A visible change is listed in the PR body.
- The zero-baseline test pins the allowed-hit counts. A task that changes how many hits are allowed updates the pin in the same commit.

## F1: guardrail scanner hygiene

1. **One allow marker.** The marker `guardrail:allow <id>: <reason>` is currently parsed twice. The scanner builds the regex at `scripts/ui-guardrails.mjs` around line 1409. The test re-parses markers with its own regex in "every guardrail:allow marker names a check and a reason".
   - Export one definition from the scanner, for example a function that builds the marker pattern for a given id, plus the generic pattern.
   - Make the test use it.
   - Leave the older bare markers (`guardrail:allow grid`, `guardrail:allow data-text`) alone. They have their own checks.
2. **G24 group and peer variants.** G24 (self-styled focus) matches only `focus:`, `focus-visible:` and `focus-within:`. It misses `group-focus:`, `group-focus-visible:`, `group-focus-within:` and the `peer-focus*` equivalents. Do the following:
   - Extend the pattern.
   - Add test cases for each variant, plus one negative case.
   - Run the scanner on the repo. Port any new hit to the kit focus ring (the same fix S1-2 applied). If the indicator is genuinely not a focus ring for the control itself, use an allow marker with a reason and update the pin.

TDD: write the failing tests first.

## F2: primitive APIs and the guide

1. **`Table` `label`.**
   - Add an optional `label` prop. With `scroll`, the scroll wrapper gets `role="region"`, `aria-label={label}` and `tabIndex={0}`, so keyboard users can scroll it.
   - Without `label`, nothing changes.
   - Pass the existing visible heading text as the label at every `scroll` call site that has a heading nearby. Leave the others, and list them in the report.
   - Add a unit test for both shapes.
2. **`Panel` narrowing.** `label` and `live` only make sense on `as="section"`. Narrow the props type with a discriminated union so that `label` or `live` without `as="section"` fails typecheck. Pin this with a type-level test (`// @ts-expect-error`) in an existing typecheck-covered test file.
3. **Duplicated class constants** in `components/controls.tsx`:
   - `BTN_LINK_DANGER` repeats the action-link layout with danger text;
   - `TEXT_LINK_CURRENT` repeats the info link look;
   - the Button `link` variant base overlaps `TEXT_LINK_ACTION`.

   Build each from shared parts so that every look is defined once. Pin the rendered class lists before and after in a test, so the change is provably not visible.
4. **`docs/ui-guide.md`.** Document these APIs:
   - LabeledControl `labelStyle` (`caps` vs `plain`);
   - Button `variant="link"` and its `tone`/`linkSize`;
   - Th `scope`;
   - Tr `id`;
   - Table `label`;
   - the Panel narrowing.

   Match the guide's existing style.

## F3: link targets and the last hand-built empty blocks

1. **Link targets.** The `cell` and `quiet` TextLink variants have no minimum target height, and the cash-inflow matrix link lost `rounded-sm`, so its focus ring has square corners.
   - Give both variants a 24 px minimum target (WCAG 2.5.8; the kit's `--control-h` floor is not needed for an inline link). Do not let the row height grow: use `inline-flex items-center min-h-6`, or an equivalent that keeps the text baseline.
   - Put the rounding on the variant so the focus ring is rounded wherever the variant is used.
   - Check `ui:mobile` and the snaps for row-height changes. The controller runs them.
2. **Empty blocks.** Three hand-built empty states are left:
   - `components/PeriodChangeCard.tsx` around line 157;
   - the empty amount cell of the cash-inflow matrix (`app/cash-inflow/page.tsx`);
   - an empty band cell on the rebalance proposal page.

   Move each onto `EmptyState`, or onto `EmptyCell` for a table cell. Keep the copy. A small visible change is expected; list it.

## F4: a row variant for Disclosure

S3 ruling O5 left these row disclosures raw, because Disclosure's summary is a 24 px line and they need a full-width 44 px row target:
- `app/cash-inflow/page.tsx` around line 599;
- `app/spending/page.tsx` around line 217;
- `components/SpendingAnalytics.tsx` ×2.

The net-worth events toggle was ported in S3-2. Its hit area shrank from a 44 px band to a 24 px line.

1. Add `variant="row"` to `components/Disclosure.tsx`:
   - a full-width summary with a minimum height of 44 px;
   - the content laid out as the caller passes it (it may be two-sided);
   - the chevron at the end, rotating on open the way the other variants do;
   - the kit focus ring;
   - no native marker.

   Pin the summary classes in a test.
2. Port the four allow-listed sites and the net-worth events toggle to `variant="row"`, and remove their allow markers. Each row must look as it does today, apart from the chevron and focus treatment that the variant standardises; list any visible difference. This takes the G20 allowed count from 5 to 1 (the sidebar nav group stays, for S4). Update the pin.

## F5: chart dimming and live theme-color

1. **Dimmed bars.** In `components/charts.tsx` (around line 261), the bar chart draws unselected bars at `fillOpacity` 0.25 while one bar is selected. Composited on the card, a dimmed bar can fall below the 3:1 non-text contrast a chart mark needs.
   - Dim the bars in a way that keeps every dimmed bar at 3:1 or more against the card fill in both themes, and the selected bar visibly distinct (full colour plus outline).
   - Prefer computing the minimum opacity from the palette with `lib/contrast.ts`, or a single higher opacity that passes for every palette colour, over replacing the hue.
   - Pin it with a test that composites each palette colour at the chosen opacity over the card fill in both themes and asserts ≥3:1.
   - Leave the area-band and reference-area opacities alone. They are not marks the user must read.
2. **Live theme-color.** `app/layout.tsx` sets `<meta name="theme-color">` from the theme cookie at render time, so an in-app theme switch leaves the browser chrome on the old colour until the next load. The switcher is a kit file (`components/studio-ui/display-settings.tsx`), so add an app-side client component, mounted once in the layout, that:
   - watches `data-theme` on `<html>` with a MutationObserver;
   - rewrites the theme-color meta to `THEME_COLOR[theme]` from `lib/theme-color.ts`, or restores the two media-query entries when the theme returns to follow-the-OS.

   Unit-test the pure update function. Mounting needs no browser test.

## F6: one name per table, and a typed link layout

Added after F1–F5 landed as PRs. Clears three items that those reviews left open.

1. **One name per table.** F2 named five scroll regions with `Table` `label`. On the four taxes tables, the region name repeats the table's sr-only caption, so a screen reader announces it twice. `DataTable`, about 80 call sites that always scroll, names nothing unless the caller passes `caption`. Ruling: a scroll table is named once, by its caption, not by its region.
   - A table that has a caption takes no `label`. Remove `label` from the four taxes sites.
   - The daily-briefing largest-moves table gets an sr-only caption with the same text in place of its `label`.
   - Every `DataTable` call site without `caption` that sits under a visible heading (a Card or Panel `title`, a `SectionHeading`, a Disclosure `summary`) passes that heading's existing copy as `caption`. Reuse the exact expression the heading renders; add no new copy.
   - List the call sites left without a caption, and why, in the report. An example is a table that is the only content of a page whose `<h1>` already names it.
   - Keep `Table` `label` for a scroll table that cannot take a caption. Say so in its doc comment and in `docs/ui-guide.md`.
   - Add a test that every `DataTable` call site passes `caption`, or carries an allow comment with a reason.
2. **Typed `layout`.** `TextLink`'s `layout` prop is accepted on every variant but read only by `cell` and `quiet`. Narrow the props type so that `layout` on another variant fails typecheck, the way F2 narrowed `Panel`. Pin it with `@ts-expect-error` cases.

The screenshot net should show no change: captions are sr-only.

## Order

F1 → F2 → F3 → F4 → F5 → F6. F2 and F3 both touch `components/controls.tsx`, and F3 builds on F2's shared parts.
