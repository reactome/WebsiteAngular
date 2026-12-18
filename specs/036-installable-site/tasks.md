# Tasks: Reactome as an installable app

**Input**: Design documents from `specs/036-installable-site/`

**Prerequisites**: [plan.md](plan.md), [spec.md](spec.md), [research.md](research.md), [data-model.md](data-model.md), [contracts/manifest.md](contracts/manifest.md), [quickstart.md](quickstart.md)

**Tests**: requested. SC-002 asks for an automated check that fails without the description, and constitution III asks for each test to be seen failing.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: can run in parallel (different files, no dependencies on incomplete tasks)
- **[Story]**: the user story the task serves (US1 phones, US2 desktop, US3 ORCID)

## Phase 1: Setup

- [x] T001 Measure the colours in the running app (R5): the light theme's top-bar and page-background colours, and the dark theme's top-bar colour, read with `getComputedStyle` from the header and the body on `/` in Playwright's Chromium. Record the three values in [research.md](research.md) R5. **Done (#1308)**: the bar is white in the light scheme and `#0d1617` in the dark, not Reactome's teal as the spec had assumed; the spec and the contract follow the measurement.

## Phase 2: Foundational (blocks every story)

- [x] T002 [P] Write `tools/app-icons/generate.ts`. It renders `projects/website-angular/public/uploads/about/logo/Reactome_Isotype_Positive.svg` with Playwright's Chromium into `projects/website-angular/src/assets/app-icons/`: `app-icon-192.png`, `app-icon-512.png`, `app-icon-maskable-512.png` (on white, the mark within the central 80 %) and `apple-touch-icon.png` (180 px, opaque white background), per R4. Add it to `RUN_ON_LOAD` in `tools/load.spec.ts`. Run it and commit the four PNGs. — #1308.
- [x] T003 [P] Write `public/manifest.webmanifest` as [contracts/manifest.md](contracts/manifest.md) gives it, with T001's colours and T002's icons. — #1308.
- [x] T004 Add the five head tags to `src/index.html` (contracts/manifest.md, "The page's head"), with a comment that a missing file is answered with the site's page (R3), and T001's colours. — #1308.

**Checkpoint**: the build serves the description and the icons; nothing on any page changes.

## Phase 3: User Story 1 - Add Reactome to a phone's home screen (Priority: P1) 🎯 MVP

**Goal**: a phone reader installs Reactome, with its name and icon, and it opens at the home page in its own window.

**Independent test**: quickstart §1 passes, and quickstart §2 is walked on iPhone and Android.

- [x] T005 [P] [US1] Write `tools/app-icons/icons.spec.ts`. It parses `public/manifest.webmanifest`, and for each icon it names, plus `apple-touch-icon.png`, it reads the committed PNG's header from `projects/website-angular/src/assets/app-icons/` and checks the width and height against the declared size. It also checks that no file is listed without existing. Prove it fails: shrink an icon or rename one in the manifest. — #1308.
- [x] T006 [P] [US1] Write `e2e/installable.spec.ts` (quickstart §1). — #1308.
  - On `/`, read `Page.getAppManifest` over a DevTools session. Assert no errors and the parsed fields of contracts/manifest.md, and check that no service worker is registered.
  - Fetch every icon address in the manifest and the head's iOS icon. Assert `image/png`, and decode each image in the page to check its declared size.
  - Assert the head's `theme-color`, `apple-touch-icon` and `apple-mobile-web-app-title` tags.
  - Comment why `Page.getInstallabilityErrors` is not used alone (R1).
  - Prove it fails twice: once without the head's manifest link, and once with an icon's address misspelt.
  - Replay it under CI's conditions (no backend).
- [ ] T007 [US1] On the test site, after deployment, walk quickstart §2 on iPhone or iPad Safari and on Android Chrome, Edge and Samsung Internet. Record each platform's outcome here, without host names.

**Checkpoint**: US1 is the MVP. It can ship and be walked on its own.

## Phase 4: User Story 2 - Install Reactome on a desktop computer (Priority: P2)

**Goal**: desktop Chrome, Edge and Safari install Reactome into the system's launcher.

**Independent test**: quickstart §2 is walked on desktop Chrome, Edge and Safari on macOS 14+.

- [ ] T008 [US2] On the test site, walk quickstart §2 on desktop Chrome and Edge (Windows or Linux, and macOS) and on Safari on macOS 14+ (File → Add to Dock). Record each platform's outcome here.

## Phase 5: User Story 3 - Sign in with ORCID inside the installed app (Priority: P3)

**Goal**: the ORCID sign-in ends signed in, or on the site's outcome message, never stuck.

**Independent test**: quickstart §3.

- [ ] T009 [US3] Walk quickstart §3 on the test site with ORCID's sandbox (spec 031), in the installed app on Android Chrome, desktop Chrome and iPhone. Record where each ends. If iPhone does not finish inside the app, add "claim your work in Safari" to the user guide's iPhone section (T010).

## Phase 6: Polish & Cross-Cutting

- [x] T010 [P] Write the user guide page `projects/website-angular/content/documentation/userguide/install-the-app.mdx`, with one short section per platform, following the spec's steps and quickstart. List it in `projects/website-angular/src/config/nav-options.json` beside the user guide's other pages (R7). Check that it renders on the site. — #1308.
- [x] T011 Record the feature in `RELEASE-TESTING.md` and `CURATOR-REPORT.md`. The manifest and icons are **auto** (naming `e2e/installable.spec.ts` and `tools/app-icons/icons.spec.ts`). Installing on each platform and the ORCID walk are walked once (T007 to T009), not before every release, because nothing about them changes between releases. So they are no **human** rows; the curator report asks for the walk on the test site. **Done (#1308).**

## Dependencies

- T001 → T003, T004 (the colours).
- T002 → T003, T005, T006 (the icons).
- T003, T004 → T005, T006.
- T005, T006 → the first pull request (Phases 1 to 3 and T010, T011).
- T007, T008 and T009 need that pull request deployed on the test site. They are walks, not code.
- US2 and US3 use the same files as US1 and add only walks, so neither needs the other.

## Parallel opportunities

- T002 and T001: the script and the colour measurement touch different files.
- T003 and T002 once T001 is done; T005, T006 and T010 once T002 to T004 are done.
- The walks T007, T008 and T009 can be done in one sitting on the test site.

## Implementation strategy

One pull request carries T001 to T006, T010 and T011: the feature with its tests and its user-guide page. It is small enough to review whole. The walks (T007 to T009) follow on the test site and are recorded here in a second, documentation-only pull request, along with any user-guide change for iPhone that T009 calls for.
