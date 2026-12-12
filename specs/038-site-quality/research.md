# Research: Accessibility, search and sharing, and error pages

Measured on the beta site on 2026-12-12 (release 98 data, the build of `main` as
deployed that day), from the same machine, with small, spaced requests (3 to 4
seconds apart). The throwaway scripts, their raw output and the screenshots were
kept in the measuring run's scratch folder and are not committed; screenshots are
named below by their file name in that folder.

## R1. How the site renders: in the browser only

**Read**: `angular.json` builds the `reactome` project as a browser application
(no `server` or `ssr` entry, no prerendering). `@angular/ssr` is a dependency,
and `package.json` still has a `serve:ssr:website` script pointing at
`dist/website-angular/server/server.mjs`, but nothing builds that file: both are
left over. `serve-prod.js`, which nginx proxies the site to on every deployment,
answers every address that is not a file of the build with `index.html` and
`200` (its catch-all, "Client-side routing").

**Measured** (R4): the served page is byte-for-byte the same for every address.

**Decision**: the site stays rendered in the browser. What must be in the page
before scripts run (the head, the status) is filled by the server as it sends
the page (R4's decision).

## R2. The accessibility sample: few kinds of problem, two of them everywhere

**Measured**: axe-core 4.14.1 injected into each page in Playwright's Chromium,
tags `wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa`, `wcag22aa`; 18 pages, each in
three views: desktop (1440 × 900), phone (390 × 844, touch) and desktop dark
(the header toggle's stored choice set before loading). 54 runs, no load
failures. Each page was checked once it had loaded (network idle or 15 s, then
3 s more); every screenshot was looked at to confirm the page was drawn
(constitution I).

Elements failing, by page and view:

| Page                | Address                                         | Desktop                                                                                  | Phone                                                      | Desktop, dark                                                                                              |
| ------------------- | ----------------------------------------------- | ---------------------------------------------------------------------------------------- | ---------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| home                | `/`                                             | target-size 41                                                                           | target-size 40                                             | target-size 41                                                                                             |
| content page        | `/about/what-is-reactome`                       | link-in-text-block 19, target-size 41                                                    | link-in-text-block 19, target-size 40                      | link-in-text-block 19, target-size 41                                                                      |
| news list           | `/about/news`                                   | target-size 41                                                                           | target-size 40                                             | target-size 41                                                                                             |
| user guide page     | `/documentation/userguide/pathway-browser`      | link-in-text-block 3, target-size 41                                                     | link-in-text-block 3, target-size 40                       | link-in-text-block 3, target-size 41                                                                       |
| download data       | `/download-data`                                | target-size 41                                                                           | target-size 40                                             | target-size 41                                                                                             |
| FAQ                 | `/documentation/faq`                            | target-size 41                                                                           | target-size 40                                             | target-size 41                                                                                             |
| icon library        | `/community/icon-lib`                           | target-size 41                                                                           | target-size 40                                             | target-size 41                                                                                             |
| contributors        | `/community/contributors`                       | target-size 41                                                                           | target-size 42                                             | target-size 41                                                                                             |
| Content Service API | `/ContentService/`                              | color-contrast 461, nested-interactive 126, target-size 167                              | color-contrast 461, nested-interactive 126, target-size 41 | color-contrast 1,379, nested-interactive 126, target-size 167                                              |
| detail: pathway     | `/content/detail/R-HSA-109581`                  | target-size 50                                                                           | target-size 40                                             | target-size 50                                                                                             |
| search, results     | `/content/query?q=apoptosis`                    | target-size 41                                                                           | target-size 40                                             | target-size 41                                                                                             |
| search, no results  | `/content/query?q=xyzzy_no_match_99999`         | target-size 41                                                                           | target-size 40                                             | target-size 41                                                                                             |
| not found           | `/no-such-page`                                 | target-size 41                                                                           | target-size 40                                             | target-size 41                                                                                             |
| PB: illustration    | `/PathwayBrowser/R-HSA-109581`                  | label-content-name-mismatch 1                                                            | 0                                                          | label-content-name-mismatch 1                                                                              |
| PB: diagram         | `/PathwayBrowser/R-HSA-109606`                  | image-alt 1, label-content-name-mismatch 1, label 1                                      | 0                                                          | image-alt 1, label-content-name-mismatch 1, label 1                                                        |
| PB: details tab     | `/PathwayBrowser/R-HSA-109606?tab=details`      | image-alt 1, label-content-name-mismatch 1, label 1                                      | 0                                                          | image-alt 1, label-content-name-mismatch 1, label 1                                                        |
| PB: analysis form   | `/PathwayBrowser?analysisTab=quantitative`      | button-name 1, label-content-name-mismatch 1                                             | 0                                                          | button-name 1, label-content-name-mismatch 1                                                               |
| PB: analysis result | `/PathwayBrowser/R-HSA-109606?analysis=<token>` | button-name 2, image-alt 1, label-content-name-mismatch 1, label 1, nested-interactive 1 | 0                                                          | button-name 2, color-contrast 2, image-alt 1, label-content-name-mismatch 1, label 1, nested-interactive 1 |

By rule, across the sample (pages affected / elements, desktop · phone · dark):

| Rule                          | Impact   | Desktop  | Phone    | Dark      | What it is                                                                                                  |
| ----------------------------- | -------- | -------- | -------- | --------- | ----------------------------------------------------------------------------------------------------------- |
| `target-size` (WCAG 2.2)      | serious  | 13 / 668 | 13 / 523 | 13 / 668  | the footer's links on every website page (41 each), the detail page's origin links, the API page's controls |
| `color-contrast`              | serious  | 1 / 461  | 1 / 461  | 2 / 1,381 | almost all on the API page; 2 in the Pathway Browser's analysis result, dark only                           |
| `nested-interactive`          | serious  | 2 / 127  | 1 / 126  | 2 / 127   | the API page's operation headers (126); a sortable column's menu button in the results table                |
| `link-in-text-block`          | serious  | 2 / 22   | 2 / 22   | 2 / 22    | links in running text told apart only by colour                                                             |
| `label-content-name-mismatch` | serious  | 5 / 5    | 0        | 5 / 5     | the Pathway Browser's species chooser                                                                       |
| `image-alt`                   | critical | 3 / 3    | 0        | 3 / 3     | an image in the Pathway Browser with no alternative text                                                    |
| `label`                       | critical | 3 / 3    | 0        | 3 / 3     | the illustration and diagram zoom slider's input                                                            |
| `button-name`                 | critical | 2 / 3    | 0        | 2 / 3     | the analysis form's "next" arrow; the results table's column-menu button                                    |

Totals: 1,292 elements on desktop, 1,132 on phone, 2,212 in dark. Without the
API page: 538, 504 and 540.

**What the numbers mean (constitution I)**:

- **The 41 per page is one problem, not 41 a page**: the elements are the
  footer's links (`.info-option-link` in `info-footer`), the same on every page.
  One fix lowers every website page's count.
- **The API page dominates** (the Content Service and Analysis Service API
  pages): its operation list is a third-party API browser's markup. Its 461
  contrast failures, 126 nested controls and 167 small targets are mostly that
  widget's. Whether to restyle it or record it with a reason is task T011's and
  T013's call.
- **The Pathway Browser on a phone reported nothing**: the phone layout (spec 034) shows the diagram and drawers, not the tree, the tabs or the form, so the
  elements with problems were not on screen. A phone check of the analysis form
  and the details must open them first (the page list's `open` steps).
- **Contrast is under-counted**: axe marked about 3,200 elements per view as
  "needs review" for contrast, because they sit on the honeycomb background
  image, which it cannot measure. These are not in the counts above. The existing
  `e2e/support/contrast.ts` measures such text against the first solid colour
  behind it, and T009 and T010 use it for what axe leaves undecided.
- **Videos**: 38 `video-caption` "needs review" elements in the Pathway Browser
  (the guided tour's clips) are not failures by themselves, but WCAG 1.2.2 needs
  captions for any with speech; they are silent screen recordings, recorded as
  such in the known list's reasons if confirmed.
- **DeltaSignal**: no failing element in the sample was inside the DeltaSignal
  panel. Its "Perturb" button sits in the Pathway Browser's top bar on the beta
  site; it is measured with the rest and left alone.
- **Earlier rounds**: the 24 Nov one-off checks (`e2e/accessibility.spec.ts`,
  `e2e/pathway-browser-a11y.spec.ts`) fixed names, alternative text and faint
  words; they test those fixes one by one, and stay.

**Decision**: the work is smaller than feared and concentrated: target size (one
footer fix plus a few), the API page, links in text, and a handful of Pathway
Browser controls. The harness (T004 to T006) still comes first, because the
sample is 18 pages and the page list is about 60.

## R3. "Every website page" is every kind of page

**Read**: 221 content pages (`projects/website-angular/content/**/*.mdx`: about
101, content 50, documentation 60, community 7, tools 3) render through a few
layouts (the page, the article, the news list); the rest of the site is about 40
routes in `app.routes.ts` with components of their own, and the Pathway
Browser's views.

**Decision**: the page list holds one page of each kind and layout, about 60
entries (contracts/accessibility-check.md). Checking all 221 content pages would
add about 800 runs per pull request for pages that share a template; the
sample's content pages differed only in `link-in-text-block`, which comes from
their text and is fixed in the shared style. A check that every route is listed
keeps the list complete.

## R4. What the served page contains today

**Measured** (`curl` with no scripts, the beta site):

| Address                                      | Status | `<title>` | description                | Open Graph / Twitter | canonical | JSON-LD |
| -------------------------------------------- | ------ | --------- | -------------------------- | -------------------- | --------- | ------- |
| `/`                                          | 200    | Reactome  | none                       | none                 | none      | none    |
| `/about/what-is-reactome`                    | 200    | Reactome  | none                       | none                 | none      | none    |
| `/content/detail/R-HSA-109581`               | 200    | Reactome  | none                       | none                 | none      | none    |
| `/PathwayBrowser/R-HSA-109581`               | 200    | Reactome  | none                       | none                 | none      | none    |
| `/no-such-page`                              | 200    | Reactome  | none                       | none                 | none      | none    |
| `/content/detail/R-HSA-0000000` (no such id) | 200    | Reactome  | none                       | none                 | none      | none    |
| `/sitemap.xml`                               | 200    | Reactome  | (the site's page, as HTML) |                      |           |         |

Every answer was the same 33,325-byte page. Its head has the viewport, the app
description of spec 036 and the fonts; nothing about the page. Once scripts run,
the tab's title is right (`pageTitle`, set by each page), so a reader never sees
the problem; a link-card reader, which does not run scripts, sees only
"Reactome". Google runs scripts, later and not always; most chat and social
sites' link readers do not at all.

**Decision**: fill the head on the server, per address, as `serve-prod.js` sends
the page (plan, contracts/head.md). It already reads `index.html` per request to
add the deployment's profile line (specs/032 R2), so the step has a place.
Rejected:

- **Server-side rendering (Angular SSR)**: the whole application would have to
  run in Node, including the Pathway Browser's canvas drawing, `window` and
  `document` throughout; every page request would become a render that calls the
  content service. Large, risky and costly for a head of about ten tags.
- **Prerendering at build time**: covers content pages, but the build is the same
  for every deployment and is made before a release's data exists, so it cannot
  hold about 20,000 event pages' names and summaries.
- **A separate rendering for crawlers only** (dynamic rendering): search engines
  advise against it, and serving robots a different page is a trap.

The content service answered a stable-id query in about 40 ms (two requests,
`/ContentService/data/query/<id>`, 10 to 14 kB with name, summation, species,
`hasDiagram`, `hasEHLD`), so the head step's cost is small; its summation is
HTML and must be reduced to plain text.

## R5. The robots file the build ships turns every crawler away

**Measured**: the beta site's `/robots.txt` is the build's `public/robots.txt`:
`User-agent: *`, `Disallow: /`, `Crawl-delay: 30`, with a comment explaining that
the beta site must not be crawled. (A first request in the run returned a longer
file of a different kind; two later requests did not reproduce it, and it is not
relied on.)

**Read**: `angular.json` copies `public/` into every build; one build serves
every deployment (specs/032); `serve-prod.js` serves the build's files as they
are; nginx has no `robots.txt` location in any configuration in this repository;
`production.conf` is written so that search engines may crawl the public site
("Reactome needs to be found").

**So**: unless the public server answers `/robots.txt` from a configuration of
its own (not in this repository, so not measurable from here), the public site
on release 99's build tells every search engine to stay away. Nothing on the
public site was requested to check (this spec's rule).

**Decision**: T002 checks it on the public deployment before the release; if the
build's file is what it serves, T003 (serve the file by profile) is the one change
of this spec that lands before the release.

## R6. Today's error and empty states

**Measured**: each state opened on the beta site at 1440 × 900. Service failures
were simulated in the browser (Playwright answering the service's requests with
503, 504 or 502, aborting them, or holding them for 25 s); nothing on the server
was touched. Screenshots by file name (scratch folder, `states/` and `shots/`):

| State                                                                                                 | Screenshot                                                   | What the reader sees today                                                                                                                                                                                                                    | Verdict                                                                                                           |
| ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| address that is not a page                                                                            | `states/not-found-page.png`                                  | "We can't find that page", the path, a link to the previous site's copy, Home / Table of contents / Pathway Browser. Breadcrumb "No Such Page". Status 200.                                                                                   | good words; no search; breadcrumb invents a page name; soft 404                                                   |
| the `/404` route                                                                                      | (read: `page-not-found.component.html`)                      | a bare "404 Not Found"                                                                                                                                                                                                                        | replace                                                                                                           |
| detail page, no such id                                                                               | `states/not-found-detail.png`                                | "Entity not found / The requested entity could not be found."                                                                                                                                                                                 | names neither kind nor id; "entity"                                                                               |
| detail page, content service 503                                                                      | `states/detail-content-503.png`                              | "Entity not found" (and the tab: "Not found · Reactome")                                                                                                                                                                                      | **wrong cause**                                                                                                   |
| detail page, content service 504                                                                      | `states/detail-content-504.png`                              | "Entity not found"                                                                                                                                                                                                                            | **wrong cause**                                                                                                   |
| detail page, no answer                                                                                | `states/detail-content-down.png`                             | "Entity not found"                                                                                                                                                                                                                            | **wrong cause**                                                                                                   |
| detail page, slow (8 s in)                                                                            | `states/detail-content-slow.png`                             | the breadcrumb and an empty body                                                                                                                                                                                                              | nothing said                                                                                                      |
| Pathway Browser, no such pathway                                                                      | `states/not-found-pathway-browser.png`                       | "There is no pathway R-HSA-0000000." with an icon                                                                                                                                                                                             | good; no next step                                                                                                |
| Pathway Browser, content service 503                                                                  | `states/pathway-browser-content-503.png`                     | an empty tree and a spinner, still turning after 30 s                                                                                                                                                                                         | **endless spinner**                                                                                               |
| Pathway Browser, slow (8 s in)                                                                        | `states/pathway-browser-content-slow.png`                    | an empty tree and a spinner                                                                                                                                                                                                                   | nothing said                                                                                                      |
| analysis result, analysis service 503                                                                 | `states/analysis-result-503.png`                             | the diagram, and a passing notice "The analysis result could not be loaded. Try again in a moment." with Dismiss                                                                                                                              | right cause; disappears                                                                                           |
| analysis result, no answer                                                                            | `states/analysis-result-down.png`                            | as for 503                                                                                                                                                                                                                                    | as above                                                                                                          |
| analysis, no identifiers recognised                                                                   | `states/analysis-no-identifiers.png`                         | Reacfoam, an empty results table "0 of 0", and a collapsed "Identifiers not found 1"                                                                                                                                                          | **says nothing**; the reader must find the cause                                                                  |
| analysis form failures                                                                                | (read: `analysis-failure.ts`)                                | status 0: "Could not reach…"; 503: "busy"; 400: "could not read the submitted data…"; else the service's reason or "failed (HTTP n)"                                                                                                          | good; 502, 504 and 413 fall to the generic line with a status number                                              |
| search, no results                                                                                    | `shots/desktop-search-no-results.png`                        | "No results found for …", "Please report to us and we will get back shortly." and a report form whose e-mail field is already outlined in red                                                                                                 | no suggestions; red before typing                                                                                 |
| search, service 503, 502 or no answer                                                                 | `states/search-503.png`, `search-502.png`, `search-down.png` | "Something went wrong searching for …", "An error occurred while searching. Please try again.", then the report form, prefilled "I've searched for … and couldn't find it." Above it the AI-answer banner says "Results below are ready now." | **wrong invitation**: asks for a report of an outage, with a message that says the opposite; contradictory banner |
| home page, content service 503                                                                        | `states/home-content-503.png`                                | the home page, unchanged to the eye                                                                                                                                                                                                           | fine                                                                                                              |
| list pages (calendars, table of contents, DOIs, contributors, icon library, resources, collaboration) | (read: their templates)                                      | "Unable to load … Please try again later."                                                                                                                                                                                                    | no retry; same words for every cause                                                                              |
| interactor and person pages                                                                           | (read: their templates)                                      | "Couldn't load this …" / "… not found"                                                                                                                                                                                                        | already tell the two apart                                                                                        |
| diagram, illustration, expression, structure                                                          | (read: their templates)                                      | "This diagram could not be shown. Please try again later." and kin                                                                                                                                                                            | fine; join the shared words                                                                                       |

**Decision**: contracts/messages.md sets one wording per situation and one way
to classify a failure; the tasks of story 3 apply it page by page, the wrong-cause
and endless-spinner states first.

## R7. Bioschemas profiles

**Read** (bioschemas.org/profiles, 12 Dec 2026): released profiles include
`DataCatalog` 0.3-RELEASE-2019_07_01 (0.4-DRAFT in progress) and `Dataset`
1.0-RELEASE (1.1-DRAFT). There is no pathway profile, released or draft; the
nearest types (`BioChemEntity`, `MolecularEntity` 0.5-RELEASE) describe molecules,
not processes.

**Decision**: the home page is a `DataCatalog` (Reactome); each pathway's page is
a `Dataset` that `isPartOf` it, with the stable id as `identifier`, the summary
as `description`, the release as `version` and CC0 as `license` (the data
licence, `about/license`: "All data in the Reactome database and files derived
from that data are licensed under CC0"). Reactions and other objects are left
out until a community profile fits them. Profiles' required fields and
`dct:conformsTo` in contracts/head.md.

## R8. A pathway's picture for link cards

**Measured**: the render service's PNG of R-HSA-109606 on the beta site:
4.3 s to the first byte cold, 0.04 s warm, **7.0 MB at 11,952 × 6,700 px**;
R-HSA-1640170: 0.7 s, 2.1 MB at 3,200 × 2,000. `maxSize` limits GIFs only
(`tools/render/gif.ts`), and `scale` stops at 0.25, so the service cannot today
give a card-sized picture. The detail page shows the SVG, which link-card readers
do not accept.

**So**: as served today the pictures are too large (link readers refuse images
over a few megabytes and give up within a few seconds) and too slow when cold.

**Decision (provisional; T014 settles it)**: a card-sized PNG made once per
release per pathway, either by a new size option on the render service (cached
like its other answers) or from the release's figures. Until T014 measures both,
every page uses the default card, which loses nothing that works today.

## R9. The sitemap's size

**Measured** (the content service's class counts, release 98): human pathways
2,889, reactions 12,955, black-box events 3,011; all species, 23,653 pathways and
84,559 reactions. 29 human top-level pathways.

**Decision**: human pathways and reactions plus every species' top-level pathways
is about 19,000 event addresses (18,855 human events plus a few hundred other
species' top-level pathways) and the 221 content pages: one events file under
the 50,000 limit. Every species' every event would be about 110,000 (three files),
mostly inferred copies of human events; an open decision in spec.md.
