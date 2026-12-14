# Contract: the phone interface

What the end-to-end specs hold the phone layout to. "Phone" is a viewport of 700 px or narrower (R1); every row is checked at 390×844 and 320×568 with touch.

## Everywhere

| Rule                          | Check                                                                                     |
| ----------------------------- | ----------------------------------------------------------------------------------------- |
| No page wider than the screen | the document's scroll width equals the viewport's, as `e2e/phone-layout.spec.ts` checks   |
| Sticky parts in view          | a dock, footer or sheet's bottom edge is within the visible viewport, above the safe area |
| Desktop unchanged             | at 1280×800 with a mouse, none of the phone parts below is rendered                       |

## Header search (Story 3)

| Page                          | Header                                     |
| ----------------------------- | ------------------------------------------ |
| a content page, a detail page | a search bar between the logo and the menu |
| Home, the search page         | no search bar                              |
| the Pathway Browser           | a search icon in its own top bar           |

## Details panel (Story 4)

- First screen: title, type chip, species chip, compartment chip, ids with copy buttons, summary (if any) with its label.
- Tiles: pathways, other forms, species inferred; each opens its section and scrolls to it.
- Sections: as the desktop's table of contents lists them, in order, all closed; each a button with `aria-expanded`.
- Long lists: 5 rows, then "Show N more".
- Dock (detail page only): View in a pathway, Download, Cite, Share.

## Pathway Browser (Stories 5 and 6)

- Top bar: hierarchy button, name (species · stable id), search icon, overflow menu (Analyse, Compare, Perturb, Download, Legend).
- Hidden: the toolbar's pills; and with a coarse pointer only (FR-021), the direction pad, the zoom slider, the minimap and the legend's edge tab, with one Fit button in their place and the legend a tab of the details panel.
- Drawer: from the left, over a scrim, closes on the scrim, on Escape, on its close button and on choosing a pathway.
- Sheet heights: `peek` (the panel's header only; the diagram keeps ≥ 80% of the visible height), `half` (50%), `full` (the visible height less the top bar).

| Gesture                         | Result                                                         |
| ------------------------------- | -------------------------------------------------------------- |
| tap on a molecule or reaction   | selected, in the address, moved above the sheet, sheet to half |
| tap on empty space              | selection cleared, sheet to peek                               |
| drag                            | the diagram pans; nothing selected                             |
| pinch                           | the diagram zooms; the page does not                           |
| long press on a molecule        | its popup (the right-click's)                                  |
| tap on the selected sub-pathway | opens it (the double-click's)                                  |
| sheet's Up a level (overview)   | the overview goes up a level (the right-click's)               |
| sheet's Open diagram            | the pathway's diagram (the double-click's)                     |

## Analysis (Stories 7 and 8)

- Form: tab strip of four types; table full width; examples as chips below it; option cards stacked; Previous / Close / Next sticky.
- Results: summary line; List / Overview toggle; "FDR ≤ 0.05" chip; rows of rank, name, FDR, "N of M found"; paginator in the flow.
- Share sheet: the address, Copy link, Share…, Download results (CSV), and the sentence on how long a result is kept.
