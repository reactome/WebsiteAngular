# Feature Specification: The release pipeline

**Feature Branch**: `spec035/release-pipeline`

**Created**: 2026-12-08

**Status**: Draft

**Input**: User description: a pipeline, kept in this repository, that releases the website
to dev and then to production when someone presses play. It runs on the release server's
build service (Jenkins), deploys dev first, and goes on to production only once a person
approves it there. It replaces the old Website repository's manual script
`management/pass2production.sh`, whose every step is decided in
[research.md](research.md) R1.

## Decisions already made

Made by the project's owner, 7 and 8 Dec 2026, and not reopened by this spec:

- **D1. Where it runs.** On the release server's Jenkins. It deploys dev first; production
  follows only after a person approves it in Jenkins (an input step).
- **D2. Files go through S3.** The pipeline puts what the servers need in S3, in the
  per-step archive layout the other release steps already use, and each server pulls it
  from there. Production and dev no longer get a MySQL copy of the graph database.
- **D3. SSH.** A new deploy key, held in Jenkins' credential store, without a passphrase.
  On each server it is limited by a forced command to one deploy script, which takes only
  a release number and a step name and checks both strictly. The script lives in this
  repository.
- **D4. Images.** The site's services run as containers from the published images, tagged
  by full commit id (and, for production, by the write-once release tag spec 032 made).
  A server pulls its images; it never builds a published one.
- **D5. dev and beta share a host.** dev serves the release candidate from the pipeline's
  images. beta stays on the same machine for development builds and reads dev's graph
  database. So two deployments share one host and one graph container: two server names,
  separate compose projects and ports, and a host with little free disk.
- **D6. Production this release.** Production still runs the old stack. The new stack is
  set up there ahead of time (images pulled, data fetched, graph staged) while the old site
  keeps serving; then the old services stop and the new ones start. Rollback is the
  reverse. The new graph container never starts before the old graph database stops:
  memory is too tight for both. Staging must fit the free disk. Later releases pull the
  new images and data alongside the running ones, then switch.
- **D7. Checks after each deploy.** Smoke tests; the release checks
  (`npm run e2e:release`, run with `E2E_SITE_ADDRESS` set to the server's address); the
  external-link report (a report only, never failing the run). A failed smoke test or
  release check stops the pipeline before production.
- **D8. Load testing.** _Deferred (8 Dec): not for this release, since the edge caches
  almost everything; kept to learn what to improve later (User Story 4)._ k6 scripts in this repository; Jenkins runs them against dev after
  each deploy and briefly against production right after its switch, with pass/fail
  thresholds (of the order of 95% of answers within 1 s and under 1% errors, tuned in
  research), the first run recording a baseline. It is to replace the load test a person
  ran by hand (RELEASE-TESTING.md, `#check-load-test`), which is not done for this release.
- **D9. Past the edge.** The edge (Cloudflare) turns automated runs away. dev and
  production accept port 443 from the release server directly (a security-group rule,
  in addition to the edge, which readers still come through), and the checks map the site's
  name to the origin's address, so the name, the certificate and the virtual host stay as
  a reader has them (`E2E_SITE_ADDRESS` already does this).
- **D10. The release-process document.** The team's internal release document has a
  section this pipeline replaces. Replacement text is drafted for a person to paste in;
  it never goes in this public repository, and no shared document is edited.

## User Scenarios & Testing _(mandatory)_

### User Story 1 - A release reaches dev by pressing play (Priority: P1)

Whoever runs the release starts the pipeline with the release number and the commit to
release. Without anyone logging in to a server, dev ends up serving that commit's site on
that release's data, and the pipeline reports whether dev passed its checks.

**Why this priority**: this is the part of the old two-run, interactive script that every
release needs, and dev is where a release is proven before it reaches readers.

**Independent Test**: run the pipeline for a release with production left out; dev serves
the commit's images and the release's graph, search index and analysis data, and the
pipeline's log shows each check's result.

**Acceptance Scenarios**:

1. **Given** a release whose images are published and whose files are in S3, **When** the
   pipeline runs, **Then** dev serves that commit's images, its content service reports
   the release number, and its analysis service names the same release.
2. **Given** the same, **When** dev's switch is done, **Then** the smoke tests, the release
   checks and the load test run against dev's origin under dev's own name, and their
   reports are kept with the run.
3. **Given** any smoke test or release check fails on dev, **When** the run ends, **Then**
   production was not touched, and the run says which check failed.
4. **Given** a release number that is malformed, or names a release whose files or images
   are not all there, **When** the pipeline starts, **Then** it stops before changing any
   server, saying what is missing.

---

### User Story 2 - Production follows only once a person approves (Priority: P1)

After dev passes, the pipeline waits for a person to approve production. Once approved,
production switches to the release, is checked the same way, and the run ends with
production serving the release, or with production back on what it served before.

**Why this priority**: production is what readers see; the approval is the only manual step
left, and it is deliberate.

**Independent Test**: approve a run whose dev checks passed; production serves the release
with its checks green. Decline or let the approval lapse in another run; production is
untouched.

**Acceptance Scenarios**:

1. **Given** dev passed, **When** nobody approves, **Then** production is never changed,
   and the run ends as not approved after its time limit.
2. **Given** approval, **When** production is staged and switched, **Then** its smoke
   tests, release checks and brief load test run against its origin, and their reports are
   kept with the run.
3. **Given** production's smoke tests fail after the switch, **When** the pipeline sees it,
   **Then** it rolls production back to what served before, and says so.
4. **Given** production's release checks or load test fail after the switch, **When** the
   pipeline sees it, **Then** it asks a person whether to keep the release or roll back,
   rather than deciding alone.

---

### User Story 3 - Production moves off the old stack, with a way back (Priority: P1)

This release, production moves from the old stack to the new one. The new stack is staged
days ahead while the old site serves; on the day, the old services stop and the new ones
start, in an order that never holds two graph databases in memory, and rolling back
restores the old site.

**Why this priority**: production's memory cannot hold both graph databases, and a move
that cannot be reversed would put the release at risk.

**Independent Test**: on dev (or a server like it), stage with the old services running,
measure the disk used; switch, check, roll back, and see the old services serve again.

**Acceptance Scenarios**:

1. **Given** the old stack serving, **When** production is staged, **Then** the images,
   the graph's image and store, and the release's files are on the server, nothing new is
   started, the old site still serves, and staging refused to begin if the free disk could
   not hold it.
2. **Given** staging is done, **When** production switches, **Then** the old graph database
   stops before the new graph container starts, the old web server stops before the new
   one takes the public ports, and the new stack serves the release.
3. **Given** the switch is done, **When** a person or the pipeline rolls back, **Then** the
   new services stop and the old ones start again, serving what they served before.
4. **Given** a later release, **When** production is staged, **Then** the new images and
   data are fetched beside the running ones, and the switch changes only what the release
   changes.

---

### User Story 4 - The load test is a gate, not a chore (Priority: P2)

**Deferred (8 Dec)**: not for this release; the edge (Cloudflare) caches almost everything.
Kept to learn what to improve later. Where another story or requirement names the load
test, that part waits for this one.

The load test a person ran by hand before each release runs in the pipeline, against dev
after each deploy and briefly against production after its switch, and fails the run when
the site is slower or less reliable than its thresholds or its recorded baseline allow.

**Why this priority**: it is in the manual list today; automating it removes one item and
makes the comparison with the previous release a number, not an impression.

**Independent Test**: run the load test against dev twice: the first run records a
baseline; the second compares with it. Lower a threshold below what dev achieves, and the
run fails naming it.

**Acceptance Scenarios**:

1. **Given** no baseline, **When** the load test runs, **Then** it records one and is
   judged only on its fixed thresholds.
2. **Given** a baseline, **When** a release is markedly slower than it, **Then** the run
   fails, naming the scenario and the figures.
3. **Given** production, **When** the brief load test runs after the switch, **Then** it is
   lighter and shorter than dev's, so readers are not slowed by it.

---

### User Story 5 - dev and beta live side by side (Priority: P2)

On the shared host, dev serves the release candidate and beta serves development builds,
each under its own name, from its own compose project, without either's deploy disturbing
the other, and with the host's disk kept within what it has.

**Why this priority**: dev must exist for User Story 1, and beta must keep working for
development.

**Independent Test**: deploy dev; beta still answers under its name with its own build;
deploy beta; dev still answers. Both read the same graph.

**Acceptance Scenarios**:

1. **Given** both running, **When** a reader opens each name, **Then** each answers from its
   own build, and both name the same release.
2. **Given** dev switches release, **When** it is done, **Then** beta reads the new graph
   too, and nothing of beta's was rebuilt or restarted beyond what reads the graph.
3. **Given** the host's free disk is below what staging needs, **When** dev is staged,
   **Then** staging refuses to begin and says how much it needs.

---

### User Story 6 - The deploy key can do nothing else (Priority: P2)

Whoever holds the deploy key can make a server run only the deploy script's steps for a
release, and nothing else.

**Why this priority**: the key has no passphrase and lives in a build service; its reach
must be the smallest that works.

**Independent Test**: with the key, try a shell, another command, a malformed release
number, an unknown step, extra arguments and shell metacharacters; each is refused, and
logged.

**Acceptance Scenarios**:

1. **Given** the key, **When** a caller asks for anything but `<release> <step>` with a
   known step, **Then** the server refuses it without running anything.
2. **Given** the key, **When** it is used from anywhere but the release server, **Then** the
   server refuses the connection.

---

### Edge Cases

- A run is started while another is running: the second waits or is refused; two runs never
  deploy at once.
- The connection to a server drops during a switch: the deploy script finishes or rolls back
  on its own (it does not depend on the connection), and the next `status` step says where it
  stopped.
- A run is restarted after a failure: each step can run again; a step already done says so
  and does nothing.
- An archive in S3 is corrupt or incomplete: the server refuses it by its checksum, before
  anything is switched.
- The release number and the graph release the commit's compose file names disagree: the
  pipeline stops before deploying.
- The deploy script installed on a server is not the one at the commit being released: the
  server refuses, saying so, so a changed script is installed deliberately.
- dev is mid-switch while beta's builds run: beta reads no graph for the switch's length;
  this is expected and short, and beta is a development site.
- The security-group rule is missing: the direct connection times out, and the checks say
  so. A check that reaches the edge after all (the name not mapped) fails with "blocked by
  the site's edge", not as a check that misread the block page.
- dev's name today answers the analysis calls ReactomeGSA makes for beta's results: those
  calls keep answering when dev's site takes the name over (research R6).
- The production approval is given, but the release tag is not on the images: the pipeline
  refuses to deploy production until it is.

## Requirements _(mandatory)_

### Functional Requirements

**The pipeline**

- **FR-001**: The pipeline MUST live in this repository and run on the release server's
  Jenkins, started by a person with the release number and the commit to release.
- **FR-002**: Before changing any server, the pipeline MUST check that the release number is
  well formed, that it is the graph release named by the commit's compose file, that every
  published image exists for the commit, and that every file the servers will pull is in
  S3 with its checksum.
- **FR-003**: The pipeline MUST deploy dev, then check dev, then wait for a person's approval
  in Jenkins before anything is done to production; without approval within a set time,
  the run ends with production untouched.
- **FR-004**: A failed smoke test or release check on dev MUST stop the run before
  production.
- **FR-005**: Production MUST run the release's write-once tag (spec 032), and the pipeline
  MUST check the tag names the same images dev was checked with (every image but nginx,
  whose candidate and production images are built from the same commit) before switching
  production to it.
- **FR-006**: Two runs MUST never deploy at once.
- **FR-007**: Every step MUST be safe to run again: a step that is already done says so and
  changes nothing.
- **FR-008**: Each run MUST keep its logs and the reports of every check (smoke tests,
  release checks, the external-link report, the load test) with the run, on its page,
  where its result is read; it sends no mail (research R13, OQ9).

**Files and servers**

- **FR-009**: The files the servers need (the search index, the analysis data, the release's
  diagram and export files) MUST go through S3 in the release's per-step layout, with a
  manifest naming each file and its checksum, and each server MUST pull them itself and
  verify them before use.
- **FR-010**: No MySQL copy of the graph database MUST be made, sent or loaded for dev or
  production.
- **FR-011**: Servers MUST pull published images and never build one; the read-only graph
  image and the two never-published services are built on the server as spec 032 says.
- **FR-012**: Staging MUST change nothing that serves, and MUST refuse to begin when the free
  disk cannot hold what it will fetch and build, saying how much it needs.
- **FR-013**: A switch MUST record what served before it, and a rollback MUST restore that.
  The previous release's images, graph and files MUST stay until a person runs the cleanup
  step.

**The deploy key**

- **FR-014**: The deploy key MUST be held only in Jenkins' credential store, and on each server
  MUST be limited by a forced command to the deploy script, accepted only from the release
  server.
- **FR-015**: The deploy script MUST accept exactly a release number and a step name from a
  fixed list, refuse anything else without running it, and log each request.
- **FR-016**: The deploy script a server runs MUST be the copy a person installed; it MUST
  refuse to act for a commit whose deploy script differs from the installed one, or for a
  commit not on `main`'s history (checked by the server itself, not taken from the
  manifest).

**dev and beta**

- **FR-017**: dev and beta MUST run as separate compose projects on separate ports under
  their own server names, sharing one graph container (dev's), the host's analysis service
  and the host's search index.
- **FR-018**: Deploying either MUST NOT rebuild, restart or remove the other's services,
  except that dev's switch MUST restart beta's services that hold the graph's release in
  memory, so beta reads the new release too.

**Production's first move**

- **FR-019**: The old graph database MUST stop before the new graph container starts, and
  the old web server before the new one takes the public ports.
- **FR-020**: Rolling back the first move MUST stop the new services and start the old ones,
  serving what they served before the switch.

**Checks**

- **FR-021**: After each switch the pipeline MUST run the smoke tests, the release checks and
  the external-link report against the server's origin under the site's own name; the
  external-link report MUST never fail the run.
- **FR-022** (deferred with User Story 4): The pipeline MUST run the load test against dev after each deploy and a briefer
  one against production after its switch, failing on its thresholds or on a marked
  regression from its baseline; the first run MUST record the baseline.
- **FR-023**: Each item of the old manual "Items to check" list MUST be automated in the
  pipeline's checks, shown to be covered by a named release check, or be in
  RELEASE-TESTING.md's list of checks made by a person (research R2).
- **FR-024**: Items the pipeline automates MUST leave RELEASE-TESTING.md's list of checks made
  by a person, with the counts kept in step by `tools/release-testing.spec.ts`.

**Public repository**

- **FR-025**: Nothing this spec adds MUST name a host beyond the public site names, an
  address, a server path, a bucket, an account, a key, a person or internal process; those
  are Jenkins parameters, credentials, or the server's own settings, written here as
  placeholders. The public check (spec 032's) MUST scan the files this spec adds, for hosts,
  addresses and paths; buckets, accounts, keys, people and process are held by review.

### Key Entities

- **Release run**: one press of play: the release number, the commit, the targets, and every
  step's result and report.
- **Release manifest**: what the pipeline puts in S3 for a release and target: the commit, the
  image tag, and each file with its place in S3, size and checksum.
- **Deploy step**: one of a fixed list (check, stage, switch, rollback, cleanup, status), run
  on a server for a release.
- **Server record**: what a server served before its last switch, kept on the server, read by
  rollback and status.
- **Load baseline**: the first load test's figures for a target, kept with the release
  pipeline's files, against which later runs are compared.

## Success Criteria _(mandatory)_

### Measurable Outcomes

- **SC-001**: A release reaches dev and, once approved, production with no one logging in to
  either server: zero manual commands on the servers in a normal release.
- **SC-002**: A failed check on dev leaves production untouched in 100% of runs (shown by a
  rehearsal with a check made to fail).
- **SC-003**: Production's switch, from the old graph stopping to the site answering its smoke
  tests, takes under 10 minutes, measured in a rehearsal; rollback takes no longer.
- **SC-004**: Every request the deploy key makes other than `<release> <known step>` is refused:
  10 of 10 hostile forms in the test are refused and logged.
- **SC-005**: Staging production uses no more than the free disk measured beforehand, with a
  margin, and refuses beforehand when it would not.
- **SC-006**: Each of the eleven "Items to check" has a recorded fate (automated, covered, or
  in the manual list), and at least four items leave RELEASE-TESTING.md's manual list
  (research R2).
- **SC-007**: The public check finds no host, address or path outside its allowlist in the
  files this spec adds.

## Assumptions

- The release's earlier steps have already made the graph image, the search index, the
  analysis data and the release's files, and the public download files are on the download
  site before this pipeline runs; the pipeline checks they are there but does not make them.
- The release server's Jenkins can write to the release's place in S3, and dev and production
  can read from it (open questions in research.md).
- The edge cache's purge and warming (RELEASE-TESTING.md, `#check-edge-cache`) stay a person's
  step this spec; the pipeline prints them at the end.
- Production's switch happens off-peak; readers may see the edge's cached pages or a short
  error during it.
- The release tag is made by spec 032's workflow; the pipeline checks it, and does not make
  it.

## Out of scope

- Making the release's data (graph, index, analysis, exports) and publishing the download
  folder.
- The edge's configuration. The security-group rule is a setup task.
- Moving Tomcat, Solr or the analysis service into containers.
- Any change to the old Website repository or its script, which is retired by this spec,
  not edited.
