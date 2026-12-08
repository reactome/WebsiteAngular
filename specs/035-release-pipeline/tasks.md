# Tasks: The release pipeline

**Input**: Design documents from `specs/035-release-pipeline/`

**Prerequisites**: [plan.md](plan.md), [spec.md](spec.md), [research.md](research.md),
[data-model.md](data-model.md), [contracts/](contracts/), [quickstart.md](quickstart.md)

**How each task is done**: one pull request per task, its own adversarial review, every
new check **seen failing first** (constitution III; each task names its red run), and
`tasks.md` ticked with the PR number in the same pull request. Public repository: no host,
address, server path, bucket, account, key, person or internal process (FR-025); T001's
check holds it.

**Who does it**: **[server]** tasks are done by the release server's operator, on the
servers or in Jenkins; **[owner]** tasks need the project's owner or the AWS console (access
rules, roles). Either kind is ticked with what was done, never with the server's details or
figures, which stay in the operator's notes. Every other task is done in this repository.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: can run in parallel (different files, no dependency on an unfinished task)
- **[Story]**: US1–US6 (spec.md)

**Phase order** follows what each story needs, not only its priority: the key (US6) and
the shared host (US5) come before the first release to dev (US1) can be rehearsed.

---

## Phase 1: Setup

- [ ] T001 Extend `SCANNED` in `deploy/release-server/public.spec.ts` with `specs/035-release-pipeline`, `deploy/release`, `tools/load-test` and `tools/release-check/smoke.ts` (and its spec), so every file this spec adds is held to spec 032's allowlist (FR-025, SC-007). Seen failing: a made-up host name (one ending in `.internal`) planted in `specs/035-release-pipeline/spec.md` is reported; removed again before the commit.
- [ ] T002 [owner] Relay research.md's open questions (OQ1–OQ12) to the release server's operator, and mark each answered in research.md by its number only ("OQ1: answered, see the operator's notes"); where an answer changes a decision, change the decision in research.md in the same PR, in public terms.

---

## Phase 2: Foundational (blocks every story)

**Purpose**: the pieces every story uses, with no change to what beta serves.

- [ ] T003 Make every loopback port in `docker-compose.yml` a setting with today's value as its default (the site 4200, render 4310, MCP 4320, the analysis gateway 4350, java-library 4360, pdf-export 4370, content-node 4400, and the URLs that name them), and list them in `.env.example`. A spec (`deploy/compose-ports.spec.ts`) reads `docker compose config` with no `.env` and checks every port equals today's, and with a second set checks none of today's remains. Seen failing: one port left literal. beta's deploy after merge recreates nothing (dry run first, as spec 032 T001 did).
- [ ] T004 Make nginx's upstreams and listeners read the same port settings (`deploy/nginx/common/` upstream files, the `Dockerfile`'s template step), defaults unchanged; `deploy/nginx/test-config.sh` runs once with non-default ports. `deploy/nginx/routes.spec.ts` stays green. Seen failing: an upstream left at a literal port under the non-default run.
- [ ] T005 [P] `deploy/graphdb/next-release.sh`: the compose project name (today `websiteangular`) and the Tomcat unit (today `tomcat9`) and the host graph's unit (today `neo4j`) become settings with today's values as defaults; `fill` becomes a subcommand of its own (build the read-only image and fill its volume, starting no graph), which `switch` still runs when it has not been. `deploy/graphdb/next-release.spec.ts` covers each. Seen failing: a fake `docker` on `PATH` sees `websiteangular-graphdb-1` under another project name.
- [ ] T006 [P] The release manifest: `tools/release-check/manifest.ts` writes a manifest from the release number, target, commit, image tag and the files' S3 listing, and validates one (contracts/release-manifest.md); `tools/release-check/manifest.spec.ts`. Seen failing: a manifest with a key outside the release's prefix, an extra field, a second `solr-index`, each accepted by a validator with that rule removed.
- [ ] T007 [P] The smoke tests: `tools/release-check/smoke.ts` (research R8), reaching the origin under the site's name when `SITE_ADDRESS` is given (skipping certificate checks only then), checking for the edge's block page (`tools/release-check/edge-block.ts`), exit 1 naming each failed check; `tools/release-check/smoke.spec.ts` against a local stub. Seen failing: the stub reports the previous release, and the smoke tests pass with the release check removed.

---

## Phase 3: User Story 6 - The deploy key can do nothing else (Priority: P2)

**Goal**: the forced command and its script refuse everything but `<release> <step>`.

**Independent Test**: quickstart §2, the ten hostile forms refused and logged (SC-004).

- [ ] T008 [US6] `deploy/release/deploy-release.sh`: the wrapper half (`SSH_ORIGINAL_COMMAND` matched whole against contracts/deploy-command.md's grammar, then `sudo -n` the installed copy) and the root half (arguments checked again, a `case` per step, nothing from the caller reaching a shell), syslog for every request, exit codes per the contract; `deploy/release/deploy-release.spec.ts` runs it with at least ten hostile forms (a shell, `;`, `|`, `$()`, a backtick, a newline, a leading zero, an extra word, two spaces, an unknown step) and checks each exits 64 having run nothing. Seen failing: the grammar without `^…$` anchors lets `99 status; id` through.
- [ ] T009 [US6] The installed copy against the commit's (exit 65) and the manifest's read and checks (exit 66) in `deploy/release/deploy-release.sh`, with the spec running against a fake `aws` and `git` on `PATH`. Seen failing: a script one byte different from the commit's is accepted with the comparison removed.
- [ ] T010 [P] [US6] `deploy/release/README.md`: the deploy account, the `authorized_keys` line (`restrict,from=,command=`), the sudo line, installing the script and its settings file (contracts/server-settings.md) outside the checkout, root-owned; updating the installed copy when exit 65 says so. Placeholders only.
- [ ] T011 [server] [US6] On dev: create the deploy account, install the key (generated for this, no passphrase, its private half only in Jenkins' credential store), the forced command, the installed script, the sudo line and the settings; run quickstart §2 from the release server and from elsewhere.
- [ ] T012 [server] [US6] The same on production.

---

## Phase 4: User Story 5 - dev and beta live side by side (Priority: P2)

**Goal**: dev as a second compose project on beta's host, under its own name.

**Independent Test**: both names answer from their own builds, both name the same release;
deploying one leaves the other's containers as they were.

- [ ] T013 [P] [US5] `deploy/nginx/candidate.conf`: production's routing under dev's name and certificate (research R6), with a spec (`deploy/nginx/candidate.spec.ts`) that it differs from `production.conf` only in the server name, certificate and log lines; `deploy/nginx/test-config.sh` runs it. Seen failing: a route added to `production.conf` only.
- [ ] T014 [P] [US5] The front-door example, `deploy/nginx/site-local-examples/front-door/`: beta's nginx passing dev's name to dev's nginx on its loopback port over TLS, SNI and Host kept; `test-config.sh` runs beta's configuration with it mounted. Seen failing: the example without `proxy_ssl_server_name` fails the test's check that the upstream is asked under dev's name.
- [ ] T015 [US5] The disk check in `deploy/release/deploy-release.sh`'s `check` and `stage` (research R6: the manifest's sizes, the images' compressed sizes, the graph store's size, times `DISK_MARGIN`; exit 67 saying need and free), with the spec on a fake `df`. Seen failing: a need one byte above free is accepted with the comparison inverted.
- [ ] T016 [server] [US5] Measure on dev's host what a release adds (images at a tag, the graph image and volume, the index, the analysis files, the files folder) and free disk and memory (OQ8); keep the figures in the operator's notes; tick when `DISK_MARGIN` is set from them.
- [ ] T017 [server] [US5] Bring dev up: a second checkout and compose project with its own ports in `.env`, `COMPOSE_PROFILES=graph` moved from beta's `.env` to dev's (same window, as spec 032 T001 did), `NGINX_ENV=candidate`, the front-door block in beta's site-local folder, dev's certificate; run the independent test above.

---

## Phase 5: User Story 1 - A release reaches dev by pressing play (Priority: P1) 🎯 MVP

**Goal**: `ACTION=release` deploys and checks dev, stopping before production on a failure.

**Independent Test**: quickstart §4.

- [ ] T018 [US1] The steps `stage`, `switch`, `rollback`, `cleanup` and `status` in `deploy/release/deploy-release.sh` (research R5): detached long steps with progress in the state folder, idempotent, the server record (data-model.md), `.env` edits with the previous copy kept, the index swap, the analysis relink and results emptied, `next-release.sh` called for the graph, a self-rollback on a failed health check. The spec runs each against fakes (`docker`, `systemctl`, `aws`, `git`) recording calls. Seen failing: a second `stage` re-downloads; a `switch` with a failing fake health check leaves the new tag in `.env`.
- [ ] T019 [US1] `deploy/release/Jenkinsfile`: parameters, credentials by id (contracts/jenkins-job.md), the Check stage (parameters, graph release at the commit, images at the commit, files in S3, manifests written with T006), the dev stage (`check`, `stage`, `switch`, polling `status`), `disableConcurrentBuilds()` and a lock per target; `deploy/release/Jenkinsfile.spec.ts` checks the stages' order and that no literal host, address or key is in the file. Seen failing: the spec against a copy with a host name in it.
- [ ] T020 [P] [US1] `e2e/release/database-agreement.spec.ts`: the content service's database name and release equal the analysis service's (research R2). In `RELEASE-TESTING.md`, `#check-database-info` becomes **auto** naming it and leaves the list; counts updated (`tools/release-testing.spec.ts`). Seen failing: against a stubbed analysis answer naming the previous release.
- [ ] T021 [P] [US1] `e2e/release/content-currency.spec.ts`: the Pathway Browser shows the release the database serves; `/content/toc` and `/content/doi` name it (research R2). Seen failing: with the expected release one lower.
- [ ] T022 [P] [US1] `e2e/release/diagram-coverage.spec.ts`: one inferred pathway of the release, found from the release's own data, draws (research R2). Seen failing: pointed at a species with no inferred pathways, it fails rather than skipping.
- [ ] T023 [P] [US1] `e2e/release/new-doi.spec.ts`: a NEW entry from the release's DOI list is found by search, and its detail page and Pathway Browser view open on it (research R2). `#check-new-doi` becomes **auto** and leaves the list. Seen failing: with the search's expected id changed.
- [ ] T024 [P] [US1] `#check-download-current` becomes **auto** in `RELEASE-TESTING.md`, naming `tools/release-check/smoke.ts` (T007) and the pipeline's smoke stage, and leaves the list; counts updated. Seen failing: `tools/release-testing.spec.ts` with the row marked auto but still listed.
- [ ] T025 [US1] The dev checks stage in `deploy/release/Jenkinsfile`: smoke tests (T007); `npm run e2e:release` in Playwright's image at `package.json`'s version with `E2E_BASE_URL` and `E2E_SITE_ADDRESS`; the external-link report under `catchError` (unstable, never failed); reports archived; any smoke or release-check failure ends the run before the approval. The Jenkinsfile spec checks the external-link test cannot fail the run and that nothing after the dev checks runs on their failure. Seen failing: a copy without `catchError`.
- [ ] T026 [server] [US1] The Jenkins job reading `deploy/release/Jenkinsfile` from this repository; the credentials by id; Jenkins' declarative linter run on the file; containers runnable by the job (OQ5, OQ11).
- [ ] T027 [owner] [US1] S3: Jenkins writes the release's `website` folder and the baseline; dev and production read the release's prefix (OQ1, OQ2), instance roles only.
- [ ] T028 [owner] [US1] The security-group rule admitting 443 on dev and production from the release server only, and SSH from it (OQ3); the origin certificate of each target read with research R9's command and recorded, the checks' certificate handling set from it (OQ4).
- [ ] T029 [server] [US1] Rehearse quickstart §4 on dev: a release to dev with the approval declined; then a branch with a failing check: the run stops before the approval and production's `status` is unchanged (SC-002).

---

## Phase 6: User Story 4 - The load test is a gate, not a chore (Priority: P2)

**Goal**: k6 against dev after each deploy, briefly against production after its switch.

**Independent Test**: two runs against dev, the first recording the baseline; a threshold
below what dev achieves fails the run, naming it.

- [ ] T030 [US4] `tools/load-test/`: the four scenarios, the dev and production profiles, the thresholds and the edge-page check (research R10), TypeScript with k6's types (`@types/k6` pinned), type-checked by `tools/tsconfig.json` and kept out of `tools/load.spec.ts`'s Node loading (CLAUDE.md); origin mapping through k6's `hosts`, certificate checks skipped only with an address. Seen failing: a run against a local stub answering the edge's page.
- [ ] T031 [US4] `tools/load-test/compare.ts`: a run's summary against the baseline (a scenario's 95th percentile above 1.5 times the baseline's fails, naming the figures); `compare.spec.ts`. Seen failing: a summary 1.6 times the baseline passes with the factor read the wrong way.
- [ ] T032 [US4] The load stages in `deploy/release/Jenkinsfile` (dev after its checks; production after its smoke tests), `NEW_BASELINE`, the baseline read from and written to S3; the Jenkinsfile spec checks the baseline is written only on a first run or `NEW_BASELINE`.
- [ ] T033 [server] [US4] First run against dev records the baseline; tune the profiles and thresholds against it and record the chosen thresholds (not the figures) in research.md R10.
- [ ] T034 [US4] `#check-load-test` becomes **auto** in `RELEASE-TESTING.md` naming `tools/load-test/` and the pipeline's load stage, and leaves the list; counts updated.

---

## Phase 7: User Story 2 - Production follows only once a person approves (Priority: P1)

**Goal**: approval, the release tag, production's switch and checks, rollback.

**Independent Test**: an approved run serves the release on production with its checks
green; a declined one leaves production untouched.

- [ ] T035 [US2] Production mode in `deploy/release/deploy-release.sh`: the checkout at the git tag `Release<NN>`, checked to be the manifest's commit; the image tag `Release<NN>`; spec cases for a tag on another commit (refused). Seen failing: with the tag check removed.
- [ ] T036 [US2] `deploy/release/Jenkinsfile`: the approval `input` (72 hours, showing the release, commit and dev's results, reminding of the release-tag workflow), the release tag's digests checked against the commit's, the production stage, production's checks (smoke failure: `rollback` automatically; release-check or load failure: an `input` to keep or roll back), the finish (subscribers' mail when set; the edge-cache purge and warming printed; the run's mail). The Jenkinsfile spec: no production stage outside the approval's branch. Seen failing: a copy with the production stage before the `input`.
- [ ] T037 [US2] `ACTION` values `stage-production`, `rollback-dev`, `rollback-production`, `cleanup-dev`, `cleanup-production` in the Jenkinsfile, each sending only its one step; spec cases for each.

---

## Phase 8: User Story 3 - Production moves off the old stack, with a way back (Priority: P1)

**Goal**: the first switch in research R7's order, and its rollback.

**Independent Test**: quickstart §5 on dev's host.

- [ ] T038 [US3] The first-move path in `deploy/release/deploy-release.sh` (`OLD_WEB_UNIT`, `HOST_GRAPH_UNIT` set): `switch` in research R7's order and `rollback` in reverse, from the server record. The spec reads the fakes' call log and checks the host graph's stop comes before the graph container's start, and the old web server's stop before nginx's start (FR-019), and that rollback restores both units (FR-020). Seen failing: with the two nginx lines swapped.
- [ ] T039 [server] [US3] Rehearse quickstart §5 on dev's host with stand-in units for the old stack: stage, switch, timing to the first green smoke test, rollback; memory never held two graphs; record that SC-003 is met (the times in the operator's notes).
- [ ] T040 [server] [US3] Production, days ahead: measure free disk and memory (OQ8); `ACTION=stage-production`; `status` shows it staged and the old site serving.
- [ ] T041 [server] [US3] Release day: `ACTION=release`, approve after dev's checks, production switched and checked; the edge cache purged and warmed; `ACTION=cleanup-production` once the release is accepted.

---

## Phase 9: Polish and cross-cutting

- [ ] T042 [P] `RELEASE-TESTING.md` item 1 and its row `#check-release-suite`: the pipeline runs the release checks; a person reads the run's result (where, what right looks like). The comments in `.github/workflows/release-verification.yml` and `RELEASE-TESTING.md` that call spec 035 "upcoming" point at the pipeline. `tools/release-testing.spec.ts` green.
- [ ] T043 [P] `deploy/release-server/README.md` §9: a release on production is the pipeline's (`deploy/release/`); the hand steps stay as the way to recover when the pipeline cannot run.
- [ ] T044 [owner] Replace the release document's pass-to-production section with the drafted text (kept outside this repository, D10), pasted by a person; the old script is retired, not edited.

---

## Dependencies & Execution Order

- **Setup (T001, T002)** first: T001 before any file this spec adds; T002's answers can
  change R3, R6 and R7 before their tasks start.
- **Foundational (T003–T007)** before every story. T004 after T003.
- **US6 (T008–T012)** before any step runs on a server. T009 after T008; T011, T012 after
  T010.
- **US5 (T013–T017)**: T017 after T003, T004, T013, T014, T016.
- **US1 (T018–T029)**: T018 after T008, T009, T015; T019 after T006, T018; T025 after T007,
  T019; T029 after T011, T017, T025–T028.
- **US4 (T030–T034)**: T032 after T025, T030, T031; T033 after T029, T032; T034 after T033.
- **US2 (T035–T037)**: after US1; T036 after T032.
- **US3 (T038–T041)**: T038 after T018, T035; T039 after T038; T040 after T012, T039; T041
  after T036, T037, T040.
- **Polish (T042–T044)**: T042 after T025; T044 after T041.

## Parallel opportunities

- T005, T006, T007 together (different files).
- T013 and T014; T020–T024 (separate specs and rows, though T020, T023 and T024 each touch
  `RELEASE-TESTING.md`: merge them one at a time, rebasing the next).
- T030 and T031 beside the US1 server tasks.

## Implementation strategy

1. **MVP**: Setup, Foundational, US6, US5, US1: a release to dev by pressing play, checked,
   stopping before production. Rehearse it (T029) before going on.
2. **Then** US4 (the load gate) and US2 (approval and production).
3. **Last** US3, the one-off move of production, rehearsed on dev's host first; then the
   release itself (T041) and the document (T044).

## Summary

44 tasks: Setup 2, Foundational 5, US6 5, US5 5, US1 12, US4 5, US2 3, US3 4, Polish 3.
Marked [server]: T011, T012, T016, T017, T026, T029, T033, T039, T040, T041 (10). Marked
[owner]: T002, T027, T028, T044 (4).
