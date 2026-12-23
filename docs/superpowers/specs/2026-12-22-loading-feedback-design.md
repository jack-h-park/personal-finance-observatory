# Loading feedback for every Studio app

Status: approved on 2026-12-22. It covers all `*.jackpark.me` apps. It was drafted here because the
report came from this app. The rules now live in the shared UX guidelines (decision D28), which win where
the two differ; what this app does is in `docs/ui-guide.md` § Loading. Speed work is separate:
[2026-12-22-housing-compare-speed-design.md](2026-12-22-housing-compare-speed-design.md).

## Why

Clicking a tab whose page is slow changes nothing on screen, so the reader cannot tell whether the
click worked.

## What exists today

- The shared kit has a `Skeleton` and a pending label on `ConfirmButton`. It has nothing for a click
  that is still loading, and no surveyed app has a shared answer.
- This app has a route skeleton in `app/loading.tsx`. Measured live: a sidebar click showed it after
  31 ms, but a tab click inside Housing and a press of the return switch never did, for 5.8 s and
  5.1 s. It sits above the part of the route that changes, so it is not shown again.
- PM Console has route skeletons for most sections, the meeting assistant one for the whole app.
  Render Lab, Music Lab, Storage and Home Cam set `aria-busy` in places. The words, timing and looks
  differ.

## Goals

- Within a moment of a click, the reader sees that it worked and what is loading.
- What they were reading stays until the new content is ready.
- Fast pages show nothing extra.
- One behaviour in every app, whatever it is built with.

Non-goals: percentages, job progress (guidelines D24), offline handling, the public site.

## Approaches

- **A. A skeleton for every page.** Cannot cover a filter press, and removes what was being read.
- **B. A line under the app bar, a mark on the clicked item, and skeletons only for empty places
  (chosen).** Covers every case and keeps the content.
- **C. A full-screen overlay.** Blocks reading and stopping for even a short wait.

## The rules

| Situation | What shows | What stays |
|---|---|---|
| Tab, filter or link click | The line, and a mark on the clicked item | The current content |
| Move to another menu with a route skeleton | The skeleton, after the delay | App bar and sidebar |
| First load | Title first, skeleton for the rest | - |
| Slow section of a visible page | A sentence naming what is being worked out, and its skeleton | The rest of the page |
| Form that saves | The button's own label ("Saving…") | The form and its values |
| Form that only changes the view (GET) | The line, and a mark on its button | The current content |

| Time since the click | Behaviour |
|---|---|
| Under 150 ms | Nothing |
| 150 ms | The line, the mark or the skeleton |
| 1 s | Announced once to screen readers |
| 5 s | One sentence: this is taking longer than usual, and it will appear when ready |
| 30 s | The line, mark and sentence are cleared, since the page can no longer claim that work is going on. A skeleton stays until its content or an error replaces it |

Once shown, the line stays at least 300 ms so it does not flicker. New content is never held back
for it. Only one navigation is pending at a time; a second click moves the mark.

A route skeleton takes over from the line and the mark, but the clock runs on: the navigation is
finished when its content arrives, not when the address changes. The 1 s announcement and the 5 s
sentence therefore also work behind a skeleton. Before a route skeleton appears the content area is
empty for up to 150 ms; that is accepted, because the menu has already changed.

- **The clicked item** gets the selected background and a dashed edge. The current item keeps
  `aria-current` until the page changes.
- **Reduced motion:** the line is still and full width. The words carry the same meaning.
- **Screen readers:** one polite status region per page, outside the content. For a link in a
  navigation landmark it names the destination from the link's text ("Loading Jeonse vs monthly
  rent"); for a filter or form it says "Loading". A route skeleton does not announce a second time.
  Focus does not move.
- **Colour:** existing theme tokens only, `--border-selected` and `--bg-selected`, which the kit
  already checks at 3:1 in light and dark. Forced-colors mode uses `Highlight`.
- **Long-wait sentence:** shown in a strip directly under the app bar, over the page, so nothing
  jumps and it is visible at any scroll position. The mockup had it below the content.

## What goes in the shared kit

New files, so existing copies of the bar and the primitives stay valid:

- `jhp-loading.css`: the line, the item mark, the long-wait strip, and a delayed variant of the
  existing skeleton. The skeleton's delay is CSS only, so it works before any script runs.
- `jhp-loading.js`: one framework-neutral module that listens for clicks and submits on the document,
  applies the timing above, and offers calls to start and to finish a navigation.
- A small React wrapper that starts the module once and reports the end when the path or query has
  changed and no route skeleton is on screen. Route skeletons carry a marker for this.

**Starts on:** a plain primary click on a same-origin link in the same window that changes the path
or query, and a form submit that the page did not handle itself. **Ignores:** modified clicks,
`target` other than the same window, `download` links, same-page anchors, locked items, and anything
marked with an opt-out attribute. **Ends on:** the wrapper's report in a React app, or a new document
in the others. Returning through the browser's page cache clears it.

Links are observed, not wrapped, so apps do not edit each link. The module never cancels a click.

Navigation started by code calls the start function: the line shows, with no item marked. Search as
you type does not call it, because the reader is still typing. Back and forward show only what the
route itself shows.

Guidelines gain one numbered decision with the tables above; the existing "Loading" row points to
it. The kit's reference page shows each state.

## What each app does

- Copies the kit files, starts the module once, and passes English and Korean copy.
- Marks file-download links with `download`. This app's exports and tax evidence attachments are
  not marked today, and without it the line would run until the 30 s limit.
- Keeps its own skeleton shapes. An app whose links load a new document needs nothing more.

This app also: delays and marks its two route skeletons, and calls start from the charts that
navigate on a click or a drag. `SubmitButton` already follows the rule and does not change.

## Order

1. Kit and guidelines, with the reference page.
2. This app.
3. PM Console and the meeting assistant, the other two React console apps on the kit.
4. Render Lab, Music Lab, Storage, Home Cam, Media Search, Daily Briefing, the Launcher and LingoJam.
5. WiseFrame's setup screens; its playback screen has its own rules.

Each app is its own change. An app that has not adopted it keeps working as before.

## Checks

- Unit tests for which clicks and submits start feedback, and for the timing with a fake clock.
- Browser checks on the reference page and in this app with responses delayed by 0.1, 2.7 and 8 s:
  tab click, filter press, sidebar click, GET form, chart drag, second click during a load, back
  button, download link. The sidebar click at 8 s must show the long-wait sentence.
- Nothing appears for the 0.1 s case.
- Screenshots at 375 and 1280 px, light and dark, plus reduced motion, on sample data.
- The announcement is made once per navigation, and focus stays where it was.
- The kit's contrast and bar-isolation scripts still pass.

## Left to the builder

Class, attribute and function names, and the decision number.
