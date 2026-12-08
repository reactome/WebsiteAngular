# Research: The release pipeline

Decisions D1 to D10 are the owner's (spec.md). This file records what was looked up and
decided to carry them out. Everything server-specific is a placeholder in angle brackets;
the questions only the release server can answer are at the end (OQ1 to OQ12), written
generically.

## R1. The old script, step by step

The old Website repository's `management/pass2production.sh` (739 lines) ran in two
interactive passes on the release server, as root: `move_data_over`, then `do_release`. On
the target server it called a companion, `management/sync_tool.sh` (544 lines), over SSH
with a shared, passphrase-protected key. Each of its steps, and what becomes of it:

| #   | Old step (function, and its `sync_tool` command)                                                                                                                                                                     | Fate                   | Why, and what does it now                                                                                                                                                                                                                                                                                                                                         |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Must run as root; log to a file, keep the last five                                                                                                                                                                  | Replaced               | Jenkins keeps each run's log and reports (FR-008). On a server, only the installed deploy script runs as root, through one sudo rule (R4).                                                                                                                                                                                                                        |
| 2   | `check_release_version`: type `y` to confirm the release number                                                                                                                                                      | Replaced               | The release number is a parameter, checked (a positive whole number without leading zeros) and compared with the graph release the commit's compose file names, before anything changes (FR-002). The approval step (R5) shows it again.                                                                                                                          |
| 3   | `ask_passphrase`, `validate_cert_passphrase`: unlock the shared key                                                                                                                                                  | Replaced               | A new deploy key without a passphrase, in Jenkins' credential store, limited by a forced command (D3, R4). The shared key stays for people's manual work only.                                                                                                                                                                                                    |
| 4   | `ask_db_credentials`, `ask_extra_credentials`: MySQL users, a personal account on the release server                                                                                                                 | Dropped                | Nothing the pipeline does needs MySQL (rows 9 and 17) or the old content system (row 16). No person's account is used.                                                                                                                                                                                                                                            |
| 5   | `transfer_download_folder`: copy the release's download folder to the target                                                                                                                                         | Dropped                | The new stack keeps no download folder: nginx proxies `/download/` to the download site, which serves the release's numbered folder (spec 032 T037). Publishing the folder there is an earlier release step; the pipeline checks a file of the release is there (FR-002).                                                                                         |
| 6   | The same folder, and the figures, copied to a second, retired site (IDG)                                                                                                                                             | Dropped                | That site has taken no update since 2023.                                                                                                                                                                                                                                                                                                                         |
| 7   | `transfer_others_to_tmp`: the search index (Solr's data), the Icons folder and the figures folder                                                                                                                    | Kept: Solr             | The search index is still Solr's, on the host, so it still moves, now through S3 (R3) into a release-numbered folder beside the serving one (R5).                                                                                                                                                                                                                 |
|     |                                                                                                                                                                                                                      | Dropped: the others    | The site draws the icon library's artwork and the figures from S3 by release (the release checks hold this: `e2e/release/download-files.spec.ts`). Whether anything still reads the old Icons folder from the server is asked again (OQ10) before the step is retired for good.                                                                                   |
| 8   | `export_neo4j_database`: stop Neo4j, dump the graph, copy the dump; on the target, load it                                                                                                                           | Replaced               | The graph is the release's published image, made read-only and filled into a volume on the server by `deploy/graphdb/next-release.sh` (spec 032, §9). Nothing is dumped or copied.                                                                                                                                                                                |
| 9   | `export_mysql_databases` and `other_databases` (`OTHER_DBS`): dump the release's MySQL database, load it                                                                                                             | Dropped                | D2. Checked: the site no longer links the MySQL-backed legacy service (no reference under `projects/`), and no part of the stack production runs reads MySQL (`docker-compose.yml`, `deploy/nginx/production.conf`). beta's nginx still routes one legacy path to the host's Tomcat (`dev.conf`, spec 015), which beta's own host serves; it is not production's. |
| 10  | `proxy_pass_to_release` / `remove_proxy_pass` (`ENABLEPP`, `REMOVEPP`): send readers to the release server during the switch                                                                                         | Dropped                | A switch now changes only what was staged beforehand, in minutes (SC-003), and the edge serves its cached pages meanwhile. Sending production's readers to the release server would serve them a server that is not production's. A failed switch rolls back (FR-013) rather than leaving a proxy in place.                                                       |
| 11  | `remove_notice_banner` / `add_notice_banner`: a switch in the old content system's configuration                                                                                                                     | Dropped                | The old content system is gone; a notice is content, in `.mdx`, merged and released like any other.                                                                                                                                                                                                                                                               |
| 12  | `reload_apache`                                                                                                                                                                                                      | Replaced               | The old web server retires at production's first switch (R7). nginx is reloaded by `next-release.sh` when it names the release `/download/current/` serves.                                                                                                                                                                                                       |
| 13  | `stop_services` / `start_services` (`STOPSERVS`, `STARTSERVS`): Tomcat, Solr, Neo4j                                                                                                                                  | Replaced               | The deploy script's `switch` step: `next-release.sh switch` for the graph (it restarts what reads it, Tomcat included), the search index's swap and Solr's restart, and `docker compose up -d` at the new image tag (R5).                                                                                                                                         |
| 14  | `update_download_folder`: point `download/current` at the release                                                                                                                                                    | Replaced               | `next-release.sh switch` writes the release into the server's `download-release.map` and reloads nginx; `rollback` puts the previous one back.                                                                                                                                                                                                                    |
| 15  | `rsync_from_tmp_to_src_dir` (`FROMTMPTOSRC`): empty the serving folders, copy the staged ones in                                                                                                                     | Replaced               | Staged folders are release-numbered and the switch points at them; nothing is emptied in place, so rollback is pointing back (R5).                                                                                                                                                                                                                                |
| 16  | `website`: the old content system's migration script                                                                                                                                                                 | Dropped                | The site's content is in its image.                                                                                                                                                                                                                                                                                                                               |
| 17  | `analysis_files` (`ANALYSIS`): copy the analysis data file and the experiments file; relink the serving name; remove the previous release's file                                                                     | Kept                   | The analysis service still reads both. They go through S3 (R3); `switch` relinks the serving name to the release's file and restarts Tomcat; the previous file stays until `cleanup` (FR-013).                                                                                                                                                                    |
| 18  | `folders_to_clean_up` (`CLEANUP`): the previous download folder, the exporter's output, Neo4j's transaction logs, the analysis service's temporary results, a CGI temporary folder, the copies in a temporary folder | Kept: analysis results | The analysis results are kept until the next release, as the site now tells readers (spec 034 T036). So `switch` empties the analysis service's results folder, as the old step did.                                                                                                                                                                              |
|     |                                                                                                                                                                                                                      | Dropped: the rest      | No download folder or exporter output on the server; no Neo4j transaction logs (the graph is a read-only container); the CGI folder holds only empty folders; staging uses no shared temporary folder. `cleanup` removes the previous release's images, graph and staged files instead (R5).                                                                      |
| 19  | `adjust_folders_owners_and_permissions` (`OWNERANDPERM`)                                                                                                                                                             | Replaced               | Files are unpacked with the owner each service runs as (the server's settings name them, R5); no tree is re-owned afterwards.                                                                                                                                                                                                                                     |
| 20  | `check_services` (`CHECKSERV`): the content service's version, a detail page, an analysis of one identifier                                                                                                          | Replaced, wider        | The smoke tests (R8), then the release checks and the load test (R9, R10).                                                                                                                                                                                                                                                                                        |
| 21  | `send_mail` / `send_error_mail`                                                                                                                                                                                      | Replaced               | Jenkins notifies its recipients (a parameter) at the end and on failure.                                                                                                                                                                                                                                                                                          |
| 22  | `notify_subscribers`: mail a list that a new version is out                                                                                                                                                          | Kept, optional         | A final stage after production, sent only when the list (a Jenkins credential, empty by default) is set. Whether the list is still used is asked (OQ9).                                                                                                                                                                                                           |
| 23  | `tar_download_folder_and_archive` (`ZIP_ARCHIVE`), already disabled                                                                                                                                                  | Dropped                | Never called.                                                                                                                                                                                                                                                                                                                                                     |
| 24  | `help`, `usage`, `enable_proxy_pass`                                                                                                                                                                                 | Dropped                | Jenkins' parameter form and this repository's quickstart take their place.                                                                                                                                                                                                                                                                                        |

## R2. The old "Items to check", one by one

The team's release document listed what a person checked after each pass. Each item's fate
(FR-023): **automated** in the pipeline's checks (a task adds it), **covered** by a named
release check already, or **person**: in RELEASE-TESTING.md's list of checks made by a
person, by its anchor.

| Item                                                              | Fate                                   | Where                                                                                                                                                                                                                                                                                                                 |
| ----------------------------------------------------------------- | -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Content and analysis database checksums agree                     | Automated                              | Only the content service reports a checksum, so the check compares the name and release number of the content service's database information with the analysis service's. Today `#check-database-info` (person); a new release check, `e2e/release/database-agreement.spec.ts`, takes it off the list.                |
| The Pathway Browser shows the database version                    | Covered, then automated                | `e2e/release/content-currency.spec.ts` checks the homepage names the release the database serves; a test is added there for the Pathway Browser's own display of it.                                                                                                                                                  |
| The analysis tab's flags                                          | Person                                 | `#check-analysis-flags`: a flag on a molecule in the diagram is a reader's judgement of what was drawn.                                                                                                                                                                                                               |
| An inferred pathway                                               | Automated                              | The code suite draws an inferred species (`e2e/diagram-behaviour.spec.ts`) but on recorded data. A release check opens one inferred pathway of the release (another species' form of a top-level pathway, found from the release's own data) and expects it to draw: added to `e2e/release/diagram-coverage.spec.ts`. |
| UniProt, microarray and interactor analyses                       | Automated (runs) and person (sensible) | The smoke tests post the UniProt example to the analysis service and expect identifiers found, as the old `CHECKSERV` posted one identifier. Whether the results are sensible for the new release stays `#check-analysis-new-release`.                                                                                |
| `/content/toc` and `/content/doi` show the release date           | Automated                              | A release check that each page names the release the database serves, as `content-currency.spec.ts` does for the homepage. Which pathways carry NEW and UPDATED stays `#check-toc-flags` and `#check-doi-flags` (a curator's knowledge).                                                                              |
| A NEW DOI is searchable, with its detail page and Pathway Browser | Automated                              | Which pathways are new changes every release, but the release's own DOI list says which: a release check takes the NEW entries from it, searches for one, and opens its detail page and its Pathway Browser view. Today `#check-new-doi` (person); it leaves the list.                                                |
| Downloads                                                         | Covered                                | `e2e/release/download-files.spec.ts`: every file the Download page offers is there, for the release served.                                                                                                                                                                                                           |
| `/download/current` compared with the release                     | Automated                              | The smoke tests fetch a file that changes every release under `/download/current/` and under `/download/<release>/` and expect the same bytes. Today `#check-download-current` (person); it leaves the list.                                                                                                          |
| News                                                              | Covered                                | `e2e/release/content-currency.spec.ts` ("the latest news item is for the current release").                                                                                                                                                                                                                           |
| Stats                                                             | Covered                                | `e2e/release/content-currency.spec.ts` ("the statistics page names the current release").                                                                                                                                                                                                                             |

Leaving the list: `#check-database-info`, `#check-new-doi`, `#check-download-current` and
`#check-load-test` (R10): four, as SC-006 asks. `#check-release-suite` stays, reworded: the
pipeline runs the checks; a person reads the run's result. Each row that leaves is marked
**auto** with its spec named, and `tools/release-testing.spec.ts` keeps the list and the
"Where it stands" counts in step.

## R3. Files through S3

**Decision.** The other release steps archive their output to the release's private place
in S3, one folder per step: `<release prefix>/<NN>/<step>/`, through a shared helper in the
release pipelines' library. This pipeline is one more step, `website`, in the same layout.
It does not copy what another step already archived: its manifest (data-model.md) names
each file the servers need by its place in S3, wherever a step put it, with its size and
SHA-256. Only a file no step archives yet is uploaded by this pipeline, into its own
folder. The manifests themselves go in `<release prefix>/<NN>/website/`:
`manifest-dev.json` and `manifest-production.json` (they differ in the image tag, R6).

The files: the search index (Solr's data for the release), the analysis data file and the
experiments file, and the release's files folder that `RELEASE_FILES_DIR` and
`DIAGRAM_FILES_DIR` name (the diagram files and what pdf-export reads). Which steps already
archive each, and as what, is OQ2.

**The servers read S3 themselves** (D2), with their own read-only access to that prefix
(OQ1): an instance role is the plan; no key is stored on the server. Each file is checked
against the manifest's size and SHA-256 after download and before use.

**Alternatives.** Jenkins copying files to the servers over SSH: refused by D2 and D3 (the
key may only run the deploy script). Presigned addresses passed to the server: the deploy
script takes only a release and a step (D3).

## R4. The deploy key and the deploy script

**The key** is an ed25519 key without a passphrase, held in Jenkins' credential store and
used through its SSH agent for the length of one step. On each server it is in the deploy
account's `authorized_keys` as:

```text
restrict,from="<the release server's address>",command="<installed wrapper>" ssh-ed25519 <key> <comment>
```

`restrict` turns off forwarding, a terminal and user rc files; `from` limits it to the
release server; `command` makes every connection run the wrapper, whatever the caller
asked, with the caller's words in `SSH_ORIGINAL_COMMAND`.

**The script** is `deploy/release/deploy-release.sh` in this repository. A person installs
it on each server, root-owned and not writable by the deploy account, outside the
checkout; the forced command runs that installed copy, never the checkout's. The wrapper
half (as the deploy account) checks `SSH_ORIGINAL_COMMAND` and runs
`sudo -n <installed script> <release> <step>`; one sudoers line allows exactly that
command; the root half checks its arguments again before acting. Strict means:

- exactly two words separated by one space, from `^[1-9][0-9]{0,3} (check|stage|switch|rollback|cleanup|status)$`, matched on the whole string before any splitting, so no quoting, globbing, extra word, newline or metacharacter gets through;
- nothing from the caller reaches a shell or `eval`; the step selects a function by a `case`;
- each request, allowed or refused, is logged (to syslog: time, release, step, result);
- a refusal exits 64 without running anything.

**The installed copy versus the commit's.** At `check` and `stage`, after fetching the
commit the manifest names, the script compares its own SHA-256 with the commit's
`deploy/release/deploy-release.sh`; if they differ it refuses (exit 65) and says to install
the commit's copy. A change to the script reaches a server only through a person (FR-016).

**Alternatives.** Jenkins running commands directly (the old way, with sudo over a shared
key): any holder of the key could do anything. A deploy agent on each server polling S3:
a second moving part on every server for no gain over one forced command.

## R5. What each step does on a server

Every step is idempotent (FR-007), keeps its record in the server's state folder, and runs
detached from the SSH connection for the long ones (`stage`, `switch`, `rollback`), the
caller then polling `status` until it finishes; a dropped connection does not stop a
switch half-way (spec 032 taught this for `next-release.sh`).

| Step       | Changes what serves? | Does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ---------- | -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `check`    | no                   | Reads the release's manifest from S3 and checks it (schema, commit, tag, sizes); checks the installed script against the commit's (R4); reports free disk against what `stage` needs (R6), free memory, what serves now. Writes nothing.                                                                                                                                                                                                                                                           |
| `stage`    | no                   | Refuses if the disk cannot hold it. Fetches the commit into the server's checkout without switching it (a worktree at the commit or release tag); pulls the published images at the manifest's tag (`--ignore-buildable`); builds the read-only graph image and fills its volume (`next-release.sh` split so filling is a step of its own, without starting a graph); builds java-library and pdf-export; downloads and verifies the files into release-numbered folders. Starts nothing.          |
| `switch`   | yes                  | Records what serves; points the checkout and `.env` at the release (image tag, files folders); `next-release.sh switch` (old graph stops, new starts, readers restarted, `download-release.map`); swaps the search index and restarts Solr; relinks the analysis file, empties the analysis results folder, restarts Tomcat; `docker compose up -d`. At production's first switch, the old web server too (R7). Checks each service healthy from the server; on any failure, rolls back by itself. |
| `rollback` | yes                  | The reverse, from the record: the previous tag and files, `next-release.sh rollback`, the previous index and analysis file.                                                                                                                                                                                                                                                                                                                                                                        |
| `cleanup`  | no                   | Once a person says the release is good: removes the previous release's images, graph (`next-release.sh cleanup`), index, analysis file and files folder; keeps the current.                                                                                                                                                                                                                                                                                                                        |
| `status`   | no                   | What serves, what is staged, the last step's progress and result.                                                                                                                                                                                                                                                                                                                                                                                                                                  |

`next-release.sh` names its containers `websiteangular-…` and restarts `tomcat9`; dev's
compose project has another name and production's Tomcat unit may too (OQ6), so both
become settings (a task).

## R6. dev and beta on one host

**Two projects.** beta stays the compose project it is, building its images locally from
its checkout. dev is a second checkout with its own project name, pulling the published
images at the manifest's tag. The graph container belongs to dev (its `.env` has
`COMPOSE_PROFILES=graph`); beta's `.env` drops the profile and reads the same loopback
port. Shared on the host and not duplicated: the graph container, Tomcat (the analysis
service) and Solr. Run twice: the site, content-node, render, the analysis gateway, MCP,
java-library, pdf-export and nginx.

**Ports.** content-node, java-library, pdf-export, the gateway and nginx use the host's
network, and every service has a fixed loopback port (4200, 4310, 4320, 4350, 4360, 4370,
4400). A second project needs each port as a setting with today's value as its default, and
nginx's upstreams and listeners read from the same settings (a task; beta's values do not
change, so beta's behaviour does not either). dev's ports are its `.env`'s.

**The host's front door.** Only one nginx can hold ports 80 and 443. beta's nginx stays
the front door; a site-local server block for dev's name (an example goes in
`deploy/nginx/site-local-examples/`) passes dev's requests to dev's nginx on a loopback
port, over TLS with dev's name as SNI and Host, so dev's own nginx, with production's
routes, answers them. Rejected: TLS passthrough by name (`ssl_preread`), cleaner isolation
but it moves beta's own listeners off 443; one nginx for both names, which would serve dev
with beta's routing table, not production's.

**dev's nginx configuration** is production's with its own name and certificate: a
`candidate.conf` built from the same shared files `production.conf` includes, and a check
that the two differ only in those lines, so dev proves production's routing.

**Disk.** The host has little free disk (OQ8 gives the figure, which stays out of this
repository). What a release adds on this host: dev's images at the new tag, the graph's
read-only image and its filled volume, the search index, the analysis files and the
files folder, with the previous release's kept until `cleanup`. `check` computes the need
from the manifest's sizes plus the images' compressed sizes from the registry plus the
graph store's size, times a margin of 1.2, and `stage` refuses when free space is below it.
`cleanup` runs as soon as a release is accepted; beta's own old images are pruned by its
build. A task measures each part on the host before the first run.

## R7. Production's first move off the old stack

Production runs the old web server, its content system, Tomcat (both Java services), the
host's Neo4j, Solr and MySQL. Memory is too tight to run a second graph (D6).

**Days ahead (`stage`)**, the old site serving: pull images, build the read-only graph
image and fill its volume (a copy, no database started), build java-library and pdf-export,
fetch and verify the files. No new container is started. Building the two Java services
takes memory on a tight host: the stage runs them one at a time, off-peak, and a task
measures it (OQ8).

**On the day (`switch`)**, in this order:

1. Record what serves (the old units' states, the index and analysis file in use).
2. `next-release.sh switch`: stops and disables the host's Neo4j, then starts the graph
   container, then restarts Tomcat on it (FR-019's first half). The old site's Java
   services now read the new graph.
3. Swap the search index; restart Solr. Relink the analysis file; empty its results;
   restart Tomcat.
4. Start the stack's services but nginx.
5. Stop and disable the old web server; start nginx on the public ports (FR-019's second
   half).
6. The server's own health checks; on failure, roll back by itself.

**Rollback** is the reverse, from the record: stop nginx and the stack's services; start
the old web server; `next-release.sh rollback` (stops the container, starts the host's
Neo4j); the previous index and analysis file; restart Tomcat and Solr.

**Readers** see the edge's cached pages, or an error, from step 2 until step 5 ends; SC-003
bounds it, measured in a rehearsal on dev before the day.

**Later releases** switch only the tag, graph, index and analysis file (no old units).

## R8. Smoke tests

A typed script, `tools/release-check/smoke.ts`, run by Jenkins from the commit's checkout
against the server's origin under the site's name (R9): the home page and a pathway page
answer 200 with the site; the content service's version is the release; a detail page; a
search finds results; the analysis service analyses the UniProt example with identifiers
found; the database agreement (R2); `/download/current/` and `/download/<release>/` give
the same bytes for one file (R2). Under a minute; any failure fails the stage.

## R9. Past the edge

**How.** The release server reaches dev and production on 443 directly, by a
security-group rule admitting only its address (a setup task, OQ3). Every check maps the
site's name to the origin's address: Playwright by `E2E_SITE_ADDRESS` (both its browser
and its own requests, `e2e/support/site-address.ts`); the smoke script by the same
setting; k6 by its `hosts` option. Name, SNI, certificate and virtual host stay a reader's.

**Is the origin's certificate a Cloudflare origin certificate?** Ask the origin, under the
site's name, from the release server:

```sh
openssl s_client -connect <origin address>:443 -servername <site name> </dev/null 2>/dev/null |
  openssl x509 -noout -issuer -subject -enddate
```

An issuer of `O = CloudFlare, Inc., OU = CloudFlare Origin CA, CN = CloudFlare Origin
Certificate` is an origin certificate: trusted only by the edge, so a client checking it
fails. `curl --resolve <site name>:443:<origin address> https://<site name>/` without
`--insecure` fails the same way. beta's nginx presents an origin certificate today
(`deploy/nginx/dev.conf`); production's new nginx a publicly trusted one
(`production.conf`); what dev's and the old production's present is OQ4. Where it is an
origin certificate, the checks skip certificate validation: `E2E_SITE_ADDRESS` already does
for Playwright; the smoke script and k6 (`insecureSkipTLSVerify`) are set the same way,
only when the address is given, so a check against the public name never skips it. A
setup task records the answer for each target.

**A blocked run** fails saying so (`e2e/support/release-guard.ts`); the smoke script and
the load test check for the edge's block page the same way (`tools/release-check/edge-block.ts`).

## R10. The load test (k6)

**Where.** `tools/load-test/`, TypeScript run by k6 directly (k6 runs TypeScript since
0.57), type-checked with k6's types, and kept out of `tools/load.spec.ts`'s Node loading
(not a service). k6 runs from its published image on the release server (OQ5) at a pinned
version.

**What.** Four scenarios a reader's visit makes, through the origin under the site's name:
pages (home, a pathway page, a detail page), the content API (the answers pages start
from, as `tools/content-node/warm.ts` lists them), search, and analysis (the UniProt
example, then its result). The edge's cache does not take this load: it all reaches the
origin, so it is a harder test than readers give.

**Load.** dev: ramp to 20 virtual users over 1 minute, hold 5 minutes, ramp down. Production,
right after its switch and off-peak: 10 virtual users for 2 minutes, since it is live.
Both are starting points, to be tuned against the first measured runs.

**Thresholds.** `http_req_failed` under 1% overall; 95th percentile under 1 s for pages,
the content API and search; under 5 s for analysis, which computes; a check that every
answer is the site and not the edge's page. Against a baseline: a scenario's 95th
percentile more than 1.5 times the baseline's fails the run.

**Baseline.** The first passing run per target writes its summary (per-scenario
percentiles, error rate, the release and commit) to the pipeline's place in S3, outside
any one release's folder; later runs read it, compare, and keep their own summary with
the run. A person replaces the baseline deliberately (a parameter), never a run by itself.

**Replaces** `#check-load-test`; the task moves it off the manual list.

## R11. Release checks from Jenkins

`npm run e2e:release` with `E2E_BASE_URL=https://<site name>`, `E2E_SITE_ADDRESS=<origin
address>`, from the commit's checkout, in Playwright's published image at the version
`package.json` pins (`tools/workflows.spec.ts` already pins it for CI). On the release
server the whole suite took 2.7 minutes against beta's origin (`release-verification.yml`
records it). The HTML report and `external-link-report/` are kept with the run; the
external-link test never fails (it fails only when it could not gather links, which is a
fault in the run, and is reported, not gating: `catchError` marks the stage unstable).

The release checks read the release's announcement from the checkout, so the commit must
contain it; `check` warns when the newest announcement is for another release.

## R12. Jenkins

A declarative pipeline, `deploy/release/Jenkinsfile`, loaded from this repository at the
commit (a pipeline job reading the script from source control, no credentials needed for a
public repository). Parameters: `RELEASE`, `COMMIT`, `ACTION` (`release`,
`stage-production`, `rollback-dev`, `rollback-production`, `cleanup-dev`,
`cleanup-production`), `NOTIFY`. Everything else is a Jenkins credential or a global
setting, by id: the deploy key, each target's SSH address, origin address and site name,
the S3 prefix, the subscribers' list. `disableConcurrentBuilds()` and a lock per target
(FR-006). The approval is an `input` step with a timeout of 72 hours, naming the release,
the commit, and dev's results; it reminds the approver that the release tag must be made
(spec 032's workflow), and the pipeline then checks the tag's digests equal the commit's
(public registry, no credentials) before staging production with the tag (FR-005).

`ACTION=stage-production` stages production days ahead, before release day, without
switching (R7).

A pipeline cannot be tested from this repository's CI; a spec reads the Jenkinsfile for
what must hold (stage order, the input before any production stage, no literal host or
key), and Jenkins' own linter checks it on the server (a [server] task).

## R13. Notifications and the release document

Notifications: Jenkins' mail step to `NOTIFY` at the end and on failure, through the mail
the release server already sends with. The replacement text for the release document's
section is drafted outside this repository (D10) and handed to the owner.

## Open questions for the release server

Only the release server's operator can answer these. The answers stay on the server and in
the operator's notes; tasks marked [server] or [owner] record that they are answered, not
the answers.

- **OQ1.** How does Jenkins on the release server write to the release's place in S3, and
  can dev and production read it (instance role, policy, and whether the AWS command line
  is installed there)?
- **OQ2.** Which earlier release steps already archive the search index, the analysis data
  file, the experiments file and the release's files folder, under which step names and
  in what form (one archive, or loose files)?
- **OQ3.** Can a security-group rule admit port 443 on dev and production from the release
  server's address only, and is SSH from the release server to both already allowed?
- **OQ4.** Which certificate does each origin present under its site's name: dev's, and
  production's (old stack now, new stack after the switch)? (The command is in R9.)
- **OQ5.** Can Jenkins there run containers (Playwright's image, k6's image), and with what
  memory and disk for its workspace?
- **OQ6.** On production: the unit names of Tomcat, Solr, Neo4j and the web server, Solr's
  version and core layout, and whether they match the release server's.
- **OQ7.** The deploy account on dev and production: its name, who installs the deploy
  script and its sudo line, and where the state folder goes.
- **OQ8.** Free disk and memory on dev's host and on production at staging time, and the
  memory the java-library and pdf-export builds take there.
- **OQ9.** Is the old subscribers' list still used, and who receives the pipeline's mail?
- **OQ10.** Does anything on production still read the old Icons folder from the server's
  disk?
- **OQ11.** Which Jenkins plugins are installed (pipeline, credentials binding, SSH agent,
  lockable resources, mail)?
- **OQ12.** Where is the release's public download folder published from, and when, so the
  pipeline's check runs after it?
