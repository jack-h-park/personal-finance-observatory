# UI guide

What the interface is made of, and how to change it without breaking something
quietly. Written at the end of the GUI refactor (P0–P5), from what actually went
wrong during it.

## The short version

- Copy lives in `lib/ui-copy/`, never in a page.
- Layout comes from `CardRow` and `KpiBand`, never from a hand-written grid class.
- Type sizes come from the named scale, never from `text-[13px]`.
- A route's name comes from the sidebar, and nowhere else says it.
- Before you open a pull request: `pnpm typecheck && pnpm lint && pnpm test && pnpm ui:guardrails && pnpm build`.

## Copy

Every string a reader sees comes from `lib/ui-copy/`:

- `common.ts` — the vocabulary shared by every screen: All, Search, freshness,
  priority, form and error wording.
- `pages/<page>.ts` — one module per route, read with `getPageCopy('review', language)`.

Each module is wrapped in `defineCopy({ en, ko })`, which infers the shape from
`en` and pins `ko` to it. A missing translation is a compile error, not a
sentence that silently stays English — seven pages had drifted to English-only
before that existed, and `/health` still had no module at all as late as P4.

**Language.** English is the default (UX guidelines D1, D16): with no `jhp_lang`
cookie the pages render English and `<html lang="en">`. Korean is the second
language, chosen in the Studio app bar's display settings, which writes
`jhp_lang=ko` for every `*.jackpark.me` app. The older
`stock-observatory-language` cookie is still read when `jhp_lang` is absent.
`resolveLanguage` in `lib/i18n.ts` is the one place that decides.

**App list.** The app bar's list of apps is not in this repository, which is
public. The browser reads `/service-directory.json` from the gateway at run time
(`lib/studio-directory.ts`). Until it arrives the bar knows this app alone, and
if it cannot be read, as in a local copy without the gateway, the Apps panel says
so and links to the Launcher. Do not add a copy of the list.

Two rules that are not obvious:

- **Read `tax_term` through `copy.terms`, and `cost_note` from its
  `cost_status`.** The ingest writes `tax_term` as data; a page maps the stored
  value to a label with `copy.terms[value] ?? value`. `cost_note` is not stored:
  the adapter derives it from `cost_status`, and a page renders
  `copy.costNotes[cost_status] ?? cost_note`.
- **Build a sentence in the copy module, not in the JSX.** English needs plural
  agreement where Korean needs none, so a sentence assembled from fragments in a
  component forces Korean to carry English grammar. Pass the raw values in and
  let each language do what it needs — see `health.degradedBody`, which takes the
  step list rather than a joined string precisely so both languages use it.

### Korean vocabulary

New Korean copy uses these words for these terms, so one concept reads one way
on every page (G12 reports the English left behind):

| English term | Korean |
|---|---|
| snapshot | 스냅샷 |
| ingest | 수집 |
| refresh (the run) | 갱신 |
| provenance | 출처 |
| override | 수동 지정 |
| triage | 분류 |
| freshness | 최신성 |
| version | 버전 |
| revision | 리비전 |
| netting (verb) | 상계 |
| proxy | 대용값 |
| ticker (in prose) | 종목 |
| wash sale | 워시세일 |
| Opportunity map | 기회 지도 |
| Tax Settings (page) | 세금 설정 |
| staged baseline | 단계적 기준안 |
| Reporting Rate of Exchange | 재무부 보고 환율 |

## Naming

`lib/page-names.ts` holds the set of route hrefs and the product name. The
**names themselves** are not there — they are read back from the sidebar copy,
because that is the name the reader clicked to arrive.

So one route has one name, used in three places: the sidebar entry, the browser
tab (`routeMetadata`), and the page heading. `tests/page-headings.test.ts`
asserts the heading matches the sidebar in both languages. Seven routes
disagreed before it existed.

`PageHeader`'s `emphasis` must be a **trailing** substring of `title` — that is
how the brand gradient is applied. It is not enforced by types, so the same test
checks it: six headings were rendering with no gradient because the emphasis was
a leading substring instead.

## Layout

| you want | use |
|---|---|
| a row of cards under the header | `<CardRow>` — `columns` 1 / 2 / 3 / `hero` / `main` / `side-main`, `spacing` below / above / none |
| the metric strip inside a hero card | `<KpiBand>` |
| a text link | `<TextLink>` — `variant` action (default: the link beside a card or page heading, info blue, 24px target) / underlined (a standalone link in body ink) / inline (a link inside a sentence or a cell's text: info blue, underlined) / cell (a link that names a table row: info blue, medium; `mono` for a code or ticker) / quiet (a row or list link in inherited ink that underlines on hover; `tone="ink-3"` for a faint one); cell and quiet links have a 24px target with rounded focus corners, and `layout` block / flex (default inline) sets their display, never `className`; `layout` on any other variant fails typecheck; `size`, `current` for the selected item of a quiet or cell list; external URLs go through it too |
| a submit button | `<SubmitButton>` — shows a pending state; `size="md"` is the kit's 44px button (`solid` its brand-blue primary, `outline` its default, `ghost` its ghost); `sm` (the default) is the kit's 32px compact button; `Button` takes the same mapping, plus `tone` (neutral or danger only), where `outline` `tone="danger"` is the kit's danger button |
| an action that is not a navigation but reads as a link | `<Button variant="link">` — TextLink's action look on a `<button>`, at any `size` (it stays app-local: the kit has no link primitive); `linkSize` caption (default) / label / body; `tone="danger"` for a destructive one |
| a table | `Table` with `size`, or `DataTable`; `Table scroll` scrolls sideways in a focusable wrapper; a scroll table is named once, by an sr-only `<caption>` (`DataTable` `caption`) holding its visible heading's copy, so a table with a caption takes no `label`, and `label` (the visible heading text of its card, never new copy) names the wrapper as a region only for a scroll table that cannot take a caption; every `DataTable` call site passes `caption` or carries a `guardrail:allow uncaptioned-table: <reason>` comment on the tag's line or the line above (a unit test reads it, not the scanner); `Th` / `Td` `density` flush (default) / padded / spacious / grid (a bordered matrix: 8px, 16px sides from `sm`; headers top, cells middle); `Th scope` col / row (a row header pads like a `Td` and aligns left); `Tr hover={false}` for rows that are not scanned across, `Tr id` for a row that is a link target (`#version-…`) |
| a missing value in a table cell | `<EmptyCell>` — a dash by default; pass a word such as `copy.none` as children |
| a boxed strip of figures | `<StatStrip>` of `<Stat>`; `<MiniStatGrid>` of `<MiniStat>` for small tiles; `<TotalsStrip>` of `<Total>` above a list table. The label+value atom is `<LabeledValue>`: `MiniStat`, `Total` and `MetaItem` are its named forms, and `as="dl"` renders a dt/dd pair inside a `<dl>` |
| a status or category tag | `<Badge tone>` — the kit's badge; see [Badges](#badges) |
| a choice among a few options held in client state | `<SegmentedControl label options value onChange>` — the kit's segmented control: native radios, so arrow keys move the choice; option labels are strings |
| a single choice that lives in the URL (period, view, scope) | `<LinkSegmentedControl>` — the kit's segmented link classes on the app's `Link`, compact; see [Chip groups](#chip-groups) |
| a row of link chips (filters, scopes) | `<LinkChips>` or one `<LinkChip>` — a selection carries `aria-current`, a toggle does not |
| a named group of chips ("Scope: All / KR / US") | `<ChipGroup label>` around the chips — never a bare `text-label` span in front of them; see [Chip groups](#chip-groups) |
| tabs that change the page | `<Tabs>` — the current tab carries `aria-current="page"` |
| tabs between a page's sibling views | `<PageTabs page current language>` directly under the page header — reads the page's `tabs` from the nav model (`lib/nav.ts`, data in the sidebar copy); the sidebar never shows them; tabs are gated like sidebar links (`supplementary`, `localPilot`), and the row renders nothing when fewer than two are visible; keep `<Tabs>` for tabs that switch a view inside one page |
| an inset box inside a card | `<Panel>` — `pad` (sm / md / tall / lg / row / responsive), `text` (including `label`), `layout` (including `stack-3` and `row`), `fill` sunken / faint / none, `edge` subtle / default, `bordered`, `as="a"` for a link tile, `as="section"` with `label` (its accessible name) and `live="polite"`; `label` and `live` on any other `as` fail typecheck |
| a toned message box | `<Callout>` — `tone` (including neutral), `emphasis` strong / soft / rule; `layout="page"` for a boundary page's box (error, not found); `as="aside"` with `label` |
| a notice (a load failure, a missing input, a done or failed action) | `<Callout role>` — `role="alert"` with `tone="danger"`, `role="status"` with any other tone; it renders the kit's status line, see [Notices](#notices) |
| a colour dot in a legend | `<Swatch>`, or `<LegendItem>` for a dot and its name |
| a page's lead figure outside `MetricHeroCard` | `<HeroFigure>` — `eyebrow`, `value`, `hint`, extra blocks as children |
| a card's distance from the next block | `Card spacing` below / above / none — the same values as `CardRow` |
| the result of a form post | `status={{ severity: 'ok', label }}` on the header for a saved notice; `<FormError>` (the kit's danger status line) above the first card |
| a button that changes policy | `<ConfirmSubmitButton question>` instead of `<SubmitButton>` — the kit's `ConfirmButton`; `tone` danger for an action that ends a proposal, info (default) otherwise; `size` sm (default) or md |
| a muted footnote | `<Note>` — `size`, `spacing` (above-0.5 to above-3, below-2 to below-5), `relaxed`, `title`, `row`, `band`; phrasing content only; a width or a footnote's own rule goes on a wrapper `<div>` |
| a heading inside a page or card body | `<SectionHeading>` — `level`, `size` page / section / sub / minor / caption, `tone` default / muted (ink-2) / ink-3 / danger / inherit, `spacing`, `tracking`, `eyebrow`, `subtitle`, `layout`, `id` |
| a share or progress bar | `<ShareBar>` for segments, `<ProgressBar>` for one percentage (clamped to 0–100) |
| a broker and account in a table cell | `<AccountCell>` (`components/PositionCell.tsx`) — broker over `maskAccountLabel(account)`, each line truncated |
| a help note beside a label or figure | `<HelpPopover>`; `<Stat info>` renders one for you (`Stat renders an info popover when given info`) |
| a route's loading state | `app/loading.tsx` renders `<PageSkeleton>`; a route's own `loading.tsx` wraps its shape in the kit's `RouteSkeleton` |
| an icon-only button | `<IconButton label>` — the kit's, 44px; `variant` ghost (default) or default; `className` is placement only |
| a position in a table cell | `<PositionCell>` — market badge and ticker link, with the name under them or alone |
| a main column and a fixed side column inside a card | `<Split>` — `side`, `at`, `gap`, `sideFirst` |
| a section that opens on demand | `<Disclosure>` — `variant` plain / boxed / link / card / row, `size`, `tone`, `text`, `spacing`, `defaultOpen`, `id`; the kit's `Disclosure` through this wrapper (plain and link → kit inline, 24px summary; boxed and card → kit boxed; row → kit default, 44px summary with a rule above) |
| a labelled control with a hint or an error | `<LabeledControl>` — the kit's field: `layout` stacked (label, hint, control, error) / inline / checkbox (the kit's check), any single control child, hint and error tied by `aria-describedby`, an error sets `aria-invalid`; every layout takes the kit's label (owner ruling QB), so `labelStyle` and `size` are accepted and ignored |
| a text input, a select | `<Input>`, `<Select>` — the kit's controls: `size` sm and md are the kit's compact 32px control, lg (default) its 44px control; they fill their container, so pass `w-auto` (or a width) where one keeps its content width; `className` is placement only |
| a multi-line text field | `<Textarea>` — the kit's textarea, sized as `Input`; `mono` for pasted ticker lists |
| equal columns of fields, panels or cards inside a card | `<Columns>` — `columns` (a recipe key such as `sm-2`, `2-md-4`), `gap`, `as` div / dl; `className` never carries `grid-cols-*` or `gap-*` |

Do not write the grid class by hand. Fifty-one copies of five arrangements
existed before `CardRow`, which is how a fifty-second comes to differ by one
utility.

Import the primitives from `@/components/ui`; it stays the import path and
re-exports four modules: `components/card.tsx` (`Card`, `MetricHeroCard`,
`HeroFigure`, `EmptyState`, `HeroAside`, `Panel`, `Callout`),
`components/metric.tsx` (`MetricField`, `Signed`, `Label`, `LabeledValue`,
`MetaRow`, `MetaItem`, `Note`, `SectionHeading`), `components/table.tsx` (`Table`,
`Thead`, `Th`, `Tbody`, `Tr`, `Td`, `EmptyCell`) and `components/controls.tsx`
(`Button`, `IconButton`, `SegmentedControl`, `TextLink`, `Badge`; `Badge` is the
kit's, through this wrapper), plus `Disclosure`
(`components/Disclosure.tsx`, the kit's, through this wrapper) and `Swatch` and `LegendItem`
(`components/Swatch.tsx`). `components/spacing.ts` (`BLOCK_SPACING`) is
internal to `Card` and `CardRow`; pages pass `spacing`, never its classes. The rest
are imported from their own files: `components/form.tsx` (`Input`, `Select`,
`Textarea`, `Checkbox`, `LabeledControl`, `Field`, `CheckField`,
`CompactCheck`; the kit's field and controls, through these wrappers),
`components/layout.tsx` (`CardRow`, `Split`, `Columns`, `KpiBand` and the strips, the one
file allowed to write `grid-cols-*`), `components/bars.tsx`,
`components/PositionCell.tsx`, `components/LinkChips.tsx`,
`components/Tabs.tsx`, `components/PageTabs.tsx`, `components/FormNotice.tsx` and
`components/ConfirmSubmitButton.tsx`.

### Kit primitives

Guidelines D22 makes the Studio kit the source of the shared primitives, and
this app takes them from its kit copies: the React components in
`components/studio-ui/ui.tsx` and their classes in `styles/jhp-ui.css`. App code
reaches them only through the app's wrappers, one place per primitive:

| primitive | app wrapper |
|---|---|
| button, compact button, link styled as a button | `Button` (`components/controls.tsx`; `href` draws the kit's `.jhp-btn` classes on the app's `Link`), and `SubmitButton` (`components/SubmitButton.tsx`), which renders `Button` |
| icon button | `IconButton` (`components/controls.tsx`) |
| segmented control | `SegmentedControl` (`components/controls.tsx`); `LinkSegmentedControl` (`components/LinkChips.tsx`) draws its link classes, and `TrendRangeLinks` (`components/TrendRangeLinks.tsx`) renders `LinkSegmentedControl` and writes no kit class itself |
| badge | `Badge` (`components/controls.tsx`) |
| skeleton | `PageSkeleton` (`components/PageSkeleton.tsx`) |
| in-place confirmation | `ConfirmSubmitButton` (`components/ConfirmSubmitButton.tsx`; the form guards are the app's) |
| disclosure | `Disclosure` (`components/Disclosure.tsx`) |
| status line | `NoticeLine` (`components/FormNotice.tsx`), which `FormError` and a role'd `Callout` render through |
| field, input, select, textarea, check | `LabeledControl`, `Field`, `Input`, `Select`, `Textarea`, `Checkbox`, `CheckField`, `CompactCheck` (`components/form.tsx`) |
| dialog | none: the app has no dialog today; the first one goes through a new kit wrapper, which joins `KIT_WRAPPERS` in `scripts/ui-guardrails.mjs` |

The rules that keep it that way:

- **A wrapper keeps the app's props, except where no call site used the
  dropped part.** Most call sites did not change when a primitive moved to the
  kit. The exceptions, each made once the type checker showed no caller relied
  on the dropped part: `ConfirmSubmitButton` dropped `variant` and
  `confirmLabel` (and `question` became required); a role'd `Callout` no longer
  reads `emphasis`, `size` or `relaxed`, so its call sites stopped passing them;
  `Button`'s `tone` narrowed to neutral or danger, and `SegmentedControl`'s
  `label` to a string.
- **Nothing else imports the kit module or writes a kit class.** G30
  (`kit-bypass`) fails an import from `components/studio-ui/ui`, or a literal
  holding a kit primitive class, anywhere outside the wrapper files, so when
  the kit moves only the wrappers change.
- **A utility on a kit element is placement only**: margin, width, flex or
  grid placement, display at a breakpoint. `styles/app.css` loads the Tailwind
  utilities after the kit, so a utility for padding, height, font, colour,
  border or radius would silently override the kit's value.
- **The kit copies are never edited.** They change only by copying a released
  kit file unchanged from workspace-governance `origin/main`, in a commit of its
  own that also updates the SHA-256 pins in `tests/kit-copies.test.ts`; an edit
  to a copy fails that test.
- **Hide a kit element by not rendering it.** The `hidden` attribute hides
  through a `display: none` rule (the browser's and Tailwind preflight's) that
  weighs no more than a class and loads before the kit, so a kit class that
  sets `display` (`.jhp-btn`, `.jhp-badge`, `.jhp-field`, `.jhp-segmented`,
  `.jhp-status`) wins and the element stays visible. Render it conditionally, or use the kit's
  own pattern for the case (a `Disclosure`, a `ConfirmButton`'s armed state).

Two wrappers do more than pass props through:

- `LabeledControl` and `Field` write the kit `Field`'s markup themselves
  (`.jhp-field`, its label, hint and error, in the kit's order) instead of
  rendering the kit component. The kit `Field` clones its child on the client,
  and a server page hands it a child that can arrive as an array or a lazy
  reference rather than an element, which it rejects. `tests/labeled-control.test.ts`
  and `tests/form-kit.test.ts` render the real kit `Field` beside them and
  require the same markup, so the copy cannot drift from the kit's.
- `ConfirmSubmitButton` adds the form guard against a submission with no
  submitter around the kit's `ConfirmButton`.

These stay app components, because the kit has no primitive for them or D22
does not ask for one:

- `Button variant="link"`: `TextLink`'s action look on a `<button>`; `TextLink`
  is app-local (the kit has no link primitive), so the two stay one recipe.
- `Callout` without a role: an explanatory content box, not a notice, and D22
  lists no content boxes.
- `Field`'s suffix box: the kit has no control with a unit inside its edge, so
  the box is the app's, drawn to the kit's height, edge and focus ring.
- `Tabs`, `PageTabs`, `TextLink`, `LinkChips`, `LinkChip`, `ChipGroup`:
  navigation and link patterns, which D22 does not list.
- `Card`, `Panel`, `MetricHeroCard`, `HeroFigure`, `Table`, `DataTable`,
  `Swatch` and the chart and bar components: content and data display, not D22
  primitives.
- `HelpPopover`: a domain control, inline help at text size.
- The auto-refresh toggle and the tax-plan timeline's month tile: domain
  controls (a status readout that toggles; a chart bar tile with
  `aria-pressed`), raw buttons with a G17 allow marker.

`PageHeader`, `EmptyState` and `FilterBar` are the kit's console pieces
(`components/studio-ui/console.tsx`), outside D22's list and outside G30.

**One known limit of the load order.** Every stylesheet loads through
`styles/app.css` (see [Type and colour](#type-and-colour)), except in
`app/global-error.tsx`, which replaces the whole document when the layout
throws and so imports the kit theme itself. That import becomes a chunk of its
own, and its place among the other chunks is Next.js's choice, not the entry's.
It holds tokens only, so nothing in it competes with a later rule, and
`tests/css-order.test.ts` allows that one import and no other.

### Phone width

`KpiBand` is two across below `sm`, so four figures take two rows instead of
four. The language, currency and asset-view controls sit in the sidebar's
footer rather than the header. `KpiBand is two across on a phone` in
`tests/ui-primitives.test.ts` pins the band.

Touch targets are at least 24 px. A disclosure takes `Disclosure`, never a
raw `<details>`: the kit draws its summary, a flex row with its own chevron at
the start, 24px tall in the inline variants (plain, link) and 44px in the
boxed ones (boxed, card) and in `variant="row"`, the full-width list row. A
text link that stands on its own gets `inline-flex min-h-6 items-center` (the
inline variant, inside a sentence, takes no minimum height); `TextLink`'s cell and quiet
links take a `layout` of block or flex instead when they stack or line up their
own children. `pnpm ui:mobile` checks
the routes, and the unit tests pin the primitives (`Disclosure maps each app
variant onto a kit variant`, `AnnualTaxSummary links…`, `AssetCoverageNote
summaries and links…`).

### Loading

Every click that loads something shows the shared Studio feedback (guidelines D28):
a line under the app bar and a mark on the clicked item after 150 ms, with the
current page kept. `RouteLoading`, mounted once in the root layout, starts it, and
the kit's `jhp-loading.js` watches links and forms, so a new link needs nothing.
Four cases do:

- **Code that navigates** (a chart click) uses `useViewPush`, and a switch that
  changes what every page shows without changing the address uses
  `useViewRefresh`, both in `components/view-navigation.ts`. `TableSearch` and
  `AutoRefresh` call the router themselves: neither should show the line.
- **A link to a file** takes `download`, or sits in `data-jhp-loading="off"` when a
  failure answers with a page worth reading.
- **A link that only changes what is on screen** (`PlanSwitch`) sits in
  `data-jhp-loading="off"`.
- **A route's `loading.tsx`** wraps its content in the kit's `RouteSkeleton`, which
  delays it and takes over from the line, and carries no `role="status"`: the
  navigation is announced once already. `app/loading.tsx` renders `PageSkeleton`,
  four shimmer lines in that wrapper.

`tests/loading-feedback.test.ts` checks all but the third.

A slow section of a page that is already visible goes in its own `Suspense`
boundary with `SectionSkeleton` as the fallback, inside the cards that will hold
the figures. Its label says what is being worked out. `/housing/compare` is the
example: await long work inside the section, not in the page, and leave the
boundary without a key so a filter press keeps the current figures on screen.
Streamed navigations rely on the React fix in `patches/next@15.5.29.patch`
(`tests/next-react-ping-patch.test.ts`): without it a press can go unanswered.

### Tables

An account cell shows the broker over the masked account label, each line
truncated, so a long name stays on one line at 375 px. Its `title` is "broker ·
masked" and never the raw account number. The account column sorts by
`accountSortValue` (`lib/account-label.ts`), not by the displayed string.
`AccountCell shows broker over the masked account…` in
`tests/ui-primitives.test.ts` pins the cell; `tests/table-sort.test.ts` covers
`accountSortValue`.

A page defines its columns once. `sortableKeys(columns)` and `knownSort` in
`lib/table-sort.ts` derive the sort keys the page accepts from that list, so a
key that no longer exists (an old `sort=brokerage:…` bookmark) falls back to the
default sort (its header marked), with no error. Sorting honours each
column's `sortValue`. `tests/table-sort.test.ts` covers `knownSort`, including an
unknown key.

Priority below `md`: in a table with six or more columns, at most four stay
`primary`. Those are the identity column, the amount the card exists for, and any
status or action column. Source, page and identifier columns go `tertiary`
first. `tests/table-priority.test.ts` checks the four pages.

### Charts

Every chart in `components/charts.tsx` takes raw values plus `unit`,
`language` and `emptyMessage`; a page never pre-scales a series, and axis titles
come from copy. `lib/chart-format.ts` owns the rest: `ChartUnit` is `money` (with
a currency), `percent` or `number`; `axisTick` formats a tick; `tooltipValue`
formats the hover value (money uses `fmtMoney`, the full amount, so the axis can
abbreviate and the tooltip cannot); `hasPlottablePoint` guards the empty state.
A series that is all `null`, or an empty `data` array, shows `emptyMessage`
instead of an axis drawn from `-Infinity`. Every series carries a `name` from
copy (`valueName` on the single-series charts), so a tooltip never shows a data
key. `tests/chart-format.test.ts` checks the ticks, the tooltip, the plottable
guard and the series names.

Tick rules:

- Korean KRW is 억 with up to two decimals (1.25억); 만 with up to one decimal
  (1.5만, 12.5만, 3,500만); otherwise the plain number.
- English KRW is ₩M and ₩K, USD is $M and $K in both languages, each with up to
  two decimals ($1.25K). Trailing zeros are dropped.
- A value rounds half away from zero and promotes to the next unit.
- Percent axes use `allowDecimals={false}` and whole-percent labels.
- Negative zero prints `0`.

### Page header

`PageHeader` has three slots in a fixed order: one `status` pill, then
`actions` (buttons, a link to another section), then the refresh clock. A page
therefore never shows two verdicts, and the thing that is clickable is always in
the same place.

- **The line above the title is read from the sidebar.** A sidebar route (an
  item or one of its tabs) passes `route="<its href>" language={language}`, and
  the eyebrow shows that route's section; a tab shows its page's section. A
  page below another passes `parent` instead (see Breadcrumbs). Exactly one of
  the two, and there is no free-form eyebrow prop.
- **The browser title comes from the sidebar too.** Every sidebar route exports
  `generateMetadata = routeMetadata('<its href>')`, so a default tab reads
  `<page> · <app>` and any other tab `<tab> · <page> · <app>`. The 2027
  estimate segments and the detail pages (a proposal, a saved plan, a position,
  a tax record, the Korea–US realized view) name themselves, so several open at
  once stay distinct.

- **`status` is `{ severity, label, href? }`.** The pill's colour comes from the
  severity scale below. When it reports a problem and a card on the page lists
  it, `href` is `#<card id>` of that card, so the pill is the way to the rows
  and not only a sign that they exist; a pill with no such card (an example
  assumption, a missing rate) has no link. The pill and the card's `issues`
  badge then show one count in one colour: `lib/header-status.ts` builds both
  from one source per page (`*LinkedIssues`), and where a verdict has two causes
  the linkable issue wins and one label names both, so the header never shows
  an all-clear beside a warning.
- **Form pages pass `autoRefresh={false}`.** The clock calls `router.refresh()`
  every 30 seconds, which re-renders a form mid-entry and discards what was
  typed. G14 checks this per route folder.
- **A form's outcome is a saved notice or `FormError`**, not a hand-built
  callout. A saved notice is the header's `status={{ severity: 'ok', label }}`.
  The error sits above the first card.

### Confirming an action

An action that rewrites policy (approving targets or a plan, closing or
rejecting a proposal) uses `ConfirmSubmitButton`, the kit's `ConfirmButton` in
submit mode, which asks once, in place, with no dialog. The first press arms
it and shows the `question` beside Confirm and Cancel; Confirm submits the
form, Cancel or Escape returns to rest with focus on the button. It has no
timer (guidelines §5). The kit ignores a confirm press within 400 ms of arming,
a multi-click and a repeated key, and ignores presses from the form's submit
event until the action has finished, so one gesture cannot arm and confirm, or
submit twice. Enter in a text field never confirms: at rest the button is
`type="button"`; the wrapper cancels any submission of its form whose
submitter is not the armed confirm button, and cancels the synthetic click
Enter in a field fires at the armed confirm button. The kit's behaviour is
tested in governance with a DOM; the wrapper's guards are tested as pure
functions here, and their wiring in the browser is checked by hand.

## Page order

Every page restructured in R5 reads in the same order, top to bottom:

| # | Block | Rule |
|---|-------|------|
| 1 | Alert that blocks a trade | `WashSaleBanner` only. It renders nothing when no window is open, and its component documents why it goes first. |
| 2 | Lead figure | The page's one `accent` card, with an `id` (`MetricHeroCard` takes it). |
| 3 | Issues card | Directly under the lead. Rendered only when it has rows. |
| 4 | Input controls | A toolbar, not a card. |
| 5 | Detail | Everything else. |

The order exists so the reader sees the figure first, then what is wrong with it,
then what they can change, then the evidence.

### Rules that go with the order

- Input controls are a toolbar, not a card. A card around a row of filters spends
  budget on a block that carries no figure.
- A page fed by two engines labels each group with `SectionHeading`.
  `/tax-planning` shows "Monthly sale plan" and "Lot-level estimate" this way, so
  two figures that differ by design are not read as a disagreement.
- A policy figure shown on a page comes from its named constant or from the
  policy, never a literal. `/rebalance` reads `MARKET_GAP_HOLD_PCT` and
  `SHORT_TERM_WATCH_PCT` from `lib/rebalance-policy.ts` and the position cap from
  the policy, so changing the number changes the page.

### Chip groups

A row of chips with a group name ("범위", "보기") must let the reader tell the name
from the options at a glance. The rules, from
`docs/superpowers/plans/2026-11-23-filter-label-distinction.md` Phase 0:

- An unselected chip carries a visible boundary: `border-line-control`
  (`--border-control`, 3:1 against card, surface and page in both themes) and
  `text-ink-2`. The kit's `--border-default` is 1.07:1 in dark and does not count
  as a boundary. `tests/chip-group.test.ts` checks the ratio.
- The group name goes through `<ChipGroup>`: 10px, regular weight, ink-3, in a
  fixed-width column, with the group's `role="group"` and accessible name. Label
  and option then differ in size, colour, weight and boundary at once.
- Two or more named groups in one card body stack one per line. The chips of a
  group wrap under each other, never under the label.
- A single choice and an on/off toggle never share one group name.
- `FilterBar` renders its rows through `ChipGroup`, so the table filters and the
  chart controls look the same.
- Inside a card toolbar, a single choice is a `<LinkSegmentedControl>` (one
  bordered track, one current option, drawn with the kit's compact
  `jhp-segmented__link` classes): period, view, scope, metric.
  `TrendRangeLinks`, the 1M…All period, is a `LinkSegmentedControl`. An on/off
  toggle or a multi-select stays as chips (`LinkChip` with `ariaCurrent="none"`,
  or its `checkbox` / `swatch` forms). `FilterBar`'s table filters keep their
  `ink` chips: an account list can run long, and the rows fold on a phone.
- `pnpm ui:guardrails` check G16 (`bare-chip-label`) fails a small grey `<span>`
  or `<Label>` placed right before a chip row; name the group with `ChipGroup`.

### Card budget

A page has at most ten cards (`section[data-card]`, which every `Card` renders) inside `<main>` at 1440×1000, not
counting cards inside a `<details>`. The lead's top edge sits at or above 840 px,
so its title and figure are on the first screen.

`pnpm ui:shape --base <url>` measures both limits. Its routes and their lead ids
are `SHAPE_ROUTES` in `scripts/page-shape.mjs`: `/tax-planning`
(`#tax-plan-overview`), `/rebalance` (`#rebalance-lead`), `/positions/KR/005930`
(`#position-lead`), `/cash-flow/inflow` (`#cash-inflow-lead`), `/review`
(`#review-summary`), `/net-worth` (`#net-worth-trend`) and `/spending` (`#spending-lead`; skipped where no
spending ledger or snapshot is configured, since the route is a 404 there).
A new page joins the budget by adding a row there.

Two exceptions are already in the code and are not precedent:

- `/rebalance` always renders its hold/watch card, because the header status pill
  links to it (the R3 pairing).
- `/review` has no accent card by design. Its lead is the summary strip.

## Information architecture

The sidebar has six sections. `lib/nav.ts` holds the model (`navItems`,
`navRoutes`, and `activeItem` over `activeHref` with its aliases `/positions` to
`/holdings` and `/taxes/records` to `/taxes/history`); the eyebrow above a
heading is the top-level section. A page's tabs live on its sidebar entry
(`tabs`, read by `navTabs` and `<PageTabs>`), so the sidebar and the tab row
cannot disagree.

A tabbed page's sidebar href is its first tab, and every other tab is a route
of its own. A tab route lives under its page's path, unless it already owns
sub-routes, route handlers or server actions, in which case it keeps its path
(`/realized` is the Realized tab of Tax Lots at `/lots`). The sidebar lights the
page that owns a tab, through the longest item or tab href that prefixes the
path (`/realized/cross-border` lights Tax Lots). A non-default tab is named
`<tab> · <page>` (`routeName`, so its browser title reads "Realized · Tax Lots
· …"), and `routeLabel` gives the bare tab label for links inside the page.

| section | what belongs in it |
|---|---|
| Overview | `/` and `/daily-briefing`: the summary a reader opens first; its own blocks, plus control-less summaries that link to the page owning them |
| Assets | `/holdings`, `/net-worth` (Total Assets; tabs Trend, `/net-worth/pension` Pension), `/review`, `/rebalance`. Total Assets and its Pension tab are hidden when the database has no supplementary data |
| Cash Flow | `/cash-flow` (Cash Flow; tabs Summary, `/cash-flow/inflow` Inflow, `/cash-flow/dividends-interest` Dividends & Interest), `/spending` (Spending; tabs Summary, `/spending/transactions` Transactions, `/spending/review` Data review), `/housing`, `/transactions` (Investment Transactions), `/fx`, `/crypto-premium`. Spending shows only where the local spending pilot is on |
| Taxes | `/taxes` (Tax Records; tabs By tax year, `/taxes/history` By payment date, `/taxes/children` Children), `/tax-planning` (tabs Sell plan, `/tax-planning/cash-raise`, `/tax-planning/reserve` with its Korea and Korea–US segments, `/tax-planning/annual`), `/lots` (Tax Lots; tabs Holding, `/realized` Realized), `/fbar` |
| Data | `/data-ops` (Action Center; tabs To do, `/data-ops/reconciliation` Reconciliation), `/accounts` (Accounts & Sources; tabs Accounts & Coverage, `/accounts/connections` Connections, `/accounts/sources` Source & Retention), `/health` |
| Settings | one item, Settings at `/tax-settings` (tabs Tax, `/rebalance/settings` Rebalancing, `/net-worth/settings` Total Assets), pinned to the bottom of the nav under a divider and drawn without its section label; its pages still show "Settings" as their eyebrow |

`/cost-basis` redirects to `/holdings` with every parameter kept, and
`/dividends` redirects to `/cash-flow/dividends-interest`, so old links still land.
`/cash-inflow`, `/spending` and `/income` redirect to their Cash Flow tabs with
their query kept, and `/pension` redirects to `/net-worth/pension` the same way.
`/reconciliation`, `/data-connections` and `/data-map` redirect to
`/data-ops/reconciliation`, `/accounts/connections` and `/accounts/sources`,
also with their query (`?country=kr` survives).
The Rebalancing and Total Assets settings tabs keep their old paths rather than
moving under `/tax-settings`: each posts to a server action that revalidates
and redirects to its own path, so moving them would move those targets too.

### Breadcrumbs

A page under another page passes `PageHeader parent={...} language={...}`
instead of `route`; the two are exclusive. The header then reads
`Section › Parent` above the heading, and the way back is that breadcrumb, never
a back link in `actions`. When the parent is a non-default tab, the trail reads
`Section › Page › Tab`: the page links to its default tab and the tab to itself
(`/realized/cross-border` reads Taxes › Tax Lots › Realized, and a tax record
reads Taxes › Tax Records › By payment date).

`tests/page-headings.test.ts` enforces these rules: every `PageHeader` passes
exactly one of `route` or `parent`, every sidebar route passes its own `route`
and takes its title from `routeMetadata`, every sidebar heading has an emphasis
in both languages, and no source renders a back link or keeps a `back` copy key.

### One home per data block

A block of data renders on one page, and other pages link to it. The overview
and the review page keep only their own blocks; the total-assets workbench
(range links, the children toggle, event markers and the event list) lives only
on `/net-worth`; `/data-ops` is the one work
queue, and each of its rows links to the card that lists its items, never back
to the queue (validation and source freshness lead to `/health`, position breaks
to `/data-ops/reconciliation`); the FBAR worksheet lives on `/fbar`. The allowed repeats
are:

- a header pill that summarises another page's count (it links there);
- an Overview summary of another page's block: one figure, or one chart with no
  controls, linking to the page that owns it (the all-view hero's 12-month
  total-assets chart links to `/net-worth`). Anything with controls, tables or
  event lists stays at home;
- the archive figures on `/daily-briefing`, which is the archive's own page;
- the position page's per-ticker slices of data whose full list lives elsewhere.

`tests/page-blocks.test.ts` asserts the absences, so a block cannot drift back
quietly.

### Operator detail

Paths, hashes, stderr tails and commands are for whoever runs the pipeline, not
for the reader of a figure. Put them in `<OperatorDetails language={language}>`
(`components/OperatorDetails.tsx`): a closed `<Disclosure variant="boxed">`
whose summary is `common.operatorDetails`. It goes at the bottom of the page, except that a
stderr tail stays inside its own step on `/health`. On `/accounts/sources` it holds the
data directory, on `/health` the stderr tail and the refresh-runs path, and on
the position page the evidence-summary and lineage cards. Keep these out of
subtitles and out of the main flow.

### Ticker links

A position links to `/lots`, `/realized` and `/transactions` with an exact
`ticker` parameter, plus `market` where the ticker alone is ambiguous. The
target page shows the filter as a removable `TickerFilterChip`, so the reader
can see why the list is short and clear it in one press.

## All assets

Deposits, CMA balances, pensions and gold are supplementary data (see
`docs/superpowers/specs/2026-10-09-net-worth-and-pension-design.md`, Amendments).
Three rules decide where they may appear:

- **Stock surfaces never include them.** Holdings, the stock trend chart, the
  badge and the validation line are stock-only in both views.
- **The switch is in the sidebar.** All assets is the default view. In it the
  Overview adds a Total assets card, which links to `/net-worth`; the Stocks
  view drops that card. The sidebar gates supplementary items one by one, not by
  section: Total Assets (`/net-worth`) sits in Assets with `supplementary: true`
  and is hidden when the database has no supplementary data, while the rest of
  the section stays. Its Pension tab (`/net-worth/pension`) carries the same
  gate, so without supplementary data neither the item nor the tab row shows.
- **Every amount carries its as-of date.** The Total assets card shows the date
  per class, with cash using the oldest latest balance across accounts.

**The stacked chart.** `StackedAssetChart` draws one stacked area per class
(stocks, crypto, cash, pensions, gold) from `totalAssetsSeries`, the single
definition of total assets by date. Only `/net-worth` draws it, above the
balances and a month-end table (Month, Stocks, Crypto, Cash, Pensions, Gold,
Total). The last point is today's `getNetWorth()` figures, so it equals the
Overview's Total assets card. A class contributes nothing before its data
starts; it is never drawn as zero mid-series and never interpolated, and a note
under the chart lists where each class starts. Pensions move only on
certificate and snapshot dates, so the note says so.

## Type and colour

Sizes are named by role in `tailwind.config.ts` — `micro` 10, `label` 11,
`caption` 12, `body` 13, `body-lg` 14, `title` 18, `metric` 28, `hero-sm` 36,
`hero` 42. There were 514 arbitrary `text-[Npx]` literals across sixteen sizes
before that.

The lead figure is the only thing set at hero size: `MetricHeroCard` is
`text-hero-sm sm:text-hero` (36 below `sm`, 42 from it). The companion figures
beside it on Overview are `text-metric`. A second hero-sized number on a screen
means none of them leads. `tests/ui-primitives.test.ts` pins it (`MetricHeroCard
renders the hero at 36px on a phone and 42px from sm`).

Korean labels are set solid. Letter-spacing opens up uppercase Latin and pulls
Hangul apart, so `Label` and the table header carry `[&:lang(ko)]:tracking-normal`, pinned by
`Label sets Korean solid` in `tests/ui-primitives.test.ts`.

Colours are tokens (`text-ink-3`, `bg-surface`, `border-line`). The variables
come from the Studio theme kit's copy, `styles/jhp-app-theme.css` (kit v3,
read-only here). The app's own colour tokens belong in `styles/jp-theme.css`,
which also holds the aliases and type classes: the Studio governance conformance
config lists it as this app's token file, the one app CSS file where a hex value
is accepted. The app's colour tokens, the chart series (`--series-1` to
`--series-8`) and chart shades (`--chart-*`) included, live there and nowhere
else; `tests/chart-colors.test.ts` fails on a hex value in any other app
stylesheet.
All stylesheets load through one entry, `styles/app.css`, which `@import`s them in
cascade order (kit theme, Tailwind preflight, kit primitives, app tokens, Tailwind
components and utilities, nav kit); add a stylesheet there, never as another import
in `app/layout.tsx`, because Next.js orders separate global CSS chunks by its own
rules. `tests/css-order.test.ts` pins this.
`tailwind.config.ts` binds the names through `themeColor()`, which uses
`color-mix`, so an opacity modifier such as `/10` works on a `var()` colour.

**Chart colours are marks.** The series colours and the `--chart-*` shades
paint lines, bars, areas, dots and swatches, never text: several fall under
4.5:1 as text in one theme or the other. Chart text is ink. A tooltip lists a
series as its name in `--text-secondary` after an SVG dot in the series colour
(`SeriesName` in `components/charts.tsx`), its value in `--text-primary`; a
legend keeps the coloured square and sets the name in `--text-secondary`. Every
palette value in `lib/palette.ts` clears 3:1 against the card in both themes, and
a further shade of a hue is a `--chart-*` token, not a `color-mix` toward the
card, which fades below 3:1. `tests/chart-colors.test.ts` checks all of this.

**Light and dark.** Every page must read in both themes. The kit defines both
(guidelines §10, D7: `prefers-color-scheme` plus `data-theme`), and the app
renders `data-theme` from the shared `jhp_theme` cookie. A fill that marks a
state on a card must not be `bg-surface`: in dark, `--bg-surface` equals
`--bg-card` (both `#252525`), so the fill disappears. G22 counts those fills.
Use a role instead: `bg-sunken` for an inset, band, well or bar
track; `bg-row-hover` for a table row's hover; `bg-hover` for a control's hover
and a skeleton; `bg-selected` with `line-selected` for a chosen option. App
tokens live in `styles/jp-theme.css`. They alias kit values where one serves;
the rest hold a hex, which is allowed only in that file: `--accent-info-text` in
dark only (light aliases `--accent-info`), the `--series-*` colours in both
themes, and the `--chart-*` shades in both themes (dark `--chart-cyan` aliases
`--brand-cyan`).
Text on an info tint or a selected fill takes `text-info-text`, and a selected
option is marked by its fill plus a `line-selected` edge or outline. A badge
never sits on either (see "Badges" below).
`tests/token-contrast.test.ts` computes the
WCAG contrast of the token pairs the app combines, in both themes, compositing
`/NN` tints onto their real backdrop. Its `KNOWN_FAILURES` list is a ratchet: a
new failing pair fails the test, and a pair that gets fixed must be removed from
the list in the same pull request. The floors are 4.5:1 for text, 3.0:1 for
non-text, 1.3:1 (`PANEL_EDGE`, guidelines D25) for the `--border-default` edge
of a raised panel that also carries a shadow, and an app floor of 1.04 (`STEP`)
for a fill that must differ from what it sits on at all.

### Error page and browser colour

The global error page imports the kit theme itself, because the layout that reads the theme cookie is what failed, so it follows the OS theme. The browser `theme-color` follows the shared theme preference through `generateViewport`, and `ThemeColorSync` (`components/ThemeColorSync.tsx`) keeps the tag in step with an in-app theme switch, while the manifest stays light because it can hold only one value.

### Gradients and first-load motion

A screen carries at most three gradients: the sidebar marker (`--gradient-mini`
in `SidebarNav`), one title mark, and the lead card's accent bar. The title mark
is `t-emph-gradient` when the header renders `emphasis`; otherwise `PageHeader`
adds `ai-page-header` (the tick), so a header never carries both.
`tests/gradient-budget.test.ts` pins the files that may name a gradient; a new
file that does fails it until the budget is argued again. It also fails on any
inline `linear-gradient(` in `app/`, `components/` or `styles/` other than the
`--gradient-*` token definitions in `styles/globals.css`; swatches and share
bars use solid colours from `lib/palette.ts`.

Motion happens once. `components/EntranceMotion.tsx` sets `data-entered` on
`<html>` 800 ms after mount (the last staggered child ends at 750 ms), and the stagger rule is
`:not([data-entered]) .jp-stagger > *` inside `prefers-reduced-motion:
no-preference`. A client-side navigation after the first load therefore does not
replay the fade, and nothing animates under reduced motion. The first-load fade
and `EntranceMotion` tests sit in `tests/gradient-budget.test.ts`.

### Warning contrast

`--accent-warning` (`#BA7517` light, `#FFA344` dark) is for fills, dots and
borders. Warning text uses `--accent-warning-text` (`#8F5A0E` light, `#FFA344`
dark), and Tailwind's `warning` maps to that text token. In light, the text token
is 4.67:1 in its 10% pill (a strong `Callout`) on the surface, 5.03:1 in the
pill on a card, 5.77:1 as plain text on a card and 5.34:1 on the surface; in
dark it is 6.35:1 in the pill and 7.72:1 as plain text (computed with
`lib/contrast.ts`). A badge has no fill, so the plain-text figures are a
warning badge's ratios, on a card and on the surface alike. The
`EmptyState` hint is `text-ink-3`. `the warning token clears AA inside its own
pill` and `EmptyState hint is full-strength tertiary` in
`tests/ui-primitives.test.ts` hold the ratios, and `pnpm ui:a11y` (axe) checks
the pages; do not lighten the token to make a pill look softer.

### Already decided

These were rulings in the second plan and are still true: P/L colour is Western
(green for 0 and above, red below; decision 7), and `/review` stays slim
(decision 10). Decision 8, no dark tokens, is superseded: dark mode is supported
(kit v3: guidelines §10, D7, D25).

### Status colour

`lib/tone.ts` owns the meaning-to-colour step. A status that says how much
something needs the reader maps to one of five severities, and the severity
alone picks the tone: `quiet` neutral, `info` info, `ok` success, `attention`
warning, `problem` danger. Two statuses that mean the same can then no longer
be drawn in different colours, and `quiet` (nothing to do) stays distinct from
`info` (worth knowing).

- **Read a status through a table.** `statusTone(TABLE, value)` for a string
  status, `countTone(TABLE, count)` for a count (`TO_REVIEW_SEVERITY`,
  `FAULT_SEVERITY`, `CAVEAT_SEVERITY`, `TAX_DUE_SEVERITY` differ in whether zero
  is `ok` or only `quiet`). Add a status as a table row, not a ternary: a
  ternary decides zero and null its own way, and its branches can be swapped
  without anything objecting (G5).
- **Category colours are not severities.** A sell is not worse than a dividend.
  Categories read a named `Record<string, Tone>` through
  `categoryTone(map, value, fallback)`, so the colour is chosen in `lib/tone.ts`
  and not in a page-local function.
- **A plain figure or bar takes `toneTextClass` or `toneBgClass`**, static
  tables, so Tailwind still sees every class.

### The accent bar

`accent` on a `Card` is the page's lead figure, the one to read first. Use it
once per page and never bind it to a condition: a conditional bar turns into a
status light, and a second one means none of them stands out (G8). A card that
lists problems says so with `issues={{ count, severity? }}`, which puts a count
badge beside the title (`attention` unless you pass `problem`) and needs a
`title`. Give that card an `id` so a header status can link to it.

### Badges

`<Badge tone>` is the kit's badge (owner decision Q8): `<span class="jhp-badge"
data-tone>`, a transparent fill, a 1px border in the tone's accent (neutral: the
control edge), the tone's text colour (`--text-secondary` for neutral,
`--accent-warning-text` for warning, the accent for the rest) and 12px medium
text that does not wrap. It takes `tone` and `children` only, never a
`className`. A strong `Callout` keeps the app's tinted look (`CALLOUT_STRONG` in
`components/card.tsx`); Q8 covers badges only.

**A badge never sits on a tinted or selected fill.** With no fill of its own, its
text is measured against whatever is behind it. Dark info text (`--accent-info`)
drops below 4.5:1 on a 10% tone tint (4.39:1) and on `--bg-selected` (3.68:1),
and dark danger text drops below it on `--bg-selected` (4.17:1). So a badge goes
on a card, the page, an inset `Panel` (`bg-sunken`), an open or hovered table
row, and the wash-sale banner's 6% danger wash (the one tint measured and
allowed), and nowhere else: not inside a strong `Callout`, a selected chip or a
selected row. `kit badge text on every backdrop a badge sits on` in
`tests/token-contrast.test.ts` pins each tone on each allowed backdrop in both
themes; a new backdrop for badges joins that list first.

### Words in badges

Market codes (`KR`, `US`, `CRYPTO`) stay raw: the code is the name. Every other
enum value in a badge reads a copy map, `labels[value] ?? value`, so the reader
sees a word in their language and an unknown value still shows instead of a
blank (G13). Properties named `market`, `ticker` or `label` are exempt. A value
that is free text (a broker's type, a manual mapping's category) reads through
`labelFor` in `lib/ui-copy/label.ts`, and `labels[value] ?? value` stays for a
closed union.

**`styles/jp-theme.css` is this app's own file.** Sibling apps hold diverged
copies and nothing is shared at runtime, so change it here. Colour tokens belong
to the kit copy (`styles/jhp-app-theme.css`), which is never edited; put app
colour tokens in `styles/jp-theme.css`, the app's token file in the governance
conformance config, and the only app CSS file where a hex value is allowed.

### Notices

A notice is the kit's `StatusLine` (`<div class="jhp-status" data-tone>`): a
tone icon, a 3px accent bar at the start, the card fill and 12px text.
`NoticeLine` in `components/FormNotice.tsx` is the only place it enters the
app, and two components render through it. `FormError` is the danger line a form page shows after a
failed post: an optional title, then the messages. A `Callout` with a `role`
of `status` or `alert` is a notice too, with `children` as its text; without a
role it stays the app's content box. The kit sets the role from the tone
(`alert` for danger, `status` for the rest), so the `Callout` type pairs them,
and `emphasis`, `size` and `relaxed` do not apply to a notice. `spacing` is the
only class the kit element takes (placement only). A notice's text is
`--text-primary`, or `--accent-warning-text` for warning; links and inline
emphasis inside it keep their own ink. `kit status line accents and text` in
`tests/token-contrast.test.ts` pins the tones on the card fill and on the
page and card around it, in both themes.

## The mistake this codebase keeps making

**Two Tailwind utilities that set the same property, on one element.** Tailwind
does not resolve that by the order you wrote them — both land in the stylesheet
and the one emitted later wins.

It is completely silent. Types pass, lint passes, the build passes. It has
already made two font sizes dead letters (`DataTable` asked for `text-[12px]`
and rendered 13px on all thirty-five tables) and produced three more regressions
mid-refactor.

`pnpm ui:guardrails` catches it in literal class strings. It cannot see a
className assembled by `clsx` from variables, or one component's `className`
prop landing on another's — that is what the screenshot net is for.

## The guardrail baseline

The conflict check above, and the dead-opacity check beside it (an opacity
modifier on a `var()` colour, which generates no CSS), allow no findings at all. The rest of `pnpm ui:guardrails` is **counted checks**: each
one looks for a mistake the tree already contains, too many to fix in one pull
request, so it records how many each file has and stops the count from growing.

| check | catches |
|---|---|
| G1 `inline-language-branch` | copy picked with `language === 'ko'` in a component instead of a copy module |
| G2 `hangul-literal` | Korean written into a component, which the language toggle cannot switch |
| G3 `english-prose-literal` | English sentences written into a component, which never reach the Korean page |
| G4 `hand-written-grid` | a `grid-cols-*` class outside `components/layout.tsx` |
| G5 `inline-sign-tone` | a colour picked by a ternary between two tones instead of `signTone`, `Signed`, a severity table or a named map |
| G6 `null-literal` | a missing value written as `'n/a'` or `'—'` instead of by a formatter |
| G8 `accent-per-page` | an `accent` bound to a condition, or a second bare `accent` on a page |
| G9 `date-format-without-language` | `fmtDateTime` or `fmtDateShort` called without the language, so it prints English |
| G10 `browser-locale-number` | `toLocaleString()` or `toLocaleDateString()`, which formats in the server's locale and then the browser's |
| G11 `bare-footnote` | a footnote written as a bare `<p className="… text-ink-3">`, or a `<div>`/`<span>` with `text-ink-3`, a small size and `leading-relaxed` (use `Note`); **0, pinned**: allow on the line with a reason |
| G12 `english-in-korean-copy` | an English word left in the `ko` half of a copy module (`lot`, `snapshot`, `pnpm refresh`) |
| G13 `raw-enum-badge` | `<Badge>{row.status}</Badge>`: an enum code shown where a copy label belongs |
| G14 `form-page-polls` | a route folder with `SubmitButton`, `ConfirmSubmitButton` or any mutating `<form>` with a submit control, and no `autoRefresh={false}` |
| G15 `data-layer-sentence` | a Korean sentence stored as a property value in `lib/`, or a sentence pushed onto a `warnings` / `notes` array, where a code belongs |
| G16 `bare-chip-label` | a chip group named by a bare grey `<span>` (or `Label`) instead of `ChipGroup` |
| G17 `raw-button` | a raw `<button>`: use `Button`, `SubmitButton` or the kit's `IconButton`; **0, pinned**: allow on the line with a reason |
| G18 `raw-form-control` | a raw `<input>`, `<select>` or `<textarea>` (hidden inputs excepted): use `Input`, `Select` or `Textarea`; **0, pinned**: allow on the line with a reason |
| G19 `raw-table` | a raw `<table>`: use `Table` or `DataTable`; **0, pinned**: allow on the line with a reason |
| G20 `raw-details` | a raw `<details>`: use `Disclosure`; **0, pinned**: allow on the line with a reason |
| G21 `raw-label` | a raw `<label>`: use `LabeledControl` (or `Field` for a suffixed number); **0, pinned**: allow on the line with a reason |
| G22 `surface-fill` | `bg-surface` (any variant or opacity) or `var(--bg-surface)` as a fill, which vanishes on a dark card: use a role token; **0, pinned**: allow on the line with a reason |
| G23 `faded-state` | `opacity-N`, `text-ink-N/NN` or an inline `style={{ opacity: … }}` showing a state: use a disabled token (`opacity-0`, `opacity-100` and an inline literal 0 or 1 are not counted); **0, pinned**: allow on the line with a reason |
| G24 `faint-focus-ring` | self-styled focus: `ring-info/NN` under any variant, or a `focus:`, `focus-visible:` or `focus-within:` ring, ring offset or `outline-none` (their `group-` and `peer-` forms count too, named groups included): use the kit focus ring; **0, pinned**: allow on the line with a reason |
| G25 `self-styled-link` | an `<a>` or `<Link>` that sets its own colour or underline: use `TextLink`; **0, pinned**: allow on the line with a reason |
| G26 `self-sized-heading` | an `<h2>` or `<h3>` that sets its own size: use `SectionHeading` or a `Card` title; **0, pinned**: allow on the line with a reason |
| G27 `hand-built-box` | a `<div>`, `<section>` or `<aside>` that is rounded, bordered and padded by hand: use `Card`, `Panel` or `Callout`; **0, pinned**: allow on the line with a reason |
| G28 `inline-swatch` | a round `<span>` with an inline `background` style as a colour dot: use `Swatch`; **0, pinned**: allow on the line with a reason |
| G29 `card-margin` | a `<Card>` spaced with a bare `mb-5` or `mt-5`: use `Card spacing`, or let the container own the gap; **0, pinned**: allow on the line with a reason |
| G30 `kit-bypass` | an import from `components/studio-ui/ui`, or a string or template literal holding a kit primitive class (`jhp-btn`, `jhp-badge`, `jhp-segmented`, `jhp-skeleton`, `jhp-status`, `jhp-field`, `jhp-input`, `jhp-check`, `jhp-disclosure`, `jhp-confirm`, `jhp-dialog`), anywhere in `app`, `components` or `lib` outside the wrappers: use the app wrapper (`Button`, `IconButton`, `SegmentedControl`, `Badge`, `PageSkeleton`, `ConfirmSubmitButton`, `Disclosure`, `FormError`, the form controls, `LinkSegmentedControl`); the console and navigation kit classes (`jhp-nav`, `jhp-app`, `jhp-page-header`, `jhp-empty`, `jhp-filter`) are not counted; **0, pinned**: allow on the line with a reason |

Each of these mistakes passes everything else: types, lint and build.

G17 to G29 count places a page builds by hand what a shared component owns, so
the owning component's own file is excluded: `components/controls.tsx`,
`components/HelpPopover.tsx` and `app/global-error.tsx` for G17;
`components/form.tsx` and `app/global-error.tsx` for G18;
`components/table.tsx` for G19; `components/Disclosure.tsx` for G20;
`components/form.tsx` for G21; `components/controls.tsx`,
`components/LinkChips.tsx`, `components/DataTable.tsx`,
`components/PageHeader.tsx` (its breadcrumb link is the header's own control)
and `app/layout.tsx` for G25; `components/metric.tsx`, `components/card.tsx` and
`components/PageHeader.tsx` for G26; `components/card.tsx` for G27;
`components/Swatch.tsx` for G28; `app/global-error.tsx` for G22. G23,
G24 and G29 have no file exclusion. `components/studio-ui/` and `lib/studio-ui/`
hold the Studio kit copies, maintained upstream, and are never scanned by G17 to
G30.

G30 is the other way round: it keeps the kit's primitives behind the app's
wrappers, so when the kit moves only the wrapper changes (see
[Kit primitives](#kit-primitives)). It
excludes the wrapper files, listed as `KIT_WRAPPERS` in
`scripts/ui-guardrails.mjs` (`components/controls.tsx`,
`components/PageSkeleton.tsx`, `components/ConfirmSubmitButton.tsx`,
`components/Disclosure.tsx`, `components/FormNotice.tsx`, whose
`NoticeLine` is the one door to the kit's status line, for `FormError` and a
role'd `Callout` alike, `components/form.tsx`, the kit's field and form
controls, and `components/LinkChips.tsx`, whose `LinkSegmentedControl` draws the
kit's segmented link classes); a new wrapper joins that list. G30 reads a
template literal's opening line only, so a kit class on a middle or closing
line of a multi-line template literal is not caught: keep a kit class on the
line that opens the literal, or in a plain string. The kit copies themselves are pinned by hash in
`tests/kit-copies.test.ts`; the pins change only in a commit that copies
released kit files unchanged from governance `origin/main`.

The counts live in `scripts/ui-guardrails.baseline.json`, as check id → file →
count. A run fails when any file has more hits than its recorded count, and a
file missing from the baseline counts as zero. So **a pull request may only
lower a count**. When you fix some, the run passes and prints a hint; lower the
record in the same pull request so the fix cannot quietly come back:

```bash
node scripts/ui-guardrails.mjs --update-baseline
```

Never run that to make a failing check pass. A higher number in the baseline
diff is the thing a reviewer should stop at. The one legitimate exception is a
moved or renamed file: its hits fail as a new path while the old path prints a
hint, so update the baseline, and the reviewer checks that the diff only moves
counts from one path to the other.

A grid that really belongs to one page (a layout the primitives have no reason
to know about) can be marked with a `guardrail:allow grid` comment on its line or
the line above, and G4 skips it. Say why in the same comment.
What qualifies is a row template aligning the cells of one list's repeated rows
(the comment names what it aligns); an equal-column grid is `<Columns>` instead.

G11 and G17 to G30 take a per-line marker for a hit that has a reason to stay:
`{/* guardrail:allow raw-details: a list row with its own chevron */}` (or a
`//` comment in code) on the hit's line or the line above drops that one hit
from the count. The marker names the check by its id, not its code, and must
carry a reason after the colon; a marker with another check's id, no reason, or
two lines away allows nothing. Allowed hits do not count against the baseline
and are printed in the summary line (`G20 raw-details: 0 hit(s) in 0 file(s),
baseline 0, 1 allowed`). The other counted checks take no marker of this kind;
G4's `grid` and G15's `data-text` markers are their own, and so is
`uncaptioned-table`, which a unit test reads for a `DataTable` with no
`caption` (see the table row above). A test checks that
every `guardrail:allow` marker in `app` and `components` names a check that
takes one and gives a reason.

After the third refactor's S3 the baseline holds nothing for G11 and G17 to
G30: `scripts/ui-guardrails.baseline.json` is `{}`, and a test (`the S0 bypass
checks carry no baseline`) keeps those check ids out of it. A new hit is fixed,
or allowed on its own line with a reason; it is never re-baselined. Four hits
are allowed, each for the reason it names:

- G11, 1: the sidebar footer container (switchers and two status lines) is not
  a footnote; the restructured sidebar keeps it as its footer.
- G17, 2: the auto-refresh toggle, a status readout that toggles; and a
  tax-plan timeline month column, a chart bar tile with `aria-pressed`. Both
  are domain controls, not kit buttons, and stay raw buttons (see
  [Kit primitives](#kit-primitives)).
- G25, 1: the spending rankings' full-row list link with a 44px target, a row
  control as `DataTable`'s sort header is.

G12 does not read what is not a word: a `className=` value, an operand of `===`
or `!==`, a backticked span inside a literal (`` `make pull-prod-db` ``), an
identifier token (one holding `@`, `::`, an inner `.` or `_`, or a camelCase
hump, such as `tax-policy.json에서` or `bankInflowRules에`), a path token, a
form number (`1099-DA`), an unspaced `name=value` pair copied from a file
(`collectible=true`), and the codes, acronyms and names on its allow-list
(`KO_LATIN_ALLOW` in `scripts/ui-guardrails.mjs`). A command in a Korean sentence is reworded, not
allowed: `pnpm refresh를 실행하세요` becomes `갱신을 실행하세요`. Backticks are
for a command or identifier the `en` half shows the same way, not a way around
rewording a word that can be translated.

G15 holds the data layer to one rule: a module in `lib/` returns a code with its
parameters, and the page renders the sentence from `lib/ui-copy`. Text that
leaves the machine (reminders, CLI output) may stay in `lib/`; the check skips
`lib/ui-copy/`, `lib/glossary.ts`, `lib/cli/`, `lib/rebalance/notify.ts` and
`lib/rebalance/proposal-view.ts`, and a line marked `guardrail:allow data-text`
(on it or the line above, with the reason). It cannot see an English sentence
stored as a property value, a sentence built in a helper, or a `string` field a
page prints; the fields pages render are typed as code unions, each with a
coverage test, and that is the net for those.

## Checking a change

```bash
pnpm typecheck && pnpm lint && pnpm test && pnpm ui:guardrails && pnpm build
```

CI runs all of these. `next build` is not optional: a page exporting both
`metadata` and `generateMetadata` passes `tsc` **and** `lint`, and only `build`
rejects it.

### The screenshot net

```bash
pnpm seed:sample
pnpm exec next dev -p 3143          # not `pnpm dev` — it is pinned to 3101, the production port
pnpm ui:snap --base http://127.0.0.1:3143 --out /tmp/before
# …make the change…
pnpm ui:snap --base http://127.0.0.1:3143 --out /tmp/after
pnpm ui:compare /tmp/before /tmp/after
```

37 routes × two languages × two widths × two themes in the app's default
all-assets view, plus one extra Overview pass per language, width and theme in
the stocks view (`--stocks` files): 304
files, diffed by content hash. `--theme light|dark|both` picks the themes
(default both). A refactor that should change nothing must report **0
changed**; that is the whole claim of most of the phases in this refactor.

The list lives in `scripts/ui-routes.mjs` (`UI_ROUTES`): every page that
renders its own content on the sample database (`/tax-planning/plans/none` is
in on purpose: its not-found page is the empty state). Routes not visited live
in `NOT_VISITED` with their reason: the ones that only redirect (they would
capture `/holdings`, `/cash-flow/dividends-interest` and `/tax-planning` twice) and the rebalance
proposal detail (`/rebalance/proposals/[id]`), which has nothing to render
because the sample state holds no proposal; its markup is pinned instead by the
class-string assertions in `tests/ui-primitives.test.ts`, added in R2. The
saved-plan detail page with a real plan (`/tax-planning/plans/[id]`) is, like
the proposal page, not in the net: only its not-found state is.
`tests/ui-routes.test.ts` fails when a new `page.tsx` is in neither list. All
four browser scripts read that one list; add a new page there.

Three things will waste your afternoon otherwise:

- **A baseline from another worktree is not a comparison.** `seed-sample.mjs`
  stamps `ingested_at` and the absolute data directory into the database, so a
  fresh seed under a different path moves ten pages for reasons that have
  nothing to do with your diff. Capture both sides in one worktree against one
  database, varying only the code — `git stash push -u`, capture, `git stash
  pop`, capture.
- **Restart the dev server after any `next build` in the same worktree**, and
  `rm -rf .next` first. Both write there, and the capture that follows otherwise
  reports every page as changed.
- **The net masks the AutoRefresh control** — it holds a wall clock. `0 changed`
  therefore proves the pages *around* it did not move, not that it did not.
  Measure that one directly.

### Accessibility and phone width

```bash
pnpm ui:a11y --base http://127.0.0.1:3143      # axe-core, WCAG 2.0/2.1 A + AA
pnpm ui:mobile --base http://127.0.0.1:3143    # sideways scroll, touch targets at 375px
pnpm ui:shape --base http://127.0.0.1:3143     # card budget and lead position, see Page order
```

All three need a running sample server, so none is in CI. Run them when you touch
layout.

`ui:a11y`, `ui:mobile` and `ui:shape` run each route in light and dark
(`--theme light|dark|both`, default both; dark sets Playwright's `colorScheme`
and the `jhp_theme` cookie), from the shared route list in
`scripts/ui-routes.mjs`, which `snap-ui` reads too. A new route is added there,
once. The a11y and mobile audits also run one extra pass over `/` with the
asset-view cookie (`stock-observatory-asset-view`) set to `stocks`, the view that
drops the stacked chart.

Do not audit accessibility by reading the source. The hand survey that started
P4 was wrong in both directions — it flagged seven selects that were wrapped in
`<label>` elements and missed both real failures, which axe found in a minute.

`ui:mobile` deliberately ignores links inside table rows and sort headers. Those
are inline targets, which WCAG 2.2 SC 2.5.8 exempts, and giving each a 24px box
would change the row height of every dense table in the app.

Focus is the kit's `:focus-visible` ring (`--focus-ring` in
`styles/jhp-app-theme.css`: a page-coloured band inside a brand-blue ring). Never
write a Tailwind ring, a ring offset or `outline-none` on a focusable element:
utilities load after the kit and replace its box-shadow, a ring offset paints a
white band in dark, and `outline-none` drops the kit's forced-colors outline.
G24 catches a `ring`, `ring-N`, `ring-<colour>`, `ring-offset-*` or `outline-none`
under a `focus:`, `focus-visible:` or `focus-within:` variant (or its `group-` or
`peer-` form, named groups included), and a faint
`ring-info/NN`; it does not match `shadow-*`, so keep a `shadow-*` off focus
states by review. One control deliberately self-styles focus: `components/Tabs.tsx`
draws an inset `focus-visible:shadow-[inset_0_0_0_2px_var(--brand-blue)]` on the
tab. One deliberately drops the kit ring: the input inside a suffixed `Field` in
`components/form.tsx` (`focus-visible:shadow-none`), whose `overflow-hidden` wrapper draws the kit ring with `has-[:focus-visible]:[box-shadow:var(--focus-ring)]`
(and an outline in forced-colors mode, where box-shadow is dropped). Disabled
is `text-ink-3` on `bg-card` with `border-line`, the kit's `.jhp-btn:disabled`
recipe, never opacity (G23).

A disclosure summary takes its target from the kit (see the doc comment in
`components/Disclosure.tsx`), which hides the native marker and draws its own
chevron (`Disclosure maps each app variant onto a kit variant`). A text link that stands on its
own, including a cell or quiet link in a table, uses `inline-flex min-h-6
items-center`, or `layout="block"` / `"flex"` with `min-h-6` (`Cell and quiet
links have a 24px rounded target…`).

The target is zero a11y violations and zero mobile routes over, in both themes.
The contrast test holds every pair in both themes, with an empty `KNOWN_FAILURES`
ratchet. `ui:shape` is run in both languages.

## Never point any of this at real data

`snap-ui`, `a11y-audit`, `mobile-audit` and `page-shape` all visit every page. Run
`pnpm seed:sample` first — it refuses while `.env.local` exists — and serve
that. The scripts default to a port that is deliberately not the usual dev port
for the same reason.
