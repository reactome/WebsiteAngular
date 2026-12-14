# Contract: the accessibility check and its known-problems list

## The page list

`e2e/accessibility/pages.ts` exports the list the check walks. Each entry names
the page, how to reach it and what must be on screen before it is checked (a
visible element, never a fixed wait: constitution I).

```ts
interface CheckedPage {
  /** Stable key in the known-problems list, e.g. "pb-diagram". */
  key: string;
  /** The address, with its query (a tab, an analysis token from the recordings). */
  url: string;
  /** What must be visible before the check runs. */
  ready: string; // a selector
  /** Steps after loading, e.g. open a details tab or the analysis form's next step. */
  open?: (page: Page) => Promise<void>;
}
```

It is checked in four views: `desktop-light`, `desktop-dark`, `phone-light`,
`phone-dark` (desktop 1280 × 800 and phone 390 × 844 with touch, from
`e2e/support/phone.ts`; dark set through the header's toggle's stored choice,
`is-dark`, before the page loads).

The first list (research R3) has one page of each kind: the home page; a content
page of each layout (about, documentation, user guide, news list, news article,
research spotlight); each route with a component of its own (download data, FAQ,
icon library and an icon, contributors, partners, resources, collaboration,
release and editorial calendars, table of contents, DOIs, data schema, the two
API pages, IDG, our logo, the GSA page, the contact form); detail pages for a
pathway, a reaction, a complex, a protein, an interactor and a person (with
placeholder people, as the recordings hold them); search with results, with no
results, and its syntax help; the not-found page; and in the Pathway Browser
Reacfoam, a pathway with an illustration, a pathway with a diagram, each details
tab, each analysis form tab and step, an analysis result with its results tab,
and the interactors' panel. A new route or content layout joins the list in the
pull request that adds it; `e2e/accessibility/pages.spec.ts` fails on a route in
`app.routes.ts` that is neither listed nor named as a redirect.

## What is checked

axe-core through `@axe-core/playwright`, tags `wcag2a`, `wcag2aa`, `wcag21a`,
`wcag21aa`, `wcag22aa`. `best-practice` rules are not in the ratchet (they are not
WCAG failures) but are printed. Nothing is excluded by selector except the
DeltaSignal panel's root, whose problems are counted under its own key so they
stay visible.

## The known-problems list

`e2e/accessibility/known-problems.json`:

```json
{
  "pb-diagram": {
    "desktop-light": { "button-name": 2, "color-contrast": 5 },
    "phone-dark": { "color-contrast": 7 }
  },
  "deltasignal": {
    "desktop-light": { "aria-allowed-attr": 1 }
  }
}
```

- Counts are of elements (axe's nodes), per page, view and rule.
- A page, view or rule at zero is absent.
- The check fails when any count is above the list's, naming the page, view,
  rule and the elements' selectors and axe's help address; and when any count is
  below the list's, asking for `--update`, so a fix locks itself in.
- `node e2e/accessibility/update-known.ts` rewrites the list from a run; it
  refuses to raise a count unless given `--allow-rise "<reason>"`, which the pull
  request must explain.
- `reasons` (optional, beside the counts) records why a problem is not to be fixed
  here: another team's feature, a third-party widget. A reason does not exempt a
  rise.
- The list's total joins `scripts/check-baseline-totals.mjs`, so it can never rise
  against `main` unnoticed.

## The keyboard test

`e2e/keyboard.spec.ts`: on the home page, a pathway's detail page, the search page
and the Pathway Browser, presses Tab from the top and records the focused element
each time, until a named control is reached or 80 presses pass. For each main
control it asserts: reached, its focus is visible (a focus outline or ring whose
contrast with the background is at least 3:1, measured), and operated by Enter,
Space or the arrows as its role expects. Each dialog and menu opened closes with
Escape and returns the focus to what opened it.

## As built (T004–T006)

Where the harness differs from the plan above, or settles what it left open:

- **One test per page and screen**, both themes inside it: the page is loaded,
  checked, its stored theme changed and reloaded, and checked again. A phone
  needs a browser context of its own (touch, the mobile viewport); a theme does
  not, and a test per view would double the recordings for no gain.
- **Screens**: the details panel's Legend tab exists only on a phone, so it is
  checked there only; the interactors' panel is opened from a desktop control,
  so it is checked on a desktop only. Every other page is checked on both.
- **Phone panels**: Reacfoam and the diagram open the hierarchy drawer before
  the check, the details tabs open the sheet by naming the tab in the address,
  and the analysis form opens from its address, so the phone views have the
  panels on screen that the first measurement found closed.
- **Pages that are not a route of their own**: "the GSA page" is `/gsa`, a
  redirect to the Pathway Browser's quantitative form (`pb-analysis-quantitative`);
  "the contact form" is the one on the search page with no results
  (`search-no-results`). IDG is checked with its form only (`/idg`): a gene's
  results come from the IDG portal's own service, which did not answer when the
  recordings were taken.
- **Not checked, with the reason in `pages.ts` (`NOT_CHECKED`)**: `/gsa` (a
  redirect), the schema component's other addresses (`dataSchema`,
  `dataSchema/:className/:dbId`, `content/schema/:className`; the same
  component as the two schema pages checked), and the Pathway Browser's
  `/render` (headless, for build steps). Routes with `redirectTo` count as
  redirects without being named. `pages.spec.ts` reads both route tables.
- **DeltaSignal**: `cr-deltasignal-panel` is excluded from every page's check
  (an axe `exclude`). On `pb-diagram` it is checked alone and counted under
  `deltasignal`; under the development profile the suite serves, its panel is
  closed, so nothing is counted there today.
- **Contrast to review** (text over a picture, which axe cannot decide) and
  **best-practice** rules are written to the test's annotations, per page and
  view, and never fail it.
- **Live sources**: the calendars, resources and collaboration pages read
  published Google Sheets live, in CI too (the suite allows that host), so each
  waits for the sheet's rows. A sheet that changes shape can move their counts.
- **Settling**: a website page is let go network-quiet (at most 15 s) before it
  is checked; a protein's page once counted its footer's 40 small links in one
  run and none in the next, because late parts were still moving the layout.
  The Pathway Browser's pages wait for what they draw instead.
- **Results** of each run are written to `test-results/accessibility/`, which
  `update-known.ts` reads; a run of a few pages or one shard updates only what
  it measured.
- **The keyboard test** counts its 80 presses from the control before, not from
  the top, so a control is "reached" when it follows the one before within 80
  presses. Its known gaps (13 Dec): the header menus do not open from the
  keyboard (hover only); Material's switch, icon buttons and tabs show focus as
  a tint under 3:1; the search box draws no focus at all; the Pathway Browser's
  tree takes the focus but the arrows do not open a branch, and it is two Tab
  stops an item, so the analysis form, after it, is more than 80 presses away;
  and the analysis form does not close with Escape. Seen while measuring, not
  yet in a test: the closed analysis form's tabs and DeltaSignal's Close button
  take the focus while hidden (for T011).
