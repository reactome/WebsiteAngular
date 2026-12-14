# Implementation Plan: Accessibility, search and sharing, and error pages

**Branch**: `spec038/site-quality` | **Date**: 2026-12-12 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/038-site-quality/spec.md`

## Summary

Three pieces of work that share one discipline: measure first, guard with a
test that only lets things get better, then fix.

1. **Accessibility**: axe-core joins the end-to-end suite and walks a page list
   (one page of each kind, research R3) in four views, comparing what it finds
   with a committed known-problems list that may only shrink. A hand-written
   keyboard test covers what axe cannot. Then the fixes, by kind.
2. **Search and sharing**: the site renders in the browser and its server sends
   the same page for every address (research R4). So the server fills the head
   for each address as it sends the page: title, description, link-card tags,
   canonical address and, for the home page and pathways, Bioschemas JSON-LD.
   It answers 404 for an address that is not a page, and on the production
   profile serves a robots file that admits search engines and a sitemap. The
   site keeps the head current as a reader moves around.
3. **Error pages**: one way of telling "not found", "unavailable", "slow" and
   "nothing matched" apart, one component that shows each in the site's words
   (contracts/messages.md), used by every state in the inventory (research R6).

Release 99 reaches the public site on 17–18 Dec. Before then, only measurements,
the test harness and documents land, plus the robots file if research R5's check
on the public server finds the build's file there (tasks.md marks each task).

## Technical Context

**Language/Version**: TypeScript 5.9 (Angular 21 site; Node 24 server code and tools), the existing `serve-prod.js` (CommonJS)

**Primary Dependencies**: new dev dependency `@axe-core/playwright` (with `axe-core`), the one package this spec adds. Everything else uses what is there: Angular's `Title` and `Meta`, Express 5 in `serve-prod.js`, Playwright

**Storage**: files in the repository (the page list, the known-problems list, the share card); the head's data is read from the content service and the staged content index at serve time, kept in memory

**Testing**: end-to-end (`e2e/accessibility/check.spec.ts`, `e2e/keyboard.spec.ts`, the state specs), unit (`tools/site-head/*.spec.ts`, `serve-prod.spec.ts` with a fixture build), and walks on the test site (quickstart §3)

**Target Platform**: every browser the site supports; link-card readers and search engines' crawlers, which may not run scripts

**Project Type**: web application (the `reactome` Angular build, served by `serve-prod.js` behind nginx)

**Performance Goals**: the head adds at most one content-service request per stable id per server lifetime (cached); a page's first byte is not delayed by more than the content service's answer for an id not yet cached, and never more than 1.5 s (on timeout the site's default head is sent)

**Constraints**: phone layout and type scale settled (spec 034, #1317, #1335); DeltaSignal untouched; the public repository rule (no hosts, paths or internal process); one build serves every deployment, so anything per deployment is decided at serve time by `SITE_PROFILE` (specs/032 R2); nothing risky before release 99

**Scale/Scope**: about 60 pages in the page list × 4 views; 221 content pages and about 20,000 event pages in the sitemap (spec Assumptions); about 25 error and empty states (research R6)

## Constitution Check

_GATE: Must pass before Phase 0 research. Re-check after Phase 1 design._

- **I. Verify the instrument**: the axe sample was read element by element before
  its counts were trusted (research R2: one rule's 41 elements per page are the
  same footer links on every page, not 41 problems a page). The check waits for a
  named element, not a fixed time, and fails when the page did not load rather
  than reporting zero problems for an empty page. The head is measured as served
  (curl, no scripts), never read from the source (research R4).
- **II. Measure in the thing**: every number in research.md is from the beta site
  on 12 Dec; error states are screenshots of the running site with failures
  simulated in the browser.
- **III. Prove a test fails**: each task names its mutation: a nameless button for
  the axe check, a removed focus style for the keyboard test, a broken head for the
  served-HTML test, a service 503 for each state. The ratchet is proved both ways
  (a rise fails, an unrecorded fall fails).
- **IV. Stable identifiers**: canonical addresses and the sitemap use stable ids
  only; a database-id address's canonical is its stable id.
- **V. Comments carry the failure**: the check's comment says what axe cannot see
  (keyboard order, meaning); the head module's says why a missing head is
  invisible (the page looks right in a browser).
- **Quality gates**: the axe check runs in `npm run e2e` against the recordings; the
  known-problems total joins `check:totals`. `RELEASE-TESTING.md` and
  `CURATOR-REPORT.md` gain **auto** rows naming the specs.
- **Scope stays as asked**: server-side rendering is recorded as rejected (R4),
  not built; DeltaSignal measured, not touched.

**Result**: passes. Re-checked after Phase 1: passes. One item in Complexity
Tracking.

## Project Structure

### Documentation (this feature)

```text
specs/038-site-quality/
├── spec.md
├── plan.md                       # this file
├── research.md                   # R1–R9, measured on the beta site
├── data-model.md
├── quickstart.md
├── contracts/
│   ├── accessibility-check.md    # page list, views, known-problems list, keyboard test
│   ├── head.md                   # the head per address, JSON-LD, robots, sitemap
│   └── messages.md               # the state messages' words
├── checklists/requirements.md
└── tasks.md
```

### Source Code (repository root)

```text
e2e/
├── accessibility/
│   ├── pages.ts                  # new: the page list
│   ├── check.spec.ts             # new: axe over the list, four views, the ratchet
│   ├── known-problems.json       # new: the ratchet's list
│   └── update-known.ts           # new: rewrites the list from a run, never upward
├── keyboard.spec.ts              # new
└── state-messages.spec.ts        # new: each state, failure simulated
tools/site-head/
├── head.ts                       # new: the head for an address (contracts/head.md)
├── head.spec.ts
├── sitemap.ts                    # new
├── sitemap.spec.ts
└── share-card.ts                 # new: renders the default card (RUN_ON_LOAD)
projects/website-angular/src/
├── scripts/serve-prod.js         # fills the head, 404s, robots and sitemap per profile
├── utils/page-title.ts           # joined by a head service: description, card, canonical
└── app/shared/state-message/     # new: the one component for every state
projects/website-angular/src/utils/failure.ts   # new: classifies an HTTP failure
projects/website-angular/src/assets/share/reactome-card.png   # new
public/robots.txt                 # stays: every non-production deployment's file
scripts/check-baseline-totals.mjs # the known-problems total joins
```

**Structure Decision**: the head is computed in a TypeScript module under
`tools/site-head/` (new tools code is TypeScript, spec 013) that `serve-prod.js`
requires; Node 24 strips its types, as it does for `tools/content-node`. It joins
`tools/load.spec.ts`'s `SERVICES`. The browser side shares `pageTitle` and the
site's description with it, so the tab and the served head cannot disagree. The
state component lives in the website project and is imported by the Pathway
Browser, as `pageTitle` already is.

## Complexity Tracking

| Violation                                   | Why needed                                                                                        | Simpler alternative rejected because                                                                                                    |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| The server learns which addresses are pages | FR-016 (404 for non-pages) and FR-008 (a head per page) need the server to know the site's routes | Leaving every address 200 keeps soft 404s in search results; a route table copied by hand drifts, so a test holds it to `app.routes.ts` |
