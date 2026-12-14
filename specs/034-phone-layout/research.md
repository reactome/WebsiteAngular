# Research: Phone layout

Each item: the decision, why, and what else was weighed. File paths were checked against `main` on 5 Dec 2026.

## R1. One breakpoint, read live

- **Decision:** a phone is a viewport of 700 CSS px or narrower, the width `viewport.component.ts` already uses. One shared signal, in `projects/pathway-browser/src/app/shared/phone/`, built on the CDK's `BreakpointObserver` for `(max-width: 700px)`, is what every component asks; SCSS uses the same number from one variable. The touch wording reads `(pointer: coarse)` separately (R4).
- **Why:** the viewport reads `matchMedia` once, at start, so turning a phone or resizing a window does not change the layout today. One live signal keeps the site and the Pathway Browser deciding the same way. It sits in the Pathway Browser library because the shared details panel lives there and the site already imports it.
- **Alternatives:** Angular Material's `Handset` breakpoints (they differ between portrait and landscape and would split a turned phone into two layouts); CSS only (the sheet, the drawer and the dock change what is rendered, not only how it looks).

## R2. The icon font subset and its check

- **Decision:** one request to Google Fonts for Material Symbols Rounded with `&icon_names=` listing every icon the site uses, in alphabetical order as the API requires, and the axes cut to the ranges in use (`opsz` 20..48, `wght` 300..500, `FILL` 0..1, `GRAD` 0); the exact ranges are measured in T004, with the font's size. Symbols Rounded becomes the default font set (`MatIconRegistry.setDefaultFontSetClass('material-symbols-rounded')`), so the ~190 `<mat-icon>` tags without `fontSet` stop needing Material Icons, which is removed. The icon list lives in one file the request is built from (`tools/icons/`), and a Vitest check collects the names the site uses and compares them with it.
- **What the check reads:** `<mat-icon>` text and `fontIcon` bindings in templates, including `@if`/ternary branches written as string literals; `icon:` and similar properties in TypeScript and in data files (`.json`, `.ts` constant tables, the menus' and the sidebar's data); `.mdx` content's icons if any. A name the check cannot read statically (built from a string at run time) goes in a short hand-kept list beside it, each with where it comes from. The check fails on a missing name and on an unused one ([contracts/icon-list.md](contracts/icon-list.md)).
- **Why:** the font is 5.2 MB because it asks for every icon and every variation. Fixing the axes alone gives 546 KB; listing the icons gives a few KB (4.2 KB for 41 icons, measured 5 Dec). The site uses axes (`wght` 300 in `src/styles.scss`, 500 on the article page; `opsz` 10 in the analysis legend, 48 in `src/styles.scss`; `FILL` 1 in the table), so fixing them would change icons. `opsz` below 20 is clamped by the font; the legend's 10 draws as 20, as today.
- **The embed:** `reactome-diagram.js` asks for the same three fonts for third-party pages. It moves to the same subset in the same PR, and the check covers the embed's code too.
- **The look:** Material Icons is a filled set; Symbols Rounded at `FILL` 0 is outlined and rounded. Icons that were filled are drawn with `FILL` 1 where the look matters (the menu, the footer's icons); the PR shows each changed page before and after. This is FR-004's declared difference.
- **Alternatives:** self-hosting the font (a build step to subset it; Google's API does it per request and caches it); SVG icons (a rewrite of ~300 tags); keeping Material Icons (126 KB on every page for icons Symbols has).

## R3. The 3D viewer on demand

- **Decision:** `structure-viewer.component.ts` loads `pdbe-molstar-plugin.js` and its stylesheet itself, once per page, the first time a viewer is created, through a small loader that adds the `<script>` and `<link>` and resolves when both have loaded (and rejects on error, so the section can say so and offer a retry). Both from one version, 3.5.0 (today the stylesheet is 3.3.0 and the script 3.5.0; the PR checks 3.5.0's stylesheet draws the same).
- **Why:** the plugin blocks first paint from `<head>` and injects a 691 KB inline WebAssembly blob; its only user is that component. On every device (decision 4): desktops still see the viewer open at once, a moment later.
- **Alternatives:** an npm import of pdbe-molstar (a large bundle change, and the plugin expects to be global); keeping it in `index.html` with `defer` (still 1.8 MB on every page).
- **Tests:** the e2e network allow-list (`e2e/support/backend.ts`) names jsDelivr "for pdbe-molstar, loaded by src/index.html"; it is rewritten to say which pages reach it now. A spec asserts a page without a viewer makes no request to pdbe-molstar.

## R4. Touch words

- **Decision:** the Info tab's template keeps one block per view, with the touch words and the mouse words side by side, chosen by a `pointerCoarse` signal from `matchMedia('(pointer: coarse)')`, live.
- **Why:** a tablet or a touch laptop may be wide; what matters for the words is how the reader points. `(any-pointer: coarse)` would show touch words to a laptop with a touch screen and a mouse; `(pointer: coarse)` follows the primary pointer.
- **Alternatives:** CSS `@media (pointer: coarse)` with both texts in the DOM (a screen reader would read both unless hidden carefully; one rendered block is simpler).
- **FR-009:** sentences that name a control that does not exist yet ("Swipe this panel", "Up a level", "Open diagram", "Fit", the menu) are added by the story that adds the control.

## R5. The loading picture

- **Decision:** the site's global styles override `ngx-reactome-cytoscape-style`'s `.loading` background with a CSS spinner, inside the diagram's container only; the search page's own `.loading` is renamed, so it never matches the package's rule. The embed keeps its `loader.gif` (third-party pages rely on its address, `e2e/embed-diagram.spec.ts`).
- **Why:** the package's rule is global and matches any `.loading`; the GIF is 989 KB. Changing the package is its owners' call; overriding it in the site is not.
- **Alternatives:** a smaller GIF in the site's assets at the same path (still a picture to fetch); patching the package.

## R6. The animation player

- **Decision:** the qualitative, species and tissue forms build their animations the first time their tab is shown with the form open (`status` input `'open'` and the tab selected), not when they start. `lottie.service.ts`'s dynamic import stays.
- **Why:** the form is always in the viewport, closed, so building at start fetches the player's 377 KB WebAssembly on every Pathway Browser page.
- **Alternatives:** removing the form from the DOM when closed (it keeps the reader's pasted data while closed, which an `@if` would lose).

## R7. Header search and chips

- **Decision:** the navigation bar shows `app-search-bar` between the logo and the menu button at phone width, hidden on `/` and on the search page (by route). The search page's facets (already in the answer) become a chip row; the species and other filters a second row; "Show filters" goes at phone width. The Pathway Browser's top bar has an icon that opens its existing in-diagram search (`viewport/search/`).
- **Best match (optional):** shown when the first entry's name or accession equals the query, case aside; its pathway count from an existing operation. If none answers it in one request, the card shows no count.

## R8. The details panel's phone mode

- **Summary:** for a reference entity with a `comment` line starting `FUNCTION:`, the text after it, with `(PubMed:…)`, `(By similarity)` and `{ECO:…}` evidence tags removed, cut after the second sentence (a sentence ends at `. ` followed by a capital, never inside "e.g." or a species' abbreviation). Labelled "From UniProt". For an event, its first summation text, citations removed as the panel already does, cut after two sentences. Computed in a pure function with unit tests over recorded answers.
- **Tiles:** counts already loaded: the pathways (`locations` / the locations tree), other forms (the other-forms list's length), species inferred (the inferred-to list). A tile with nothing is left out.
- **Sections:** `elements` filtered by `isTOCIncluded`, as the detail page's table of contents is, each an expansion panel at phone width, all closed. The 3D structure section creates the viewer only when opened.
- **Grouping:** each pathway's top-level ancestor from the hierarchy the locations tree loads; a unit test checks the counts add up. (T021: on a phone, whose sections are made when opened, opening Other Pathways asks for that hierarchy, `/data/detail/{id}/locationsInPWB`, the request the Locations section makes; one cached answer serves both.)
- **Stacked rows:** at phone width, the other-forms, interactors and cross-references tables render as cards; filter chips from fields they already carry (a disease flag for other forms); the first 5 shown, then "Show N more" in steps.
- **The dock:** in `content/detail/detail.component.html`, fixed to the bottom with `env(safe-area-inset-bottom)`; View in a pathway uses the panel's existing link; Download and Cite open what the page's download bar and the PB's citation dialog open; Share uses `navigator.share` where present, `CdkCopyToClipboard` otherwise.
- **Risk:** the detail page's e2e recordings (`e2e/har/`) do not move, because no new request is made (FR-018); the specs that read the page's layout at desktop width must pass unchanged.

## R9. The Pathway Browser's shell and sheet

- **Shell:** at phone width, `viewport.component.html` renders a top bar (hierarchy button, name, search icon, overflow `mat-menu`), and the hierarchy as a `mat-sidenav`-style drawer (`over` mode, scrim, 336 px or the screen less 54 px) holding `event-hierarchy` with a search field; the toolbar's pills and the diagram controls (`diagram/_controls.scss`) are hidden; one Fit button stays.
- **Sheet:** the details area of the vertical `angular-split`, given three sizes at phone width (peek: the header's height; half: 50% of the visible height; full: the visible height less the top bar). A drag on its handle moves it and settles at the nearest height; `divider.directive.ts` keeps its keys and ARIA (Home, End, arrows step between the heights). Not `MatBottomSheet`: it is modal and has no heights.
- **Tap:** cytoscape's `tap` selects as `click` does today; the selection's handler pans the element to the centre of the space above the sheet (`cy.animate` on `pan`) and sets the sheet to half. A tap on the background clears and lowers it. Cytoscape distinguishes a tap from a drag itself; a spec checks a drag selects nothing.
- **Right-click and double-click:** `cxttap` (the entity popup) gets `taphold` as its touch way; `dblclick` on a sub-pathway and the illustration's `dblclick` become "tap the selected element again" or the sheet's **Open diagram** button; FoamTree's right-click becomes the sheet's **Up a level**. A double tap is never used: the browser zooms on it.
- **Legend:** at phone width with a coarse pointer, a tab of the sheet; the right-edge tab is hidden (FR-021; with a mouse the edge tab stays).

## R10. Analysis form, results and sharing

- **Form:** at phone width the `mat-tab-group`'s header becomes a scrollable tab strip; each type component's illustration and two-column text collapse to one sentence and "More about this"; the step footer is `position: sticky; bottom: env(safe-area-inset-bottom)` in a container sized with `dvh`. `reactome-table` is a web component with its own styles: it gets full width and a phone toolbar through its existing inputs or CSS parts, checked in its own spec. The GSA form (`projects/reactome-gsa-form`) has its own layout and height service; it is last and may stop at "nothing overlaps".
- **Results:** `result-tab` renders, at phone width, a summary line and a list of rows (rank, name, FDR, found of total) from the rows it already sorts (`sort-rows.ts`); the overview (Reacfoam or illustration) behind a List / Overview toggle; the paginator in the flow.
- **Share sheet:** a small component in `projects/pathway-browser/src/app/shared/share-sheet/`: the address (the Pathway Browser with `?analysis=<token>`, stable id in the path), Copy link (`CdkCopyToClipboard`), Share… (`navigator.share`, else copy), Download results (CSV) with the download tab's URL.
- **How long a result is kept:** spec 010 recorded it (research R4, FR-010): an LRU checker removes results only once the store passes about 2 GB, and then those not read for a week; a missing result answers 410 within seven days of its token's date, 404 after. Every stored result is also cleared when Reactome publishes a new release. Proposed wording: "Reactome keeps this result while it is used. A result not opened for a week may be removed." The owner confirmed another on 7 Dec 2026, which the sheet says: "Reactome keeps this result until its next release, every few months. Before then, if space runs low, results not opened for a week are removed first." (spec, FR-031 and Open items).
- **Recent analyses (optional):** `localStorage`, one key, an array of at most 10 `{ token, name, date }`, read and written in `try`/`catch`, with a "Clear" control.

## Measuring

- **Decision:** the measuring script from the design pass is committed as `tools/phone/measure-weight.ts`: Chromium at 390×844, a phone user agent, touch, cache disabled, CDP `encodedDataLength` per response, after network idle plus 4 s, MB as 1,048,576 bytes. It takes the site's origin as an argument (and, for the results page, an analysis token made by a small run first), so it names no host. It writes `specs/034-phone-layout/data-weight.md`'s table.
- **Why:** the 5 Dec numbers came from a script outside the repository; SC-001 needs the same instrument after each change. It is checked first against today's site (constitution I): its numbers for main must match the 5 Dec table within 5%.
