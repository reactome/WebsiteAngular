# Tasks: Accessibility, search and sharing, and error pages

**Input**: Design documents from `specs/038-site-quality/`

**Prerequisites**: [plan.md](plan.md), [spec.md](spec.md), [research.md](research.md), [data-model.md](data-model.md), [contracts/](contracts/), [quickstart.md](quickstart.md)

**Tests**: requested. Story 1 is a test, and every task's new check is seen failing first (constitution III).

## Format: `[ID] [P?] [Story] [When] Description`

- **[P]**: can run in parallel (different files, no dependencies on incomplete tasks)
- **[Story]**: US1 accessibility, US2 search and sharing, US3 error pages
- **[When]**: **before** = safe to land before release 99 reaches the public site
  (17–18 Dec 2026): tests, measurements and documents only, changing nothing a
  reader sees. **after** = waits until the release is out.

Every task is one pull request, reviewed adversarially before merging, and ticks
itself here with its PR number in the same pull request. A task that changes
every page (marked **all pages**) runs the full end-to-end suite and attaches
before-and-after screenshots of the page list, at both widths, for the user.

## Phase 1: Setup

- [x] T001 [before] Measure: the axe sample, the served HTML, the robots file, the
      rendering, the Bioschemas profiles and the error states on the beta site
      (research R1 to R9). **Done (#1338)**.
- [x] T002 [before] Check what the public deployment answers for `/robots.txt`
      once release 99's build is on it (research R5): on the release server, and on
      the public server through its own origin, never through the public address
      from this host. Record the outcome here in one line, without host names. If it
      is the build's `Disallow: /`, T003 is release-blocking.
      Outcome (12 Dec, from the configuration): no server answers it on its own;
      production's nginx sends `/robots.txt` to the site, which served the build's
      `Disallow: /`. Release-blocking, so T003 was done (#1339).
- [x] T003 [US2] [before, only if T002 finds the build's file] Serve `/robots.txt`
      by profile in `projects/website-angular/src/scripts/serve-prod.js`: on
      `SITE_PROFILE=production`, `User-agent: *` / `Allow: /` (no `Sitemap` line until
      T022); every other profile, today's `public/robots.txt`, byte for byte. Test in
      `serve-prod.spec.ts` for both profiles; prove it fails by serving the build's
      file on production. One file, no page changes, so safe before the release. (#1339)

## Phase 2: Foundational, the accessibility harness (blocks US1's fixes)

- [x] T004 [US1] [before] Add `@axe-core/playwright` (and its `axe-core`) as dev
      dependencies; diff `package-lock.json` at every depth (no other version moves).
      Write `e2e/accessibility/pages.ts`, the page list of
      [contracts/accessibility-check.md](contracts/accessibility-check.md), and a
      check that every route in `app.routes.ts` and the Pathway Browser's routes is
      listed or named as a redirect. Record the recordings the new pages need
      (`npm run e2e:record`, against the local backend, placeholder people), and
      `npm run check:har`. (#1340: 57 pages; the routes not checked are named,
      with reasons, in `NOT_CHECKED`)
- [x] T005 [US1] [before] Write `e2e/accessibility/check.spec.ts`: for each page
      and view, wait for its `ready` element (fail if it never shows, never report an
      empty page as clean), run axe with the WCAG 2.0/2.1 A and AA and 2.2 AA tags,
      and compare with `e2e/accessibility/known-problems.json` both ways. Write
      `update-known.ts` (refuses a rise without `--allow-rise "<reason>"`). Generate
      the first list from a run, with DeltaSignal's problems under their own key and
      reason. Add the list's total to `scripts/check-baseline-totals.mjs`. Prove it
      fails: a nameless button (rise), and one known problem fixed without updating
      (fall). Comment in the spec what axe cannot see. Record it **auto** in
      `RELEASE-TESTING.md` and `CURATOR-REPORT.md`. (#1340: 12,373 elements to
      start from; DeltaSignal excluded and counted under `deltasignal`)
- [x] T006 [US1] [before] Write `e2e/keyboard.spec.ts` (contract's last
      section). What fails today is listed in the test as known gaps, by control, and
      each fix in T011 removes its gap; a gap that starts passing fails the test until
      removed, as the known list does. Prove it fails with `outline: none` on the
      header menus' focus. (#1340: known gaps on twelve controls)

**Checkpoint**: the check and the keyboard test are in the suite; nothing a reader
sees has changed. Everything below waits for the release.

## Phase 3: User Story 1 - Readers using assistive technology (Priority: P1) 🎯 MVP

**Goal**: the known-problems list at zero, except problems recorded with a reason.

**Independent test**: quickstart §1, first two items; the list's total falls in each PR.

- [x] T007 [P] [US1] [after] [all pages] Target size (WCAG 2.2, 2.5.8): the
      footer's links (41 elements on every page, research R2), the detail page's
      extra links, and whatever else the check lists, given 24 × 24 px targets or
      spacing, within the type scale. (#1354: target-size 6,636 elements to 0;
      the footer, the details' shared parts, the schema tree, the contributors'
      letter chips; by height and padding, no type or colour changed)
- [x] T008 [P] [US1] [after] Names and labels: controls and images the check lists
      as nameless (`button-name`, `link-name`, `image-alt`, `aria-*-name`,
      `label`), across the website and the Pathway Browser. (#1355:
      label-content-name-mismatch 198, image-alt 26, label 26, button-name 10,
      frame-title 4 and definition-list 4 to 0, link-name 6 to 2; the 2 left
      are the 3D viewer's logo link, third-party, listed with its reason;
      decorative icon ligatures hidden from screen readers)
- [x] T009 [P] [US1] [after] [all pages] Contrast, light theme
      (`color-contrast`, `link-in-text-block`): links in running text told apart by
      more than colour (an underline), and the colours the check lists.
      Part done (#1357): `color-contrast` light 1,024 elements to 0 (the API
      pages' Swagger UI colours, a shade deeper in the light theme; the Pathway
      Browser's faded counts and group headings) and `link-in-text-block` 134
      to 0 in each theme (links in running text underlined); dark unchanged.
      Left: what axe leaves undecided, measured with `e2e/support/contrast.ts`
      (about 750 light elements): subdued text drawn by `opacity` on the
      collaboration, resources and two calendar pages and the icon library's
      details, and the search answer's "Ask" label on its gradient.
      The rest done in T013 (#1367), measured in both themes (research R10).
- [x] T010 [P] [US1] [after] [all pages] Contrast, dark theme: the same rules in
      the dark views. (#1359: `color-contrast` dark 3,112 elements to 0, light
      still 0. The API pages, 3,098 of them: Swagger UI's own dark theme
      (`html.dark-mode`) follows the site's while the page is open, its panel
      left transparent on the site's dark page; the Pathway Browser's purple
      (`--tertiary-contrast-3`, dark) a shade lighter, with the surface's dark,
      not white or Material's teal, as text on it: the analysis summary's "Ask"
      and the download buttons. What axe leaves undecided (text over a
      picture or faded by `opacity`) is counted, not held: T013's, with T009's.)
- [x] T011 [US1] [after] Keyboard and focus: the keyboard test's known gaps, and
      the check's `nested-interactive`, `scrollable-region-focusable` and
      focus-order problems (the API pages' 126 nested controls, research R2).
      (#1344: the keyboard test's twelve gaps (none left; it now measures
      rings in the dark theme too and checks the closed analysis form takes no
      focus), the API pages' nested controls, 14 of 26 scrollable regions.
      #1361: the rest, the list 16 to 2: `scrollable-region-focusable` 12 to 0
      (the details panel's tab bodies take the focus, one directive on the tab
      group; the analysis option cards' checkbox is their scrolling content),
      `nested-interactive` 2 to 0 (the results filters button moved beside
      the sort control); the phone menu's top items are buttons, Escape closes
      the menu. The keyboard test walks the phone menu and the results
      filters; its known gaps stay none.)
- [x] T012 [P] [US1] [after] Landmarks and headings: `region`, `landmark-*`,
      `heading-order`, `page-has-heading-one`, `list`/`listitem` and the rest of the
      structural rules the check lists. (#1362: the check now holds them, best
      practice though axe files them, all at 0: `region` 6,237 elements to 0,
      `landmark-one-main` 144, `image-redundant-alt` 112, `page-has-heading-one`
      28, `heading-order` 22, `landmark-unique` 10, `empty-table-header` 8, each
      to 0; `list`/`listitem` were 0 already. The site's shell is header, main
      and footer, `display: contents`; the Pathway Browser is its page's main;
      an object's name heads its page; content bodies' headings follow on from
      the page's h1, keeping their written size. No best-practice rule is left
      failing; nothing on screen changed.)
- [x] T013 [US1] [after] What is left: each remaining problem fixed or given a
      reason in the known list (DeltaSignal's, third-party widgets'), and research.md
      updated with the final counts. The list holds nothing without a reason.
      (#1367: the list is empty, the 3D viewer's logo link named by our
      wrapper; what axe left undecided, about 10,200 elements a view, measured
      against the pixels behind it in both themes and the failures fixed (the
      DOI list and contributors in the dark theme, the release calendar's
      latest card and the search results' current page, faint words raised to
      0.88) and held by e2e tests; what is left, each with its reason, in
      research R10, with the counts before and now. The check now opens the
      DeltaSignal panel to measure it (no problems); the statistics page's
      frames have titles, and every content page's frames are checked.)
- [x] T035 [US1] [after] The release statistics drawn on the page: the
      statistics page's two frames of the R script's HTML (girafe chart, gt
      table) and the inferred-events page's PNG, fixed-size, light only and, the
      PNG, unreadable to a screen reader, become a site component content pages
      include (`<reactome-species-stats view="counts|inferred">`,
      `page/content-components.ts`): the release's `species_tree.nwk` as a
      cladogram (the bundled copy when the release has none), bars of proteins,
      complexes, reactions and pathways, or of reactions as a percentage of
      human's, each with its number, and the same numbers as a table, in both
      themes. On a phone, one count at a time, chosen above the chart, and
      the table a block per species; nothing scrolls sideways. Unit tests for the
      Newick and TSV readers and the layout; `e2e/species-stats.spec.ts`; the
      statistics page joins the accessibility check's list. (#1368)
- [x] T036 [US1] [after] The inferred-events chart as the curators asked
      (statistics-generator's INFERRED_REACTIONS and CURATED_REACTIONS columns,
      and the orthoinference step's `report_ortho_inference.txt`): human first
      on both pages, the tree rotated at every node so its clade leads; on the
      inferred-events page, one bar a species stacking reactions inferred from
      human (solid) and curated in it (striped), human's marked at its eligible
      reactions, each other species' inferred reactions as a percentage of its
      eligible ones, the table to match, and how the numbers are counted below
      it; the range sentence (#1384) counts the same way. Without the columns,
      the chart as before; without the report, no percentages. The bundled
      tree is the generator's topology-only one. Unit tests for the report
      reader, the rotation and the columns; `e2e/species-stats.spec.ts` with
      fixture files. (#1400)
- [x] T037 [US1] [after] Human out of the inferred-events chart, as the user
      decided (18 Dec 2026): its figures (all human reactions, those eligible
      for inference, those inferred from other species) stated above the
      chart, and the chart, the tree (human's tip pruned) and the table a row
      for each other species, every row showing the same things, on a scale of
      the largest of them. The statistics page keeps human's row. Unit tests
      for setting a species apart; `e2e/species-stats.spec.ts`, and the
      release check counts the release file's species but human. (#1477)

## Phase 4: User Story 2 - A shared or searched-for page shows what it is (Priority: P2)

**Goal**: the page as first sent carries its own head; robots and sitemap on the
public site; 404 for non-pages.

**Independent test**: quickstart §1 (the head) and §2.

- [x] T014 [P] [US2] [before] Measure the pathway picture's source (research R8):
      for 20 pathways (diagrams and illustrations, small and large), the render
      service's PNG at `maxSize=1200` on the beta site, spaced: time to first byte
      cold and warm, and size. Decide between it and a pre-made release figure;
      record the decision in research R8. Measurement only. Done: `maxSize`
      limits GIFs only, so the exporter PNG at qualities 1–4 was measured instead
      (144 requests); no pre-made release PNG exists. Decided: `maxSize` for PNG
      and JPEG on the render service, a diagram's card as PNG and an
      illustration's as JPEG at 1200 px (R8), which T020 adds. (#1382)
- [x] T015 [P] [US2] [after] Write `tools/site-head/share-card.ts`: renders the
      default card, 1200 × 630, from the committed logo files, into
      `projects/website-angular/src/assets/share/reactome-card.png`. Join
      `RUN_ON_LOAD` in `tools/load.spec.ts`. Commit the PNG. The logo's light
      version on the home page's teal, "Pathway Knowledgebase" beneath; 49 KB; a test
      holds it to 1200 × 630 and under 300 KB. (#1375)
- [x] T016 [US2] [after] Write `tools/site-head/head.ts` and `head.spec.ts`: the
      head for an address, per [contracts/head.md](contracts/head.md), from the
      staged content index, the routes' titles (shared with the site's
      `page-title.ts`) and the content service (name, summation, species, diagram,
      literature), with a bounded in-memory cache and a 1.5 s limit after which the
      site's default head is sent. Plain-text descriptions cut at a word. Join
      `SERVICES` in `tools/load.spec.ts`: `tools/site-head` is there already (T022),
      so `head.ts`, at the top of it, is loaded as it is, with nothing to change. (#1386)
- [x] T017 [US2] [after] [all pages] `serve-prod.js` fills each page's head with
      T016's module before sending it, on every profile (canonical addresses use the
      deployment's own origin). Tests in `serve-prod.spec.ts` against a fixture build
      and a stub content service, fetching without scripts; prove they fail with the
      step bypassed. Check the head on the beta site with quickstart §2. The origin
      is `SITE_ORIGIN` where set, reactome.org's on production, else the request's
      host and forwarded protocol; the content service is the one the proxy table
      sends the pages' `/data/query/` to; the build's page index is read again when
      it changes. The beta check waits for the merge: beta is built from main. (#1386)
- [x] T018 [US2] [after] The site keeps the head current on navigation: a head
      service beside `pageTitle` sets the description, card tags and canonical
      address wherever pages set their titles today (article, page, detail, search,
      the Pathway Browser's viewport). End-to-end test: navigate home → content page
      → pathway and read the head at each step; prove it fails without the service. (#1386)
- [x] T019 [US2] [after] Bioschemas JSON-LD (contracts/head.md): `DataCatalog`
      on the home page and `Dataset` on each pathway's detail page and Pathway
      Browser address, from T016. Unit test against the profiles' required and
      recommended fields; check three pages in a structured-data validator and record
      the result here. Also an entity's page (Protein, MolecularEntity,
      BioChemEntity; Reactome's alone) and an article's (Article, by its byline or
      Reactome), added 14 Dec. A pathway's `creator` is Reactome for now: the flat
      query answer the server reads carries no authors, so `curatorsOf` (tested with
      placeholder people) names nobody yet. **Pending deployment**: the validator
      check of three pages needs a public address, so it waits for the merge and
      beta; its result goes here then. (#1386)
- [x] T020 [US2] [after] A pathway's own card picture (FR-011), from the source
      T014 decided: if that is a new size option on the render service, add it there
      with its tests and cache rule (R8: the card answers cacheable at the edge for
      the release, so link readers are not held to `render_rate` or a cold render);
      then the head names it for pathways with a diagram or illustration (a
      diagram's as PNG, an illustration's as JPEG), and falls back to the default
      card when it is missing or slow. Check ten cards on the beta site load as PNG
      or JPEG under 1 MB. Done: `maxSize` fits a PNG's or JPEG's longest side
      before drawing, from the size the render page says (`size()`); a card, a PNG
      or JPEG with `maxSize` alone, is kept at the edge for the release (spec
      011's label) and every other figure stays `private, no-cache`; the release
      purge names `/RenderService/`. Cards stay under `render_rate`: the edge
      answers a card read before, and a cold one is a render like any other. The
      head (server and site) names `<stId>.jpeg?maxSize=1200` for an illustration
      (1200 × 750), `<stId>.png?maxSize=1200` for a diagram (no size tags), from
      `hasEHLD` and `hasDiagram`, else the default card. **Checked on the test
      site, 15 Dec 2026**, after #1386 was deployed there with the new render
      service: the ten human top-level pathways' cards (all illustrations, JPEG)
      each came back at 1200 × 750, 200–573 KB, all under 1 MB, drawn cold in
      0.4–3.7 s, and sent `public, max-age=3600, s-maxage=31536000`. (#1386)
- [x] T021 [US2] [after] 404 for an address that is not a page (FR-016): the
      server answers 404, with the same page, for a content-shaped path with no
      content and for a stable id the content service does not know; the routes the
      server treats as pages are held to `app.routes.ts` by a test. Prove it fails
      with a route removed from the server's list. Check the e2e suite's addresses
      all still answer 200. Only the content service's own not-found answer (its
      JSON envelope, `code: 404`) makes an object's page a 404: a timeout, a 5xx or
      another server's 404 sends the page with the default head and a 200, as does
      a build whose page index cannot be read. The Pathway Browser's render page and
      its addresses below an id are pages. Every literal address the e2e specs open
      is a page but the four that test the not-found page (and `/admin/index.html`, a
      file of the build), and the stable ids they name are known but the deliberately
      missing ones (checked by a script, 15 Dec);
      `homepage`, `content-pages` and `legacy-links` pass against this server. (#1386)
- [x] T022 [US2] [after] The content pages' sitemap (contracts/head.md):
      `tools/site-head/sitemap.ts` builds `/sitemap-pages.xml` at server start on
      `SITE_PROFILE=production` only (404 elsewhere), from the build's page index
      and the routes with a fixed title; the robots file gains its second `Sitemap`
      line. XML rather than the plain list first planned, so each article carries
      its frontmatter `date` as `<lastmod>` and a new or changed one is noticed by
      its date; a page with no date has none. Nothing to edit when an article is
      added: it is listed once the site with it is deployed. A content check that
      every news story, research spotlight and FAQ question has a valid date (the
      FAQ's undated questions listed, shrink-only), and the `add-article` skill
      for curators' Claude sessions. The release's own sitemaps are T033's. Unit
      test that no database id appears; check every address answers 200 on a
      locally served build (e2e). (#1363)
- [ ] T023 [US2] [after] Walk quickstart §3's first three items on the public
      site and record the outcomes here (no host names). The search-console step is
      for whoever holds those accounts.

- [x] T033 [US2] [before] The release's sitemaps and production's robots file
      (decided 13 Dec 2026): nginx serves `/sitemapindex.xml` and
      `/sitemap/sitemap_<n>.txt.gz` from the download site's `<release>/sitemap/`
      folder for the release the server names, through `/download/`'s location;
      anything else under `/sitemap/` a 404, never the site's page. Production's
      robots file becomes the old site's rules that still mean something, the
      ContentService allowed but for its costly corners, Bing let in, and the
      release's `Sitemap` line. Tests: `deploy/nginx/test-config.sh` against a
      stand-in download site, and `serve-prod.spec.ts` by what each crawler may
      fetch; both seen failing on main's files. Register rows in
      `documentation/declared-differences.md`. Before the release, because
      reactome.org's sitemap and robots rules would otherwise go at the move. (#1341)
- [x] T038 [US2] [after] The old site's tag pages (acceptance scenario 4), found in
      the post-release checks: `/tag/release` listed the release news, and this site
      has no tag pages, so `/tag/<name>` and anything beneath it answered the
      not-found page. nginx answers `/tag` and everything under it with a 301 to the
      News page (`/about/news`) in every deployment (`routes-core.conf`); the app
      redirects it too (`app.routes.ts`), for `ng serve` and a page loaded in the
      browser, and the head's `LEGACY_REDIRECTS` gives it the News page's canonical
      address. Tests: `routes.spec.ts` per deployment, `head.spec.ts`, and
      `legacy-links.spec.ts` (e2e), each seen failing without the change. (#1482)

## Phase 5: User Story 3 - When something goes wrong (Priority: P3)

**Goal**: every state of research R6 in the words of contracts/messages.md.

**Independent test**: quickstart §1, the states.

- [x] T024 [US3] [after] Write `classifyFailure` and its unit tests, and the
      state component (`app-state-message`: situation, thing, next steps, role).
      Write `e2e/state-messages.spec.ts` with every state of research R6, each
      failure simulated, expected to fail on today's code where its words change
      (marked `test.fail` until its task lands, each removed by that task). **Done (#1342)**.
- [x] T025 [P] [US3] [after] Detail pages (pathway, interactor, person, icon):
      `not-found` names the kind and the id and offers a search; `unavailable` and
      `slow` replace "Entity not found" for service failures. **Done (#1346)**.
- [x] T026 [P] [US3] [after] The Pathway Browser: pathway not found, load failed,
      the diagram and illustration failures, the analysis form's failures (keeping
      `describeAnalysisFailure`'s specific reasons for `not-accepted`), and the
      analysis result with no identifiers recognised. **Done (#1348)**.
- [x] T027 [P] [US3] [after] Search: no results (suggestions, the report form
      kept), and the search service's 502, 503 and 504. **Done (#1347)**.
- [x] T028 [P] [US3] [after] The not-found page gains a search box filled from the
      path's words; the bare `/404` route shows the same page; its breadcrumb no
      longer makes a page name out of the missing path. **Done (#1349)**.
- [x] T029 [US3] [after] Slow services: after 10 s a page still waiting says so
      (contracts/messages.md, "Still waiting"), on the detail page, the Pathway
      Browser and search. **Done (#1352)**.
- [x] T030 [P] [US3] [after] The list pages' "Unable to load … Please try again
      later." (calendars, table of contents, DOIs, contributors, icon library,
      resources, collaboration, schema): the `unavailable` or `failed` message with
      "Try again". **Done (#1350)**.
- [x] T034 [P] [US3] [after] The pages still showing `app-load-error`'s "Couldn't
      load … Please try again later.": the news and spotlight lists, the FAQ and
      an article get the `unavailable`, `slow` or `failed` message with "Try
      again" in place; the home page's statistics, spotlight and latest news say
      so in their panel (`part-failed`, with "Try again"), the rest of the page
      working. `app-load-error` is removed. **Done (#1353)**.

## Phase 6: Polish & Cross-Cutting

- [x] T031 [after] `RELEASE-TESTING.md` and `CURATOR-REPORT.md`: the head, robots,
      sitemap and states as **auto** rows naming their specs; the screen-reader walk
      (quickstart §3, last item) as a once-only walk, not a per-release row. (#1393)
- [ ] T032 [after] The screen-reader walk; anything it finds becomes a task here.
- [x] T039 [after] The pathway overview without FoamTree's logo where the server
      holds a FoamTree licence. The licensed, unbranded build may not be passed on, so
      it is never in this repository, CI or an image: each licensed server keeps it in
      its own nginx folder (`reacfoam/foamtree.js`, documented in
      `deploy/nginx/site-local-examples/README.md`), and every deployment serves it at
      `/reacfoam/foamtree-licensed.js`, answering nginx's 404 at once where there is
      none (`common/routes.conf`). The overview imports that path when it is first
      shown, waiting 4 s at most, and otherwise uses the public build it bundles (now
      loaded only for the overview), logo and all (`reacfoam/foamtree-build.ts`); with
      the licensed build it sets no attribution group, and `cr-reacfoam` says which
      build it drew with (`data-foamtree`). Tests: `foamtree-build.spec.ts`,
      `routes.spec.ts` per deployment, `test-config.sh` (404 without the file, the
      file with it), and `reacfoam.spec.ts` (e2e; the licensed case runs where
      `FOAMTREE_LICENSED_FILE` names a local copy), each seen failing first. (#1486)
- [x] T040 [after] The overview the render service draws (its PNG, SVG and
      PowerPoint figures, and the analysis report's) with the licensed FoamTree too,
      wherever the site has it: the render page is opened on the site, not through
      nginx, so T039's path was a 404 there and every rendered overview carried the
      logo. The service answers the page's ask for `/reacfoam/foamtree-licensed.js`
      from the file `RENDER_FOAMTREE` names when it is there at the start
      (`tools/render/foamtree.ts`), and lets it go to the site otherwise, as before;
      compose mounts only the `reacfoam/` subfolder of the server's nginx folder,
      read-only, and names `reacfoam/foamtree.js` in it, so a server needs nothing
      more than T039's file. With the file, an overview's cache key changes, and an
      overview the page reports drawing with the public build is answered but not
      cached, logged, and its page replaced. Tests: `foamtree.spec.ts`,
      `render-core.spec.ts`, `service.spec.ts` (cache key, not cached) and
      `compose.spec.ts`, each seen failing first. (#1511)
- [x] T041 [after] T040's file read by the render service as nginx reads it (the
      periodic review of 23 Dec 2026, A-M1 and A-M2). The render image runs as
      `node`, not nginx's uid 33, so a file only nginx could read was logged as
      licensed and answered 404 to every ask: `licensedFile` now counts a file this
      process cannot read as none, and the guides say the file is readable by both.
      The guides' step after replacing the file, a new `RENDER_CACHE_KEY`, changed
      nothing, as compose never passed the key: the overview's cache key now holds
      a short digest of the file's bytes, read once at the start (`licensedBuild`),
      so a restart is all a new build needs; compose passes the key from the `.env`
      all the same (empty, the code's own), and the server settings' contract
      lists it. A manual check after each switch
      on a licensed server joins `RELEASE-TESTING.md` (`check-licensed-overview`).
      Tests: `foamtree.spec.ts` (a file of mode 000, skipped as root; the digest),
      `service.spec.ts` (two builds' overview keys) and `compose.spec.ts`, each
      seen failing first. (#1513)

## Dependencies

- T002 → T003 (only if needed).
- T004 → T005 → T006 → T007–T013 (the fixes lower the list the check holds).
- T014 → T020 (the picture's source); T015, T016 → T017 → T018, T019, T020, T021, T022 → T023.
- T003 → T033 → T022 (the robots file's `Sitemap` lines).
- T024 → T025–T030, T034; T029 after T025–T027 (it adds to the same pages).
- The three stories are independent of each other once Phase 2 is in, except that
  the state messages (US3) join the accessibility page list (US1) as they land.

## Before and after the release

| Before release 99 (safe)                         | After release 99                 |
| ------------------------------------------------ | -------------------------------- |
| T001 (this PR), T002, T004, T005, T006, T014     | T007–T013, T015–T032, T034, T035 |
| T003, only if T002 finds the build's robots file |                                  |
| T033 (the release's sitemaps, the robots rules)  |                                  |

## Parallel opportunities

- Before the release: T002 and T014 (both measurements) beside T004–T006.
- After: T007–T010 and T012 touch different rules (rebase in series: one ratchet
  file); T015 beside T016; T025–T028 and T030 touch different pages.

## Implementation strategy

The harness first (T004–T006): from then on no change can add a problem unseen,
which is what makes the fixes safe to share among several pull requests. Then the
fixes, the largest counts first (target size, contrast). Search and sharing after
the release, the server head (T016, T017) before the extras that build on it. The
error pages last, the shared classification first.
