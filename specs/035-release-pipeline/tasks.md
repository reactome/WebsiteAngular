# Tasks: The release pipeline

**Input**: Design documents from `specs/035-release-pipeline/`

**Prerequisites**: [plan.md](plan.md), [spec.md](spec.md), [research.md](research.md),
[data-model.md](data-model.md), [contracts/](contracts/), [quickstart.md](quickstart.md)

**How each task is done**: one pull request per task, its own adversarial review, every
new check **seen failing first** (constitution III; each task names its red run), and
`tasks.md` ticked with the PR number in the same pull request. Public repository: no host,
address, server path, bucket, account, key, person or internal process (FR-025); T001's
check holds the first three, review the rest, and each task adds the files it creates to
that check's list (`SCANNED` in `deploy/release-server/public.spec.ts`), and takes an entry
off its `NOT_YET` list once the entry exists.

**Who does it**: **[server]** tasks are done by the release server's operator, on the
servers or in Jenkins; **[owner]** tasks need the project's owner or the AWS console (access
rules, roles). Either kind is ticked with what was done, never with the server's details or
figures, which stay in the operator's notes. Every other task is done in this repository.

## Format: `[ID] [P?] [Story] [server|owner?] Description`

- **[P]**: can run in parallel (different files, no dependency on an unfinished task)
- **[Story]**: US1–US6 (spec.md)
- **[server]**, **[owner]**: who does it (above); no repository change unless the task says so

**Phase order** follows what each story needs, not only its priority: the key (US6) and
the shared host (US5) come before the first release to dev (US1) can be rehearsed.

---

## Phase 1: Setup

- [x] T001 Extend `SCANNED` in `deploy/release-server/public.spec.ts` with `specs/035-release-pipeline`, `deploy/release`, `tools/load-test`, `deploy/nginx/candidate.conf` and the new files of `tools/release-check` and `e2e/release` this spec adds (each by name; later tasks add theirs), so every file this spec adds is held to spec 032's allowlist (FR-025, SC-007). `deploy/graphdb` is not scanned: its existing files name generic system paths the allowlist does not hold; review covers the lines this spec changes there. Seen failing: a made-up host name (one ending in `.internal`) planted in `specs/035-release-pipeline/spec.md` is reported; removed again before the commit. Done (#1253).
- [ ] T002 [owner] Relay research.md's open questions (OQ1–OQ12) to the release server's operator, and mark each answered in `specs/035-release-pipeline/research.md` by its number only ("OQ1: answered, see the operator's notes"); where an answer changes a decision, change the decision there in the same PR, in public terms.

---

## Phase 2: Foundational (blocks every story)

**Purpose**: the pieces every story uses, with no change to what beta serves.

- [x] T003 Make every port in `docker-compose.yml` a setting with today's value as its default (the site 4200 and 4001, render 4310, MCP 4320, the analysis gateway 4350, java-library 4360, pdf-export 4370, content-node 4400, and the addresses that name them), and list them in `.env.example`, with a block for dev's set (research R6). A spec, `deploy/compose-ports.spec.ts`, reads `docker compose config` with no `.env` and checks every port equals today's, and with dev's set checks none of today's remains. Seen failing: one port left literal. beta's deploy after merge recreates nothing (a dry run first, as spec 032 T001 did). Done (#1254): the services in the host's network take their ports, and the addresses their images default, from `deploy/compose-ports.yml`, which only a project on another set names; beta's configuration and every service's hash are unchanged.
- [x] T004 [P] `deploy/graphdb/next-release.sh`: the compose project name (today `websiteangular`), content-node's and java-library's health ports (4400, 4360), the Tomcat unit (`tomcat9`), the host graph's unit (`neo4j`) and the credentials file (`CONTENT_NODE_ENV_FILE`, given rather than found in the sudo user's home) become settings with today's values as defaults (research R5). `deploy/graphdb/next-release.spec.ts` covers each. Seen failing: a fake `docker` on `PATH` is asked for `websiteangular-graphdb-1` under another project name. Done (#1255): `COMPOSE_PROJECT` (else compose's own name for the checkout), `CONTENT_NODE_PORT`, `JAVA_LIBRARY_PORT`, `TOMCAT_UNIT` (its logs in `TOMCAT_LOGS`, else the log folder named after the unit), `HOST_GRAPH_UNIT` and `CONTENT_NODE_ENV_FILE`; compose is given the same project name.
- [x] T005 `deploy/graphdb/next-release.sh`: `fill` as a subcommand of its own (the read-only image and its volume, starting no graph), which `switch` still runs when it has not been; its restarts skip a service that is not running (so a switch before the stack starts neither fails nor starts it); and its rollback to a host database stops that database before falling back to the container (research R5, R7). Spec cases with fakes recording calls. Seen failing: with a fake `systemctl` whose host database never listens, the old code's call log shows the container started while the host database was only disabled; and with content-node stopped, the old `rollback` starts it. Done (#1257): `fill` builds and fills, starting nothing; `switch` builds again and fills only what `fill` has not. Restarts and rollback act on what ran when the switch began, recorded beside the state before anything serving is touched, so a service the switch itself stopped is started again and one that never ran is not. A host database that does not come back is stopped before the container starts, and if it cannot be stopped the container is not started and the rollback exits 1.
- [x] T006 [P] The release manifest: `tools/release-check/manifest.ts` writes a manifest from the release number, target, commit, image tag and the files' S3 listing, and validates one (contracts/release-manifest.md); `tools/release-check/manifest.spec.ts`. Its new files join T001's `SCANNED`. Seen failing: a manifest with a key outside the release's prefix, an extra field, a second `solr-index`, each accepted by a validator with that rule removed. Done (#1256): `write` and `validate`, keys by allowlist under the release's own prefix, each file once and each key once; `validate` takes the manifest only byte for byte as written and prints what it checked, which the deploy script is to use (T009).
- [x] T007 The smoke tests: `tools/release-check/smoke.ts` (research R8), reaching the origin under the site's name when `SITE_ADDRESS` is given (skipping certificate checks only then), reusing `tools/release-check/edge-block.ts` for the edge's page, exit 1 naming each failed check; added to `tools/load.spec.ts`'s `RUN_ON_LOAD` (it does its work when run); `tools/release-check/smoke.spec.ts` against a local stub. Its new files join T001's `SCANNED`. Seen failing, each against the stub: the previous release's version; `/download/current/` serving another file than `/download/<release>/`; an analysis finding no identifiers. Done (#1258): ten checks (the home, pathway and detail pages, the pathway asked of the content service by name, its release, a search, the UniProt, microarray and interactor analyses, the database agreement, and `/download/current/` against the release's folder), each request with a deadline and the run with one; certificates unchecked only with `SITE_ADDRESS`. All ten pass against beta through its origin.

---

## Phase 3: User Story 6 - The deploy key can do nothing else (Priority: P2)

**Goal**: the forced command and its script refuse everything but `<release> <step>`.

**Independent Test**: quickstart §2, the ten hostile forms refused and logged (SC-004).

- [x] T008 [US6] `deploy/release/deploy-release.sh`: the wrapper half (`SSH_ORIGINAL_COMMAND` matched whole against contracts/deploy-command.md's grammar, then `sudo -n` the installed copy) and the root half (arguments checked again, a `case` per step, nothing from the caller reaching a shell), syslog for every request, exit codes per the contract; `deploy/release/deploy-release.spec.ts` runs it with quickstart §2's ten hostile forms and checks each exits 64 having run nothing. Seen failing: the grammar without `^…$` anchors lets `99 status; id` through. Done (#1259): the fixed install path, PATH and `LC_ALL=C` set before anything runs; the wrapper half refuses a login with no command and anything outside the grammar, and otherwise runs `sudo -n -- <installed copy> <release> <step>`; the root half refuses unless it is root with two words that make one request in the grammar; each half logs to syslog, a refusal quoted and cut to 200 characters. Each step's body is its own task's: until then each fails (exit 1) naming that task. The spec also refuses twenty more forms, runs the six steps, and holds the script to no `eval`, `sh -c` or `source`. Also seen failing: with the root half's check removed, ten argument lists it refuses.
- [x] T009 [US6] In `deploy/release/deploy-release.sh`: the manifest's read and checks, `main` fetched from the settings' `REPOSITORY` and the commit refused unless on its history (exit 66), and the installed copy compared with the commit's (exit 65) (research R4); spec cases with fake `aws` and `git` on `PATH`. Seen failing: a commit only on a pull request's head is accepted with the history check removed; a script one byte different is accepted with the comparison removed. Done (#1260): `check` (and `stage`, before its own work) reads the settings without sourcing them (root's alone, known keys, values without a space, quote or `$`); reads the manifest from S3 and checks it with `main`'s `tools/release-check/manifest.ts`, fetched first into a bare repository of the script's own in `STATE_DIR` (root's alone; no hook, replacement, system or global git configuration), never the checkout, in node's image with no network, reading the commit only from what it printed; fetches the commit and refuses it (66) unless it is on `main`'s history; and refuses (65) unless the installed script's SHA-256 is the commit's copy's. The spec's repository is a bare repository serving a pull request's head by id, as the public one does. Also refused, each before the commit is fetched: a manifest missing, for another release or target, reformatted, with a key twice, or too large; and a commit the validator printed other than the file's.
- [x] T010 [P] [US6] `deploy/release/README.md`: the deploy account, the `authorized_keys` line (`restrict,from=,command=`), the sudo line, installing the script and its settings file (contracts/server-settings.md) outside the checkout, root-owned, with the checkout root-owned too; updating the installed copy when exit 65 says so. Placeholders only. Done (#1261): also the deploy account's shell (`/bin/sh`: bash, run by sshd, reads `.bashrc` first) and root-owned home, sshd taking none of the caller's environment, the state folder root's up to `/`, sudoers' regular expression with its comma escaped, and how a refusal by sudo itself shows; the sudoers file's path joins `public.spec.ts`'s allowlist.
- [x] T010a [US6] The manifest's validator runs on the node of the release's own content-node image at the commit's tag (`<REGISTRY>/content-node:<commit>`, pulled if the server does not have it), not `node:24` by tag (the owner's decision, 8 Dec): main's `tools/release-check/manifest.ts`, from the script's own repository, mounted read-only; no network, a read-only root, every capability dropped. The commit choosing the image is read from the manifest's one commit line and checked on `main`'s history first, the image refused unless its revision label is that commit and run by its id, and the commit the validator prints must be that commit. `REGISTRY` joins the settings. `tools/release-check/manifest.spec.ts` holds `manifest.ts` to Node's own modules, run alone on plain node. Seen failing: the label check removed; the printed commit's comparison removed; the history checked after the image is pulled; and `manifest.ts` with an import of `path`, of a file beside it, and an enum. Done (#1266). Review: the installed script's comparison moved before the image, so only a commit whose script is the installed copy chooses an image (seen failing: a commit one byte different had its image pulled); an image the step pulled is removed when the manifest is then refused; the validator runs as nobody; a check that crashes naming no problem fails (1) rather than refusing (66); `REGISTRY` needs a dot or a port in its host, so docker never reads it as a Docker Hub account; the import test reads the whole file, a string-named import included. Each seen failing.
- [ ] T011 [server] [US6] On dev, following `deploy/release/README.md`: create the deploy account, install the key (generated for this, no passphrase, its private half only in Jenkins' credential store), the forced command, the installed script, the sudo line and the settings; run quickstart §2 from the release server and from elsewhere.
- [ ] T012 [server] [US6] The same on production, following `deploy/release/README.md`.

---

## Phase 4: User Story 5 - dev and beta live side by side (Priority: P2)

**Goal**: dev as a second compose project on beta's host, under its own name.

**Independent Test**: both names answer from their own builds, both name the same release;
deploying one leaves the other's containers as they were; the analysis calls ReactomeGSA
makes to dev's name still answer.

- [x] T013 [US5] dev's nginx and its image, in one PR (`deploy/release-server/images.spec.ts` requires the configurations, `test-config.sh` and the publish legs to agree): `deploy/nginx/candidate.conf`, production's routing under dev's name and certificate, on a loopback listener behind the front door, upstreams at dev's port set (T003), `X-Forwarded-For` trusted from loopback, and `block-all-automation.conf` included with ReactomeGSA's four analysis paths exempted (research R6); the `nginx-candidate` image in `.github/workflows/publish-images.yml` and `.github/workflows/tag-release.yml` (its image count in the comments too); `deploy/nginx/test-config.sh` runs it; `deploy/nginx/candidate.spec.ts` holds its differences from `production.conf` to that list. `deploy/nginx/candidate.spec.ts` joins T001's `SCANNED`, and `candidate.conf` leaves its `NOT_YET`. Seen failing: a route added to `production.conf` only; the include removed; one analysis path left blocked for a Python client's user agent. Done (#1262): `candidate.conf` listens on `127.0.0.1:4443` alone, its upstreams the site, content-node, MCP and render at the candidate block's ports (Tomcat, DeltaSignal and the chat are the host's, at production's), its certificate dev's Let's Encrypt one; the exemption is `common/gsa-automation-exemption.conf`, whose map's default is MCP's exemption, read by one `if` (`$blocked_automation_candidate`). `candidate.spec.ts` builds the candidate's configuration from `production.conf` by the list and compares them directive for directive, and checks the exemption's four keys are `dev.conf`'s four locations for ReactomeGSA's calls. `test-config.sh` runs the image for real: `nginx -t`, the download proxy, the four calls reaching the analysis service with `python-requests`'s user agent while other paths (and Googlebot) get 403 and MCP is not refused, and the client counted by loopback's `X-Forwarded-For` but not by Cloudflare's address or header. `limits.spec.ts` and the contact budget's check read it too; `gsa-automation-exemption.conf` joins `SCANNED`. Also seen failing: `set_real_ip_from` removed (the client counted as loopback), and the candidate's publish leg removed (`images.spec.ts`, `workflows.spec.ts`, `main-tags.spec.ts`). Review: the site's server has `port_in_redirect off` (a listed difference, R6), or nginx's own redirects named the loopback port; the exemption's keys are anchored, case-sensitive expressions (a map's plain keys ignore case, which exempted `/analysisservice/import/form`); the spec refuses any upstream at one of today's ports and holds the four paths itself. Seen failing: each undone (`test-config.sh`: `/chat` and `/download/` redirected to `:4443`, two mixed-case paths let through; the spec: the analysis upstream at the gateway's 4350). Merged only once the registry holds an `nginx-candidate` repository the publishing role may push to [owner]: before that, the publish job's new leg fails and no image's `main` tag moves.
- [ ] T014 [US5] The front door in `deploy/nginx/dev.conf`: dev's name's block passes every request to dev's nginx on its loopback port over TLS, SNI and Host kept, the client's address forwarded (research R6); `tools/release-check/smoke.ts` gains a check, for dev only, that ReactomeGSA's four analysis paths answer through dev's name with a Python client's user agent. Merged in the same window as T018, so the name is never unanswered. Seen failing: `test-config.sh`'s check that the upstream is asked under dev's name, against a block without `proxy_ssl_server_name`; the smoke check against a stub answering 403 to that user agent.
- [x] T015 [P] [US5] Compose settings for a second project's MCP (research R6): the chat network and its alias, and the address its answers link to, beta's values the defaults; and `.env.example`'s candidate block (T003) names them for dev. `deploy/compose-ports.spec.ts` checks beta's config unchanged and dev's off the chat network. Seen failing: dev's config still joining the network under the alias. Done (#1263): `MCP_CHAT_NETWORK` (the network's name, `reactome_beta`) and `MCP_CHAT_NETWORK_EXTERNAL` (`true`) on the network's own entry, whose key is unchanged, `MCP_CHAT_ALIAS` (`reactome_mcp`), and the existing `MCP_REACTOME_BASE_URL`; with none set, beta's `docker compose config` and every service's hash are unchanged. dev's block puts its MCP on a network of its own that compose makes (`reactome-candidate-mcp`, not external), under another alias, linking to dev's name. `compose-ports.spec.ts` checks beta's place with no settings and with beta's values given, and dev's off the chat's network; also seen failing: the compose file's network and alias literal again. Review: the spec also holds the network's key (`reactome_beta`, in MCP's networks and the top level), which the service's hash covers (seen failing: the key renamed, its name and place the same, and mcp's hash changed); `.env.example` says to set the four `MCP_` lines together, as `MCP_CHAT_NETWORK_EXTERNAL=false` alone would have compose take the chat's network by its name.
- [x] T016 [US5] `deploy/graphdb/next-release.sh`: the project that holds the previous graph container as a setting (its graph stopped by `switch` before the new one starts, research R6), and the state file kept per project. Spec cases with fakes. Seen failing: a switch in dev's project leaves beta's graph container running in the call log. Done (#1264): `PREVIOUS_GRAPH_PROJECT` (unset: this project). `switch` records `previous_project` with the release that served, and stops that project's graph (`docker stop --time 120`) before this one's starts, also on a finished switch's second run. A rollback stops this project's graph and starts the other's again, never two at once (after an interrupted stop, once that graph has stopped). `cleanup` removes the other's stopped container and graph volumes only when this project's record says its graph was taken from it, keeping that note while any is left. A hand-over stopped part way is refused, saying to roll back. The record is `<project>.state` in the state folder (`NEXT_RELEASE_STATE_DIR`, today's folder by default). The folder's single earlier record, and its record of what ran (each on its own), stay with the project that wrote them: at a hand-over they go to the project the graph is taken from, never the one taking it; otherwise they are taken in as before unless another project on the host has a graph container. Also seen failing: each review fix undone (the wait after an interrupted stop, the other projects' containers checked before taking the record in, then beta with no container taking it in as before, cleanup's check of the record and the note it keeps, the stop on a finished switch's second run), and the records kept in one file again.
- [ ] T017 [server] [US5] Measure on dev's host what a release adds (images at a tag, extracted; the graph's base and read-only images and volume; the index; the analysis files; the files folder) and free disk and memory (OQ8); keep the figures in the operator's notes; set `DISK_MARGIN` in the deploy script's settings (contracts/server-settings.md) from them, and note the figures production's first staging will use (research R6).
- [ ] T018 [server] [US5] Bring dev up as `deploy/release/README.md` and spec 032's guide say: a second checkout and compose project with dev's port set in `.env`, `COMPOSE_PROFILES=graph` moved from beta's `.env` to dev's, with the graph handed over at dev's first release (research R6), `NGINX_ENV=candidate`, T014's front door deployed on beta, dev's certificate, `BETA_PROJECT` in dev's settings, beta's files folders at dev's `current` links; run the independent test above.

---

## Phase 5: User Story 1 - A release reaches dev by pressing play (Priority: P1) 🎯 MVP

**Goal**: `ACTION=release` deploys and checks dev, stopping before production on a failure.

**Independent Test**: quickstart §4.

- [x] T019 [US1] `stage` in `deploy/release/deploy-release.sh` (research R5): a worktree at the commit (made with git in the script's own repository in `STATE_DIR`, never with the checkout's `.git`, which another account may be able to write: T009's review), the images pulled at the commit's tag, `next-release.sh fill`, java-library and pdf-export built one at a time, the files downloaded, checked against the manifest and unpacked into release-numbered folders with their owners; idempotent. Spec cases with fakes. Seen failing: a second `stage` re-downloads; a file one byte short is unpacked with the size check removed. Done (#1267): the tree is `<STATE_DIR>/trees/<commit>`, a worktree of the script's own repository (git's own configuration and hooks only), made again when changed; the commit's compose file must name the release's graph (else 66); its `.env` is the serving checkout's with `IMAGE_TAG` and the two files folders the release's, beside a copy of the override; images pulled in it, `next-release.sh fill`, java-library and pdf-export built one at a time under `<project>-<service>:<commit>` by a compose file the script adds, compose's serving tag never touched; each file downloaded, checked by size then SHA-256 (66), and put in `<RELEASES_DIR>/<NN>/{search,analysis,files}` by `tar` run as the kind's owner (`SERVICE_OWNERS`, never root), the analysis files made their owner's in root's download folder and moved into a folder root keeps; archives `.tar`, `.tar.gz` or `.tgz` (else 66); a file staged with another checksum, or there but not staged by the script, refused (68); the checkout's `.env` and override must be root's alone. Review: each of those last four (the analysis file installed into its owner's folder, by a path a link could swap; builds under compose's serving tag, lost on an interrupted tag; an unmarked serving folder removed; the checkout's files unchecked), a stale override in a reused tree, `<NN>` unchecked, root as an owner, and two analysis files of one name; each seen failing. Second review: the compose files read strictly once and given to pull and build alike (a form the script misread had the build use other files than the pull), all four files checked before any is touched, each seen failing. Third review: `COMPOSE_FILE: value` (compose's other form) counted too, and `next-release.sh fill` given the same files; each file checked again just before it is replaced; an existing analysis folder others can write refused (seen failing); the staged mark written before the half-done one goes, so a stop between them recovers by itself. Fourth review: tests for fill's compose files, `COMPOSE_PATH_SEPARATOR: value`, and a staged file replaced by a link to nothing (now refused before the pulls and builds). Also seen failing: a stage that does not skip a staged file fetches it again. README §7, and §8's exit-65 wording (an older commit's copy is refused too: T010a's second review).
- [ ] T020 [US1] `switch` and `rollback` in `deploy/release/deploy-release.sh` for a server already on the stack (research R5): the server record (data-model.md), `.env` edits with the previous copy kept, `next-release.sh switch`, the index swap, both analysis files relinked and the results emptied, `docker compose up -d`, the releases folder's `current` links moved (beta reads them, research R6), beta's graph readers restarted when `BETA_PROJECT` is set (FR-018), a self-rollback on a failed health check. Seen failing: a fake health check failing leaves the new tag in `.env`; with `BETA_PROJECT` set, the call log lacks beta's content-node restart.
- [ ] T021 [US1] `cleanup` and `status` in `deploy/release/deploy-release.sh`, and the long steps run detached with progress in the state folder, a second request answered 75 while one runs. Seen failing: `cleanup` with a folder a `current` link names in its list.
- [ ] T022 [US1] The disk check in `deploy/release/deploy-release.sh`'s `check` and `stage` (research R6; exit 67 saying need and free), with the spec on a fake `df` and `docker`. Seen failing: a need one byte above free is accepted with the comparison inverted.
- [ ] T023 [US1] `deploy/release/Jenkinsfile`: parameters, credentials by id (contracts/jenkins-job.md), the Check stage (parameters, the graph release at the commit, the images at the commit, a file of the release on the download site, the files in S3, manifests written with T006), the dev stage (`check`, `stage`, `switch`, polling `status`), `disableConcurrentBuilds()` and a lock per target, mail to `NOTIFY` on failure; `deploy/release/Jenkinsfile.spec.ts` checks the stages' order and that no literal host, address or key is in the file. Seen failing: the spec against a copy with the dev stage before Check.
- [ ] T024 [US1] `e2e/release/database-agreement.spec.ts`: the content service's database name and release equal the analysis service's (research R2). In `RELEASE-TESTING.md`, `#check-database-info` becomes **auto** naming it and leaves the list; counts updated (`tools/release-testing.spec.ts`). Its new files join T001's `SCANNED`. Seen failing: against a stubbed analysis answer naming the previous release.
- [ ] T025 [P] [US1] `e2e/release/content-currency.spec.ts`: the Pathway Browser shows the release the database serves; `/content/toc` and `/content/doi` name it (research R2). Seen failing: with the expected release one lower.
- [ ] T026 [P] [US1] `e2e/release/diagram-coverage.spec.ts`: one inferred pathway of the release, found from the release's own data, draws (research R2). Seen failing: with the drawing check pointed at a canvas the pathway never fills, it fails; and pointed at a species with no inferred pathways, it fails rather than skipping.
- [ ] T027 [US1] `e2e/release/new-doi.spec.ts`: a NEW entry from the release's DOI list is found by search, and its detail page and Pathway Browser view open on it (research R2). `#check-new-doi` becomes **auto** in `RELEASE-TESTING.md` and leaves the list. Its new files join T001's `SCANNED`. Seen failing: with the search's expected id changed.
- [ ] T028 [US1] `#check-download-current` becomes **auto** in `RELEASE-TESTING.md`, naming `tools/release-check/smoke.ts` (T007) and the pipeline's smoke stage, and leaves the list; counts updated. Seen failing: `tools/release-testing.spec.ts` with the row marked auto but still listed.
- [ ] T029 [US1] The dev checks stage in `deploy/release/Jenkinsfile`: smoke tests (T007); `npm run e2e:release` in Playwright's image at `package.json`'s version with `E2E_BASE_URL` and `E2E_SITE_ADDRESS`, without the external-link test; then that test alone, under `catchError` (unstable, never failed); reports archived; any smoke or release-check failure ends the run before the approval. The Jenkinsfile spec checks it. Seen failing: a copy running the external-link test in the gating invocation.
- [ ] T030 [server] [US1] The Jenkins job reading `deploy/release/Jenkinsfile` from `main`; the credentials by id (contracts/jenkins-job.md), the approvers' group; Jenkins' declarative linter run on the file; containers runnable by the job (OQ5, OQ11).
- [ ] T031 [owner] [US1] S3 access (research R3): Jenkins writes the release's `website` folder and the load baselines; dev and production read the release's prefix (OQ1, OQ2), instance roles only; recorded as done in `specs/035-release-pipeline/research.md` OQ1.
- [ ] T032 [owner] [US1] The security-group rules admitting 443 and SSH on dev and production from the release server, in addition to what they admit now (research R9, OQ3).
- [ ] T033 [server] [US1] Read each target's origin certificate with research R9's command from the release server (OQ4) and set the checks' certificate handling in Jenkins from it; mark OQ4 answered in `specs/035-release-pipeline/research.md`.
- [ ] T034 [server] [US1] Rehearse quickstart §4 on dev: a release to dev with the approval declined; then a branch with a failing check: the run stops before the approval and production's `status` is unchanged (SC-002).

---

## Phase 6: User Story 4 - The load test is a gate, not a chore (Priority: P2)

**Goal**: k6 against dev after each deploy, briefly against production after its switch.

**Independent Test**: two runs against dev, the first recording the baseline; a threshold
below what dev achieves fails the run, naming it.

- [ ] T035 [P] [US4] `tools/load-test/`: the four scenarios, the dev and production profiles, the thresholds and the edge-page check (research R10), TypeScript with k6's types (`@types/k6` pinned), the k6 scripts in `tools/load-test/k6/`, type-checked by `tools/tsconfig.json` and never imported under Node; origin mapping through k6's `hosts`, certificate checks skipped only with an address. Seen failing: a run against a local stub answering the edge's page.
- [ ] T036 [P] [US4] `tools/load-test/compare.ts`: a run's summary against the baseline (a scenario's 95th percentile above 1.5 times the baseline's fails, naming the figures); `tools/load-test/compare.spec.ts`; `tools/load-test` joins `tools/load.spec.ts`'s `SERVICES`. Seen failing: a summary 1.6 times the baseline passes with the factor read the wrong way.
- [ ] T037 [US4] The load stages in `deploy/release/Jenkinsfile` (dev after its checks; production after its smoke tests), `NEW_BASELINE`, the baseline read from and written to S3; the Jenkinsfile spec checks the baseline is written only on a first run or `NEW_BASELINE`. Seen failing: a copy writing it on every run.
- [ ] T038 [server] [US4] The first run against dev records the baseline; tune the profiles and thresholds against it, and record the chosen thresholds (not the figures) in `specs/035-release-pipeline/research.md` R10 and `tools/load-test/` (a pull request of its own, reviewed as any other).
- [ ] T039 [US4] `#check-load-test` becomes **auto** in `RELEASE-TESTING.md` naming `tools/load-test/` and the pipeline's load stage, and leaves the list; counts updated. Seen failing: `tools/release-testing.spec.ts` with the item left in the list.

---

## Phase 7: User Story 2 - Production follows only once a person approves (Priority: P1)

**Goal**: approval, the release tag, production's switch and checks, rollback.

**Independent Test**: an approved run serves the release on production with its checks
green; a declined one leaves production untouched.

- [ ] T040 [US2] Production in `deploy/release/deploy-release.sh`: `stage` pulls the commit's images when `Release<NN>` does not exist yet; `switch` refuses (exit 66) until the git tag `Release<NN>` is on the manifest's commit and on every image at its digests, then runs at that tag. Seen failing: a tag on another commit accepted with the check removed.
- [ ] T041 [US2] The approval in `deploy/release/Jenkinsfile`: an `input` open to the approvers' group, 72 hours, showing the release, commit and dev's results and reminding of the release-tag workflow; then the release tag's digests checked against the commit's. The Jenkinsfile spec: no production stage outside the approval's branch, and `submitter` set. Seen failing: a copy with the production stage before the `input`.
- [ ] T042 [US2] Production's stages in `deploy/release/Jenkinsfile`: `check`, `stage` (done if staged ahead), `switch`; its checks (smoke failure: `rollback` automatically; release-check or load failure: an `input` to keep or roll back; the external-link report, unstable at worst); the finish (subscribers' mail when set; the edge-cache purge and warming printed; the run's mail). Seen failing: a copy that rolls back on a release-check failure without asking.
- [ ] T043 [US2] `ACTION` values `stage-production`, `rollback-dev`, `rollback-production`, `cleanup-dev`, `cleanup-production` in `deploy/release/Jenkinsfile`, each sending only its one step; spec cases for each. Seen failing: a copy whose `cleanup-production` also sends `cleanup` to dev.

---

## Phase 8: User Story 3 - Production moves off the old stack, with a way back (Priority: P1)

**Goal**: the first switch in research R7's order, and its rollback.

**Independent Test**: quickstart §5 on dev's host.

- [ ] T044 [US3] The first-move path in `deploy/release/deploy-release.sh` (`OLD_WEB_UNIT`, `HOST_GRAPH_UNIT` set): `switch` in research R7's order, and `rollback` in reverse, from the server record. The spec reads the fakes' call log and checks the host graph's stop comes before the graph container's start, the stack's services start only after it, and the old web server's stop comes before nginx's start (FR-019); and that rollback stops the container before the host graph starts and restores both units (FR-020). Seen failing: with the two graph lines swapped, and separately with the two nginx lines swapped.
- [ ] T045 [server] [US3] Prepare production for the first switch, starting nothing: its `.env` and override, site-local folder with `download-release.map`, nginx's log folders and the logrotate change, certificates without the old web server, the credentials file (`deploy/release-server/README.md` §9 and §6).
- [ ] T046 [server] [US3] Rehearse quickstart §5 on dev's host with stand-in units: switch timed to the first green smoke test, rollback; memory never held two graphs; record that SC-003 is met (the times in the operator's notes).
- [ ] T047 [server] [US3] Production, days ahead: measure free disk and memory (OQ8); `ACTION=stage-production` (`deploy/release/Jenkinsfile`); `status` shows it staged and the old site serving.
- [ ] T048 [server] [US3] Release day: `ACTION=release`, the release tag made, approval after dev's checks, production switched and checked; the edge cache purged and warmed; `ACTION=cleanup-production` once the release is accepted (quickstart §6).

---

## Phase 9: Polish and cross-cutting

- [ ] T049 `RELEASE-TESTING.md` item 1 and its row `#check-release-suite`: the pipeline runs the release checks; a person reads the run's result (where, what right looks like). The comments in `.github/workflows/release-verification.yml` and `RELEASE-TESTING.md` that call spec 035 "upcoming" point at the pipeline. And `NOT_YET` in `deploy/release-server/public.spec.ts` is empty: every file this spec meant to add is there and scanned. Seen failing: `tools/release-testing.spec.ts` with the item's link changed to a row that does not exist.
- [ ] T050 [P] `deploy/release-server/README.md` §9: a release on production is the pipeline's (`deploy/release/`); the hand steps stay as the way to recover when the pipeline cannot run.
- [ ] T051 [owner] Replace the release document's pass-to-production section with the drafted text (kept outside this repository, D10), pasted by a person; the old script is retired, not edited. Tick in `specs/035-release-pipeline/tasks.md`.

---

## Dependencies & Execution Order

- **Setup (T001, T002)** first: T001 before any file this spec adds; T002's answers can
  change R3, R6 and R7 before their tasks start.
- **Foundational (T003–T007)** before every story. T005 after T004.
- **US6 (T008–T012)**: T009 after T008; T011 after T008–T010; T012 after T011.
- **US5 (T013–T018)**: T013 after T003; T015 after T003; T016 after T005; T014 with T018;
  T018 after T011, T013–T017.
- **US1 (T019–T034)**: T019 after T005, T009; T020 after T019; T021 after T020; T022 after
  T019; T023 after T006, T021; T029 after T007, T023; T034 after T012, T018, T022, T029–T033.
  T024, T027 and T028 each touch `RELEASE-TESTING.md`: merge them one at a time.
- **US4 (T035–T039)**: T037 after T029, T035, T036; T038 after T034, T037; T039 after T038.
- **US2 (T040–T043)**: after US1; T041 after T037; T042 after T041; T043 after T042.
- **US3 (T044–T048)**: T044 after T020, T040; T046 after T043, T044; T047 after T012, T043,
  T045, T046; T048 after T042, T047.
- **Polish (T049–T051)**: T049 after T029 and after T039 (same file); T051 after T048.

## Parallel opportunities

- T004 and T006 together; T005 follows T004 in the same file; T007 after T006 (both add to
  `public.spec.ts`'s list).
- T015 beside T013.
- T025 and T026 beside the US1 tasks that touch `RELEASE-TESTING.md`.
- T035 and T036 beside the US1 server tasks.

## Implementation strategy

1. **MVP**: Setup, Foundational, US6, US5, US1: a release to dev by pressing play, checked,
   stopping before production. Rehearse it (T034) before going on.
2. **Then** US4 (the load gate) and US2 (approval and production).
3. **Last** US3, the one-off move of production, rehearsed on dev's host first; then the
   release itself (T048) and the document (T051).

## Summary

51 tasks: Setup 2, Foundational 5, US6 5, US5 6, US1 16, US4 5, US2 4, US3 5, Polish 3.
Marked [server]: T011, T012, T017, T018, T030, T033, T034, T038, T045, T046, T047, T048
(12). Marked [owner]: T002, T031, T032, T051 (4).
