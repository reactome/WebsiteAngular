# Tasks: The Java side of Reactome's services

> **Amended by [spec 015](../015-graph-exports/tasks.md) (25 Oct 2026):** the library service is started in this repository, in `deploy/java-library/`, with SBML as its only operation (spec 015 T062–T067), while its own repository waits for T001. T011, T014, T016–T018 build on it, and it moves there when that repository exists. T012, T013, T015 (copying content-service's classes) and the event PDF stay for that repository, under its AGPL licence.

**Input**: [spec.md](spec.md), [plan.md](plan.md), [research.md](research.md), [data-model.md](data-model.md), [contracts/](contracts/), [quickstart.md](quickstart.md)

**Tests**:

- **Required.** The constitution (III) asks for every behaviour to be shown failing before it is trusted. Each test task below is run against the unfixed state (a misroute, a fallback, a deliberately altered candidate) and seen to fail, and the PR says so.

**Conventions**:

- **[EXT]** marks a task that needs people outside this repository: the owners of another Reactome repository, or access to the production logs. Raise it and record the answer here; do not work around it.
- **Paths:** paths are this repository's, unless a task names the new library-service repository (called `<library repo>` here until its owners name it).
- **Settings:** host-specific settings come from the deployment's environment, never from either repository.
- **Ticking:** the PR that completes a task ticks it here with its number (CLAUDE.md).

## Format: `- [ ] T### [P?] [US#?] Description`

---

## Phase 1: Setup

- [ ] T001 [EXT] Ask the Reactome organisation's owners to create the library-service repository, licensed AGPL-3.0 (research R2), and record its name in this file and in `plan.md`
- [ ] T002 [EXT] Ask the owners of `reactome/content-service` and `reactome/analysis-service` to merge the deployed branches (`7b9eceb` on `add-content-page-endpoints`; `9b147e1`, PR #25). The pins stay on these commits either way (research R1).
- [x] T003 [P] Record the pinned commits of research R1 in one place, `deploy/java/PINS.md`, each with the reason it is pinned and how it was verified (byte comparison of classes) — #505

---

## Phase 2: Foundational (blocks Stories 2 and 3)

**Purpose**: the routing tests know three outcomes and read every file that routes, and the parity harness exists.

### Tests first

- [x] T004 Extend `deploy/nginx/routes.spec.ts`: — #505
  - parse `deploy/nginx/common/routes.conf` as well as `routes-core.conf`, in nginx's order;
  - classify each `proxy_pass` as node, Java service or Tomcat;
  - assert that no URL in node's endpoint samples or the proxy-order node list reaches a Java service or Tomcat.
  - Show it failing by adding a location that sends a node URL to Tomcat.
- [x] T005 Add a test in `deploy/nginx/routes.spec.ts` that an exporter address routed away from Tomcat keeps the exporter location's rate limit. Show it failing with a `routes-core.conf` location for `/ContentService/exporter/event/` (research R6 trap). — #505

### Implementation

- [x] T006 Create the parity harness in `tools/java-parity/`, per research R7: — #507
  - same request to a reference and a candidate, same Host;
  - compare status, a fixed header set and the SHA-256 of the body;
  - per-class normalisers, declared in `tools/java-parity/normalisers.ts`;
  - JSON report of identical, different and both-error counts, with no bodies or token values in the output.
- [x] T007 Add a self-test to `tools/java-parity/parity.spec.ts`. Two stub servers that differ in one byte must report a difference; identical stubs must not. Show it failing with the comparison disabled. — #507
- [ ] T008 [P] (With the first PDF comparison: it needs `qpdf` in a container. T030 is on hold, so that is T035's analysis-report PDFs.) Add the PDF normaliser to `tools/java-parity/normalisers.ts`:
  - `qpdf --qdf --object-streams=disable --static-id`, run in a throwaway container;
  - mask CreationDate, ModDate and the cover-page date.
  - Test it in `tools/java-parity/parity.spec.ts`: two PDFs differing only in those fields compare equal, and a PDF with a changed body does not.

**Checkpoint**: routing tests know three outcomes; the harness detects a one-byte difference.

---

## Phase 3: User Story 1 — the split is recorded (P1)

**Goal**: every published operation has one home and a reason.
**Independent test**: [quickstart](quickstart.md#story-1-the-split-is-recorded).

- [x] T009 [US1] Record all 137 published operations with home and reason in `specs/010-java-services/contracts/operation-homes.md` — #504
- [ ] T010 [US1] Add `specs/010-java-services/check-operation-homes.mjs`, which compares `contracts/operation-homes.md` against a freshly fetched API description of both services and fails on a missing, extra or duplicated operation. Show it failing by deleting one row.

---

## Phase 4: User Story 2 — the Java library service (P2)

**Goal**: the 13 Java-homed ContentService operations answer from a service built from Reactome's libraries at pinned commits, through node, byte-identical to today.
**Independent test**: [quickstart](quickstart.md#story-2-the-java-library-service).
**Depends on**: T001 (repository), Phase 2.

### The service (in `<library repo>`)

- [ ] T011 [US2] Scaffold the Spring Boot application in `<library repo>`, with Java 11 bytecode, an executable jar, and a health endpoint reporting the pinned library commits. It runs on JDK 17 (spec 015 R10).
- [x] T012 [US2] **Superseded by spec 033** (the PSICQUIC queries ported to node, not kept in the library service; #1140). Copy, unchanged, content-service's PSICQUIC controller and manager, and the `Interactors` JSON models, into `<library repo>`. Each file names its source commit (`7b9eceb`).
- [x] T013 [US2] **Superseded by spec 033** (the uploads and tokens ported to node, the token store converted to JSON, not kept in the library service; #1156). Copy the upload and token controllers, `CustomInteractorManager`, `TupleManager` with its Kryo set-up, and the store's LRU checker into `<library repo>`. Pin interactor-core 1.1.5 and Kryo 5.3.0 and freeze them, with a comment saying why: old tokens stop reading if either changes.
- [ ] T014 [US2] Copy the SBML, SBGN and event-PDF exporter controllers, `ExportManager` and its cache into `<library repo>`. Exclude Aspose.Slides from diagram-exporter (research R8). **SBML (spec 015, 24 Oct 2026):** the operation uses `sbml-exporter`'s fixed graph-only converter with its layout from the diagram files, not the relational converter, so the service needs no relational database for it. The service also gains a BioPAX Level 3 operation through `BioPAX3Exporter` (spec 015 R10). **SBGN and the event PDF:** on hold (5 Nov 2026), as T028–T031. _Where the four exports went (28 Nov 2026): SBML (spec 015 #660, #666) and BioPAX Level 3 (#754, #755) are served by the library service in `deploy/java-library/`; SBGN by node's own exporter (T028, T029); the event PDF by `pdf-export` (T030, T031). None is left for `<library repo>`; this task stays open only for `ExportManager`'s cache, if the library repository is ever made._
- [ ] T015 [US2] Copy content-service's exception-to-status mapping (its error envelope) into `<library repo>`, so error bodies are Java's
- [ ] T016 [US2] Read every setting at run time, from system properties or environment, in `<library repo>`. None is baked in; startup fails clearly when one is missing.

### The image and deployment (this repository)

- [x] T017 [US2] Create `deploy/java-library/Dockerfile`: a multi-stage build that builds each pinned Reactome library from its commit (`deploy/java/PINS.md`) and then the service. It builds on JDK 17, targeting Java 11 where a library does, and runs on JDK 17 (spec 015 R10). Run as a non-root user. — spec 015 T063, #660: built in this repository from `deploy/java/PINS.md` (`pins.spec.ts` checks the two agree), on JDK 17, running as the `library` user.
- [ ] T018 [US2] Add the `java-library` service to `docker-compose.yml`:
  - loopback only;
  - heap and memory limit from research R3: 1 GiB heap, 1.5 GiB limit;
  - volumes per `data-model.md`: overlay-token store read-write, analysis tokens read-only, export cache read-write, release files read-only;
  - the JVM's timezone and locale equal to Tomcat's (research R7, SBML dates);
  - a health check.

  _Done for the operations it has, SBML and BioPAX (spec 015 T064, #664): loopback only, the 1 GiB heap within 1.5 GiB, the export cache, and a health check. The overlay-token store is node's, not this service's: the uploads and tokens went to node with spec 033 US2 (T013, T026 and T027 superseded, #1156); the analysis-token volume, which was to come with them, waits for an operation that needs it._

- [x] T019 [US2] Add `java-library` to `deploy/nginx/test-config.sh`'s neighbours, if nginx names it. Confirm `nginx -t` still passes for every deployment. — Nothing to add: nginx never names the library service; node is its only client (`docker-compose.yml`), and `nginx -t` passes for every deployment in CI.

### Node's pass-through: tests first

- [ ] T020 [P] [US2] Write `tools/content-node/java-pass-through.spec.mjs` from [contracts/pass-through.md](contracts/pass-through.md), against a stub Java server. The cases:
  - method, path and query unchanged (a matrix parameter never reaches it: spec 006 T008);
  - a streamed body over 10 MB arrives whole;
  - Host unchanged and X-Forwarded-For appended;
  - hop-by-hop headers dropped;
  - response headers and bytes unchanged, gzip included;
  - stub down gives 503 in ContentService's envelope;
  - no headers within the timeout gives 504;
  - a failure after headers truncates the response;
  - a client disconnect aborts the upstream request.
  - Show them failing before T022.
- [ ] T021 [P] [US2] Write a disjointness test in `tools/content-node/java-pass-through.spec.mjs`: no pass-through pattern matches any node endpoint sample or proxy-order node URL, and node holds no Tomcat address. Show it failing with an overlapping pattern.

### Node's pass-through: implementation

- [ ] T022 [US2] Implement `tools/content-node/java-pass-through.mjs` with `node:http` and `stream.pipeline`, one keep-alive agent per service, and no new package. Mount its table first in `app()` in `tools/content-node/service.mjs`.
- [ ] T023 [US2] Make content-node's shutdown in `tools/content-node/service.mjs` drain in-flight requests within a bound, and set the matching `stop_grace_period` in `docker-compose.yml`. Test that a request in flight completes across a stop.

### Parity, then cutover, one address group at a time

Each cutover is one PR. It adds the group's patterns to node's table, one nginx location per address in `deploy/nginx/common/routes-core.conf` (exporters: inside `routes.conf`'s rate-limited location), and the same in `proxy.conf.js` and `projects/website-angular/src/scripts/proxy-order.spec.ts`.

- [x] T024 [US2] **Superseded by spec 033** (the PSICQUIC queries ported to node, not kept in the library service; #1140). Run PSICQUIC parity: paired simultaneous requests against the running server and the candidate, plus a reference-against-reference pair, over every active resource from node's `/interactors/psicquic/resources` and error cases. Record the report.
- [x] T025 [US2] **Superseded by spec 033** (the PSICQUIC queries ported to node, not kept in the library service; #1140). Cut over the PSICQUIC queries (4 operations). Check on the deployed site that a PSICQUIC overlay draws interactors through node.
- [x] T026 [US2] **Superseded by spec 033** (the uploads and tokens ported to node, the token store converted to JSON, not kept in the library service; #1156). Run token and upload parity:
  - read every existing overlay token through both sides, from a read-only copy of the store; report counts only;
  - send uploads (tuple content, form, URL; a PSICQUIC URL on loopback) to a reference container and the candidate, each with a throwaway store;
  - compare the bytes, then have each side read the other's files.
- [x] T027 [US2] **Superseded by spec 033** (the uploads and tokens ported to node, the token store converted to JSON, not kept in the library service; #1156). Cut over uploads and tokens (5 operations). Check on the deployed site that a shared overlay link opens, and that a fresh upload's token reads back after a restart.
- [x] T028 [P] [US2] Run SBGN parity: a byte comparison over a sample of pathways and reactions, with the candidate's timezone and locale equal to the reference's. SBML's proof is spec 015's comparison (its T037 and T039), since its body is no longer Java's relational answer. **On hold (5 Nov 2026):** SBGN is to follow SBML's pattern instead, one exporter for the bulk file and the website (the amendment at the top of spec.md). **Closed, superseded (7 Nov 2026):** SBGN is sbgn-exporter's, answered by node (#862); a byte comparison with Java cannot work, its output not being the same twice (sbgn-exporter research R3), so its comparison is by meaning with declared differences.
- [x] T029 [US2] Cut over SBGN (1 operation), inside the exporter's rate-limited location. Check on the deployed site that the download button returns the file through node. SBML is cut over by spec 015 (its T062–T067). **On hold (5 Nov 2026):** SBGN is to follow SBML's pattern instead, one exporter for the bulk file and the website (the amendment at the top of spec.md). **Closed, superseded (7 Nov 2026):** SBGN is sbgn-exporter's, answered by node (#862); a byte comparison with Java cannot work, its output not being the same twice (sbgn-exporter research R3), so its comparison is by meaning with declared differences.
- [x] T030 [US2] Run event-PDF parity with the PDF normaliser, including requests with an analysis token. **On hold (5 Nov 2026):** the event PDF is to be answered by `pdf-export`'s single-event service instead (the amendment at the top of spec.md). **Closed, superseded (7 Nov 2026):** the event PDF is pdf-export's, answered by node through its single-event service (spec 006 T100, #882); its PDF is not Java's, so its comparison is by meaning in pdf-export, with declared differences.
- [x] T031 [US2] Cut over the event PDF (1 operation). Check on the deployed site that the PDF download works. **On hold (5 Nov 2026):** the event PDF is to be answered by `pdf-export`'s single-event service instead (the amendment at the top of spec.md). **Closed, superseded (7 Nov 2026):** the event PDF is pdf-export's, answered by node through its single-event service (spec 006 T100, #882); its PDF is not Java's, so its comparison is by meaning in pdf-export, with declared differences.
- [ ] T032 [US2] Fail the Java service on purpose on the deployed site: stop `java-library` and check every cut-over address answers 503 in the envelope while node's own pages are unaffected. Start it again.
- [ ] T033 [US2] Adversarial review, CI, merge and deploy for each PR above. Tick T011–T032 with their PR numbers.

**Checkpoint**: 12 of the 13 Java-homed operations answer from the library service. The events hierarchy stays on Tomcat (research R3).

---

## Phase 5: User Story 3 — AnalysisService from this deployment (P3)

**Goal**: AnalysisService runs unchanged from its pinned commit in its own container, routed by nginx.
**Independent test**: [quickstart](quickstart.md#story-3-analysisservice).
**Depends on**: Phase 2. It can start in parallel with Phase 4's cutovers.

### Tests first

- [x] T034 [US3] **Replaced by spec 040's corpus** (`tools/analysis-gateway/replay/corpus/`,
      spec 040 T006, research R1): that corpus is this task's, and spec 040's harness
      replays it, so this task is ticked with it (spec 040 T006, #1525). The plan below
      is kept as it was written.
      Build the replay corpus in `tools/java-parity/analysis-corpus/`:
  - the 11 example submissions from `projects/pathway-browser/src/assets/data/analysis-examples/`;
  - the request shapes seen in `e2e/har/`: projection, interactors, disease, sort, page size, resource, species comparison, token follow-ups, downloads;
  - no `/identifiers/url` call except to loopback.
  - Show the harness reporting a difference when the candidate is altered, for example a different page size.
- [ ] T035 [P] [US3] Add the analysis normalisers to `tools/java-parity/normalisers.ts`: remove `summary.token`, compare `result.json.gz` decompressed, and apply the PDF normaliser plus the token to report PDFs. Test each.

### Implementation

- [x] T036 [US3] Create `deploy/analysis/Dockerfile`: build `reactome/analysis-service` at `9b147e1`, with analysis-core at `74e3ffe` and analysis-report at `67062e7` built from source, Aspose excluded, JDK 11, non-root. Done by spec 040 T005a (#1529), with the commits as build arguments.
- [ ] T037 [US3] Add the `analysis` service to `docker-compose.yml` (its settings are spec 040 T005a's `analysis-java` service, #1529, under the `analysis-candidate` profile; ticked when the service T040 routes to runs with them):
  - loopback only;
  - 3 GiB heap and about 4 GiB limit (research R3);
  - volumes: the release's analysis data read-only (one file), tokens read-write, export temp on tmpfs, release files read-only;
  - settings at run time;
  - a health check.
- [ ] T038 [US3] Run analysis parity against the running server:
  - the reference and the candidate each get their own writable token folder, never a shared one;
  - first submission compared with first;
  - follow-ups use each side's own token.
  - Record the report.
- [ ] T039 [US3] Read a sample of at least 100 existing analysis tokens through the candidate, from a read-only copy of the token store, and compare with the running server (SC-003). Report counts only.
- [ ] T040 [US3] Route `/AnalysisService/` to the `analysis` container in nginx (`deploy/nginx/common/routes-core.conf`), and in `proxy.conf.js` for the dev server, keeping the existing rate limits. Extend `deploy/nginx/routes.spec.ts` with its outcome.
- [ ] T041 [US3] Check on the deployed site: run an analysis from the Pathway Browser, reopen it by its token, download the CSV and the report, and see the requests answered by the new container
- [ ] T042 [US3] Move the events hierarchy:
  - either load the analysis data in `java-library`, raising its budget to research R3's 3 GiB heap now that Tomcat's copy is gone;
  - or use a per-release sizes file, if the team prefers.
  - Then run parity per main species, cut over, and check the events tree on the deployed site.
- [ ] T043 [US3] Adversarial review, CI, merge and deploy for each PR above. Tick T035–T042 (T034 was ticked by spec 040 T006, #1525,
      whose corpus replaces it).

**Checkpoint**: both Java services answer everything homed in them; Tomcat answers only what is not yet moved.

---

## Phase 6: User Story 4 — the shared application server switched off (P4)

**Goal**: Tomcat answers nothing and is switched off, reversibly.
**Independent test**: [quickstart](quickstart.md#story-4-tomcat-off).
**Depends on**: Phases 4 and 5, and the node ports of spec 006 for every operation homed in node.

- [ ] T044 [EXT] [US4] Measure each of the nine other Tomcat webapps' use from the production access logs over at least 30 days: request counts by path prefix and referrer domains, never client addresses. Record only the aggregates in `specs/010-java-services/webapp-inventory.md`.
- [ ] T045 [US4] Decide a home or a retirement for each of the nine (FR-020), with the team, in `specs/010-java-services/webapp-inventory.md`. Partner-embedded widgets and the search no-result report service are known to be in use.
- [ ] T046 [US4] Implement each decision from T045 as its own task (to be added here when decided)
- [ ] T047 [US4] Write a test in `deploy/nginx/routes.spec.ts` that no location reaches Tomcat. Show it failing while any prefix still does.
- [ ] T048 [US4] Point the `/ContentService/` and `/AnalysisService/` prefixes away from Tomcat in `deploy/nginx/common/routes-core.conf`. Keep one commented, ready-to-restore location per address for rollback (FR-013, FR-014). (`/ContentService/`'s is done by spec 033 T027, #1491, its rollback commented beside it; `/AnalysisService/` remains.)
- [ ] T049 [US4] With Tomcat stopped, run the end-to-end suite, the release checks, and a call to every published operation with a valid example. All pass (SC-004).
- [ ] T050 [US4] Prove one-address rollback: route one address back to a restarted Tomcat, check only it moves, then restore it (SC-005)
- [ ] T051 [EXT] [US4] Keep Tomcat installed but unrouted through one Reactome release, then switch it off at the host

---

## Phase 7: User Story 5 — one definition of the analysis result (P5)

**Goal**: the site's analysis types are checked against real results.
**Independent test**: [quickstart](quickstart.md#story-5-analysis-result-types).
**Depends on**: real recorded answers. Brought forward on 19 Oct 2026 (the maintainer: types now, to catch unintended behaviour), so it does not wait for T038's corpus: the end-to-end recordings' AnalysisService answers, plus `tools/analysis-types/recorded/`, real answers for the kinds of analysis the recordings never run (expression with interactors, gene names, metabolites), made by `tools/analysis-types/record.ts` from the site's own example files. T038's corpus joins them when it exists.

- [x] T052 [US5] Write a test that checks every recorded result against the site's analysis result type (projects/pathway-browser's analysis model): `tools/analysis-types/analysis-model.spec.mjs` compiles each answer as a value of the type the site reads it as, with the project's compiler options, so an undeclared field, a missing required one or a wrong kind fails. Shown failing by removing a field the site reads from one recorded result, by an undeclared field, and by four mutations of the model; `summary.type` is typed `Type | string` on purpose (an unknown type degrades rather than breaks), so a separate test checks every recorded type is in `Analysis.TYPES`. — #540. **Not yet covered:** GSA results (`GSA_REGULATION`, `GSA_STATISTICS`, `GSVA`, with `gsaMethod`/`gsaToken`), read through the same `token/{token}`: no recording has one, and none is to be made by running GSA. A stored GSA result on our own service, read by its token, would close it.
- [ ] T053 [US5] Make the site's analysis model the one definition: checked against the recordings (T052); `analysis.service.ts` already aliases it rather than copying. The first run found `summary.sampleName` absent from a species comparison, typed as always present; it is optional now (its one reader already guarded it). Run the type check and the end-to-end suite.

---

## Phase 8: User Story 6 — analyses wait their turn (P3)

**Goal**: a gateway in this repository admits a few computations at a time in front of the AnalysisService, and passes everything else through unchanged (research R12).
**Independent test**: a burst larger than the limit: the first answered in their usual time, the rest in order, none past the edge's limit.
**Depends on**: nothing. It fronts Tomcat's AnalysisService now and its container (Phase 5) later, by changing one upstream address.

- [x] T059 [US6] Write `tools/analysis-gateway/gateway.spec.mjs` against a stand-in AnalysisService, and show it failing first. It covers: — #539
  - a computation beyond the limit waits and is answered in arrival order;
  - one beyond the waiting list, or past the longest wait, gets 503 with Retry-After in the service's error format and is never run;
  - stored results, downloads and metadata never wait;
  - a waiting request whose reader leaves is never run;
  - every passed-through answer is byte-identical, status and headers included;
  - large uploads and downloads stream through.
- [x] T060 [US6] Write `tools/analysis-gateway/gateway.mjs`. Which requests compute is decided by method and path (FR-021), each lane with its own limit (analyses 4; reports 1), and every setting comes from configuration. It has a `/health` with the queue's state. Make T059 pass, and catch a mutation of each rule. — #539
- [x] T061 [US6] Add the gateway to `docker-compose.yml`: loopback only, its upstream the AnalysisService address. Route `/AnalysisService/` in `deploy/nginx/common/routes-core.conf`, and the dev proxy, to it. Make the routing test (`deploy/nginx/routes.spec.ts`) know the new upstream, failing first. Run `deploy/nginx/test-config.sh`. The `analysis` upstream keeps its name, so the routes and the routing test are unchanged. Only beta's `dev.conf` points it at the gateway (127.0.0.1:4350); the other environments follow when the gateway runs there. — #539
- [x] T062 [US6] Measure on this host, with the site's example data and nothing sent outside: the burst of research R12 through the gateway, and a stored result read during it. Record the timings in R12. — #539
- [x] T063 [US6] Have the site say "the service is busy, trying again" on a 503 with Retry-After, and retry once after the time it names. Test it in the site's analysis service, failing first. — #539
- [x] T064 [US6] Review, CI, merge, deploy to beta. Check with `curl --resolve` that an analysis, a stored result and a download pass through unchanged, and that `/health` shows the queue. — #539, deployed 19 Oct 2026 after two reviews: an analysis took a lane place; a stored result, its not-found list and both downloads (CSV and JSON) were byte-identical through the gateway and direct, and `/health` showed the lanes and the counts (1 admitted, 4 passed). Ticked in #540, after the merge.
- [x] T065 [US6] A share per client (review of 20 Oct): with places scarce, one address keeping a lane and its waiting list full had everyone else refused. A client -- nginx's X-Real-IP, an IPv6 one by its /64 -- has at most `PER_CLIENT` (8) computations running or waiting; beyond that, one that would have to wait is refused, while one that finds a place free still runs, so a class behind one address is not refused by an idle service. Each rule shown failing by mutation. — #574
- [x] T066 [US6] The analysis report PDF to pdf-export (pdf-export spec 002 T018 and T021, research R6): the gateway sends `GET` (and `HEAD`) `/AnalysisService/report/…` to pdf-export, a second upstream (`REPORT_UPSTREAM`), not queued (the report lane and `REPORT_LIMIT` gone); a client's reports in flight count towards `PER_CLIENT`, refused past it, and a reader who leaves gives its place back; pdf-export is told the client in `X-Reactome-Client`, set to the gateway's `clientOf` over anything the request sent; pdf-export unreachable is `503` in the analysis service's JSON form. Everything else still goes to the AnalysisService. nginx sets `X-Reactome-Client` from the client's address on `/AnalysisService/`, and `deploy/nginx/test-config.sh` runs each deployment's image to show a request naming another client is still named by its address. pdf-export pinned to `55cde47` (its T020 replay, T026, T027), its working folder a `tmpfs`, still on loopback. The "PDF Result" button opens the report's address in a new tab. Each rule shown failing; pdf-export's errors through the gateway compared with the AnalysisService's on this host for T001's error cases; `documentation/declared-differences.md` updated. Deployed by the user. — #960

---

## Phase 9: Polish and side findings

- [x] T054 [P] Set `client_max_body_size` in `deploy/nginx/local.conf` to match the other deployments (64 MB), so local uploads over 1 MB are not refused. Test it with `deploy/nginx/test-config.sh`. — #508
- [x] T055 [P] Declare the proxy package that `projects/website-angular/src/scripts/serve-prod.js` uses in `package.json` (it is only present as a dev-only transitive dependency), and check the lockfile changes only that entry — #508
- [ ] T056 Update `specs/006-content-service-to-node/tasks.md` Phase 9 rows with the PR that moved each Java-homed operation, as each moves
- [ ] T057 Update the curator-facing documents if any reader-visible behaviour is touched by a cutover (constitution: Development Workflow)
- [ ] T058 [EXT] Decide the analysis report's species overview figure. The PDF report embeds the retired Fireworks image, drawn by Java's fireworks-exporter; the site's overview is now the Reacfoam (Voronoi) map. Showing that in the report needs analysis-report changed upstream (its owners) or the figure supplied to it.

---

## Dependencies and order

- **Setup (T001–T003)** first. T001 blocks Phase 4's service work. T002 does not block anything.
- **Foundational (T004–T008)** blocks Phases 4 and 5.
- **Story 1** is done in this PR except T010, which is independent.
- **Story 2 (Phase 4) and Story 3 (Phase 5)** can run in parallel after Phase 2. The events-hierarchy move (T042) waits for both and for AnalysisService's cutover.
- **Story 4 (Phase 6)** waits for Phases 4 and 5 and for spec 006's node ports.
- **Story 5 (Phase 7)** waits for T038.
- **Within each cutover:** parity first, then the routing change, then verification on the deployed site.

## Parallel opportunities

- T003 alongside T001 and T002.
- T020 and T021 (pass-through tests) alongside T011–T016 (the service, in another repository).
- T028 (SBGN parity) alongside T026 (token parity); T028 is on hold (5 Nov 2026).
- T034–T037 (AnalysisService build and corpus) alongside Phase 4's cutovers.
- T054 and T055 at any time.

## Implementation strategy

1. **MVP:** Phase 2 and Story 2's first group, PSICQUIC (T004–T008, T011–T025). It proves every part of the pattern on the smallest, most self-contained operations: building from pinned commits, the pass-through, parity, and a reversible cutover.
2. **Then** tokens and uploads, the exporters, AnalysisService, the events hierarchy, and Tomcat off, each a separately deployable and reversible step.
3. **Any step that fails parity is not routed.** The address stays on Tomcat until the difference is fixed or declared with its rule.
