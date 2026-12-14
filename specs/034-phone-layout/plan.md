# Implementation Plan: Phone layout

**Branch**: `spec034/phone-layout` | **Date**: 2026-12-05 | **Spec**: [spec.md](spec.md)
**Input**: Feature specification from `specs/034-phone-layout/spec.md`

## Summary

The site is made lighter first, then laid out for phones journey by journey, with desktop left as it is.

- **Story 1, data weight:** one icon font, cut to the icons the site names and checked by a spec. The 3D viewer loaded by the component that shows it. The second Roboto Mono and the second icon font removed. The diagram's loading picture, the animation player, the carousel images and the sponsor logo trimmed. A committed measuring script re-runs the 5 Dec table.
- **Story 2:** the Info tab's touch words, behind `(pointer: coarse)`.
- **Story 3:** the site's search bar in the header; the search page's facets as chips.
- **Story 4:** the shared details panel, `cr-description-tab`, gains a phone mode: summary, tiles, closed sections, stacked rows. The detail page gains a dock.
- **Story 5 and 6:** the Pathway Browser's viewport gains a phone shell: top bar, drawer, and the details panel as a bottom sheet with three heights.
- **Story 7 and 8:** the analysis form and the results tab gain phone layouts; a share sheet is added.

Every phone rule hangs off one breakpoint, the 700 px the viewport already uses (research R1).

## Technical Context

**Language/Version**: TypeScript and SCSS in Angular 21 (the site and the Pathway Browser library), standalone components and signals. New code under `tools/` is TypeScript (spec 013).
**Primary Dependencies**: none new. `@angular/cdk` (layout, clipboard), `angular-split` (the panels), cytoscape (the diagram), FoamTree (the overview), `@lottiefiles/dotlottie-web`, Google Fonts' CSS API, pdbe-molstar from jsDelivr, as today.
**Storage**: `localStorage` only, for the optional one-time hint and the optional recent analyses, every read and write guarded.
**Testing**: Vitest specs beside the code; Playwright end-to-end specs at 390×844 and 320×568 with touch (`isMobile`, `hasTouch`), and at desktop width; the recorded answers (`e2e/har/`) re-recorded where a page's requests change. Each new check is seen failing first.
**Target Platform**: phone browsers (Safari on iOS, Chrome on Android) and the desktop browsers the site supports today.
**Project Type**: web application (the site and the Pathway Browser library in one Angular workspace).
**Performance Goals**: SC-001 and SC-002: at least 70% less transferred on Home, the protein detail page and a diagram; the icon font at least 95% smaller.
**Constraints**: desktop unchanged (FR-002); no new endpoint (FR-018); the analysis service is not changed; `ngx-reactome-diagram` and `ngx-reactome-cytoscape-style` are not restructured (constitution); nothing server-specific in the repository.
**Scale/Scope**: 8 stories, 39 tasks, each a pull request. The largest files touched: `description-tab.component` (982 + 461 + 659 lines), `viewport.component` (578 + 501 + 774), `analysis-form` and its four type components, `result-tab`.

## Constitution Check

_GATE: checked before Phase 0 research, and again after Phase 1 design._

| Principle                         | How this plan meets it                                                                                                                                                                                                                                                        |
| --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **I. Verify the instrument**      | The weight measure reads bytes on the wire (`encodedDataLength`) with the cache disabled, and is checked first by measuring today's site and matching the 5 Dec table. Phone specs assert what a reader sees: a sheet's height, a section open, the selection in the address. |
| **II. Measure in the thing**      | Every story is observed in a browser at both phone sizes before it is done; the data-weight stories are measured, not estimated. The proposal's estimates (Home 1.4 MB, a diagram 2.3 MB) are not targets; SC-001's 70% is.                                                   |
| **III. Prove a test fails**       | The icon check is shown failing on a removed and an unused name; each phone spec is shown failing against main (the layout it replaces), each desktop-unchanged spec on a mutant that leaks a phone rule to desktop.                                                          |
| **IV. Stable identifiers**        | Share links, the dock's Share and the detail page's links carry stable ids and the analysis token, never a dbId.                                                                                                                                                              |
| **V. Comments carry the failure** | Where a phone rule depends on a browser quirk (Safari's visible height, a tap starting a pan, a double tap zooming the page), the comment says what broke without it, measured.                                                                                               |
| **Quality gates**                 | Every PR passes preflight; lint and dead-code counts may only fall. `RELEASE-TESTING.md` and `CURATOR-REPORT.md` gain the phone checks, marked **auto** with the spec's name.                                                                                                 |
| **Curator code**                  | `ngx-reactome-diagram` and the `curator-tool` branch are not touched. The loading picture's rule is overridden in the site, not changed in `ngx-reactome-cytoscape-style` (R5).                                                                                               |

**Result:** passes. Complexity Tracking is empty.

## Checked against the code (5 Dec 2026, `main` at #1198)

The proposal was checked file by file. Where it and the code differ, the code wins:

- **The fonts and the viewer** are asked for in `src/index.html` (not under `projects/`): Roboto, Material Icons, Material Symbols Rounded with every axis, Roboto Mono, pdbe-molstar's stylesheet at **3.3.0** and its script at **3.5.0** (the versions differ today; R3). The embeddable diagram asks for the same fonts itself (`projects/reactome-diagram-element/src/loader/reactome-diagram.js`).
- **The second Roboto Mono** is `projects/reactome-table/src/assets/fonts/RobotoMono.ttf`, declared by `@font-face` in `projects/reactome-table/src/assets/_index.scss` and pulled into the site by `@use 'reactome-table'` in `src/styles.scss`. The table's own web-component build copies it too (`projects/reactome-table-wc/build-wc.js`), and keeps it.
- **Material Icons is not unused.** A `<mat-icon>` without `fontSet` draws with the default class, `material-icons`: about 190 of the site's `<mat-icon>` tags have no `fontSet`, against about 100 with `fontSet="symbols"` (the alias for `material-symbols-rounded`, registered in `app.component.ts`, `content/detail/detail.component.ts`, the PB's `app-routing.module.ts` and the embed's `main.ts`). Removing the font means making Symbols Rounded the default font set (`MatIconRegistry.setDefaultFontSetClass`); the icons' look changes, a declared difference (FR-004; R2). The sidebar's `material-symbols-outlined` class names a family that is never loaded; it goes with it.
- **The icon font's axes are used:** `wght` 300 to 500, `opsz` 10 to 48 and `FILL` 0 and 1 are set in `src/styles.scss`, the article page, the analysis legend and the table's styles. The subset keeps the ranges in use (R2).
- **The 3D viewer's only user** is `details/tabs/molecule-tab/structure-viewer/structure-viewer.component.ts` (`declare const PDBeMolstarPlugin`), shown by `details/common/external-reference/`.
- **The animation player is already imported on demand** (`services/lottie.service.ts` imports `@lottiefiles/dotlottie-web` dynamically). It loads on every Pathway Browser page because `<cr-analysis-form>` is always in the viewport (`viewport.component.html`, inside a closed dropdown), and its qualitative, species and tissue components build their animations when they start, not when shown. The fix is there (R6), not in the service. The proposal named two of the three components.
- **The loading picture** is `.loading { background: url(loader.gif) }` in `ngx-reactome-cytoscape-style`'s global `assets/index.scss`; the search page uses a `.loading` class of its own (`search.component.html`).
- **The viewport has no `BreakpointObserver`.** It reads `matchMedia('(max-width: 700px)')` once, at start, in `viewport.component.ts` (the "narrow" field, which hides the hierarchy). The panels are `angular-split` areas; `divider.directive.ts` makes the gutters keyboard and screen-reader splitters. R1 makes the breakpoint a live signal, shared.
- **The detail page's sections** come from `cr-description-tab`'s `elements`, filtered by `isTOCIncluded`, read by `content/detail/detail.component.ts` (`tocItems`); the phone sections follow that list. The panel imports the site's `LocationsTreeComponent`, which already loads the hierarchy the grouping needs.
- **UniProt's text** is the reference entity's `comment` (`string[]` in `projects/contract/graph-core.ts`), present in the recorded answers (`e2e/har/`) as lines starting `FUNCTION`. Nothing in the panel shows it today.
- **Right-click and double-click** in the diagram are cytoscape's `cxttap` and `dblclick` (`diagram/diagram.component.ts`, around lines 990–1040), the entity popup also listens to `contextmenu` (`diagram/entity-popup/`); the illustration's is a `dblclick` listener (`ehld/ehld.component.ts`); the overview's are FoamTree's `onGroupDoubleClick` and its built-in right-click (`reacfoam/reacfoam.component.ts`).
- **The selection colour** is the CSS variable `--select-node`, read by `ngx-reactome-cytoscape-style`.
- **The analysis form** is a `mat-tab-group` (`viewport/analysis-form/analysis-form.component.html`), with `qualitative-analysis`, `quantitative-analysis`, `species-analysis` and `tissue-analysis` beside it, and the GSA form from `projects/reactome-gsa-form`.
- **The results** are `details/tabs/result-tab/` (with `found-table/`), its `mat-paginator` at the end of the template. The CSV is the download tab's `${ANALYSIS_SERVICE}/download/<token>/pathways/<resource>/result.csv` (`details/tabs/download-tab/download-tab.component.ts`). Copying uses `CdkCopyToClipboard` (`citation/citation.component.ts`). Nothing in the site calls `navigator.share` yet.
- **The header** is `projects/website-angular/src/app/navigation-bar/`; the search bar is `app-search-bar` in `search/search-bar/`.
- **The home carousel's images** are the exporter's `…/exporter/diagram/<stId>.png?quality=3` (`home-page/home-carousel/slides.ts`, checked by `slides.spec.ts`). The sponsor logo is `projects/website-angular/src/assets/logo/sponsor/ohsu_logo.png`, 1926×3300, 234 KB.
- **Phone e2e** exists: `e2e/phone-layout.spec.ts` (375×667 and 320×640, from the quick fixes). `e2e/support/backend.ts` lists the outside hosts the tests reach and why (Google Fonts, jsDelivr for pdbe-molstar); it changes with Story 1.

## Project Structure

### Documentation (this feature)

```text
specs/034-phone-layout/
├── spec.md
├── plan.md              # this file
├── research.md          # R1–R10
├── data-model.md        # the phone-side state
├── quickstart.md        # how to check each story
├── contracts/
│   ├── icon-list.md     # the icon check: what it reads, what it refuses
│   └── phone-ui.md      # breakpoint, sheet heights, dock, share sheet, touch equivalents
├── data-weight.md       # the before and after table (T001, then each data-weight PR)
├── checklists/requirements.md
└── tasks.md
```

### Source Code (repository root)

```text
src/index.html                                    # fonts, pdbe-molstar removed
src/styles.scss                                   # the loading picture's override
tools/icons/                                      # the icon list and its check (new)
tools/phone/measure-weight.ts                     # the 5 Dec measurement, committed (new; its directory joins load.spec.ts's SERVICES, the script RUN_ON_LOAD)
projects/reactome-table/src/assets/_index.scss    # Roboto Mono @font-face out of the site's build
projects/reactome-diagram-element/src/loader/reactome-diagram.js   # the embed's font requests
projects/website-angular/src/app/
├── navigation-bar/                               # header search
├── search/                                       # chips; optional best match
├── content/detail/                               # the dock
└── home-page/home-carousel/                      # images sized for the screen
projects/website-angular/src/assets/logo/sponsor/ohsu_logo.png
projects/pathway-browser/src/app/
├── details/tabs/description-tab/                 # phone mode: summary, tiles, sections, rows
├── details/tabs/molecule-tab/structure-viewer/   # loads pdbe-molstar on demand
├── details/tabs/info-tab/                        # touch words
├── details/tabs/result-tab/                      # results list
├── details/details.component.*                   # the sheet's content
├── viewport/                                     # phone shell, drawer, sheet (layout.ts, divider.directive.ts)
├── viewport/analysis-form/                       # phone form; animations built when shown
├── diagram/, ehld/, reacfoam/                    # tap, long press, pan into view
├── event-hierarchy/                              # the drawer's content and search
├── shared/phone/                                 # the breakpoint signal (new; R1)
└── shared/share-sheet/                           # the share sheet (new)
e2e/phone-*.spec.ts                               # one per story
```

**Structure Decision**: the work lands in the components that exist; new files are the breakpoint signal, the icon check, the measuring script and the share sheet. The names above are a plan: each story's first PR settles them.

## Order of work

The stories' order is the owner's build order. Story 1 goes first, alone: it saves about 7 MB a page and changes nothing a reader sees but the icons' look. Story 2 can ship any time. Story 4 comes before Story 6, whose sheet shows its panel; Story 5 before Story 6. Story 8's share sheet waited for the owner's wording on how long a result is kept, confirmed on 7 Dec 2026 (spec, FR-031 and Open items); the rest of Story 8 did not.

## Complexity Tracking

None: the Constitution Check passes without exceptions.
