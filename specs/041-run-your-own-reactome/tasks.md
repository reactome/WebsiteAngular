# Tasks: Run your own Reactome

**Input**: [spec.md](spec.md), [plan.md](plan.md), [research.md](research.md), [data-model.md](data-model.md), [contracts/](contracts/), [quickstart.md](quickstart.md)

Each task is one pull request in this repository unless it names another, with an adversarial review recorded on it, its check seen failing first (constitution III), and this file ticked with the PR number in the same PR. `[user]` needs the owner's decision or action; `[server]` is done on a server by its operator, not in a repository, and recorded here without server detail. `[P]` can run beside the other `[P]` tasks of its phase (still one open PR at a time in this repository).

## Phase 1: Setup

- [ ] T001 [user] The owner answers the spec's three clarifications (FR-014 exposure, FR-027 retention, FR-028 ARM); the PR records the answers in `spec.md` and `research.md` R10 and amends the tasks they change. Until then the plan runs on R10's defaults.

## Phase 2: Foundational (blocks the stories)

- [ ] T002 [P] The licence record's format and its check: `documentation/licences/README.md` (data-model.md's fields) and `tools/release-check/licences.ts` with `licences.spec.ts`, which fails on an entry without a `checked` date or source, and on a bundle file or image with no entry. Seen failing: an entry missing its date; an image named in a stand-in manifest with no entry.
- [ ] T003 [server] Measure what each service reads from disk at run time on beta and the release server, against research R1's table: confirm no service reads an interactors file; name the experiments file's reader; record the search server's version and core layout (version only, no paths). Update R1 and R4 in the PR that records it; nothing server-specific in the text.
- [ ] T004 [P] The public manifest's writer and validator, `tools/release-check/bundle-manifest.ts` with `bundle-manifest.spec.ts`, as [contracts/manifest.md](contracts/manifest.md) says: canonical form (stable SHA-256), every refusal of data-model.md (unknown or missing field, duplicate name, a path leaving the folder, a tag not the release's, a pair naming nothing listed), and `validate` printing what it checked as `manifest.ts` does. Seen failing: one mutant per refusal.
- [ ] T005 [P] The licensed-FoamTree check, `tools/release-check/foamtree-check.ts` with its spec: every FoamTree build found in an image's filesystem or a bundle archive must be the public npm build, by digest of the version `package-lock.json` pins; anything else fails, naming the image and path (FR-023). The check holds no licensed file. Seen failing: a stand-in image holding a FoamTree file of another digest.

## Phase 3: User Story 2 - Every release publishes its bundle (P1)

**Goal**: release 100's manifest, files and images are public and match. **Independent test**: read the manifest from the download site; every file and image matches; the release checks pass.

- [ ] T006 [P] [US2] The search server's image, `deploy/search/` (the official image at T003's version, the core's configuration baked in, the index mounted read-only) with `compose.spec.ts`; joins `publish-images.yml`. Seen failing: an index of another core layout refused at start; the service bound beyond loopback refused by the spec.
- [ ] T007 [P] [US2] The graph's read-only wrapper published per release as `graphdb-readonly:Release<NN>`, built on that release's `graphdb` image by a build argument (`deploy/graphdb/Dockerfile.readonly`), with `deploy/graphdb/compose.spec.ts` checking the tag and the release agree. `tools/workflows.spec.ts` updated. Seen failing: a wrapper built on another release's graph.
- [ ] T008 [US2] The analysis service's image and its data file paired (FR-004): whichever spec 040 chooses for release 100 (its T005a image or the Node service) is published and tagged per release, and refuses at start a data file whose format or release is not its own, saying which. Done in spec 040's tasks where they cover it (tick here with their PR numbers); this task adds only the start check if they do not. Seen failing: release 99's data file given to release 100's image.
- [ ] T009 [user] [US2] Publish `java-library` per release: the owner approves after T030's check of its libraries; then `publish-images.yml`, `tag-release.yml` and `tools/workflows.spec.ts` (which refuses it today) change together. Seen failing: the workflows spec with the image in one list and not the other.
- [ ] T010 [US2] reactome/pdf-export: publish its image to the public registry from `main` and tag it `Release<NN>` at a release, write-once, as this repository does; this repository then pins it by digest in `deploy/selfhost/compose.yml` (T019) instead of building it. Seen failing (there): a second tag run naming another digest refused.
- [ ] T011 [US2] The experiment digester's image, `deploy/experiment-digester/`, built from its source at a pinned commit (a row in `deploy/java/PINS.md`, spec 010's rule: rebuilt and compared with what is deployed), reading the experiments file mounted read-only; joins both image workflows. Until it lands, tissue analysis is the optional part `tissue`. Seen failing: the pins spec with the commit changed in one place only.
- [ ] T012 [US2] `tag-release.yml` and `.github/scripts/tag-release.sh` tag every image the public compose file names, from both lists (this repository's and the digests pinned for other repositories' images, which it checks are tagged there); refuses a release with any image missing. Seen failing: the stand-in registry missing one new image.
- [ ] T013 [US2] The release publishes the bundle: the release's website step (spec 035, `deploy/release/`) also publishes the four files, `icons/` now inside `release-files`, the licence record and the public manifest (written by T004's tool) to `<NN>/selfhost/` on the download site, public-read, never over an existing file (FR-007). Seen failing: a second run for a published release refused; `icons/` absent from the archive.
- [ ] T014 [US2] The bundle's release check, `tools/release-check/bundle.ts` with its spec, run by the release checks (spec 035): the published manifest validates; every file answers with its size and SHA-256 and equals what the release server checked; every image is in the registry at its digest with the release's tag; T002's licence check and T005's FoamTree check pass. Seen failing: one byte changed in a stand-in file; one image's tag naming another digest.

## Phase 4: User Story 1 - A researcher runs a release of their choosing (P1)

**Goal**: one script starts a published release on a clean machine. **Independent test**: quickstart.md 1–5 on a machine that is not Reactome's.

- [ ] T015 [US1] The `selfhost` site profile in `projects/website-angular/src/config/environments.ts`, a runtime profile (`RUNTIME_PROFILES`): its own origin, `assetsFromHost`, `downloadBase: '/download/current'`, no analytics, answer, summary, handoff, ReactomeGSA or DeltaSignal (research R5). `environments.spec.ts` refuses any absolute outside host in it. Seen failing: the profile with `s3` reached by the figure service.
- [ ] T016 [US1] The site's optional parts switched at run time: `serve-prod.js` writes which parts are on into the page from its settings; the IDG panel, structure videos, ReactomeGSA, tissue analysis, the contact form, ORCID and the human check are not offered when off (contracts/optional-parts.md). Unit specs per switch; an e2e case with every part off finds none offered. Seen failing: the IDG panel shown with `idg` off.
- [ ] T017 [P] [US1] `deploy/nginx/selfhost.conf` (`NGINX_ENV=selfhost`, research R6): `/download/current/` from the mounted release files, other `/download/` paths redirected to the public download site, no `/GSAServer/`, chat or Cloudflare rules, rate limits and automation blocks kept; joins `publish-images.yml`, `routes.spec.ts` and `test-config.sh`. Seen failing: `routes.spec.ts` with a route missing from it; a request for `/download/current/diagram/<id>.json` reaching the outside upstream.
- [ ] T018 [US1] Every service starts and answers without any optional part's settings (FR-017): the analysis gateway without the site's settings file (its report made without the human check, R10), content-node without ORCID, contact, PSICQUIC or literature settings (those operations answer 503), each named in its health report as off. Seen failing: the gateway started with no file (today it refuses to start).
- [ ] T019 [US1] `deploy/selfhost/compose.yml` with `compose.spec.ts`: every image by name, `Release<NN>` tag and the manifest's digest, no `build:`, nothing bound beyond `REACTOME_BIND`, no external network, every service with a health check and a memory limit, the release's files and secrets mounted read-only from `<data>/<NN>/`; the spec checks every image it names is in both image workflows or pinned from another repository. Seen failing: a service bound to `0.0.0.0` by default; an image with no digest variable.
- [ ] T020 [US1] `deploy/selfhost/reactome.sh` with `reactome.spec.ts`, as [contracts/start-script.md](contracts/start-script.md) says, tested against a stand-in download site and registry: `list`, `fetch` (resume, rename after checksum, `--from`), `check`, `start` (disk and memory first, generated graph password, health wait), `stop`, `status`, `remove`, and every exit code. Runs on Linux and macOS tools (both `sha256sum` and `shasum`). Seen failing: one byte changed (exit 4); a truncated download taken as complete; too little disk (exit 5).
- [ ] T021 [US1] `e2e/release/selfhost.spec.ts`: against a self-hosted site, every request the browser makes on the home page, a pathway (diagram, illustration, overview), a search and an analysis is recorded, and any to another host fails the test (SC-003); joins the release suite. Seen failing: run against beta, which requests the download site.
- [ ] T022 [server] [US1] The first full trial: release 100's candidate bundle started with the script alone on a clean machine that is not one of Reactome's servers, quickstart.md 1–7, then again air-gapped (FR-012). Results (pass or fail per step, sizes, start time) recorded in research.md; failures become tasks here.

## Phase 5: User Story 3 - Reactome's own servers start the same way (P2)

**Goal**: beta, the release server and production stage from the public bundle. **Independent test**: beta's running files and images match release 100's manifest.

- [ ] T023 [US3] `deploy/release/deploy-release.sh` `check` and `stage` read the public manifest from the release's folder on the download site (validated by T004's tool, using what it prints) and fetch the files from there, checking each before use; spec 035's contracts (`deploy-command.md`, `server-settings.md`) amended in the same PR. Seen failing: a manifest with a file outside the release's folder; a file failing its checksum.
- [ ] T024 [US3] The servers' override layers on `deploy/selfhost/compose.yml` (spec 032 `contracts/compose-override.md` amended): it adds only certificates, credentials, the server's nginx image, the licensed overview build and its optional parts; `deploy/release-server/README.md` and `images.spec.ts` updated; `public.spec.ts` covers `deploy/selfhost/`. Seen failing: the override changing a bundle image's tag.
- [ ] T025 [server] [US3] Beta (dev's slot first, then beta) stages release 100 from its public bundle, with the search server and the analysis service in containers; Tomcat switched off there once nothing is left in it (spec 010 Story 4). Recorded here: the manifest version served, and every running digest equal to the manifest's.
- [ ] T026 [server] [US3] The release server likewise, after publication; before it, the release check of T014 compares the published files with those it ran.
- [ ] T027 [user] [server] [US3] Production from the bundle at a release: the owner chooses release 100 or 101 (research R9); the release's switch stages from the public manifest; rollback as today.
- [ ] T028 [US3] Retire spec 035's internal manifest once T025–T027 are done: `tools/release-check/manifest.ts` and its uses removed, spec 035's contract marked superseded. Seen failing: the dead-code check with the writer left unreferenced.

## Phase 6: User Story 4 - Optional parts are off until turned on (P2)

**Goal**: nothing needs a key by default; each part can be turned on alone. **Independent test**: quickstart.md 6.

- [ ] T029 [US4] `deploy/selfhost/optional/<part>.yml` for each part of [contracts/optional-parts.md](contracts/optional-parts.md), `REACTOME_OPTIONAL` read by the script, and a section per part in `deploy/selfhost/README.md` (what it needs, the settings, how to check it); `optional.spec.ts` turns each on alone and checks no other part's settings or services appear, and that each on with a setting missing answers 503. Seen failing: the contact override also starting the chat's network.

## Phase 7: User Story 5 - What is redistributed is allowed to be (P3)

**Goal**: every source and component has recorded terms; nothing that may not be passed on is published. **Independent test**: T002's and T005's checks pass on release 100's bundle.

- [ ] T030 [user] [US5] Check and record the terms of each data source and image component of research R11 in `documentation/licences/` (T002's format), each with where the terms were read and when; the owner decides any whose terms set conditions. Gates T009 and the first publication (T013).
- [ ] T031 [US5] Act on T030: leave out what may not be redistributed (its feature an optional part that is off, the reason recorded, FR-022), and add the source offers FR-024 requires to the licence record and each image's labels. Seen failing: T002's check on a record with a component marked `no` still in an image.

## Phase 8: User Story 6 - Sizes, needs and cost are known (P3)

**Goal**: the manifest and the guide state measured figures; the owner has the cost. **Independent test**: a clean install within 10% of the stated figures (SC-007).

- [ ] T032 [server] [US6] Measure from a clean install of release 100: each file's size, the whole download, disk once unpacked, memory at rest and under the release suite, start time; set the manifest's `needs` from them and a self-hosting default for content-node's memory limit; record in research.md R8 (figures only).
- [ ] T033 [user] [US6] The cost of publishing a bundle: the storage it adds and the transfer of one complete download, from T032's sizes and the hosting provider's public prices, in research.md R8 with how it was worked out; no account detail.
- [ ] T034 [US6] The self-hosting guide, `projects/website-angular/content/…/self-hosting.mdx`: what the bundle is, the measured needs, supported platforms, running and changing releases, each optional part, the licence terms, corrections and withdrawals; linked from the Download Data page (`download-data.data.ts`); link checks cover it; a `RELEASE-TESTING.md` row (auto: T014, T021). Seen failing: the link check with the guide's page missing.

## Phase 9: Polish

- [ ] T035 [user] Back-filling earlier releases (optional, FR-027): the owner decides per release whether to publish a bundle; each one decided gets its own task here.
- [ ] T036 The pass over the spec's whole diff (CLAUDE.md "Simplify, then review"): helpers copied across scripts, the two manifests' rules, the profiles and nginx configurations agreeing; findings fixed in this PR or as tasks here.

## Dependencies

- T001 may change T018, T019 and T029 (exposure), T013 and T034 (retention) and every image task (ARM).
- T002, T004, T005 before T013 and T014. T003 before T006 and T011.
- Images (T006–T012) before T019's compose file can name them all; T008 waits on spec 040.
- T030 before T009 and before the first publication (T013 on release 100).
- T015–T020 before T021 and T022. T013, T014 before T022 on the real bundle.
- T023, T024 before T025–T027; T025–T027 before T028.
- T032 before T033 and T034.

## Parallel opportunities

Within a phase, `[P]` tasks touch separate files: T002, T004 and T005; T006, T007 and T017. Tasks in other repositories (T010, parts of T008) run beside this repository's.

## Implementation strategy

MVP: Phases 2–4 on release 100's candidate bundle (T022 proves Story 1). Then Story 3 on beta and the release server before the release; production at the release the owner chooses. Licensing (T030) runs from the start, since it gates publication.
