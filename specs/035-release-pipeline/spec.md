# Feature Specification: The release pipeline

**Feature Branch**: `spec035/release-pipeline`

**Created**: 2026-12-08

**Status**: Draft; amended 2026-12-12 ([Amendment of 2026-12-12](#amendment-of-2026-12-12):
three pipelines, two pauses, checks in full on the release server only)

**Input**: User description: a pipeline, kept in this repository, that releases the website
to dev and then to production when someone presses play. It runs on the release server's
build service (Jenkins), deploys dev first, and goes on to production only once a person
approves it there. It replaces the old Website repository's manual script
`management/pass2production.sh`, whose every step is decided in
[research.md](research.md) R1.

## Decisions already made

Made by the project's owner, 7 and 8 Dec 2026, and not reopened by this spec:

- **D1. Where it runs.** On the release server's Jenkins. It deploys dev first; production
  follows only after a person approves it in Jenkins (an input step). _Amended 2026-12-12
  (A1, A2): two pipelines in this repository, the release checks and the move; the move
  waits for a person twice (A2)._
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
- **D7. Checks after each deploy.** _Superseded 2026-12-12 by A4: the release checks run in
  full once, on the release server; dev and production get the smoke tests and the middle
  set only._ Smoke tests; the release checks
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
2. _Superseded 2026-12-12 (A4, US8): after dev's switch only the smoke tests and the middle
   set run; the release checks run on the release server (US7)._ **Given** the same, **When** dev's switch is done, **Then** the smoke tests, the release
   checks and the load test run against dev's origin under dev's own name, and their
   reports are kept with the run.
3. _Amended 2026-12-12: a smoke test or the middle set._ **Given** any smoke test or release check fails on dev, **When** the run ends, **Then**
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
   and the run ends as not approved after its time limit. _Amended 2026-12-12 (A2): the
   limit is 24 hours, at each of two pauses._
2. _Superseded 2026-12-12 (A4): production gets the smoke tests and the middle set, not the
   release checks._ **Given** approval, **When** production is staged and switched, **Then** its smoke
   tests, release checks and brief load test run against its origin, and their reports are
   kept with the run.
3. **Given** production's smoke tests fail after the switch, **When** the pipeline sees it,
   **Then** it rolls production back to what served before, and says so.
4. _Superseded 2026-12-12 (A4): no release checks on production, so no keep-or-roll-back
   question; a failed middle set leaves the release serving, uncleaned, for a person._ **Given** production's release checks or load test fail after the switch, **When** the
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
- **FR-003** (_superseded 2026-12-12 by FR-032 and FR-033_): The pipeline MUST deploy dev, then check dev, then wait for a person's approval
  in Jenkins before anything is done to production; without approval within a set time,
  the run ends with production untouched.
- **FR-004** (_superseded 2026-12-12 by FR-035_): A failed smoke test or release check on dev MUST stop the run before
  production.
- **FR-005**: Production MUST run the release's write-once tag (spec 032), and the pipeline
  MUST check the tag names the same images dev was checked with (_amended 2026-12-12, FR-031,
  FR-034: the images the release checks pipeline checked, which dev also runs_) (every image but nginx,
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
  step. (_Amended 2026-12-12, FR-036: cleanup follows the middle set, in the release's own
  run, or by a person's run of the job._)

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

- **FR-021** (_superseded 2026-12-12 by FR-027 and FR-035_): After each switch the pipeline MUST run the smoke tests, the release checks and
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

## Amendment of 2026-12-12

Decided by the project's owner on 12 Dec 2026, after the pipeline above was built and
before its first real run. Where this section and the text above disagree, this section
wins; the text above is kept, with what it replaces marked _superseded_ or _amended_, so
the history of the decision stays readable. Research: [research.md](research.md) R14 to
R24. Tasks: [tasks.md](tasks.md) Phase 10.

### What changes, in short

The one pipeline becomes three. The chatbot embeddings pipeline (another repository) runs
first, as one more upstream release step. Then a new **release checks** pipeline, started
by a person once every other release pipeline has finished, runs the release checks in full
once, against the release server's own site, and writes a **result record**. Then the
**move** pipeline (today's `deploy/release/Jenkinsfile`, simplified) refuses unless that
record passed for exactly the commit and images it is asked to move; stages both servers
unattended; waits for a person; switches dev; waits for a person again; and switches
production, taking a snapshot of production before and after. dev and production get the
smoke tests after each switch and a short **middle set** before the previous release is
cleaned up on each, never the full release checks.

### Decisions

- **A1. Three pipelines.** (a) The chatbot embeddings pipeline, out of scope here but for
  being upstream. (b) The **release checks** pipeline: a Jenkinsfile of its own in this
  repository, `deploy/release/checks.Jenkinsfile` (R14), its own Jenkins job. (c) The
  **move** pipeline: `deploy/release/Jenkinsfile`, simplified.
- **A2. Two pauses.** The move pipeline waits for a person twice: after both servers are
  staged, and after dev is switched and checked. Each pause waits 24 hours (a constant at
  the top of the Jenkinsfile); unanswered, the run stops and nothing more moves. A pause
  never holds one of the release server's two executors (R15).
- **A3. Approvers.** Jenkins on the release server has its own user database, no groups, and
  lets every logged-in user do anything. So a pause's `submitter` is a comma-separated list
  of user IDs from the `release-approvers` credential, and the gate is advisory until
  Jenkins' authorization is tightened (an [owner] task, R16). Production's cleanup needs an
  approver; a rollback stays open to anyone who can run the job.
- **A4. Three levels of check on a server.** (i) The smoke tests after each switch
  (`tools/release-check/smoke.ts`; production rolls back on their failure). (ii) The
  **middle set** before cleanup removes the previous release from that server: the smoke
  tests, an analysis result naming the served release (AQ4), a DOI new in this release found by search
  with its detail page and Pathway Browser view, the Table of Contents' NEW and UPDATED
  items matching the release date, a few Pathway Browser pages (a diagram, the details
  panel, an inferred pathway), news and statistics naming the new release, and
  `/download/current/` resolving to the new release's folder. No external links, no long
  suite. (iii) The **full** release checks, on the release server only, with build-time
  checks from the release's operating procedure added (R17). Not applicable any more: the
  MySQL slice and dump, the e-mails, and diffing the old pass-to-production script.
- **A5. Certificates are always validated.** Each server has a trust setting: the release
  server and production present publicly trusted certificates, validated normally; dev
  presents a Cloudflare Origin CA certificate, validated against Cloudflare's published
  Origin CA root, its name and expiry still checked. Today's skipping of validation whenever
  the site's address is mapped goes (R18).
- **A6. Snapshots of production, every release.** Before: after the second press of play,
  just before the switch. After: once the middle set has passed and cleanup is done. The
  pipeline waits for each to complete, shows their IDs on the run's page, keeps the last
  three releases' pairs and deletes older ones. dev gets none (R19).
- **A7. Everything in containers.** Every tool runs inside a Docker image; the Jenkinsfiles
  and their scripts are shell glue (docker, git, ssh and standard shell utilities). The
  release server has no Node.js (R20).
- **A8. A release hold.** The release server's nightly self-update skips only while a
  Jenkins `sh` step runs, not while a run waits at a pause. A flag file the checks pipeline
  sets and the move pipeline clears at its end holds the update off; the record's match is
  the safety net (R21).
- **A9. Disk first.** Each pipeline checks the release server's free disk before it starts,
  and refuses early naming the free space and the need (R22).
- **A10. Load testing** stays deferred (User Story 4, unchanged).

### User Story 7 - The release is checked once, in full, on the release server (Priority: P1)

Once every other release pipeline has finished, a person presses play on the release checks
job with the release number. The release server's own site, which already serves the
release's data, is checked in full, together with what the release build made, and the job
writes a result record naming exactly what was checked.

**Why this priority**: the release checks take long and reach out to other sites; running
them once, where the release is built, replaces running them on dev and again on production,
and the record lets the move pipeline prove it moves what was checked.

**Independent Test**: run the job for a release; its record names the release, the commit
the site serves, every image's digest (or local ID) and the result, and is in the release's
place in S3 and on the run's page. Run it again: a new record replaces it.

**Acceptance Scenarios**:

1. **Given** the release server's site serving the release, **When** the job runs, **Then**
   the smoke tests, every release check and the build-time checks run against the site at
   its name mapped to the release server's own loopback address, with its certificate
   validated, and the record says passed.
2. **Given** a broken external link, **When** the job runs, **Then** the run is unstable, not
   failed, and the record still says passed, naming the external-link report as broken.
3. **Given** any release check or build-time check fails, **When** the job ends, **Then** the
   record says failed, and is written all the same.
4. **Given** the site's images change while the job runs (a self-update), **When** the job
   reads them again at its end, **Then** the record says failed, naming the change.
5. **Given** a release server with too little free disk, **When** the job starts, **Then** it
   refuses before anything runs, naming the free space and the need.

### User Story 8 - A checked release moves to dev and production with two presses of play (Priority: P1)

A person starts the move pipeline with the release number and the commit. It refuses unless
the latest record passed for exactly that commit and its images; stages both servers; waits;
switches dev and checks it; waits; then snapshots, switches and checks production, cleans up
both servers, and snapshots production again.

**Why this priority**: it is the release itself, now with a person's word before dev and
before production, and no long suite in between.

**Independent Test**: with a passed record, run the pipeline; at the first pause both
servers are staged and nothing serves differently; after the first play dev serves the
release, its smoke tests and middle set green; after the second, production does, both are
cleaned up and the snapshot pair is listed. With a record for another commit, the run stops
at Check.

**Acceptance Scenarios**:

1. **Given** no record, a failed record, or one for another release, commit or image,
   **When** the move pipeline starts, **Then** it stops at Check before anything is sent to
   a server, saying to rerun the release checks pipeline.
2. **Given** a passed record, **When** the run reaches the first pause, **Then** both servers
   are staged, nothing that serves has changed, and no executor is held while it waits.
3. **Given** a pause unanswered for 24 hours, **When** it lapses, **Then** the run stops and
   nothing more moves.
4. **Given** dev's smoke tests or middle set fail, **When** the run ends, **Then** production
   serves what it served before (it was only staged), and nothing more is sent to it.
5. **Given** the second press of play, **When** the release tag does not name the commit,
   **Then** the run stops before production's snapshot or switch.
6. **Given** production's smoke tests fail after its switch, **When** the pipeline sees it,
   **Then** it rolls production back at once.
7. **Given** production's middle set fails, **When** the run ends, **Then** the release
   serves, nothing is cleaned up on either server, and cleanup stays refused until the
   middle set passes for that release on that server.

### User Story 9 - Production can be put back from a snapshot (Priority: P2)

Every release leaves a snapshot of production's volumes from just before its switch and
from just after its cleanup, listed on the run's page, with the last three releases' pairs
kept.

**Why this priority**: the rollback step restores what the deploy script recorded; a
snapshot is the way back when that is not enough.

**Independent Test**: after a release, the run's page lists two snapshot IDs per volume,
tagged with the release; after the fourth release, the first release's pair is gone and no
other snapshot was touched.

**Acceptance Scenarios**:

1. **Given** the second press of play and the release tag checked, **When** the run reaches
   production, **Then** a snapshot of each of production's volumes completes before the
   switch begins, and a failed snapshot stops the run with nothing moved.
2. **Given** the middle set passed and cleanup done, **When** the run nears its end,
   **Then** the after snapshots complete and are listed.
3. **Given** more than three releases' pairs, **When** the after snapshots are done,
   **Then** the oldest pairs, and only snapshots this pipeline tagged, are deleted.

### Edge cases (amendment)

- The release server's site updates itself between the checks and the move: the record no
  longer matches the commit or images, and the move pipeline refuses, saying to rerun the
  checks. The release hold makes this rare; it does not make it impossible.
- A move run is abandoned at a pause: the release hold stays set, so a new run still finds
  the record matching; the operator clears it by hand when the release is given up.
- The release tag is made only after the first pause: allowed; it is checked after the
  second press of play (R24).
- java-library and pdf-export are built on each server and have no registry digest: the
  record names their local image IDs, and the move pipeline does not compare them (R23).
- A snapshot after the switch fails: the release serves, the run fails, and
  `ACTION=cleanup-production` (cleanup, already done, says so) takes the after snapshot
  again.

### Functional Requirements (amendment)

**Pipelines**

- **FR-026**: The release MUST go through three pipelines in order: the chatbot embeddings
  pipeline (another repository), the release checks pipeline
  (`deploy/release/checks.Jenkinsfile`) and the move pipeline (`deploy/release/Jenkinsfile`),
  each its own Jenkins job, each started by a person.
- **FR-027**: The release checks pipeline MUST take the release number, run the smoke tests,
  every release check (the `release` project of `e2e/release/`) and the build-time checks
  (FR-030) against the release server's own site, at its name mapped to the release
  server's loopback address, validating its certificate; the external-link report MUST mark
  the run unstable at worst, never failed. It MUST be rerunnable on its own.
- **FR-028**: The release checks pipeline MUST read what the release server's site serves
  before its checks and again after them: the commit (every published image's revision
  label, which must agree), each published image's registry digest, each locally built
  image's ID, and the release its content service reports, which must be the release asked
  for. A difference between the two readings MUST fail the record.
- **FR-029**: Every run of the release checks pipeline MUST write a result record
  ([contracts/checks-record.md](contracts/checks-record.md)), passed or failed, to the
  release's own folder in the private releases place in S3, beside the other steps' outputs,
  and archive it with the checks' reports on the run's page.
- **FR-030**: The full checks MUST include the release build's own outputs: the diagram
  files' count against the previous release's, within a margin; each download file present
  and not much smaller than the previous release's (the exporters' files, SBML, BioPAX,
  interactors, the book, GO-CAMs); the search index's icon mapping files and the sitemaps
  present and made for this release; BioModels cross-references present.
- **FR-031**: The move pipeline's Check MUST refuse unless the latest record says passed for
  the release asked for, its commit is `COMMIT`, every published image it names has the
  registry digest that image has at `COMMIT` and the revision label `COMMIT`, and both
  locally built images are named in it; a refusal MUST say to rerun the release checks.
- **FR-032**: The move pipeline MUST run, for `ACTION=release`: Check; staging of dev and
  production (each `check` then `stage`), unattended; the first pause; dev's switch, smoke
  tests and middle set; the second pause; the release tag's check; production's snapshot
  before; production's switch and smoke tests; production's middle set; cleanup of
  production then dev; production's snapshot after; the finish. It MUST NOT run the full
  release checks on dev or production.
- **FR-033**: Each pause MUST wait at most a fixed time (24 hours, one constant), after which
  the run stops and nothing more moves; it MUST NOT hold an executor while it waits; every
  stage of one run MUST use the checkout of `main` the run began with; each stage MUST
  archive its own outputs.
- **FR-034**: Production MAY be staged before the release tag exists (its `stage` pulls the
  commit's images); the release tag MUST be checked after the second press of play and
  before production's snapshot and switch, and production's own `switch` MUST check it again.
- **FR-035**: After each switch the smoke tests MUST run; on production their failure MUST
  roll production back at once; on dev their failure, or the middle set's, MUST end the run
  before the second pause. The middle set MUST run on each server after its smoke tests and
  MUST record its result for that release, commit and server.
- **FR-036**: Cleanup of a server MUST be refused unless the middle set passed on that server
  for that release and the commit it serves. In a release run, cleanup follows production's
  middle set; `ACTION=cleanup-production` MUST first be approved by an approver; cleanup of
  dev and every rollback stay open to anyone who can run the job. The middle set MUST be
  rerunnable alone for each server.
- **FR-037**: The pauses and production's cleanup question MUST be answerable only by the user
  IDs in the `release-approvers` credential (Jenkins' `submitter`); an empty list MUST be
  refused. Until Jenkins' authorization is tightened, this gate is advisory, and the
  documentation MUST say so.

**Cross-cutting**

- **FR-038**: No check MUST skip certificate validation. Each server's trust setting is
  `public` (the system's trusted roots) or `cloudflare-origin` (Cloudflare's published Origin
  CA root, kept in this repository with its fingerprint), and the name and expiry are always
  checked. A test MUST refuse any code path that ignores certificate errors.
- **FR-039**: The move pipeline MUST snapshot every volume of production named in Jenkins,
  before the switch and after cleanup (A6), wait for each snapshot to complete, list the IDs
  in the log and in an archived file, tag them with the release, the kind and the pipeline,
  keep the last three releases' pairs and delete older ones, never touching a snapshot
  without the pipeline's tag. A failed snapshot before the switch MUST stop the run with
  nothing moved. AWS is reached from a pinned aws-cli image with the instance role; volume
  IDs live in Jenkins only.
- **FR-040**: Every tool the pipelines run MUST run in a Docker image: node and TypeScript
  steps in the release's content-node image at the commit (its revision label checked),
  Playwright in its pinned image, AWS in a pinned aws-cli image. A test MUST refuse host
  calls to `node`, `npx`, `python`, `java`, `aws` or `R` in both Jenkinsfiles and the scripts
  they run. (`deploy/release/deploy-release.sh`, which runs on dev and production, is outside
  this rule: R20.)
- **FR-041**: The release checks pipeline MUST set the release hold at its start; the move
  pipeline MUST clear it at its finish. The release server's self-update MUST skip while the
  hold is set (a server task: its script is not in this repository).
- **FR-042**: Each pipeline MUST check the release server's free disk before its first step
  and refuse early, naming the free space and the need.
- **FR-043**: The load test stays deferred (FR-022 unchanged).

### Key entities (amendment)

- **Result record**: one per run of the release checks pipeline: the release, the commit, each
  image's digest and revision (or local ID), each check's result, the build-time figures,
  the reports' places, passed or failed.
- **Middle record**: one per server and release: the middle set's result for a commit, read
  by cleanup's gate.
- **Snapshot pair**: production's before and after snapshots of a release, tagged.
- **Release hold**: a flag file on the release server.

### Success criteria (amendment)

- **SC-008**: The move pipeline refuses every run whose record is missing, failed, or for
  another release, commit or image (spec cases for each, and a rehearsal with a stale record).
- **SC-009**: While a move run waits at either pause, both of the release server's executors
  are free (seen in a rehearsal).
- **SC-010**: After each production release, a before and after snapshot of each volume exist,
  and no more than three releases' pairs.
- **SC-011**: No code path of the checks or the pipelines ignores a certificate error (a test).
- **SC-012**: No host call to `node`, `npx`, `python`, `java`, `aws` or `R` in the Jenkinsfiles
  or their scripts (a test).

### Open questions and assumptions (amendment)

Assumptions made in writing this amendment, each to be confirmed or changed by the owner;
the tasks proceed on them until then:

- **AQ1.** In a release run, production's cleanup needs no further question: the second press
  of play is an approver's. Only `ACTION=cleanup-production` asks an approver.
- **AQ2.** dev's middle set runs right after dev's smoke tests, before the second pause, so
  the person pressing play sees it; dev's cleanup waits until production's middle set has
  passed, so dev keeps its way back while production is in doubt.
- **AQ3.** A failed middle set on production does not roll back (the smoke tests passed): the
  release serves, and a person reruns the middle set (`ACTION=middle-production`) or rolls
  back.
- **AQ4.** The old Analysis tab's red or yellow "warning flag" meant the analysis
  service's data did not match the graph database (an analysis file from another
  build). The new Pathway Browser shows no such warning, so the check in its spirit is
  the database agreement the smoke tests already make (content and analysis services
  on the same release and database), plus an analysis result whose summary names the
  release being served. The flag buttons beside found identifiers stay a person's
  check (`#check-analysis-flags`).
- **AQ5.** `ACTION=stage-production` stays, for staging production days ahead.
- **AQ6.** The cleanup gate lives in the pipeline (a script reading the middle record), not in
  the deploy script: the forced command's grammar stays `<release> <step>`.
- **AQ7.** The before snapshot is waited for before the switch, which lengthens the time from
  the second press to the switch by the snapshot's duration.

Open questions, generic, for the owner or the release server's operator: research.md OQ13 to
OQ18.

## Clarifications

### Session 2026-12-12

- Q: One pipeline or several? → A: Three: the chatbot embeddings pipeline (other
  repository), a new website release checks pipeline with its own Jenkinsfile here, and the
  existing move pipeline, simplified.
- Q: Where and when do the full release checks run? → A: Once, on the release server, against
  its own site at its name mapped to the loopback address, with a publicly trusted
  certificate validated; started by a person pressing play after every other release
  pipeline has finished. Broken external links mark the run unstable, never failed.
- Q: What ties the checks to what is moved? → A: A result record: release, commit, every
  image's registry digest and revision label (local image IDs for java-library and
  pdf-export, which are built on the server), pass or fail, the reports' places; archived
  with the release's other step outputs in the private releases place in S3. The move
  pipeline refuses unless it passed for exactly that commit and those images; the release
  server's site updates itself nightly, so a mismatch means rerun the checks.
- Q: What does the move pipeline do? → A: Check (the record), stage both servers unattended,
  pause, switch dev and smoke test, pause, snapshot production, switch production and smoke
  test (rolled back on failure), middle checks on production, cleanup, snapshot production,
  the finish list. No full release checks on dev or production; the keep-or-roll-back stage
  goes.
- Q: How long does a pause wait, and what may it hold? → A: 24 hours each, a configurable
  constant; on timeout the run stops and nothing moves. It must not hold an executor: the
  server has two, on the built-in node, and no agents.
- Q: Who may approve? → A: A comma-separated list of user IDs from the `release-approvers`
  credential (Jenkins there has no groups, and logged-in users can do anything, so the gate is
  advisory until authorization is tightened: an owner task). Production's cleanup needs an
  approver; rollback stays open to anyone who can run the job.
- Q: Which checks run where? → A: Smoke after each switch; the middle set before cleanup on
  each server; the full set on the release server only, with the release operating
  procedure's build-time checks added. The MySQL slice and dump, the e-mails and diffing the
  old script no longer apply.
- Q: Certificates? → A: Never skip validation. The release server and production: publicly
  trusted. dev: a Cloudflare Origin CA certificate, validated against Cloudflare's published
  Origin CA root, name and expiry checked. A test that no path ignores certificate errors.
- Q: Snapshots? → A: Production, every release: before (after the second press, just before
  the switch) and after (middle checks passed, cleanup done); waited for, IDs on the run
  page, the last three releases' pairs kept. aws-cli in a pinned image with the instance
  role, which needs EC2 snapshot permissions (an owner task). Volume IDs in Jenkins, never in
  the repository. dev: none.
- Q: Tools on the release server? → A: Every tool in a Docker image; the release server has no
  Node.js, so `upload-files.sh`'s direct `node` call is a bug the first real run would hit.
  A test refuses host calls to node, npx, python, java, aws and R.
- Q: The nightly self-update during a release? → A: A release hold flag the checks pipeline
  sets and the move pipeline clears; the self-update script on that server honours it (a
  server task); the record's match is the safety net.
- Q: Disk? → A: Each pipeline checks free space before starting and refuses early, naming the
  free space and the need (the release server's disk was nearly full during a release
  build).
- Q: Load testing? → A: Still deferred.
