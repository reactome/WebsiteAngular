# Tasks: SBML and BioPAX from the graph, one exporter each

**Input**:

- [plan.md](plan.md) (order of work 1–9; rewritten 24 Oct 2026)
- [spec.md](spec.md)
- [research.md](research.md) (R1–R10, measured)
- [data-model.md](data-model.md)
- [contracts/](contracts/) (endpoints, checks, differences)
- [quickstart.md](quickstart.md)

**Rewritten on 24 Oct 2026.** T001–T004 and T009 are done, and their records stand. The old T005–T026 were for a TypeScript port in the node service, and are withdrawn; they are in this file's history. The new tasks start at T027, so that no id means two things. They make `sbml-exporter` and `BioPAX3Exporter` the single implementation of each format (spec, "What changed").

**Tests**: required. Every new check is shown failing on a deliberate mistake before it is trusted (constitution III).

**Each task here** is one pull request in this repository. It must:

- have an adversarial review;
- pass CI and merge, then the merge commit is checked on main;
- tick its task here with the PR number, in the same pull request.

**A task in another repository** (marked **[ext]**) is ticked here with that repository's pull request, once its maintainers have merged it. No change is pushed there without their agreement (FR-010).

**Each exporter's own work is specified in its own repository** (decided with the user, 24 Oct 2026). Each exporter repository adopts Spec Kit (its adoption pull request adds a constitution and a `CLAUDE.md`), and its first spec takes over this file's **[ext]** tasks for that exporter:

- **`BioPAX3Exporter`:** T045–T048, T051 and its half of T061;
- **`sbml-exporter`:** T036, T038, T040, T042 and its half of T061.

Here they stay as the website's view of that work: each is ticked when the exporter's spec ticks it, with that repository's pull request. This spec keeps what happens in this repository, the comparisons that use its instruments, and the switches.

Both exporters' adoption pull requests found that their own checks do not run yet, and each first spec starts by making them real:

- **`sbml-exporter`:** `main` does not compile (an unpinned snapshot dependency), there are no tests, and its lint uses the wrong rules;
- **`BioPAX3Exporter`:** `mvn test` compiles none of its tests, and its ktlint check never runs in CI.

**Rules that hold throughout:**

- **No request to reactome.org's services, ever.** Every reference answer, sample and check uses the beta host's own services and the private graph copy (R8). The one exception (24 Oct 2026, with the user): the release's published bulk files in its download directory, `download.reactome.org/{release}/` (`biopax.zip`, `all_species.3.1.sbml.tgz`, `homo_sapiens.3.1.sbml.tgz`), are the bulk references, fetched one at a time when a task needs them and kept outside the repository.
- **The shared graph:** load small, sequential and spaced.
- **Personal names** (SBML creators, BioPAX authors and curation comments) never appear in this repository's fixtures, logs or output. Comparison tools hash them.
- This repository is public.

## Format: `[ID] [P?] [Story] Description`

---

## Phase 1: Setup (the references and the sample) — done

- [x] T001 Choose and list the 30-event sample in `specs/015-graph-exports/sample.md`:
  - top-level pathways of several sizes, including Signal Transduction (R-HSA-162582) and R-HSA-69620;
  - sub-pathways with and without their own diagram;
  - reactions, a black-box event, disease and inferred events, and a set-heavy pathway.

  Each is listed by stable id and dbId, with the reason it is in the sample. Ids are looked up on the beta host, never guessed. — #636

- [x] T002 Measure the host's free disk and the size of release 97's published graph database (from its published dump), and decide where references are generated. Record the measurement and the decision in research.md R8:
  - a private graph database of release 97, started apart from beta's, if it fits with a safe margin;
  - otherwise small, spaced runs against the shared one. — #637
- [x] T003 Write the SBML reference harness (research R1), as a throwaway Maven module kept outside the repository (its instructions in `specs/015-graph-exports/reference-harness.md`). It runs sbml-exporter 2.2.7's graph-only `SbmlConverter` with the named fixes (four listed here; a fifth, `ReactionBaseResult.build` reading `catalysts`, was found later and is in research R1, FR-001 and sbml-exporter #23):
  1. a new `Participant` per row;
  2. catalysts read from their own column;
  3. positive regulators set;
  4. negative regulators set from their own column.

  It also turns on `Helper.setUseIdentifierURL(true)`. It runs on JDK 11 with `-Duser.timezone=UTC -Duser.language=en -Duser.country=US -Dfile.encoding=UTF-8`.

  Generate the sample's references (T001) where T002 decided, outside the repository. Record each fix as an accepted deviation in `contracts/differences.md`, and offer the fixes upstream as an issue on sbml-exporter. — #638 (the upstream issue waits for the user's OK)

- [x] T004 Take today's answers for the sample, once and spaced, from the beta host only, and keep them outside the repository:
  - SBML from the Java ContentService's `exporter/event/{id}.sbml`;
  - BioPAX from the legacy RESTful service's `biopaxExporter/Level3/{dbId}`.

  For each, record status, headers, size and time. — #640 (`today.md`)

---

## Phase 2: The maintainers, and the instruments

**Purpose**: agreement on the direction with each exporter's maintainers, and the checks and references that prove each exporter. Blocks both stories.

- [x] T027 Draft the two issues outside the repository, for the user to read before anything is posted (this repository is public, so a draft merged here would already be published):
  - **for `sbml-exporter`**: the five defects with their fixes (reference-harness.md), the layout from the diagram files (R3), the graph-only command line, and the plan to make the exporter the one implementation for the bulk files and the website;
  - **for `BioPAX3Exporter`**: the coverage gap against today's files (R9, data-model.md), the mode and `xml:base` defects, the per-reaction export, and how it will be proven (R4's comparison against the release's `biopax.zip`).

  — #646 (drafted 24 Oct, with the user to read)

- [x] T028 Post the two issues once the user has read and approved them, and record their links here: [BioPAX3Exporter#4](https://github.com/reactome/BioPAX3Exporter/issues/4) and [sbml-exporter#14](https://github.com/reactome/sbml-exporter/issues/14), posted on 24 Oct 2026. Spec Kit adoption pull requests: [BioPAX3Exporter#5](https://github.com/reactome/BioPAX3Exporter/pull/5) and [sbml-exporter#15](https://github.com/reactome/sbml-exporter/pull/15). — #648
- [ ] T029 [ext] Agree graph-core and the JDK with both exporters' maintainers: each works on the graph-core version spec 010's library service pins, on JDK 17 (R10). Record the version here.
- [x] T030 [P] [ext] The SBML comparison tool is `sbml-exporter`'s `ci/compare.py` (its spec 001, T016 for the model, T021 for the layout), not a tool here (decided 24 Oct 2026). It compares element by element with today's relational file of the same release, order and the timestamp set aside; it is shown failing on a removed species reference, a changed sboTerm and, for the layout, a moved glyph. Tick this when its T021 has merged. — sbml-exporter #32 (the model), #47, #51, #52 (the layout, each key proven by its test files)

- [x] T031 [P] **Withdrawn, 29 Oct 2026:** the BioPAX comparison tool is `BioPAX3Exporter`'s `ci/compare.py` (its spec 001 T005, [BioPAX3Exporter#20](https://github.com/reactome/BioPAX3Exporter/pull/20)), with `ci/contained.py` for an event against its species file (its T021, [BioPAX3Exporter#81](https://github.com/reactome/BioPAX3Exporter/pull/81)), as T030 decided for SBML. What this task asked of it, as first written:
  - each file canonicalised to (class, property, target-key) triples, with `rdf:ID`s replaced by content keys (R4);
  - accepted differences read from `contracts/differences.md`;
  - authors and curation comments hashed.

  It takes a species file as well as an event's. Show it failing on a changed stoichiometry and a removed xref.

- [ ] T032 The private graph copy (R8), for the release being compared, recreated whenever a comparison needs it and removed afterwards. The legacy answers (T004) and the library must be of one release. **Not needed for T049 (measured 7 Nov 2026):** the legacy service's relational database has moved to release 98, beta's graph's (research R4), so T049 took the legacy answers again at 98 and ran the library from beta's own service, with no copy. As first written: the legacy service read the relational database at release 97 while beta's graph was at 98, so the copy for T049 was to be at release 97, pulled from the registry, unless that database moved to 98.
- [ ] T033 (`biopax.zip` and `homo_sapiens.3.1.sbml.tgz` done for release 97, recorded in `today.md`; `all_species.3.1.sbml.tgz` when T041 needs it.) Fetch the release's bulk references from its download directory, `download.reactome.org/{release}/`: `biopax.zip`, `all_species.3.1.sbml.tgz` and `homo_sapiens.3.1.sbml.tgz`. One at a time, kept outside the repository (they hold people's names). Record each file's size, digest and list of entries in `today.md`, never their content.
- [ ] T034 Run the validators on today's files and record the baselines in research.md R5:
  - libSBML 5.21.2's `checkConsistency()` over T004's SBML and a sample of T033's archive, with the units and modelling-practice categories off;
  - the BioPAX validator 6.0.0, on JDK 17, over T004's files and three of `biopax.zip`'s species files, reading its XML reports.

  Any error in today's files is recorded as known.

- [x] T035 **Withdrawn, 29 Oct 2026:** the exporter's own spec 001 measured each class before and after its change (its T011–T018, recorded in its `differences.md`), against release 97 and 98's published files rather than this spec's three species. What this task asked, as first written: run BioPAX3Exporter as it is today, from T032's copy, over the sample's pathways and the same three species, and compare with T004 and T033 by T031. Record the result in research.md R9: the baseline the BioPAX work is measured from.

- [ ] T061 [ext] (`BioPAX3Exporter`'s half done: its spec 001 T009, [BioPAX3Exporter#31](https://github.com/reactome/BioPAX3Exporter/pull/31).) Organise each exporter as a library and a command line (R10): in `BioPAX3Exporter`, a library module (`WriteBioPAX3` and the builders, with their tests) and a thin command-line module for the bulk run; in `sbml-exporter`, likewise (`SbmlConverter` with its layout, then `Main`). Each library is published as a versioned Maven artefact; until it is, spec 010's service builds it from a pinned commit. The library modules exist before T063 and T052.

**Checkpoint**: the issues are posted, graph-core is agreed, the references are in hand, and each comparison tool has been shown failing on wrong input.

---

## Phase 3: User Story 3 — The broken BioPAX link fixed now (Priority: P1) — done

- [x] T009 [US3] Route `^/ReactomeRESTfulAPI/RESTfulWS/biopaxExporter/Level3/\d+$` in beta's server block (`deploy/nginx/dev.conf`) to the host's Tomcat, under the render budget.
  - The dev-proxy key in `proxy.conf.js` is anchored to the same expression.
  - `deploy/nginx/routes.spec.ts` reads beta's HTTPS server block, and `serve-prod.spec.ts` covers the key; both are shown failing.
  - Beta's nginx was rebuilt, and both forms were checked through it: a reaction is 45,793 bytes of BioPAX; Apoptosis is 3.2 MB, the first time in 6 s.
  - — #634

---

## Phase 4: User Story 1 — SBML from the graph, one exporter (Priority: P1) 🎯 MVP

**Goal**: `sbml-exporter`'s graph-only converter makes both the bulk archives and the website's SBML.

**Independent Test**:

- the sample's models match today's relational files element by element;
- the layouts match today's by meaning;
- a graph-only bulk run matches the release's published archives in file names and in a sample of files;
- the website's SBML comes from the exporter.

- [x] T036 [US1] [ext] In `sbml-exporter`: fix the five defects (R9), each with a test that fails without its fix. Add tests for the two queries' row mapping. — sbml-exporter #22, #23, #24 (into its `graph-only` branch)
- [ ] T037 [US1] Compare the fixed exporter's models with today's relational files over the whole sample (T030), from T032's copy: element by element, order and the timestamp set aside. Done as `sbml-exporter`'s T016; record the result here. So far (24 Oct 2026, sbml-exporter #33–#35): every species matches; what still differs is in its `differences.md`, two kinds still to decide. Since then (25 Oct 2026, sbml-exporter #57): the whole sample run through the graph from the private copy, all 30 files valid. The model's differences are in its `differences.md`: the EC numbers (957 reactions; graph-importer#9), the cross-references (2,695 entries, still to decide in sbml-exporter#36), 3 last-modified dates, 1 `isHomologTo` and 4 SBO terms.
- [x] T038 [US1] [ext] In `sbml-exporter`: the layout from the diagram files. `LayoutConverter`'s algorithm, ported over `diagram/{stId}.json` of the same release (R3), keeping:
  - the same ids, order and glyph sets;
  - the same roles and backbone rules;
  - the hidden compartments, the SBO override and the root attributes.

  It is written only for an event whose own diagram draws a reaction. — sbml-exporter #41, #43, #45 (its spec 002 later replaces this rule)

- [x] T039 [US1] Compare the layouts with today's files (T004) over the sample's events with diagrams: glyph sets, ids, roles, order and targets exactly; coordinates against the recorded offset and the resized nodes. Compare every event's model again, element by element (FR-002). Record each difference in `contracts/differences.md`. — sbml-exporter #47, #51–#53, #57 (#50 was closed unmerged), its differences recorded in its `differences.md`
- [ ] T040 [US1] [ext] In `sbml-exporter`: a graph-only command line. The relational options are dropped (done in sbml-exporter #30, with no switch: its branch reads nothing relational; the diagram folder is left). The graph converter with its layout is used for listed ids, species and `all`, writing every pathway of a species as today. File names stay `{stId}.sbml`, and the archives stay as today.
- [ ] T041 [US1] A graph-only bulk dry run for one species, from T032's copy, compared with the release's published archive (T033): the same file names, every file valid (libSBML), and a sample of files compared as in T037 and T039. Record the run's time.
- [x] T042 [US1] [ext] In `sbml-exporter`'s CI: libSBML's consistency check over the converter's output for a small fixture graph, failing on any error. — sbml-exporter #29, #39
- [x] T043 [US1] Spec 010 amended for this spec (R10):
  - a notice at the top of each of its documents: SBML from the graph-only converter, proven by this spec's comparison; a BioPAX operation; the JDK 17 runtime; SBML cut over here;
  - its tasks T011, T014, T017, T028 and T029, and its plan's runtime line, changed to match.

  — #646

- ~~T044~~ (not a task any more) Superseded by T062–T067 (25 Oct 2026, research R10's amendment): SBML is served on beta from a service started in this repository, not after spec 010's repository exists. Its original text, kept for its list: route the website's SBML through spec 010's library service, once it serves the operation (spec 010 T011–T022) and T037 and T039 have passed:
  - node answers `/ContentService/exporter/event/{id}.sbml` and `/exporter/sbml/{id}.xml`, slashed forms included, with R6's headers and errors, through spec 010's pass-through;
  - it caches per release under spec 011, and answers 503 in the envelope when the service cannot answer;
  - the routes go in nginx and the dev proxy alike, and `routes.spec.ts` follows, with `.sbgn` kept as Java's neighbour;
  - the parity harness compares status, headers and errors with Java's, and T030 compares the body;
  - check before and after on beta.

### SBML on beta, from this repository (research R10, amended 25 Oct 2026)

- [x] T062 [US1] Amend research R10, these tasks and spec 010's notices for SBML served from a service started here (decided 25 Oct 2026). — #657, and its review in #658
- [x] T063 [US1] The SBML service in `deploy/java-library/` (spec 010's library service, started here with SBML as its only operation): — #660
  - **The build:** a Spring Boot application on JDK 17 with its own `pom.xml`, depending on `sbml-exporter-lib`.
  - **Pinned from source, never from a published snapshot.** `deploy/java-library/Dockerfile` first builds each library from its commit, then the service:
    - `reactome-parent` and its BOM;
    - `graph-core`;
    - `sbml-exporter-lib` from `graph-only`.

    Each commit gets its row in `deploy/java/PINS.md`, with how it was verified:
    - `graph-core` against the deployed ContentService's jar, as PINS.md's other rows are. T037 and T039 ran on that jar, which the pinned commit reproduces, so beta pins it ahead of T029's agreement with the exporters' maintainers;
    - the parent and its BOM, which are POMs with no classes, against the published snapshot: the BOM equal, the parent differing only in Batik and FOP's versions, which nothing here uses (PINS.md);
    - `sbml-exporter-lib` by `ci/compare.py` (T037, T039), since its body is not Java's relational answer.

    Changing that pin means rerunning T067's comparison, not `tools/java-parity`. The pin is a spec 001 commit of `sbml-exporter`: its spec 002 (the layout as the website draws it) changes the layout on purpose, so adopting it needs FR-003 amended and its own comparison.

  - **Where it runs:** host networking, as `content-node`, bound to `127.0.0.1:4360` (`server.address`, never Spring's default 0.0.0.0). It runs as a non-root user.
  - **Time zone and locale:** the host's zone, UTC, which Tomcat inherits (measured), with the `en_US` locale, sbml-exporter's dates. Spec 010 T018's "equal to Tomcat's" is to be checked again when SBGN joins, since SBGN's parity is byte for byte.
  - **Its one operation:** `GET /sbml/{stId}` answers the event's SBML from the library, and 404 for an id not in the graph. Node decides everything else (T065).
  - **The release:** the graph's `DBInfo` version, read for every request. It keys both the diagram files and the cached files, so a graph moved to a new release is never answered from the old one.
  - **The diagram files:**
    - fetched on demand from a configured base, `{base}/{release}/diagram/{stId}.json`, only for a pathway that has a diagram;
    - kept on disk per release.

    A fetch that fails is a 503. It never yields SBML without the layout.

  - **The files:** kept on disk per release, as ContentService does. One id is never converted twice at the same time. Node's share of 2 (T065) is the limit, and the service's own cap of 2 is a backstop.
  - **Settings, read at run time:**
    - the graph's address;
    - its credentials file, read literally as `graph.ts` reads it;
    - the diagram base;
    - the cache folder.

    Startup fails clearly when one is missing.

  - **Health:** `GET /health` reports the pinned commits and the graph's release (spec 010 T011).
  - **Checked:**
    - by unit tests, each seen failing first;
    - by a CI job that builds the image and runs it over `sbml-exporter`'s fixture graph at the pinned commit. Its answers must compare equal to that commit's `ci/fixture/expected` by its `ci/compare.py` (both already in `sbml-exporter`'s `ci/`).

    The Java build is CI's alone: `scripts/preflight.sh` does not build images. The PR says so.
- [x] T064 [US1] The `java-library` service in `docker-compose.yml`: — #664. It runs as the credentials file's owner, as `content-node` does, so the image's `/cache` is writable by any user; `deploy/java-library/compose.spec.ts` holds the rest.
  - host networking and `127.0.0.1:4360`, as T063;
  - a 1 GiB heap within a 1.5 GiB limit (spec 010 research R3);
  - the graph credentials file mounted read-only, as `content-node` mounts it;
  - a cache volume;
  - a health check;
  - `restart: unless-stopped`;
  - built only on the beta host and in CI, and never pushed to a registry.
- [x] T065 [US1] Node answers `/ContentService/exporter/event/{id}.sbml` and `/ContentService/exporter/sbml/{id}.xml`, slashed forms included, in `exporters-endpoints.ts`. — #666. Its share of 2 is its own (`deepShare(2)`), apart from the deep pool, so SBML cannot starve the pages' queries. The service is asked with Node's own HTTP client: a fetch body converted to a stream never closed when the connection died part way, and the share it held was never given back. Slashed forms get node's 301 to the unslashed URL (spec 011).
  - **Node is the service's client here,** not spec 010's pass-through (its T020–T022, which are not prerequisites). It writes R6's headers itself and decides the 404 and 400 from the object's labels.
  - **The body is streamed, not buffered:** Signal Transduction's is 23.5 MB.
  - **The service's address** is a setting read at run time, `SBML_SERVICE`, as `RENDER_TARGET` is. Without it, the endpoint answers 503 in the envelope.
  - **Limits:** `deep`, with a share of 2. The service has 290 s to send its response headers, under nginx's 300 s, so the reader gets node's envelope rather than nginx's. Once the body is streaming, a failure can only abort the connection; the service never caches a truncated file (it writes beside the file and moves it into place), nor a diagram file that is not whole and the pathway's. The service's error reasons name its cache paths, so node logs them and never passes them on in its envelope.
  - **Caching:** per release under spec 011.
  - **Failures:** 503 in the envelope when the service cannot answer or times out, and never a fallback.
  - **Tests,** seen failing first, against a stub service.
- [x] T066 [US1] The routes, in nginx and the dev proxy alike, once T030, T037's whole-sample run, T039 and every file's validity are recorded (beta's condition under FR-009, below). In effect met on 25 Oct 2026: sbml-exporter #57 ran the whole sample, all 30 files valid. T037 stays open for the differences still to decide, which FR-009 settles before the release, not before beta. — #668 (replacing #667). The location is in `dev.conf` alone, before its `routes.conf` include, not in `routes.conf`: the release's files and production keep Java's until FR-009's open differences are settled, and `routes.spec.ts` checks each deployment file. It takes only `event/{id}.sbml` and `sbml/{id}.xml` (anchored, so an id ending `.sbml.sbgn` stays Java's), and content-node's compose names the service (`SBML_SERVICE`).
  - **nginx:** `dev.conf` (beta alone, #668), under the render budget, before its `routes.conf` include and so before Java's `exporter/(diagram|document|event)` location there; and `local.conf`, without the budget. Release and production follow in T068. (Since T068 the location is `routes.conf`'s, every deployment's, and Java's is gone.)
  - **`routes.spec.ts`** follows, with `.sbgn` kept as Java's neighbour.
  - **`nginx -t`** for every deployment.

  nginx never names `java-library`, since node reaches it, so spec 010 T019's neighbours do not change.

- [x] T067 [US1] Check on beta, before and after the switch, over the 30-event sample: — #671 (replacing #670). Measured 26 Oct 2026 through beta's own nginx, 37 URLs (the sample's 30 ids, Metabolism, which the sample leaves out, both error cases, the `.xml` form, a dbId, a versioned id, and SBGN), one at a time. Statuses, download names and error messages are Java's byte for byte; only the error type is node's usual `application/json; charset=utf-8`; SBGN is still Java's. All 31 files are valid. Against today's files (T004), for the sample's 30, the differences are exactly the recorded ones, at the sample's recorded counts. Signal Transduction took 166 s cold (under the 290 s limit) and 0.1 s cached (Java's, 0.23 s). Two large conversions at once (Signal Transduction and Disease) peaked at 850 MiB of the 1.5 GiB limit, with no restart. The detail page's SBML button saves `R-HSA-69620.sbml` from node. Known limits, from #666's review: a reader who leaves before the service answers keeps its share until the service does; an error body is read for up to 10 s.
  - status, headers and errors compared with Java's (the parity harness);
  - the bodies compared with today's files (T004) by `compare.py`, every difference one recorded in `sbml-exporter`'s `differences.md`;
  - Signal Transduction's time, cold and cached, and the service's memory with two such conversions at once (its heap is 1 GiB);
  - the download button on a pathway page.
  - **Again on 20 Nov 2026, with the pin moved to `172869d`** (sbml-exporter's `graph-only` with
    #109: a reaction's curated cross-references only, sbml-exporter#36), through beta's own nginx,
    the sample's 30 ids one at a time: 30 files, all valid. Against today's files (T004), 22 are
    identical and 8 differ by 160 entries, every one a recorded kind: the same files and counts as
    sbml-exporter's own run of the sample (its SC-002, #110). No cross-reference differs.
    Signal Transduction's cold conversion passed the 290 s limit (a 503 at 290 s) while the host
    was running a pre-push check; the conversion finished behind it and the next request was
    answered from the cache in 0.2 s, identical to the command line's file. Disease took 286 s.
    Cold times this close to the limit are a known risk on a loaded host (T067's first run: 166 s).
- [x] T068 [US1] (The release server is done: spec 033 T027r routes an event's SBML, SBGN, BioPAX and PDF to node there, by the owner's decision of 4 Dec 2026; production remains.) SBML for the release and production: move the location from `dev.conf` into `routes.conf` (as #667 had it), so `release.conf` and `production.conf` route it too, once FR-009's open differences are settled and those deployments run the SBML service. `routes.spec.ts` then drops both endpoints from `NOT_YET_ROUTED`, and its "SBML, on beta alone" block becomes every deployment's. — #1489. Production included, by the owner's decision of 21 Dec 2026 (production was not on the new stack when beta and the release server moved; leaving it on Java was never intended). `routes.conf`'s Java location for `/exporter/(document|event)/` is replaced by the release server's: `^/ContentService/exporter/(document|event|sbml)/` to node under the render budget, in every deployment, so beta also sends node the near misses it used to leave to Java (`.sbgn.pdf`, `/document/event/{id}.png` and the like), which node answers with Spring's 404 as Java did, as the release server already did. Nothing under those prefixes needs Java: node answers `/exporter/event/{id}`, `/exporter/document/event/{id}` and `/exporter/sbml/{id}`, Java's only operations there. The copies in `dev.conf` and `release.conf` are removed; `local.conf` and the dev proxy take the same prefix. `routes.spec.ts` drops the three endpoints from `NOT_YET_ROUTED`, its block becomes "in every deployment" (dev, release, production, candidate, under the render budget, plus locally and through the dev proxy), and the near misses move there from Java's neighbours. With main's `routes.conf`, 80 of its cases fail. Production needs the library service and pdf-export running beside node, and `DIAGRAM_FILES_DIR` set for a pathway's SBGN (`docker-compose.yml`). FR-009's open differences (below) were not settled first: the owner chose node for production with them open, so they remain open differences, not settled ones.

**FR-009 on beta (decided 25 Oct 2026):** beta switches once the comparison over the whole sample is complete, every difference recorded and every file valid. The differences still open there (the cross-references asked in sbml-exporter#36, and the EC numbers in graph-importer#9) are settled before the release's files or a production site switch, not before beta, which is where the team looks at them. (Production's site switched with them still open, by the owner's decision of 21 Dec 2026, T068.)

**Checkpoint**: SBML needs no relational database, for the release or the website.

---

## Phase 5: User Story 2 — BioPAX Level 3 from the graph, one exporter (Priority: P2)

**Goal**: `BioPAX3Exporter` makes the Level 3 species files and the website's BioPAX, with today's content.

**Independent Test**:

- its species files compare with the release's published `biopax.zip` by meaning;
- its per-event files compare with the legacy service's;
- every difference is recorded;
- every file is valid.

**Done in `BioPAX3Exporter`'s own spec 001** (`specs/001-biopax-from-graph`), task by task, each proven against release 98's published files. T045–T048 and T051 are ticked with its pull requests; T049 and T050 keep what is left for the website.

- [x] T045 [US2] [ext] In `BioPAX3Exporter`: physical entities with their entity references and cross-references (UniProt, ChEBI and the rest, data-model.md), complex components and cellular locations. Unit tests for each. — its T011 ([BioPAX3Exporter#38](https://github.com/reactome/BioPAX3Exporter/pull/38)) and T017, the sets ([BioPAX3Exporter#71](https://github.com/reactome/BioPAX3Exporter/pull/71)).
- [x] T046 [US2] [ext] In `BioPAX3Exporter`: reactions with stoichiometry, catalysis with its controller, and regulation (positive and negative, as data-model.md maps them). — its T012 ([BioPAX3Exporter#43](https://github.com/reactome/BioPAX3Exporter/pull/43)) and T013 ([BioPAX3Exporter#58](https://github.com/reactome/BioPAX3Exporter/pull/58)).
- [x] T047 [US2] [ext] In `BioPAX3Exporter`: literature, evidence, provenance and stable-identifier cross-references. — the stable-identifier cross-references in its T011 ([BioPAX3Exporter#38](https://github.com/reactome/BioPAX3Exporter/pull/38)) and T012 ([BioPAX3Exporter#43](https://github.com/reactome/BioPAX3Exporter/pull/43)); literature, evidence and provenance in its T016 ([BioPAX3Exporter#69](https://github.com/reactome/BioPAX3Exporter/pull/69)).
- [x] T048 [US2] [ext] In `BioPAX3Exporter`, the modes and the output: — its T015, each pathway once and the events in none ([BioPAX3Exporter#62](https://github.com/reactome/BioPAX3Exporter/pull/62), [BioPAX3Exporter#64](https://github.com/reactome/BioPAX3Exporter/pull/64)); T019, one event alone in any mode, the per-reaction export ([BioPAX3Exporter#75](https://github.com/reactome/BioPAX3Exporter/pull/75)); T018, `xml:base` per model ([BioPAX3Exporter#73](https://github.com/reactome/BioPAX3Exporter/pull/73)); T023, the species the release names ([BioPAX3Exporter#86](https://github.com/reactome/BioPAX3Exporter/pull/86)); the validator 6.0.0 (its T004, [BioPAX3Exporter#15](https://github.com/reactome/BioPAX3Exporter/pull/15), and T009, [BioPAX3Exporter#31](https://github.com/reactome/BioPAX3Exporter/pull/31), which took 5.1.0 out of the jar). One mapping of data-model.md is left by choice: a one-event file's ontology header carries no comment naming the event (its `differences.md`, T019).
  - the species mode writes each pathway once and includes the events in no pathway;
  - `-l` writes the events it was given;
  - there is a per-reaction export;
  - species files carry `xml:base="http://www.reactome.org/biopax/{release}/{species dbId}#"` as the published ones do (FR-007), held per model rather than statically;
  - the validator is 6.0.0, as the baselines are.
- [x] T049 [US2] (The species files are done: all 15 against release 98's `biopax.zip`, every difference recorded in its `differences.md`, its T020, [BioPAX3Exporter#79](https://github.com/reactome/BioPAX3Exporter/pull/79). Each of a 30-event sample's files is contained in its species file, its T021, [BioPAX3Exporter#81](https://github.com/reactome/BioPAX3Exporter/pull/81).) What is left: compare the library's per-event files for this spec's sample (T001) with T004's legacy answers, by `ci/compare.py`. The two must be of one release. The legacy service reads the relational database on the beta host, at release 97 (research R4), while beta's graph is at release 98. So the library runs, from T069's image, against T032's private graph copy at the legacy database's release, unless that database has moved to the graph's (T032 says how). — #888. **It had moved:** on 7 Nov 2026 the legacy service answered release 98 (`/version` 98, its files' `xml:base` `…/biopax/98/{dbId}#`), so T004's BioPAX answers were taken again at 98 (`today.md`) and the library's came from beta's own service, through node's `.biopax`, with no private copy (research R4, T032). The two inferred events' dbIds are release 98's (`sample.md`). All 30 compared by `BioPAX3Exporter`'s `ci/compare.py`, the legacy answer as the reference: one (R-HSA-201425) the same, the other 29 differing at the root only by recorded differences, over the 30:
  - `conversionDirection` as Paxtools writes it, 7,931 a side (its T012);
  - cross-references the library writes and the legacy file lacks, 42,474 on entities and events (DOID 28,056, Mondo 14,317, SYMP 101): the graph's later data and the old converter's early return (its T011, T014, T020). No cross-reference the legacy file gives an entity is missing from the library's;
  - a name equal to the display name, 102 (its T011); an author's name in another form, 6 values in 2 events (its "Authors' names", graph-importer#10); an empty value the legacy writes, 15 ProteinReference comments and 2 RnaReference names (its T020);
  - **found here, and recorded in `contracts/differences.md`:** the legacy file gives some entities one of their cross-references twice, as two individuals of the same db and id, where the graph holds it once: 1,822 (COSMIC 881, ChEBI 615, KEGG COMPOUND 226, ClinGen 97, ClinVar 2, PubChem Compound 1). The library writes each once. An obvious bug of the old converter; `BioPAX3Exporter`'s list notes repeats in the published files (15 in human) but not this as a difference, so it is offered there.
  - Not compared, by choice: the one-event ontology comment (its T019), which the comparison does not read.
  - Content differences are recorded in `BioPAX3Exporter`'s `differences.md`, as SBML's are in `sbml-exporter`'s; this spec's `contracts/differences.md` keeps the answers' headers and errors (R6).
  - Expected differences: order and ids, EC numbers, chapter authors, the early return (R4), and the one-event file's ontology comment (T048).
  - Anything else goes to `BioPAX3Exporter`, as a fix under its spec 001 or a ticket (its T022).
- [x] T050 [US2] (The species files are done: the validator gives no error a published file lacks, its T020, [BioPAX3Exporter#79](https://github.com/reactome/BioPAX3Exporter/pull/79).) What is left: validate the sample's per-event files from the library, and the legacy service's, and record any error the library's has that the legacy's lacks. — #888. The validator 6.0.0 (`--profile=notstrict`, read by `ci/validate.py`) over T049's 60 files, 7 Nov 2026: **no library file has an error its legacy file lacks.** Errors: `multi.organism.pathway`, 175 on each side, event by event the same (in 7 pathways); and `unknown.class`, once in each legacy file and in no library file (the one-event ontology comment, which the library does not write, its T019). Warnings are the same code by code, but 100 fewer in the library's files of 3 disease pathways (`unknown.db` 97, `invalid.id.format` 2, `db.name.spelling` 1), not traced one by one.
- [x] T051 [US2] [ext] In `BioPAX3Exporter`'s CI: the validator over its output for a small fixture graph, failing on any error in the reports. — its T004 ([BioPAX3Exporter#15](https://github.com/reactome/BioPAX3Exporter/pull/15)) and T007 ([BioPAX3Exporter#27](https://github.com/reactome/BioPAX3Exporter/pull/27)).
- [x] T052 [US2] Serve the website's BioPAX through the library service in `deploy/java-library/`, as R10's amendment of 29 Oct 2026 decided: T069–T072, in that order. T071 waits for T049 and T050.
- [x] T069 [US2] The BioPAX operation in the library service, on T063's terms: — #755. `SbmlFiles` and `SbmlController` became `ExportFiles` and `ExportController`, one `ExportFiles` per export, with the conversions' cap of two shared by both. BioPAX3Exporter `main` at `64c716a` is pinned (PINS.md; `pins.spec.ts`, whose ARG pattern now allows a digit). The Dockerfile checks the jar's `kotlin-stdlib` 2.4.21 and `paxtools-core` 6.0.0. `check.sh` gains a BioPAX stage and a `SERVICE_PORT`, so it runs beside a deployment's service.
  - **Checked here:** the image built and `check.sh` passed over both fixtures: SBML's three files valid and equal to expected; five BioPAX events, one of each kind across both species, each contained and whole in its species' expected file, with the per-event base. Against beta's image, which has no BioPAX, it failed: five 404s.
  - **Measured** on a private copy of release 98's graph, in a container held to 1.5 GiB with T064's 1 GiB heap: BioPAX and SBML of Signal Transduction and Metabolism, all four asked at once. Peak 1.10 GiB, no kill. The cap converted two at once: Metabolism's pair in 156–158 s, then Signal Transduction's pair, finished at 300–310 s. Alone, a conversion of either is about 150 s, under node's 290 s. In that worst case the queued pair's readers get node's 503 ("took too long"); the service finishes and keeps the files, so a second request is answered at once. Files: BioPAX 47 MB and 41 MB, SBML 23 MB and 19 MB.
  - **Unit tests:** `ExportFilesTest` (11) and `ExportControllerTest` (8). The new ones: an export with no diagram source never fetches one; each export keeps its own files; the cap is shared, at most two at once across both; BioPAX answered as RDF, needing no diagram, with SBML's errors. From #754's review, in the same PR: node's comment on the shares, and BioPAX's 503s tested.
  - **The library from source:** the Dockerfile builds `biopax3-exporter-lib` from a pinned commit of `BioPAX3Exporter`'s `main`, with its row in `deploy/java/PINS.md` and `pins.spec.ts` following. Its graph-core must be the build already pinned, or the PR says why not. The service's pom sets `kotlin.version` to the library's: Spring Boot 2.7's dependency management would otherwise bring Kotlin's standard library down to 1.6.21 under a library compiled with 2.4. The Dockerfile's jar check `cmp`s `biopax3-exporter-lib` as it does `sbml-exporter-lib`, and requires the jar's `kotlin-stdlib` and `paxtools-core` to be the library's versions.
  - **Its operation:** `GET /biopax/{stId}` answers the library's one-event conversion, with the release's per-event `xml:base`, and 404 for an id that is not a pathway or reaction in the graph, a backstop: node decides 404 and 400 first (T070).
  - **The files** are kept on disk per release, written beside and moved into place. One id is never converted twice at the same time.
  - **Memory and time:** the worst case the limits allow, two of the largest BioPAX conversions (Signal Transduction or Metabolism, measured) and two of SBML's at once, runs within T064's heap; or a cap is shared across the operations, or the heap and limit are raised, with the measurement in the PR. The largest pathway's cold conversion stays under node's 290 s (T065).
  - **Health** reports the new pin.
  - **Checked:** unit tests, each seen failing first; and the CI job runs the image over `BioPAX3Exporter`'s fixture graph at the pinned commit, each answer contained in that commit's expected species file by its `ci/contained.py`.
- [x] T070 [US2] Node answers `/ContentService/exporter/event/{id}.biopax`, slashed form included, in `exporters-endpoints.ts`, as T065 does SBML:
  - R6's headers: `application/rdf+xml`, the download named by stable id;
  - 404 and 400 in the envelope, decided from the object's labels;
  - the body streamed;
  - its own share of 2, apart from SBML's and the deep pool;
  - 503 in the envelope when the service cannot answer, and never a fallback;
  - cached per release under spec 011.

  Tests against a stub service, each seen failing first. — #754. SBML's answer is generalised (`exportAnswer`, a format each), and `/exporter/event/{id}` answers `.biopax` from the service's `/biopax/` and `.sbml` as before. The service's address is still `SBML_SERVICE`, which names the library service for both. `parameters.ts`'s kind for the id takes `.biopax` too, so the answer is in standard form and cached per release. `biopax-export.spec.ts`, 10 tests; each of six mutants made one fail: the shares shared, an `.owl` download name, the service asked for SBML, the dispatch always SBML, a `text/plain` type, and `.biopax` out of standard form.

- [x] T071 [US2] The route, in nginx (`dev.conf` under the render budget, before its `routes.conf` include, and `local.conf`) and the dev proxy alike, as T066, once T049 and T050 are recorded. `routes.spec.ts` follows; `nginx -t` for every deployment. The release's and production's files follow when `BioPAX3Exporter` is the release's (T055), as T068 does for SBML; the route itself is every deployment's since T068 (#1489), ahead of T055. — #888. `.biopax` joins `.sbml` and `.sbgn` in `dev.conf`'s location (under the render budget, before the `routes.conf` include), in `local.conf`'s and in the dev proxy's; `.biopax.pdf` stays Java's. `routes.spec.ts`'s beta-alone block takes three BioPAX URLs (a stable id, a versioned one slashed, a dbId), and fails on each without the `dev.conf` change and without the proxy's; `nginx -t` passes for dev, release and production. Not deployed here.
- [x] T072 [US2] Check on beta, before and after the switch, over the sample, as T067:
  - statuses, headers and errors as R6 decided (`application/rdf+xml`, the download named by stable id, 404 and 400 in the envelope), against `contracts/differences.md`'s BioPAX rows, since the legacy service's differ on purpose;
  - each body contained in the library's own species file at beta's graph's release (made by the library's command line on a private copy at that release, as `BioPAX3Exporter`'s T020 did; human took 15 min 44 s there, [BioPAX3Exporter#77](https://github.com/reactome/BioPAX3Exporter/pull/77)), by `ci/contained.py` as T069's CI does. Not the published `biopax.zip`, which differs from the library's files by the differences `BioPAX3Exporter` records (the bodies are compared with the legacy answers in T049, not here);
  - the largest pathway's time, cold and cached, and the service's memory.

  Checked 28 Nov 2026, after the switch (#888 had already been deployed, so there was no "before" left to measure), through beta's own nginx, one request at a time with a pause between: the sample's 29 ids, a dbId (`69620`), a versioned id (`R-HSA-69620.3`), the slashed form, an id nothing has (`R-HSA-0`), and two that are no event (a SimpleEntity, `R-ALL-29358`, and a Summation by dbId, `9626065`), each looked up on beta first.
  - **Answers:** all 29 and both other id forms are 200, `application/rdf+xml;charset=UTF-8`, downloaded as `{stId}.biopax` (the dbId and the versioned id as `R-HSA-69620.biopax`), each a well-formed `rdf:RDF` document. The slashed form is a 301 to the unslashed one, as `.sbml`'s is.
  - **Errors:** the envelope, as R6 decided: 404 `NOT_FOUND` "Identifier 'R-HSA-0' not found"; 400 `BAD_REQUEST` "The identifier '…' does not correspond to a pathway or reaction" for both non-events. They also carry `Content-Disposition: inline;filename=f.txt`, which `.sbml`'s and `.sbgn`'s errors do not. That is Spring's guard against a reflected download, as node copies it (`downloadGuard`, `server.ts`): Spring trusts `.sbml` and `.sbgn` as XML types and not `.biopax`, so Java would mark these errors the same way, if it had the URL.
  - **Containment:** not run again. `BioPAX3Exporter`'s T021 ([#81](https://github.com/reactome/BioPAX3Exporter/pull/81)) showed every one of this sample's per-event files contained in its species file at release 98. Between #81's merge and the pinned commit `64c716a`, the library's main sources did not change (only its tests, command line, CI and POM). T069's CI (`check.sh`) checks on every run that the service image's answers are contained in the expected species files. A fresh human species file (about 16 minutes of load on the shared graph) would show nothing those two checks do not.
  - **Time:** Metabolism (`R-HSA-1430728`, 40.8 MB), not in the service's cache, took 169.5 s, inside the 290 s budget T067 used for SBML. From the cache, the largest answers took 0.26 s (Signal Transduction, 47.5 MB) and 0.43 s (`R-HSA-1643685`, 73.3 MB); every other id took 12–110 ms.
  - **Memory:** the library service at 822 MiB of its 1.5 GiB limit after the run.

- [x] T073 [US1] [US2] The library service on Maven Central releases (research R10: "once it is published, that build stage goes and the service's pom names the published version"): `sbml-exporter-lib` 3.0.0 and `biopax3-exporter-lib` 0.0.1, on reactome-parent 1.0.8 and graph-core 3.1.0, all from Central; the Dockerfile builds nothing from source, and the pom names no repository but Central. Before it merges, both releases are published, and the service built on them answers this spec's sample (T001) and a wider set of events the same as the pinned service it replaces, byte for byte but for SBML's time of making: so T067's and T072's checks hold unchanged. — #1176. Published 3 Dec 2026 (sbml-exporter#122, BioPAX3Exporter#111). On beta, 123 events, the sample among them, and both error forms: all 246 answers the same, statuses, headers and bodies, but for SBML's time of making and BioPAX's `conversionDirection` in the ontology's form (BioPAX3Exporter#99). One SBML file differed otherwise: beta's cached file from an earlier pin. So the cache is now kept per library version as well as per release.

- [ ] T053 [US2] Replace #634's Tomcat location for the legacy path with node's 301, resolving the dbId and redirecting to the stable-id URL (`/ContentService/exporter/event/{stId}.biopax`):
  - in `deploy/nginx/dev.conf`, `routes-core.conf` and the dev proxy, with `routes.spec.ts` and `serve-prod.spec.ts` following;
  - rebuild beta's nginx and check both link forms.
- [x] T054 [US2] Point the site's two BioPAX links (the download tab and the detail download bar) at `/ContentService/exporter/event/{stId}.biopax`:
  - delete `RESTFUL_API`;
  - update the e2e tests, `RELEASE-TESTING.md` and `CURATOR-REPORT.md`.

  A site rebuild on beta needs the user's OK.

  — #1195. Both links point at `/ContentService/exporter/event/{stId}.biopax` and name the file `{stId}.biopax`, and `RESTFUL_API` is gone. `downloads.spec.ts` asserts the content service's export by stable id: it failed on main and passes here. The user asked for this on 5 Dec 2026.

**Checkpoint**: BioPAX Level 3 needs no relational database for the website, and the exporter is proven for the release.

---

## Phase 6: User Story 4 — The release, without the relational database for these formats (Priority: P3)

- [ ] T055 [US4] [ext] With the release's maintainers: the Level 3 step moves from `release-download-directory`'s Pathway-Exchange converter to `BioPAX3Exporter`, keeping `biopax.zip`'s name and layout, after a full dry run compared as in T049.
- [x] T056 [US4] Level 2: decided with the user on 24 Oct 2026. `biopax2.zip` is no longer produced, and the decision is recorded in spec.md's edge cases. With the release's maintainers, the Level 2 step is turned off when the Level 3 step moves (T055). — #646
- [ ] T057 [US4] [ext] With the release's maintainers: `sbml-exporter`'s release run moves to the graph-only command line (T040), after T041.
- [ ] T058 [US4] Record in research.md R9 what is left for whoever retires `release-download-directory`:
  - its other relational steps, and those `data-export` already makes from the graph (recorded 4 Nov 2026);
  - what in `sbml-exporter` (its relational half) and the legacy service can go once nothing calls them.

---

## Phase 7: Polish and cross-cutting

- [ ] T059 [P] Close #631 and #632. Update `specs/006-content-service-to-node/tasks.md` Phase 9 and `specs/010-java-services` for the two exports, which are no longer the Java ContentService's.
- [ ] T060 [P] Check the success criteria and record the result here.

---

## Dependencies and execution order

- **Phase 2** blocks the stories.
  - T028 comes before any **[ext]** task in an exporter, and T029 before any that depends on graph-core. In the event graph-core was pinned ahead of T029, by commit, for the library service (T063 says why), and T036, T038 and T042 ran on that pin; T029 still records the agreement.
  - T030 and T031 come before any comparison.
  - T032 and T033 come before the comparisons that use them.
- **SBML (US1):** T036 → T037 → T038 → T039 → T040 → T041. T042 follows T036. T063 → T064 → T065 → T066 → T067 → T068 (once FR-009's open differences are settled); T066 needs T030, T039, T037's whole-sample run and every file's validity (FR-009 on beta).
- **BioPAX (US2):** T045–T048 are done in `BioPAX3Exporter`. T049 and T050 needed T069's service at the legacy database's release, beta's own once that database moved to 98 (7 Nov 2026); T072 needs a T032 copy at beta's release for the library's own species file. T052 is T069 → T070 → T071 → T072; T071 needs T049 and T050, and spec 010's repository is not a prerequisite. T053 and T054 follow T052.
- **US4:** T055 after T049. T057 after T041.
- **The libraries:** T061 comes before the website's switches (T066, T052). `sbml-exporter`'s half is done (its T022, sbml-exporter #58–#63), and T066 went ahead on it, on beta only; `BioPAX3Exporter`'s is done too (its T009, #31).

## Parallel opportunities

- T030 and T031; T032 and T033.
- The SBML work (Phase 4) and the BioPAX content work (T045–T048), once the issues are agreed.

## Implementation strategy

1. **The issues first.** Nothing in either exporter changes before its maintainers agree.
2. **SBML first.** It has an exact reference and an existing graph-only converter.
3. **BioPAX second.** Its exporter was built and proven in its own spec 001, against the release's own `biopax.zip`; the website's part is T069–T072.
4. **Every switch after its proof:** the website's and the release's alike (FR-009).
