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

Link-card readers (Facebook, LinkedIn, Slack, X) take PNG or JPEG, best at
1200 × 630 or at least 1200 px wide, under about 1 MB (they refuse at about
5–8 MB), and give up after a few seconds, so the picture must be quick even cold.

**Sources looked at.**

- _The render service's PNG_ at its default scale: R-HSA-109606 was 4.3 s to the
  first byte cold, **7.0 MB at 11,952 × 6,700 px**. `maxSize` limits GIFs only
  (`tools/render/gif.ts`); a PNG's or JPEG's size is `scale` (0.25 to 2, default 2)
  times the layout's own size, so nothing caps its pixels.
- _The exporter PNG_, `/ContentService/exporter/diagram/<stId>.png?quality=N` (what
  the home carousel uses, at 2 and 3). Node maps `quality` 1–10 to the render
  service's `scale`: 0.1 at 1, 1 at 5, 3 at 10 in straight lines, clamped to 0.25–2
  (`renderScale` in `tools/content-node/exporters-endpoints.ts`), so 1 → 0.25,
  2 → 0.325, 3 → 0.55, 4 → 0.775, 5 → 1. An illustrated pathway is drawn from
  its illustration at a fixed 1600 × 1000 times the scale; a diagram at its
  layout's size times the scale. The answer is labelled
  `public, max-age=3600, s-maxage=31536000` (spec 011: kept at the edge until the
  release purge), and the render service keeps it in its disk cache behind that.
- _A pre-made release figure_: there is none in PNG. Per release the download site
  has `ehld/<stId>.svg` (illustrations) and `diagram/<stId>.json` (layouts);
  `ehld/<stId>.png`, `diagram/<stId>.png` and `figures/<stId>.png` are not found.
  The release's `figures/` folder holds curated literature figures (an event's
  `figure` attribute), not one picture per pathway. SVG is not read by link readers.

**Measured** (V98 on the beta site, 14 Dec 2026): 20 human pathways, 12
illustrated (8 top-level: R-HSA-9612973, -1643685, -9909396, -9748784, -397014,
-1474165, -1852241, -9609507; 4 below: R-HSA-372790, -195721, -157118, -15869) and
8 with a diagram only (R-HSA-71737, -1475029, -189445, -2564830, -163685,
-202131, -1362409, -1483249). Each URL once cold (its first request), then warm,
2 s apart, one at a time, 144 requests. Top-level pathways the carousel shows were
left out so that cold meant cold (one, R-HSA-1643685 at quality 3, still answered
in 0.05 s: someone had asked for it before). On the beta site no edge cache sits
in front, so warm is the render service's disk cache; behind Cloudflare a warm
answer is the edge's.

| Exporter PNG    | Pixels (wide)          | Size, median (max) | Over 1 MB | First byte cold, median (max) | Warm, median (max) |
| --------------- | ---------------------- | ------------------ | --------- | ----------------------------- | ------------------ |
| Illustrated, q1 | 400 × 250              | 140 KB (161)       | 0 of 12   | 0.93 s (1.09)                 | 0.04 s (0.05)      |
| Illustrated, q2 | 520 × 325              | 224 KB (255)       | 0 of 12   | 0.43 s (0.55)                 | 0.04 s (0.05)      |
| Illustrated, q3 | 880 × 550              | 553 KB (631)       | 0 of 12   | 0.38 s (0.45)                 | 0.04 s (0.07)      |
| Illustrated, q4 | 1240 × 775             | 1003 KB (1169)     | 6 of 12   | 0.84 s (3.63)                 | 0.09 s (0.10)      |
| Diagram, q1     | 226–1752 (median 716)  | 102 KB (747)       | 0 of 8    | 1.60 s (2.59)                 | 0.05 s (0.09)      |
| Diagram, q2     | 293–2278 (median 931)  | 147 KB (1090)      | 1 of 8    | 1.09 s (2.45)                 | 0.04 s (0.11)      |
| Diagram, q3     | 497–3855 (median 1576) | 294 KB (2151)      | 2 of 8    | 1.27 s (3.53)                 | 0.06 s (0.10)      |

All 144 answers were 200, `image/png`. An illustrated pathway's first request at
any quality pays for loading its illustration (q1 was asked first, hence its
slower cold time); a diagram's cold time grows with the diagram (R-HSA-163685:
2.3–3.5 s). Quality 5 was not asked for: it is q4's width times 1.3 for
illustrations (1600 × 1000, well over 1 MB) and q3's times 1.8 for diagrams.

**So**: no existing option fits. An illustration has a fixed size, and quality 4
gives the right width (1240 px) but half of them over 1 MB as PNG; quality 3 is
under 1 MB but 880 px wide. A diagram's width follows its layout: at any one
quality the 20 pathways' widths span a factor of eight (quality 1: a small
diagram is 226 px wide, a large one 1,752 px; quality 3: up to 3,855 px and
2.1 MB). The pre-made release figure does not exist. Warm answers are fast
everywhere (≤ 0.11 s); cold ones are 0.3–3.6 s, inside a link reader's few
seconds but not by much for the largest diagrams.

**Decision**: a new size option on the render service, as T020 allows: honour
`maxSize` for PNG and JPEG as it is honoured for GIFs, fitting the longer side to
at most that many pixels (the scale becomes `min(scale, scale × maxSize / longest)`
from the layout's or illustration's own size, before drawing, so the picture is
drawn once at its final size). `maxSize` is already a parameter (`params.ts`,
0–8000) and already in the cache key, so a card is cached as every figure is, and
nothing else changes for requests without it.

T020 names, for a pathway's own card:

- **a diagram**: `/RenderService/render/<diagramStId>.png?maxSize=1200` (the default
  scale 2 then fitted: 1200 px on the longer side; all 20 measured are wider
  than that at scale 2, the smallest about 1,800 px, and a smaller one would
  stay at its scale-2 size). Estimated from the measured bytes per
  pixel (not measured at that size), about 200–600 KB, under 1 MB.
- **an illustration**: `/RenderService/render/<stId>.jpeg?maxSize=1200`, 1200 × 750:
  as PNG it would be about 1 MB, half over (q4 above), and an illustration's
  gradients are what JPEG is for. T020 measures the JPEG and, if it is used,
  changes contracts/head.md ("Pictures") from "a PNG" to "a PNG or JPEG".

Through the render service rather than the exporter because the exporter's
parameters are Java's (a new one there is an answer Java never gave), and the
render service already shares the drawing budget (`render_rate`). Its answers go
out `private, no-cache` with an ETag, so the edge does not keep a card, and each
fetch passes nginx's `render_rate` (2 a second from one address, a burst of 8):
a link reader fetching many cards from one address would be refused past the
burst. And the render service's disk cache (`RENDER_CACHE_MAX`, 2 GB) is shared
with every other figure, so a card can be evicted and drawn cold again. Cost:
one render per pathway the first time a card is read, 0.3–3.6 s by the
measurements, so a card read cold that misses the reader's limit shows without
a picture that once. A card is at most about 1 MB, so the cards are not warmed
for every pathway at the release (every human pathway's card would be most of
the cache).

So T020 also needs a **cache rule for the cards**: a card answer (a `maxSize`
PNG or JPEG) sent cacheable at the edge for the release, as the content
service's other release-fixed answers are (spec 011), so link readers are
answered by the edge, not by `render_rate` or a cold render. The head falls back to
the default card for a pathway with neither a diagram nor an illustration.

## R9. The sitemap's size

**Measured** (the content service's class counts, release 98): human pathways
2,889, reactions 12,955, black-box events 3,011; all species, 23,653 pathways and
84,559 reactions. 29 human top-level pathways.

**Decision**: human pathways and reactions plus every species' top-level pathways
is about 19,000 event addresses (18,855 human events plus a few hundred other
species' top-level pathways) and the 221 content pages: one events file under
the 50,000 limit. Every species' every event would be about 110,000 (three files),
mostly inferred copies of human events; an open decision in spec.md.

## R10. What the accessibility check left (T013)

Measured on 14 Dec 2026 with the check's own page list and recordings (57
pages, desktop and phone, light and dark), on the code as it stood after T012.

### The known list

At the start of T013 it held one problem: the protein page's 3D viewer drew its
logo as an empty link (`<a class="msp-logo">`, Mol*'s, inside PDBe Molstar),
listed with a reason as third-party. The viewer is ours to wrap if not to
change: its wrapper now names that link ("Mol* website (opens in a new tab)")
as the viewer draws it, and again whenever it redraws it
(`structure-viewer/name-viewer-logo.ts`). **The list is empty**, so it holds
nothing without a reason.

### Counts, before spec 038 and now

Elements failing, over the page list, both screens; from the first list (T005,
#1340) and from the list now. The structural rules joined the check at T012,
measured then from a run before its fix.

| Rule                          | Light, before | Dark, before | Light, now | Dark, now |
| ----------------------------- | ------------: | -----------: | ---------: | --------: |
| `target-size`                 |         3,504 |        3,504 |          0 |         0 |
| `color-contrast`              |         1,024 |        3,112 |          0 |         0 |
| `nested-interactive`          |           331 |          331 |          0 |         0 |
| `link-in-text-block`          |           134 |          134 |          0 |         0 |
| `label-content-name-mismatch` |            99 |           99 |          0 |         0 |
| `scrollable-region-focusable` |            13 |           13 |          0 |         0 |
| `image-alt`                   |            13 |           13 |          0 |         0 |
| `label`                       |            13 |           13 |          0 |         0 |
| `button-name`                 |             5 |            5 |          0 |         0 |
| `link-name`                   |             3 |            2 |          0 |         0 |
| `frame-title`                 |             2 |            2 |          0 |         0 |
| `definition-list`             |             2 |            2 |          0 |         0 |
| **WCAG rules, total**         |     **5,143** |    **7,230** |      **0** |     **0** |

| Structural rule (T012, both themes together) | Before | Now |
| -------------------------------------------- | -----: | --: |
| `region`                                     |  6,237 |   0 |
| `landmark-one-main`                          |    144 |   0 |
| `image-redundant-alt`                        |    112 |   0 |
| `page-has-heading-one`                       |     28 |   0 |
| `heading-order`                              |     22 |   0 |
| `landmark-unique`                            |     10 |   0 |
| `empty-table-header`                         |      8 |   0 |

### What axe could not decide: contrast over the page's picture

axe leaves undecided ("needs review") any text with something drawn behind it
that it cannot read: here almost all of it, because the site's page sits over
the honeycomb picture (a `::before` layer, axe's `pseudoContent`), and a few
over gradients. The check counts these and never fails on them: about 10,200
elements a view on desktop and 8,300 on a phone, the same in both themes. That
is where the failures T009 and T010 could not see were.

**How they were measured**: each undecided element, in each of the four views,
against the pixels behind it. The page was drawn once more with every word made
transparent, and the element's colour, with its opacity and its ancestors'
applied, compared with every pixel under its box; an element was taken to fail
when the median of those ratios was under 4.5:1 (3:1 for large text). Elements
mostly hidden inside a scrolled box (a phone's wide tables), 693 a view on
desktop and 1,848 on a phone, were read against the first solid colour behind
them instead, as `e2e/support/contrast.ts` reads.

**What failed, and what was done** (ratio before → after; "dark" and "light" are
the theme):

| Where                                                                                  | Theme | Before    | After           | How                                                                                                                                                  |
| -------------------------------------------------------------------------------------- | ----- | --------- | --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| DOI list: pathway names, DOIs, people, the count (≈200 a view)                         | dark  | 1.05–3.2  | the theme's own | fixed colours meant for the light page; the theme's tokens on the dark page, as the contents page has had since 24 Nov                               |
| Contributors: names, ORCID ids, the count (≈60 a view)                                 | dark  | 2.5–3.2   | the theme's own | the same                                                                                                                                             |
| Release calendar: the latest release's card                                            | dark  | 1.0       | ≥ 7             | the dark page's card colour outranked the latest card's fill, leaving dark words on dark; its fill kept                                              |
| Release calendar: dates (97)                                                           | both  | 2.7 / 4.4 | 4.7 / 7.7       | opacity 0.6 → 0.88                                                                                                                                   |
| Search results: the current page's number, and a hovered one                           | dark  | 1.0       | ≥ 7             | as the release calendar: the dark background outranked the fill                                                                                      |
| Collaboration and resources: summary, table heads, document subtitles (≈45)            | both  | 2.3–3.6   | ≥ 4.7           | opacity 0.5 and 0.6 → 0.88; the PDF and document badges a shade deeper (`#c5221f`, `#1558b0`, as the download page's)                                |
| Editorial calendar: table heads, "TBD"                                                 | both  | 1.8–2.8   | ≥ 4.7           | opacity 0.6 and 0.35 → 0.88; "TBD" stays told apart by its italic                                                                                    |
| Icon library, an icon: its id, summary, section heads, database names, EHLD links      | both  | 2.3–4.2   | ≥ 4.7           | opacity 0.5–0.8 → 0.88; the EHLD link `#1558b0`                                                                                                      |
| Icon library, an icon: the download buttons                                            | dark  | 1.7       | ≥ 7             | white on the dark theme's light blue; the theme's ink for that fill (`--on-primary`)                                                                 |
| Logo page: the download links on the white card (dark theme) and the dark card (light) | both  | 1.7 / 2.9 | ≥ 6             | the cards keep their colours in either theme, so their links do too: the light theme's teal on the white card, the dark theme's blue on the dark one |
| Data schema: an inherited attribute's types (≈40)                                      | light | 4.2       | 5.0             | the inherited rows' opacity 0.8 → 0.88                                                                                                               |
| DOI list and contents: the "new" chip's count                                          | both  | 4.0       | 6.3             | opacity 0.7 → 0.88                                                                                                                                   |
| Home page: the latest news' "News" marker                                              | light | 4.3       | 5.2             | the full ink rather than the faint one, on its tint                                                                                                  |

Each is held by `e2e/accessibility.spec.ts` ("faint words over the page
picture") or `e2e/dark-mode.spec.ts`, which measure with
`e2e/support/contrast.ts`; that helper now lays a chip's translucent tint over
the colour behind it and reads colours mixed in CSS (`color(srgb …)`), which it
did not.

**What is left, and why it passes or stays** (measured the same way after the
fixes; 156 element-views, all of them these):

- **The footer's "·" between the copyright and the status link** (one per
  page view, 2.2:1 light, 3.5:1 dark): a decoration, hidden from screen readers
  (`aria-hidden`), which WCAG 1.4.3 exempts.
- **A news story's excerpt on the news list** (dark): its paragraph begins with
  the story's picture, so the paragraph's box holds the picture; the words are
  below it, on the dark card, as the screenshot shows (14:1 against the card).
  The measurement's error, not the page's.
- **The 3D viewer's PDBe link** (protein page, dark, 1.9:1): drawn by PDBe
  Molstar, its colour set inline (`#555`, white only on a black background),
  on its own grey control strip; third-party. Making it readable means loading
  the viewer's dark stylesheet when the site is dark, a change to how the
  viewer is loaded rather than to a colour.
- **Read against the first solid colour only, and checked on screen**: the
  analysis form's "Continue" under a disabled step button (4.2:1; an inactive
  control's label, which WCAG exempts), the species-projection explanation (its
  light-blue panel, not the white the reading assumed) and the analysis result's
  legend label ("value", drawn in SVG with its own fill, readable on screen).

### DeltaSignal

The check left the DeltaSignal panel out of every page and measured it on its
own, under `deltasignal`, but only when it was open, and nothing opened it, so
that scope had checked nothing. The check now opens it from the Pathway
Browser's Perturb button where the deployment offers it, on both screens. Opened under the recordings, it shows its "Network
unavailable" state (no DeltaSignal network is recorded): no failing element in
either theme, and 5 undecided contrast elements, readable on screen. Its form,
which needs a network, is not reached here. Its code is another team's and was
not changed.

### The statistics page's frames

The statistics page's two frames (the release's figures by species, a chart and
a table, from the download site) had no title, so a screen reader announced
only "frame". The check visits one content page with a frame (the
documentation's index), not every one, so a content check now reads every
content page's frames (`frame-titles.spec.ts`) and the two have titles.
