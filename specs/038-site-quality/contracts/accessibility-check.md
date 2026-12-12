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
