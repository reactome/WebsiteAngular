# Implementation Plan: Reactome as an installable app

**Branch**: `spec036/installable-site` | **Date**: 2026-12-10 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/036-installable-site/spec.md`

## Summary

The site describes itself to browsers as an app: a web app manifest, four PNG
icons rendered from the Reactome isotype, and five tags in the page's head.
There is no service worker, no install prompt and no change to any page.
Measured (research R1): current Chromium installs such a site. Its "installable?"
answer cannot be trusted alone, because it says yes to a broken manifest too, so
the tests read the parsed manifest and fetch each icon.

## Technical Context

**Language/Version**: TypeScript 5.9 (the icon script under `tools/`, spec 013), JSON, HTML

**Primary Dependencies**: none new. Playwright's Chromium renders the icons (R4), and DevTools' `Page.getAppManifest` checks the description (R1)

**Storage**: N/A, static files in the build

**Testing**: an end-to-end test, `e2e/installable.spec.ts`, and a unit test, `tools/app-icons/icons.spec.ts` (quickstart §1); on devices, once (quickstart §2 and §3)

**Target Platform**: iOS and iPadOS Safari; Android Chrome, Edge and Samsung Internet; desktop Chrome and Edge; Safari on macOS 14+

**Project Type**: web application (the Angular site, `reactome` in `angular.json`)

**Performance Goals**: a reader who does not install loads at most the manifest more, a few hundred bytes. The icons are fetched only by a browser that installs or needs them

**Constraints**: no service worker (FR-007); nothing visible changes (FR-008); every file the head or the manifest names must exist in the build, since the server answers a missing one with the site's page (R3)

**Scale/Scope**: one manifest, four icons, five head tags, one user-guide page, one script, two tests

## Constitution Check

_GATE: Must pass before Phase 0 research. Re-check after Phase 1 design._

- **I. Verify the instrument**: met, and it shaped the tests. `Page.getInstallabilityErrors` reported `[]` for a manifest answered with HTML (R1). The test asserts on the parsed manifest and on each icon's decoded size, which a broken manifest cannot fake.
- **II. Measure in the thing**: the colours are measured in the running app (R5), not taken from the stylesheet. Installation on each platform is walked on devices (quickstart §2), and the ORCID sign-in too (§3); nothing is concluded from documentation alone.
- **III. Prove a test fails**: quickstart §1 names the mutations: drop the manifest link, or misspell an icon's address.
- **IV. Stable identifiers**: not touched. The app opens at `/`.
- **V. Comments carry the failure**: the head's comment says why a missing file is dangerous here (R3), and the test's comment says why installability alone is not checked (R1).
- **Quality gates**: unchanged. The new e2e test runs in the existing suite, replayed with no backend: the manifest and icons are files of the build, not recordings.
- **Scope stays as asked**: offline use, a service worker and an install button are recorded as out of scope (FR-009), not built.

**Result**: passes. Re-checked after Phase 1: passes, with no violations, so Complexity Tracking is empty.

## Project Structure

### Documentation (this feature)

```text
specs/036-installable-site/
├── spec.md
├── plan.md               # this file
├── research.md           # R1–R7, measured
├── data-model.md
├── quickstart.md
├── contracts/manifest.md # the manifest, the icons, the head
├── checklists/requirements.md
└── tasks.md              # /speckit-tasks
```

### Source Code (repository root)

```text
public/
└── manifest.webmanifest                         # new: the app description (R2)
src/
└── index.html                                   # five head tags added
projects/website-angular/src/assets/app-icons/   # new: the four PNGs (R4)
projects/website-angular/content/documentation/userguide/
└── install-the-app.mdx                          # new: how to install, per platform (R7)
projects/website-angular/src/config/nav-options.json   # the page listed
tools/app-icons/
├── generate.ts                                  # new: renders the icons from the isotype
└── icons.spec.ts                                # new: PNG sizes match the manifest
e2e/
└── installable.spec.ts                          # new: the contract, end to end
```

**Structure Decision**: all in the existing website project. The manifest sits
in the root `public/` beside `favicon.svg`, because the dev server and the build
both serve it at `/` (R2). The icons go under the website's assets, served at
`/assets/`. `tools/app-icons/generate.ts` joins `tools/load.spec.ts`'s
`RUN_ON_LOAD`, since it writes files when run.

## Complexity Tracking

None.
