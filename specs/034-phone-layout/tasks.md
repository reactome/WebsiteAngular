---
description: 'Tasks for spec 034: phone layout'
---

# Tasks: Phone layout

**Input**: [plan.md](plan.md), [spec.md](spec.md), [research.md](research.md), [data-model.md](data-model.md), [contracts/](contracts/), [quickstart.md](quickstart.md)

**Every task**:

- Is one pull request, with its own adversarial review, and ticks this file with its PR number in that same pull request (CLAUDE.md).
- Shows each new check failing before it is trusted (constitution III): against `main`'s layout, or on a mutant, and says how in the pull request.
- Adds end-to-end checks at **390×844 and 320×568** with touch, and at desktop width (1280×800, a mouse) to show nothing changed there, using T003's helper.
- Is observed in a browser at both phone sizes before it is called done (constitution II), and adds its reader-visible checks to `RELEASE-TESTING.md` and `CURATOR-REPORT.md`, marked **auto** with the spec's name.
- Adds no new ContentService endpoint (FR-018) and re-records `e2e/har/` only where a page's requests change.
- Commits nothing server-specific (hosts, paths), and no personal names in fixtures: summation text is cut before its citations.

**Labels**: `[P]` can run beside the other `[P]` tasks of its phase (different files, no dependency between them). `[owner]` needs the project's owner. **(optional)** marks a P3 extra that can be dropped without affecting anything else.

---

## Phase 1: Setup

**Purpose**: the instrument that SC-001 and SC-002 are read with.

- [x] T001 Commit the 5 Dec measurement as `tools/phone/measure-weight.ts` (research, Measuring): Chromium at 390×844, a phone user agent, touch, cache disabled, CDP `encodedDataLength` per response, network idle plus 4 s, MB as 1,048,576 bytes, the eight pages of the spec's table. It takes the site's origin as an argument (and an analysis token for the results page, made by one small qualitative run if none is given), names no host, and writes the table to `specs/034-phone-layout/data-weight.md`. Add `phone` to `SERVICES` and the script to `RUN_ON_LOAD` in `tools/load.spec.ts`. Check the instrument first: run it against `main` and record that its numbers match the spec's 5 Dec table within 5% (or explain each difference) as the "before" column. (#1200)

---

## Phase 2: Foundational (blocks every story but US1)

**Purpose**: one breakpoint, and one way to test at phone size.

- [x] T002 The shared phone signals in `projects/pathway-browser/src/app/shared/phone/` (R1): `isPhone` (live `(max-width: 700px)`, through the CDK's `BreakpointObserver`) and `pointerCoarse` (live `(pointer: coarse)`), and one SCSS variable for 700 px used by the phone rules. Replace the one-time `matchMedia` read in `projects/pathway-browser/src/app/viewport/viewport.component.ts` (`narrow`) with `isPhone`, keeping today's behaviour at start; a unit spec shows a resize from 1024 to 390 px changes it (seen failing on the one-time read). (#1216: `PhoneService` with `isPhone` and `pointerCoarse`, live through `BreakpointObserver`; `$phone-width` in `shared/phone/_phone.scss`, reached by a relative `@use` as `diagram/_controls.scss` is; the five 700 px phone rules moved onto it, compiled CSS unchanged; the viewport's panels and hierarchy width are linked signals of `isPhone`, the same at start, back to the new width's default when it crosses 700 px; a spec refuses a literal 700 px width query anywhere.)
- [x] T003 [P] An end-to-end helper in `e2e/support/phone.ts`: the two phone sizes with `isMobile` and `hasTouch`, the desktop size with a mouse, and assertions the stories share (no horizontal overflow, as `e2e/phone-layout.spec.ts` checks; a fixed part's bottom edge within the visible viewport). Move `e2e/phone-layout.spec.ts`'s own set-up onto it without changing what it checks. (#1217: `phone()`, `PHONE`, `SMALL_PHONE`, `PHONES` and `DESKTOP`; `overflow`/`expectNoOverflow` against `clientWidth`; `bottomEdge`/`expectBottomInView` against the visual viewport less the bottom safe area, which is 0 under Playwright, so a story checks its safe-area padding's style separately. `phone-layout.spec.ts` keeps its own 375 and 320 sizes, which its checks depend on; `phone-weight`, `site-footer` and `no-sideways-scroll` moved onto the helper too, recordings unchanged.)

**Checkpoint**: the breakpoint and the helper exist; Stories 2–8 can start.

---

## Phase 3: User Story 1 - Pages a phone can afford (Priority: P1) 🎯 MVP

**Goal**: every page downloads about a seventh of today's data; nothing changes on screen but the icons' declared look.

**Independent test**: T001's script before and after; every page at desktop and phone width with each icon drawn, none shown as its name.

**Depends on**: T001 only. Each task adds its "after" column to `data-weight.md`.

### Part 1

- [x] T004 [US1] The icon list and its check, as [contracts/icon-list.md](contracts/icon-list.md) sets out, in `tools/icons/` (a list file and a Vitest spec): it collects every icon name from templates, TypeScript and data files across `projects/` and `src/`, including `projects/reactome-diagram-element`, `projects/reactome-table` and `projects/reactome-gsa-form`, and a hand-kept `dynamic` list for names built at run time. It fails on a used name missing from the list, on a listed name nothing uses, and on a malformed name; show all three failing. No font change yet. (#1201: 164 names, 4 of them dynamic: the Material stepper's `create`, `done`, `warning` and the Icon Library's `image`; the GSA form's `gsa` set is the same font on the site, so it is listed.)
- [x] T005 [US1] One icon font (FR-004, R2): build the Material Symbols Rounded request from T004's list with `icon_names=` and the axis ranges in use (measure them: `wght`, `opsz`, `FILL`, `GRAD`), in `src/index.html` and in `projects/reactome-diagram-element/src/loader/reactome-diagram.js`, with a spec that both are built from the list. Make `material-symbols-rounded` the default font set (`MatIconRegistry.setDefaultFontSetClass`) in `projects/website-angular/src/app/app.component.ts`, the Pathway Browser's `app-routing.module.ts` and the embed's `main.ts`; remove the Material Icons request; drop the sidebar's `material-symbols-outlined` class (`projects/website-angular/src/app/sidebar/`). Set `FILL` 1 where an icon was filled and the look matters. The PR shows before and after pictures of the pages whose icons change (the declared difference). Update `e2e/support/backend.ts`'s reason for Google Fonts. (#1202: 162 names; `facebook` became an inline SVG and `info_outline` became `info`, neither being in Symbols; axes `opsz` 20..48, `wght` 300..500, `FILL` 0..1, `GRAD` 0, also checked against the stylesheets; the font is 131 KB, down from 5.56 MB for the two before (97.6% less); every icon Material Icons drew is still drawn filled, through the default set's `icon-filled` class.)
- [x] T006 [US1] The 3D viewer on demand, on every device (FR-006, R3): remove pdbe-molstar's `<script>` and stylesheet from `src/index.html`; `projects/pathway-browser/src/app/details/tabs/molecule-tab/structure-viewer/structure-viewer.component.ts` loads both (one version, 3.5.0) the first time a viewer is created, once per page, with an error state and a retry. E2E: a detail page with no structure, the search page and Home make no pdbe-molstar request; a protein's structure still draws at desktop width. Update `e2e/support/backend.ts`'s reason for jsDelivr, and `tools/render/outside.spec.ts` if the render service's list depends on it. (#1203: about 2.06 MB and three requests off Home and every page without a viewer, measured on a local build; a retry asks again only for the file that failed; the render service's list takes any outside host, so `outside.spec.ts` is unchanged.)
- [x] T007 [P] [US1] The second Roboto Mono: take the `@font-face` for `RobotoMono.ttf` out of the site's build (`projects/reactome-table/src/assets/_index.scss`, pulled in by `@use 'reactome-table'` in `src/styles.scss`), keeping it for the table's web-component build (`projects/reactome-table-wc/build-wc.js`). E2E: no `RobotoMono.ttf` request on the site; the table's monospace text still renders in Roboto Mono. (#1204: 182,578 bytes and one request off a page that draws the table, the analysis forms; the web-component build had never declared the face, since its stylesheet was the mixin file alone, and now does.)

### Part 2

- [x] T008 [P] [US1] The loading picture (R5): in `src/styles.scss`, override `ngx-reactome-cytoscape-style`'s `.loading` background with a CSS spinner within the diagram's container, and rename the search page's own `.loading` class (`projects/website-angular/src/app/search/search.component.*`). The embed keeps `loader.gif`. E2E: no `loader.gif` request on the search page or a diagram page; a loading diagram still shows a spinner. (#1205: 1,010,978 bytes and one request off the search page and every diagram page, measured on a dev server; the picture is gone from every `.loading` on the site, and the ring is drawn wherever the library marks a structure loading, a reaction's own diagram included.)
- [x] T009 [P] [US1] The animation player on demand (R6): `projects/pathway-browser/src/app/viewport/analysis-form/{qualitative,species,tissue}-analysis/*.component.ts` build their animations the first time their tab is shown with the form open, not when they start. E2E: a Pathway Browser page with the form closed makes no `dotlottie` request; opening the qualitative tab plays its animation. (#1206: only the Qualitative tab's interactors illustration was built at start; the loaders of all three tabs are drawn only once an analysis is launched, so Species and Tissue need no gate. About 446 KB less on a Pathway Browser page with the form closed.)
- [x] T010 [P] [US1] The home carousel at phone size: in `projects/website-angular/src/app/home-page/home-carousel/` (`slides.ts` and its template), ask the exporter for images sized for the screen with the options it already accepts (a lower `quality`, or a width, whichever it supports; no new exporter option in this spec), and load only the visible slide eagerly. Update `slides.spec.ts`. E2E at 390 px: only the first slide's image is fetched before interaction. (#1207: on a phone, `quality=2` (520 × 325, 90–280 KB) where it was 3 (880 × 550, 200–660 KB), the exporter taking no width; the next slide's picture 2.5 s before a turn or when a reader comes to the carousel, not with the first; a desktop unchanged. Home at 390 px, network idle plus 4 s on a dev server: 547,028 bytes less, 725 KB less for a reader who leaves before the first turn nears.)
- [x] T041 [US1] The carousel's illustrations as drawings (asked 5 Dec): the illustrated pathways' slides show the exporter's SVG (`/exporter/diagram/{stId}.svg`, the text drawn as paths) on every screen in place of T010's two PNGs, keeping T010's lazy next slide; the featured release pathway keeps its PNGs if its SVG is too heavy to ask every visitor for. Check by eye at 1280, 1024, 390 and 320 that the pictures are sharp and whole; measure Home at 390 and 1280 and the first slide's paint on a phone (CPU 4× slower) before and after. Update `slides.spec.ts` and T010's checks in `e2e/phone-weight.spec.ts`. (#1212: the SVG is drawn on the same 1600 × 1000 page as the PNG, so the 16:10 box is unchanged, sharper on a phone, nothing cropped. The seven drawings are 1,110,975 bytes on the wire against 3,359,018 for quality 3 and 1,399,486 for quality 2. The featured pathway always keeps its PNGs, because V98's drawing is 6 MB on the wire. Home at 1280 px is about 185 KB lighter. Home at 390 px is about 40 KB heavier on first load, because Signal Transduction's drawing (218 KB) is larger than its quality-2 PNG (178 KB); every later turn is lighter. On a phone with the CPU 4× slower, the first slide's paint is unchanged (2.5–2.9 s); a turn to a drawing sometimes takes 0.3–0.4 s to rasterise, within the 600 ms crossfade. `e2e/release/home-carousel.spec.ts` holds each drawing to 1 MB unpacked.)
- [x] T042 [US1] The embed's icon font on a partner's page (T005's follow-up): `projects/reactome-diagram-element/src/loader/reactome-diagram.js` adds no icon font when the page already has the whole Material Symbols Rounded (a stylesheet link asking for the family without `icon_names=`, or, with no cut of it linked, a face of the family in `document.fonts`), so the page's own icons outside the diagram's 162 are not drawn as words; the whole font has the diagram's icons. Decide the axes (a page's font of fixed axes) and the order (a page adding its font after the script); the module form (`main.js`), where the page adds the fonts, needs nothing. Say so in `projects/website-angular/content/documentation/dev/diagram.mdx` and `specs/009-embeddable-diagram/contracts/reactome-diagram-element.md`. Unit: `projects/reactome-diagram-element/src/loader/legacy-api.spec.mjs`; E2E: `e2e/embed-diagram.spec.ts` with the host page `specs/009-embeddable-diagram/host-page/icon-font.html`. (#1213: in Chromium the cut won the family only when its faces matched the page's, a page asking for the diagram's axes, and the page's `pets` was then drawn as a word, 96 px for 24; with other weight ranges the page's face was kept but the cut was still downloaded. Any whole font counts, whatever its axes: on a page with a fixed one, `@24,400,0,0`, the diagram's icons are drawn in it, outlined, rather than the page's own icons broken. A font the page adds after the script still drew every icon, in all three cases measured, but the cut has been downloaded by then, so the docs say to load it first. Preloaded links (`rel=preload as=style`) and the first API's `family=A|B` count; a `text=` request is a cut.)
- [x] T011 [P] [US1] Resize `projects/website-angular/src/assets/logo/sponsor/ohsu_logo.png` (1926×3300, 234 KB) to twice its largest display size; it looks the same at both widths. (#1208: drawn at 29 × 50 at every width, now 58 × 100, 10 KB; `sponsor-logos.spec.ts` holds each sponsor logo to at most 3× its box, St. John's logo (5.2×) pinned as it is. `ncpsb.png`, 232 KB in the same folder, is used nowhere.)
- [x] T012 [P] [US1] `site-search-index.json` (269 KB): check whether `projects/website-angular/src/services/site-search.service.ts` needs it before the first keystroke; if not, load it on first input. Record the finding here either way. (#1209: it was already fetched by a search alone, never before the first keystroke. The search page with a query needs it at once, to put the website's pages among the results; Home, the search boxes (their suggestions come from the search service), the search page with no query and every other page never fetched it, and nothing server-side or prerendered reads it. A blank query no longer fetches it. So no page of the eight is lighter: Search for TP53 still fetches it, 275,915 bytes on the wire (872,661 unpacked), as it must. Loading it at the first keystroke would be earlier, not later, than now; e2e holds Home typed in and the search page with no query to no request.)
- [x] T013 [US1] Re-run T001 on all eight pages and complete `data-weight.md`; record SC-001 (Home, the protein page and a diagram each at least 70% less) and SC-002 (the icon font at least 95% smaller) here. (#1215: every page 79–88% lighter but the protein page. SC-001 is met for Home (84% less, 9.64 to 1.56 MB) and the diagram (81% less, 10.81 to 2.04 MB), not yet for the protein page (60% less, 8.42 to 3.35 MB): its 3D structure still opens on load and pulls the viewer, 2.18 MB of the 3.35, which US4 (T018–T022) puts behind a tap; T039 checks it again. SC-002 is met: one icon font of 131,531 bytes against 5,565,620 for the two before T005, 97.6% smaller.)

**Checkpoint**: every page is light; no visible change but the icons' declared look.

---

## Phase 4: User Story 2 - Help written for touch (Priority: P2)

**Goal**: the Info tab speaks touch to touch readers.

**Independent test**: quickstart, Story 2.

- [x] T014 [US2] In `projects/pathway-browser/src/app/details/tabs/info-tab/info-tab.component.{html,ts}`, with `pointerCoarse` (T002): the touch words of FR-008 for each view, today's words otherwise (R4), leaving out every sentence that names a control a later story adds (FR-009; T024, T025, T028 and T030 add them). E2E with touch: none of "right-click", "double-click", "hover", "Esc" in the tab for a diagram, an illustration and the overview; with a mouse, today's words. (#1219: the diagram's first two touch sentences, the illustration's "Drag to move." and the overview's "Tap a pathway to select it."; the rest left out as measured, noted under T024, T029 and T030; the mouse words unchanged, DOM and pictures identical; the wording follows the pointer, not the width, checked at 1280 px with touch and 390 px with a mouse.)

---

## Phase 5: User Story 3 - Search from any page (Priority: P2)

**Goal**: one tap to search from any page; results that start near the top.

**Independent test**: quickstart, Story 3.

- [x] T015 [US3] Header search (FR-010, R7): in `projects/website-angular/src/app/navigation-bar/navigation-bar.component.*`, show `app-search-bar` (`search/search-bar/`) between the logo and the menu at phone width, hidden on `/` and the search page. E2E: from a content page and a detail page, a search opens the results; Home and the search page have one search box. (#1220: the logo shows its mark beside the bar at both phone sizes, since the whole logo left the box about 10 px at 390 px; the hint reads "Search Reactome" at 390 and "Search" at 320; in the header the box stays one line, scrolling to the caret; the bar holds the arrow keys back only while its suggestions are open; the desktop header is byte-identical at 1280 px.)
- [x] T016 [US3] The search page's chips (FR-011): in `projects/website-angular/src/app/search/search.component.*`, at phone width, the type counts as one chip row (all first), the species and other filters a second row, one tap each; "Show filters" gone at phone width, the React-to-Me banner cut to one line, and each result a compact row (icon, name with the match highlighted, stable id). E2E: the first result's top is within 300 px; a type chip filters with one tap. (#1222: the second row holds every other filter, species then compartments, pages and keywords, each kind labelled; types stay multi-select and "All" clears them; the group headings, the result count and "Collapse all" are not shown on a phone, which puts the first result at 285 px with the one-line React-to-Me invitation above it; where there are no chips (no results, an error) the row of chosen filters stays; the drawer stays between 701 and 1024 px; the desktop page is byte-identical at 1280 px. #1224: "All" had counted only the types, 3418 for "TP53" against the 3425 found, leaving out the website's pages, which have no type; it now counts what tapping it shows: the search's total with no type chosen, and with one chosen every type's count (the content service counts each without the type filter) plus the pages the search would add.)
- [ ] T017 [US3] **(optional)** The best-match card (FR-012): when the first entry's name or accession equals the query, a card with its name, accession, the first sentence of its function (T018's function), Details, and its pathways with their count if an existing operation gives it in one request.

---

## Phase 6: User Story 4 - A detail page that starts with what it is (Priority: P2)

**Goal**: the shared details panel, phone-aware; the detail page gains a dock.

**Independent test**: quickstart, Story 4.

- [x] T018 [P] [US4] The summary (FR-014, R8), a pure function beside `projects/pathway-browser/src/app/details/tabs/description-tab/` with unit tests over recorded answers from `e2e/har/`: UniProt's `FUNCTION` comment, evidence and PubMed references removed, cut after two sentences, labelled `uniprot`; an event's summation, citations removed, two sentences, `reactome`; none otherwise. Cases: abbreviations ("e.g.", "i.e.", a species' name), text with one sentence, text that is all references. (#1223: `summaryOf` in `details/tabs/description-tab/summary.ts`; it removes UniProt's `(PubMed:…)`, `(Ref.N)`, `(By similarity)` and `{ECO:…}` and keeps `(Probable)`; a summation loses its HTML and every bracket that names an author and ends in a year or says "et al"; the summary is plain text; tests read the answers recorded in `e2e/har/`, each found by its request. Nothing shows it yet.)
- [x] T019 [US4] Phone sections (FR-016): in `description-tab.component.{ts,html,scss}`, at phone width, every section `elements` lists with `isTOCIncluded` (as `projects/website-angular/src/app/content/detail/detail.component.ts` builds its `tocItems`) is a closed, tappable section with `aria-expanded`, in the same order; the 3D structure section creates its viewer only when opened. E2E: a protein's, a complex's and a pathway's page each list the desktop's sections, closed; the closed TP53 page is at most a fifth of 14,549 px (SC-004). At desktop width the panel is unchanged, on the detail page and in the Pathway Browser. (#1225: at phone width every section but the overview is a closed header, a button with `aria-expanded` and `aria-controls`, its content made at the first opening and kept while closed; the sidebar's "On this page" and a `#fragment` open theirs, a late-arriving one too. TP53's closed page is 2,024 px at 390 px (14,037 before on the same build), 2,104 at 320. The 3D viewer is fetched only when External Reference is opened: on a local production build the protein page is 2.30 MB and 20 requests lighter on a phone (5.76 to 3.46 MB, `data-weight.md`), so the deployed page should come to about 1.2 MB against T013's 3.35 MB; T039 measures it. A desktop is unchanged, its viewer loaded with the page as the spec's Story 1, scenario 4 has it: full-page screenshots at 1280 px pixel-identical before and after, and the Pathway Browser panel's DOM the same.)
- [x] T020 [US4] The first screen (FR-014, FR-015): at phone width, title, type, species and compartment chips, ids with copy buttons, T018's summary with its label, and the stat tiles (pathways, other forms, species inferred), each opening and scrolling to its section, a tile with no count left out. E2E: TP53 shows "From UniProt" and two sentences; a pathway shows its summation; an entity with neither shows no empty box. (#1227: `cr-first-screen` under the panel's name, which now wraps: type, species, compartment and disease chips; the stable id and the reference accession (an isoform's own) with copy buttons; the summary of the reference entity for an entity, of the event for an event, labelled "From UniProt" or "Summary"; tiles for Other Pathways' count (an entity only: an event has no such list, and the locations tree is made only when its section opens), other forms and species inferred (`inferredTo`, or the computationally predicted events), each opening its section through `selectItem`. The overview is now the first closed section on a phone, with its full list, illustration, summation and, on a pathway's page, the diagram. Desktop full-page screenshots at 1280 px pixel-identical before and after, and the Pathway Browser panel's.)
- [x] T021 [US4] Long lists (FR-016): at phone width, other forms, interactors and cross-references as stacked rows with filter chips (other forms: all, reference, disease variants, with counts) and "Show N more" after 5. The pathways grouped by top-level pathway from the hierarchy the locations tree (`LocationsTreeComponent`) already loads, each a card with its stable id and a Diagram link, 3 per group before "Show N more", with a unit test that the groups' counts add up. (#1229)
- [x] T022 [US4] The dock (FR-017): in `projects/website-angular/src/app/content/detail/detail.component.{html,scss}`, at phone width, a dock fixed to the visible bottom (`dvh`, `env(safe-area-inset-bottom)`) with View in a pathway, Download, Cite and Share (`navigator.share` where present, `CdkCopyToClipboard` otherwise, stable ids only). E2E: each button does what its desktop control does; Share falls back to copying when `navigator.share` is absent. (#1230: Pathway opens the Locations section, as the sidebar's "Locations" does, its links into the Pathway Browser; Download, on an event's page only (only an event has the download bar), opens the section holding the bar and brings it into view; Cite opens the dialog the site's "Cite Us" opens, and that floating button gives way to the dock on these pages; Share hands the stable id's address to the share sheet, or copies it where there is none or the sheet refuses, said on the button and announced. A fixed box's `bottom: 0` already follows the dynamic viewport, so no `dvh` length is used; the safe area is padded under the buttons. The page pads its bottom by the dock's height and back-to-top sits above it. Desktop screenshots at 1280 px of TP53 and a complex pixel-identical to main's.)

---

## Phase 7: User Story 5 - The Pathway Browser fills a phone (Priority: P2)

**Goal**: diagram full-screen, one top bar, the hierarchy as a drawer.

**Independent test**: quickstart, Stories 5 and 6 (first half).

- [ ] T023 [US5] The top bar (FR-019, FR-020, R9): in `projects/pathway-browser/src/app/viewport/viewport.component.{ts,html,scss}`, at phone width, one bar with the hierarchy button, the pathway's name (species · stable id), a search icon opening the existing in-diagram search (`viewport/search/`), and an overflow menu with Analyse, Compare, Perturb, Download and Legend; the toolbar's pills hidden. E2E: at 320 px nothing runs off the screen; each menu item does what its desktop control does.
- [ ] T024 [US5] The controls (FR-021): at phone width, hide the direction pad, zoom slider and minimap (`projects/pathway-browser/src/app/diagram/_controls.scss` and the controls' templates), keep one Fit button above the sheet's peek; pinch and drag zoom and move the diagram, the illustration and the overview without zooming the page. Add the Info tab's "Pinch to zoom, drag to move" and overview "Fit resets the view" sentences. (From T014, measured with touch: the diagram's "Pinch to zoom, drag to move" is in already, as a pinch zooms the diagram today. The illustration shows only "Drag to move.": svg-pan-zoom pans on a pinch but does not zoom; make it the whole sentence here. The overview shows neither: a pinch zooms the page, not the map, and a drag does nothing; add "Pinch and drag to explore" here. The illustration's closing line, "zoom into the science beneath", stays for touch too; once the zoom slider is hidden at phone width, check that it is still true.)
- [ ] T025 [US5] The drawer (FR-022): the hierarchy (`projects/pathway-browser/src/app/event-hierarchy/`) in a drawer from the left over a scrim at phone width, with the species, a close button and a search for pathways and reactions, opening on the current pathway, closing on a choice, the scrim or Escape. Add the Info tab's "Open the pathway list" and "Analyse, compare, download are in the menu" sentences. E2E: search in the drawer, choose another pathway, the drawer closes and the diagram changes.
- [ ] T026 [US5] The legend in the details panel at phone width, as a tab; the right-edge legend tab hidden (`projects/pathway-browser/src/app/legend/`).
- [ ] T027 [US5] **(optional)** The one-time hint "Pinch to zoom · tap a molecule" (FR-023), its dismissal kept in `localStorage` under `try`/`catch`; the page works when storage throws.

---

## Phase 8: User Story 6 - Tap a molecule, pull up its details (Priority: P2)

**Goal**: the details panel as a bottom sheet; tap to select; touch ways for right- and double-click.

**Independent test**: quickstart, Stories 5 and 6.

**Depends on**: T019–T021 (the panel the sheet shows) and T023.

- [ ] T028 [US6] The sheet (FR-024, FR-027, R9): at phone width, the details area of the viewport's vertical split takes three heights, peek, half and full, from the visible height; a drag on its handle settles at the nearest; `projects/pathway-browser/src/app/viewport/divider.directive.ts` keeps its keys and ARIA (Home peek, End full, arrows step) with `layout.ts`'s helpers. At peek it shows the pathway's name and the diagram keeps at least 80% of the visible height (SC-005). Add the Info tab's "Swipe this panel" sentence. E2E: each height reached by drag and by keyboard; desktop's divider unchanged.
- [ ] T029 [US6] Tap to select (FR-025): in `projects/pathway-browser/src/app/diagram/diagram.component.ts`, a tap selects as a click does today (outlined in `--select-node`, written to the address), pans the element into the space above the sheet, and raises the sheet to half, which shows the selection's name, type, compartment and id with Details page and Share (FR-024); a tap on the background clears and lowers it; a drag pans and selects nothing. The same for a section of an illustration (`ehld/ehld.component.ts`) and a pathway of the overview (`reacfoam/reacfoam.component.ts`). (From T014, measured with touch: a tap on an illustration's section selects nothing today, as svg-pan-zoom takes the touch and no click follows; add the Info tab's "Tap a section to see what it does" here. The overview's tap selects already.)
- [ ] T030 [US6] Touch ways for right- and double-click (FR-026, R9): a long press (`taphold`) for the entity popup that `cxttap` opens (`diagram.component.ts` around lines 1000–1035, `diagram/entity-popup/`); tap-again or the sheet's **Open diagram** for the `dblclick`s on sub-pathways and interacting pathways (`diagram.component.ts`) and for the illustration's sections (`ehld.component.ts`); the sheet's **Up a level** and **Open diagram** for the overview's right-click and `onGroupDoubleClick`. A single tap never fires one twice (a spec counts navigations). Add the Info tab's remaining touch sentences for the illustration and the overview. (From T014, measured with touch: in the overview a second, slow tap on the selected pathway selects the pathway under the finger one level down, and a quick double tap opens the diagram through `onGroupDoubleClick`; in the illustration neither a second tap nor a double tap opens anything.)

---

## Phase 9: User Story 7 - Run an analysis on a phone (Priority: P2)

**Goal**: the form of decision 5, nothing overlapping at 320 px.

**Independent test**: quickstart, Stories 7 and 8 (first half).

- [ ] T031 [US7] The tab strip (FR-028): at phone width, the `mat-tab-group` in `projects/pathway-browser/src/app/viewport/analysis-form/analysis-form.component.{html,scss}` as a horizontal, scrollable strip of the four types; each type's illustration and two-column text replaced by one sentence and "More about this" (the full text behind it). E2E: no element overlaps another at 320 px (bounding boxes).
- [ ] T032 [US7] The data step: the table (`reactome-table`, `projects/reactome-table/`) at full width with Import, Paste and Clear in one toolbar, a long list shown as its first rows and "N more rows", and the examples as chips below it, in the qualitative, species and tissue components. The table's change is checked in its own spec, and the web-component build still passes.
- [ ] T033 [US7] The options step and the footer: stacked option cards (a switch, one sentence, the existing explanation behind "Explanation") and a note on what will be analysed; Previous, Close and Next in a footer sticky to the visible bottom (`dvh`, `env(safe-area-inset-bottom)`). E2E: the footer's bottom edge is within the visible viewport at both sizes, before and after scrolling.
- [ ] T034 [US7] The quantitative (GSA) step last (FR-029): `projects/pathway-browser/src/app/viewport/analysis-form/quantitative-analysis/` and `projects/reactome-gsa-form/` follow the layout as far as the GSA form's own layout and height service allow; at least nothing overlaps at 320 px. Replays GSA's calls against the local box; no real GSA run.

---

## Phase 10: User Story 8 - Read the results on a phone, finish on a computer (Priority: P2)

**Goal**: a ranked list, the overview one tap away, a link to finish on a computer.

**Independent test**: quickstart, Stories 7 and 8.

- [ ] T035 [US8] The results list (FR-030): in `projects/pathway-browser/src/app/details/tabs/result-tab/` (`result-tab.component.*`, `found-table/`), at phone width, a summary line (sample, type, identifiers found, pathways matched), rows of rank, name, FDR and "N of M found" in `sort-rows.ts`'s order, a List / Overview switch for the overview picture, an "FDR < 0.05" chip, and the `mat-paginator` in the list's flow. A row's tap does what the table row's does. E2E over a recorded analysis.
- [ ] T036 [US8] [owner] The share sheet (FR-031) in `projects/pathway-browser/src/app/shared/share-sheet/`: the result's address (the Pathway Browser with `?analysis=<token>`, the pathway as a stable id), Copy link (`CdkCopyToClipboard`), Share… (`navigator.share`, else copy), Download results (CSV) with `download-tab.component.ts`'s pathway CSV address, and the sentence on how long a result is kept. **Before merging**, the owner confirms that sentence (spec, Open items; R10 proposes one). E2E: the copied address opens the same result in a fresh browser context (SC-007).
- [ ] T037 [US8] **(optional)** Recent analyses on this phone (FR-032): at most 10 `{ token, name, date }` in one `localStorage` key, guarded with `try`/`catch`, listed in the form with a Clear control; nothing else stored.

---

## Phase 11: Polish & cross-cutting concerns

- [ ] T038 Run the whole end-to-end suite at desktop width and record that nothing changed but the tests this spec adds and FR-004's icons (SC-008).
- [ ] T039 Check every success criterion (SC-001 to SC-008) and record the result here.
- [x] T040 The site footer (reported 5 Dec): `info-footer`'s columns of one width on a grid (six, three, then two on a phone), each heading's icon on its links' edge; the download column headed "Downloads" (`footer-label` in `nav-options.json`; the header's button still says "Download"); the copyright line clear of the cite button at every width. E2E: `e2e/site-footer.spec.ts`. (#1210)
- [x] T043 No page scrolls sideways (found during T040): at 1280 px every page was 128 px wider than the screen, because Community's submenu (`.nested-dropdown-menu`), hidden but laid out, sat past the right edge until it was opened; a closed submenu is now not laid out (`display: none`, its fade kept with `allow-discrete`), and still opens leftwards where it would not fit. Measuring the other pages found three more: the homepage's carousel at 1024 px (73 px, a slide's column as wide as its picture's 16:10 shape made it), its numbers at 390 px (21 px, a label held on one line) and the FAQ's tabs at 390 and 320 px (a row that could not wrap). E2E: `e2e/no-sideways-scroll.spec.ts`, six pages at 1920, 1280, 1024, 768, 390 and 320 px, and every submenu opened at 1280 px on the screen. (#1214)
- [x] T044 The homepage at phone width (found on 6 Dec at 375 px): the hero search box's hint cut mid-word ("Search proteins, pathw") beside the sparkle and search buttons; the certification logos (ELIXIR, Global Core Biodata Resource, CoreTrustSeal) each starting their text where the logo ended, with GCBR's and CoreTrustSeal's boxes empty in a capture of the whole page (they load lazily, as the reader nears them); and the footer's six icons wrapping at 375 and 390 px, LinkedIn alone on a second line, where the room kept clear of the cite button and back-to-top runs out. The search bar shows the longest of its hints that fits whole (`PLACEHOLDERS`, measured against the box, so the search page's bar with its help button too), at 16 px on a phone; the logos in one column of one width with their text and "Learn More" beside them; the copyright and the icons on lines of their own, the icons in one row between the two round buttons, 28 px below 400 px. Sweep the page at 320, 360, 375, 390 and 412 px for anything else cut short. E2E: `e2e/home-phone-fit.spec.ts` at 320, 375 and 390 px, and at 1280 and 1024 px that the desktop keeps its layout. (#1218: the hints are "Search Reactome" at 320 px, "Search proteins, pathways" from 360 px and at 1024 px, where the full one was cut too, and the full one at 1280 px. The release numbers' icons were squeezed beside labels that wrap, the book 13 px of its 20 at 390 px and 16–18 px at 1024 and 1280 px; each now keeps its 20 px.)
- [x] T045 The sidebar's tab on a phone (found on 6 Dec at 390 px): on pages laid out by `app-page-layout` (a detail page, an About page, the User Guide), the closed sidebar was a tab fixed to the screen's left edge, 32 × 44 px half way down, over the start of the content's lines: TP53's summary at 390 px, its stable id at 320 px. On a phone the way in is a button in the page's flow, under the breadcrumb and above the card, named for what the drawer holds ("On this page" on a detail page, the section's name elsewhere) and at least 44 px tall; it opens the same drawer, stays in place behind it, and takes the focus back when Escape or the drawer's own button closes it. Above phone width the tab is unchanged: a detail page and an About page are pixel-identical at 1280, 1024 and 768 px. E2E: `e2e/phone-sidebar-toggle.spec.ts` at 390 and 320 px (the button over no line of the card's text, wherever the page is scrolled; a tap opens the drawer; nothing off the side) at 768 px (the tab, which opens the drawer, and no phone button) and at 1280 px (the sidebar its column, no phone button); `phone-layout.spec.ts` and `phone-sections.spec.ts` open the drawer from the button. (#1228)

---

## Dependencies and order

- **Phase 1** (T001) before US1's measurements. **Phase 2** (T002, T003) before US2–US8; US1 needs only T001.
- **US1:** T004 → T005 (the font is built from the list). T006 and T007 are independent of them. Part 2 (T008–T012) after part 1, any order; T013 last.
- **US2:** T014 any time after T002; later stories add their sentences.
- **US3:** T015 → T016; T017 needs T018.
- **US4:** T018 first; T019 → T020 → T021; T022 after T019.
- **US5:** T023 → T024, T025, T026; T027 last.
- **US6:** needs T019–T021 and T023; T028 → T029 → T030.
- **US7:** T031 → T032 → T033 → T034.
- **US8:** T035 → T036 (and the owner's wording); T037 last.
- **Polish:** after the stories.

## Parallel opportunities

- In US1, T006 and T007 beside T004; part 2's T008–T012 beside each other.
- US2, US3 and US4's T018 can start beside each other once T002 and T003 are in.
- US7 is independent of US4–US6 and can run beside them.
- In this project, "parallel" means independent pull requests in a queue: one agent at a time, each reviewed and merged in turn.

## Implementation strategy

- **MVP: User Story 1.** It saves about 7 MB on every page for every reader, phone or not, and changes nothing a reader sees but the icons' look.
- **Then the small, independent stories:** US2 (the Info tab) and US3 (search).
- **Then the shared panel (US4),** which both the detail page and the sheet need, then the Pathway Browser (US5, US6).
- **Analysis (US7, US8)** can run beside US4–US6; T036 waits for the owner's wording.
- **Optional extras** (T017, T027, T037) come last and can be dropped.
