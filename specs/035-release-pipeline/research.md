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

| #   | Old step (function, and its `sync_tool` command)                                                                                                                                                                       | Fate                   | Why, and what does it now                                                                                                                                                                                                                                                                                                                                         |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Must run as root; log to a file, keep the last five                                                                                                                                                                    | Replaced               | Jenkins keeps each run's log and reports (FR-008). On a server, only the installed deploy script runs as root, through one sudo rule (R4).                                                                                                                                                                                                                        |
| 2   | `check_release_version`: type `y` to confirm the release number                                                                                                                                                        | Replaced               | The release number is a parameter, checked (a positive whole number without leading zeros) and compared with the graph release the commit's compose file names, before anything changes (FR-002). The approval step (R5) shows it again.                                                                                                                          |
| 3   | `ask_passphrase`, `validate_cert_passphrase`: unlock the shared key                                                                                                                                                    | Replaced               | A new deploy key without a passphrase, in Jenkins' credential store, limited by a forced command (D3, R4).                                                                                                                                                                                                                                                        |
| 4   | `ask_db_credentials`, `ask_extra_credentials`: MySQL users, a personal account on the release server                                                                                                                   | Dropped                | Nothing the pipeline does needs MySQL (rows 9 and 17) or the old content system (row 16). No person's account is used.                                                                                                                                                                                                                                            |
| 5   | `transfer_download_folder`: copy the release's download folder to the target                                                                                                                                           | Dropped                | The new stack keeps no download folder: nginx proxies `/download/` to the download site, which serves the release's numbered folder (spec 032 T037). Publishing the folder there is an earlier release step; the pipeline checks a file of the release is there (FR-002).                                                                                         |
| 6   | The same folder, the figures and the MySQL dump copied, and loaded (`OTHER_DBS`), on a second, retired site (IDG)                                                                                                      | Dropped                | That site no longer takes the release's updates.                                                                                                                                                                                                                                                                                                                  |
| 7   | `transfer_others_to_tmp`: the search index (Solr's data), the Icons folder and the figures folder                                                                                                                      | Kept: Solr             | The search index is still Solr's, on the host, so it still moves, now through S3 (R3) into a release-numbered folder beside the serving one (R5).                                                                                                                                                                                                                 |
|     |                                                                                                                                                                                                                        | Dropped: the others    | The site draws the icon library's artwork and the figures from S3 by release (the release checks hold this: `e2e/release/download-files.spec.ts`). Whether anything still reads the old Icons folder from the server is asked again (OQ10) before the step is retired for good.                                                                                   |
| 8   | `export_neo4j_database`: stop Neo4j, dump the graph, copy the dump; on the target, `OTHER_DBS` loads it (`update_neo4j`)                                                                                               | Replaced               | The graph is the release's published image, made read-only and filled into a volume on the server by `deploy/graphdb/next-release.sh` (spec 032, §9). Nothing is dumped or copied.                                                                                                                                                                                |
| 9   | `export_mysql_databases` and `other_databases` (`OTHER_DBS`): dump the release's MySQL database, load it                                                                                                               | Dropped                | D2. Checked: the site no longer links the MySQL-backed legacy service (no reference under `projects/`), and no part of the stack production runs reads MySQL (`docker-compose.yml`, `deploy/nginx/production.conf`). beta's nginx still routes one legacy path to the host's Tomcat (`dev.conf`, spec 015), which beta's own host serves; it is not production's. |
| 10  | `proxy_pass_to_release` / `remove_proxy_pass` (`ENABLEPP`, `REMOVEPP`): send readers to the release server during the switch                                                                                           | Dropped                | A switch now changes only what was staged beforehand, in minutes (SC-003), and the edge serves its cached pages meanwhile. Sending production's readers to the release server would serve them a server that is not production's. A failed switch rolls back (FR-013) rather than leaving a proxy in place.                                                       |
| 11  | `remove_notice_banner` / `add_notice_banner`: a switch in the old content system's configuration                                                                                                                       | Dropped                | The old content system is gone; a notice is content, in `.mdx`, merged and released like any other.                                                                                                                                                                                                                                                               |
| 12  | `reload_apache`                                                                                                                                                                                                        | Replaced               | The old web server retires at production's first switch (R7). nginx is reloaded by `next-release.sh` when it names the release `/download/current/` serves.                                                                                                                                                                                                       |
| 13  | `stop_services` / `start_services` (`STOPSERVS`, `STARTSERVS`): Tomcat, Solr, Neo4j                                                                                                                                    | Replaced               | The deploy script's `switch` step: `next-release.sh switch` for the graph (it restarts what reads it, Tomcat included), the search index's swap and Solr's restart, and `docker compose up -d` at the new image tag (R5).                                                                                                                                         |
| 14  | `update_download_folder`: point `download/current` at the release                                                                                                                                                      | Replaced               | `next-release.sh switch` writes the release into the server's `download-release.map` and reloads nginx; `rollback` puts the previous one back.                                                                                                                                                                                                                    |
| 15  | `rsync_from_tmp_to_src_dir` (`FROMTMPTOSRC`): empty the serving folders, copy the staged ones in                                                                                                                       | Replaced               | Staged folders are release-numbered and the switch points at them; nothing is emptied in place, so rollback is pointing back (R5).                                                                                                                                                                                                                                |
| 16  | `website`: the old content system's migration script                                                                                                                                                                   | Dropped                | The site's content is in its image.                                                                                                                                                                                                                                                                                                                               |
| 17  | `analysis_files` (`ANALYSIS`): copy the analysis data file and the experiments file; relink the serving name; remove the previous release's file                                                                       | Kept                   | The analysis service still reads both. They go through S3 (R3); `switch` relinks the serving names of both to the release's files and restarts Tomcat. The old step overwrote the experiments file in place; now it is kept per release like the analysis file, so a rollback restores both. The previous files stay until `cleanup` (FR-013).                    |
| 18  | `folders_to_clean_up` (`CLEANUP`): the previous download folder, the exporter's output, Neo4j's transaction logs, the analysis service's temporary results, a CGI temporary folder, the copies in a temporary folder   | Kept: analysis results | The analysis results are kept until the next release, as the site now tells readers (spec 034 T036). So `switch` empties the analysis service's results folder, as the old step did.                                                                                                                                                                              |
|     |                                                                                                                                                                                                                        | Dropped: the rest      | No download folder or exporter output on the server; no Neo4j transaction logs (the graph is a read-only container); the CGI folder holds only empty folders; staging uses no shared temporary folder. `cleanup` removes the previous release's images, graph and staged files instead (R5).                                                                      |
| 19  | `adjust_folders_owners_and_permissions` (`OWNERANDPERM`)                                                                                                                                                               | Replaced               | Files are unpacked with the owner each service runs as (the server's settings name them, R5); no tree is re-owned afterwards.                                                                                                                                                                                                                                     |
| 20  | `check_services` (`CHECKSERV`): the content service answering, a detail page, an analysis of one identifier (its release-number comparison never ran: its condition was inverted, so only the HTTP status was checked) | Replaced, wider        | The smoke tests (R8), then the release checks and the load test (R9, R10).                                                                                                                                                                                                                                                                                        |
| 21  | `send_mail` / `send_error_mail`                                                                                                                                                                                        | Dropped                | The pipeline sends no mail (OQ9): each run's result, logs and reports are on its Jenkins page, and Jenkins' approval step is where a person acts.                                                                                                                                                                                                                 |
| 22  | `notify_subscribers`: mail a list that a new version is out                                                                                                                                                            | Dropped                | No list is mailed (OQ9); the release's news item on the site says a new version is out.                                                                                                                                                                                                                                                                           |
| 23  | `tar_download_folder_and_archive` (`ZIP_ARCHIVE`), already disabled                                                                                                                                                    | Dropped                | Never called.                                                                                                                                                                                                                                                                                                                                                     |
| 24  | `help`, `usage`, `enable_proxy_pass`                                                                                                                                                                                   | Dropped                | Jenkins' parameter form and this repository's quickstart take their place.                                                                                                                                                                                                                                                                                        |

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
| UniProt, microarray and interactor analyses                       | Automated (runs) and person (sensible) | The smoke tests post the UniProt, microarray and interactor examples to the analysis service and expect identifiers found in each, where the old `CHECKSERV` posted one identifier. Whether the results are sensible for the new release stays `#check-analysis-new-release`.                                         |
| `/content/toc` and `/content/doi` show the release date           | Automated                              | A release check that each page names the release the database serves, as `content-currency.spec.ts` does for the homepage. Which pathways carry NEW and UPDATED stays `#check-toc-flags` and `#check-doi-flags` (a curator's knowledge).                                                                              |
| A NEW DOI is searchable, with its detail page and Pathway Browser | Automated                              | Which pathways are new changes every release, but the release's own DOI list says which: a release check takes the NEW entries from it, searches for one, and opens its detail page and its Pathway Browser view. Today `#check-new-doi` (person); it leaves the list.                                                |
| Downloads                                                         | Covered                                | `e2e/release/download-files.spec.ts`: every file the Download page offers is there, for the release served.                                                                                                                                                                                                           |
| `/download/current` compared with the release                     | Automated                              | The smoke tests fetch a file that changes every release under `/download/current/` and under `/download/<release>/` and expect the same bytes. Today `#check-download-current` (person); it leaves the list.                                                                                                          |
| News                                                              | Covered                                | `e2e/release/content-currency.spec.ts` ("the latest news item is for the current release").                                                                                                                                                                                                                           |
| Stats                                                             | Covered                                | `e2e/release/content-currency.spec.ts` ("the statistics page names the current release").                                                                                                                                                                                                                             |

Leaving the list: `#check-database-info`, `#check-new-doi`, `#check-download-current` and
`#check-load-test` (R10): four, as SC-006 asks. `#check-release-suite` stays, reworded: the
pipeline runs the checks; a person reads the run's result. Each row that leaves is marked
**auto** with its spec named (`#check-load-test` is a **gap** instead while the load test
is deferred, R10), and `tools/release-testing.spec.ts` keeps the list and the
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

**The servers read S3 themselves** (D2), through their instance role, with no key stored
on the server (OQ1). They may read only each release's `website` folder, which is all the
deploy script fetches; a manifest naming a file in another step's folder would need that
access widened first. Each file is checked against the manifest's size and SHA-256 after
download and before use.

**Alternatives.** Jenkins copying files to the servers over SSH: refused by D2 and D3 (the
key may only run the deploy script). Presigned addresses passed to the server: the deploy
script takes only a release and a step (D3).

**What the earlier steps archive (OQ2).** None of the four files is archived by an
earlier step in a form `stage` takes, so for now the pipeline uploads all four to its own
`website` folder itself, from the release server, and the manifest names those copies:

- **The search index:** no step archives it (the search step archives only its exports
  for other sites). The pipeline packs the release's index folder as a `.tar.gz`.
- **The analysis data file:** a step archives it, but gzip-compressed, and `stage` moves
  an analysis file in whole, never unpacking it. The pipeline uploads the file as the
  analysis service reads it. (Taking the archived copy would need `stage` to decompress
  it, a change to the deploy script; not done.)
- **The experiments file:** no step builds it each release; the same file has served
  every release since 2021. The pipeline uploads the one the release server's analysis
  service reads, so each release still has its own copy and a rollback restores it.
- **The release's files folder:** the last release step archives the whole download
  folder as one `.tgz`, with the folder under its full path on the release server. The
  servers need only the part of it the stack reads: `diagram/` (the diagram files),
  `ehld/` (the EHLD illustrations and their summary) and `figures/`, about a tenth of the
  whole; the rest stays on the download site, which `/download/` proxies to. So the
  pipeline packs those three folders alone, at the archive's top
  (`deploy/release/upload-files.sh`). The Fireworks layouts are retired (the species
  overview is Reacfoam) and not shipped.

The pipeline's Check stage runs after that last release step, which also publishes the
release's download folder to the download site (OQ12).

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

**What the key can make root run, and its bound.** The installed script runs, as root,
code from the commit it deploys: that commit's `next-release.sh`, its compose file and
the Dockerfiles it builds. So the honest bound is not "nothing a commit changes", but
"only what is on `main`": a commit merged through `main`'s protected review and checks.
The root half enforces it itself, not trusting the manifest or Jenkins:

- it fetches `main` from the public repository (the address is in its settings, never
  in the manifest) and refuses (exit 66) a commit that is not on `main`'s history: a pull
  request's head, which GitHub serves by id, is refused;
- on production, the commit must also carry the git tag `Release<NN>` (FR-005);
- the checkout is root-owned and not writable by the deploy account, so nothing but the
  script changes it.

**The installed copy versus the commit's.** At `check` and `stage`, after fetching the
commit, the script compares its own SHA-256 with the commit's
`deploy/release/deploy-release.sh`; if they differ it refuses (exit 65) and says to install
the commit's copy. A change to the script itself, the part that decides what the key may
ask for, reaches a server only through a person (FR-016).

**Jenkins' side.** The job reads its Jenkinsfile from `main` (protected), never from the
`COMMIT` parameter, so a run cannot bring its own pipeline (R12). The approval `input`
names who may give it (`submitter`, a Jenkins group set on the server).

**Alternatives.** Jenkins running commands over SSH with sudo: any holder of the key could
do anything. A deploy agent on each server polling S3: a second moving part on every server
for no gain over one forced command.

## R5. What each step does on a server

Every step is idempotent (FR-007), keeps its record in the server's state folder, and runs
detached from the SSH connection for the long ones (`stage`, `switch`, `rollback`,
`cleanup`), the caller then polling `status` until it finishes; a dropped connection does
not stop a switch half-way (spec 032 taught this for `next-release.sh`).

| Step       | Changes what serves? | Does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ---------- | -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `check`    | no                   | Reads the release's manifest from S3 and checks it (schema, release, target, sizes); fetches `main` and the commit, and checks the commit is on `main` and the installed script is the commit's (R4); reports free disk against what `stage` needs (R6), free memory, and what serves now.                                                                                                                                                                                                                                                                                             |
| `stage`    | no                   | Refuses if the disk cannot hold it. A worktree of the checkout at the commit; pulls the published images at the commit's tag (`--ignore-buildable`; on production the release tag may not exist yet, and its images are the commit's, by digest); `next-release.sh fill` (the read-only graph image and its volume, no graph started); builds java-library and pdf-export; downloads and verifies the files into release-numbered folders. Starts nothing.                                                                                                                             |
| `switch`   | yes                  | Refuses on production until `Release<NN>` is on the commit and on every image at the commit's digests. Records what serves; points the checkout and `.env` at the release (image tag, files folders); `next-release.sh switch`; swaps the search index and restarts Solr; relinks the analysis data and experiments files, empties the analysis results folder, restarts Tomcat; `docker compose up -d`. On dev, also restarts beta's graph readers (R6). At production's first switch, R7's order. Checks each service healthy from the server; on any failure, rolls back by itself. |
| `rollback` | yes                  | The reverse, from the record: the previous tag and files, `next-release.sh rollback`, the previous index and both analysis files.                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `cleanup`  | no                   | Once a person says the release is good: removes the previous release's images, graph (`next-release.sh cleanup`), index, analysis files and files folder; keeps the current.                                                                                                                                                                                                                                                                                                                                                                                                           |
| `status`   | no                   | What serves, what is staged, the last step's progress and result.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |

**What `next-release.sh` needs first** (one task): it names its containers
`websiteangular-…`, asks content-node and java-library for their health on 4400 and 4360,
restarts `tomcat9` and starts and stops `neo4j`, and finds its credentials file in the
sudo user's home. Each becomes a setting with today's value as its default (the project
name, the two ports, the units, `CONTENT_NODE_ENV_FILE` from the deploy script's
settings). Filling the graph becomes a subcommand of its own, `fill`. Its restarts, in `switch` and in `rollback` alike, skip a service that is not running, so a switch before the stack's services start (R7) neither
fails nor starts them. And its rollback to a host database stops (not only disables) that
database before it falls back to the container, so a slow-starting host database and the
container never run together.

## R6. dev and beta on one host

**Two projects.** beta stays the compose project it is, building its images locally from
its checkout. dev is a second checkout with its own project name, pulling the published
images at the manifest's tag. The graph container belongs to dev (its `.env` has
`COMPOSE_PROFILES=graph`); beta's `.env` drops the profile and reads the same loopback
port. Shared on the host and not duplicated: the graph container, Tomcat (the analysis
service), Solr, and the host's chat and DeltaSignal services that nginx reaches on their
own ports. Run twice: the site, content-node, render, the analysis gateway, MCP,
java-library, pdf-export and nginx.

**The graph changes hands at dev's first release.** Today the graph container is beta's
project's. Dropping the profile from beta's `.env` does not stop a running container, and
dev's project would want a volume of its own (another full copy on a short disk). So the
hand-over is dev's first release, which fills a new release's volume anyway: dev's
`switch` stops the previous graph container, in beta's project (a `next-release.sh`
setting names the project that holds it), before starting its own; `next-release.sh`'s
state file is kept per project, so beta's record is not read as dev's. beta's profile
leaves its `.env` in the same window.

**beta follows dev's release.** When dev switches release, beta's services that hold the
release in memory (content-node, java-library, render's cache) read the old one until
restarted, and beta's `DIAGRAM_FILES_DIR` and `RELEASE_FILES_DIR` would still name the old
release's folder. So beta's `.env` names dev's `current` links (a link per kind of file
in dev's releases folder, which dev's `switch` moves and `rollback` moves back), and dev's
`switch` restarts beta's graph readers, in beta's project (a setting names it), and
nothing else of beta's (FR-018). `cleanup` never removes a folder a `current` link names.

**MCP.** The MCP service joins the chat's network under a fixed alias, and its answers
link to beta by default. The chat is beta's, so dev's MCP stays off that network and links
to dev's name: both become compose settings, beta's values the defaults.

**Ports.** content-node, java-library, pdf-export, the gateway and nginx use the host's
network, and every service has a fixed port (the site 4200 and 4001, render 4310, MCP 4320,
the gateway 4350, java-library 4360, pdf-export 4370, content-node 4400). A second project
needs each as a setting with today's value as its default (beta's do not change). dev's
set is fixed in this repository (not secret: loopback ports), in `.env.example`'s
candidate block, and `candidate.conf`'s upstreams name the same set, so the nginx image
stays a baked configuration, as every deployment's is.

**The host's front door, and the name.** Only one nginx can hold ports 80 and 443: beta's.
On this host dev's name today answers only the analysis service's calls ReactomeGSA makes
to deliver beta's results (`deploy/nginx/dev.conf`, the `server` block for that name), and
503 for everything else. That block becomes the front door: it passes every request for
dev's name to dev's nginx on its loopback port, over TLS with dev's name as SNI and Host
and the client's address in `X-Forwarded-For`, so dev's own nginx, with production's
routes, answers them, the GSA calls included (they reach the same shared Tomcat). It
stays in `dev.conf`, in this repository: it names nothing but public names and a loopback
port, and beta's configuration includes no site-local server blocks. A smoke check sends
those four calls through dev's name, with the user agent of the client GSA's worker uses,
and stays green across the change. Rejected: TLS passthrough by name (`ssl_preread`),
cleaner isolation but it moves beta's own listeners off 443; one nginx for both names,
which would serve dev with beta's routing table, not production's.

**dev's nginx configuration** is production's routing under dev's name: a `candidate.conf`
made of the same shared files `production.conf` includes, differing in the server name,
the certificate, the listeners (a loopback port behind the front door, whose port the
redirects nginx makes itself must not name: `port_in_redirect off`), the upstream
ports, the log lines, trusting `X-Forwarded-For` from loopback (else every reader is one
client to the rate limits), and one addition: it includes `block-all-automation.conf`, so
a public copy of production is not indexed beside it, with the four analysis paths
ReactomeGSA calls exempted from it, as today's block for the name has no such check. A
check holds the differences to that list. Its image, `nginx-candidate`, is published like
the other three (publish and release-tag workflows, `images.spec.ts`, `test-config.sh`,
which `images.spec.ts` requires to agree, so the configuration and the image are one
change): a server never builds one (D4). FR-005's "same images" is therefore every image
but nginx, whose candidate and production images are built from the same commit and
differ only in the configuration file they copy.

**Disk.** The host has little free disk (OQ8 gives the figure, which stays out of this
repository). Measured (OQ8): one release's images, graph and files take more than is free
there today, so room is made on dev's host (old releases' files and builds removed, or the
disk grown) before dev's first release (T018); `check` and `stage` say if it is still
short. What a release adds on this host: dev's images at the new tag, the graph's base
image, its read-only image and filled volume, the search index, the analysis files and the
files folder, with the previous release's kept until `cleanup`. `check` estimates the need
from what the previous release took on this host (the images' and volume's sizes as Docker
reports them, extracted, not as downloaded), plus the manifest's file sizes times their
measured unpacking factor, times `DISK_MARGIN` (1.2 to start), and `stage` refuses below
it. Where there is no previous release on the stack (production's first staging), the
figures measured on dev's host for the same release stand in. `cleanup` runs as soon as a
release is accepted; beta's own old images are pruned by its build. A task measures each
part on the host before the first run.

## R7. Production's first move off the old stack

Production runs the old stack. Its memory cannot hold a second graph database (D6). Before the
first switch, production also needs what spec 032's guide §9 lists: its `.env` and override,
its site-local folder with `download-release.map`, nginx's log folders and the logrotate
change, certificates without the old web server (§6), and the credentials file. A [server]
task prepares them, starting nothing.

**Days ahead (`stage`)**, the old site serving: pull the commit's images (the release tag
comes later, on the day), fill the graph's volume (a copy, no database started), build
java-library and pdf-export, fetch and verify the files. No new container is started.
Building the two Java services takes memory on a tight host: the stage runs them one at a
time, off-peak, and a task measures it (OQ8).

**On the day (`switch`)**, in this order:

1. Check the release tag (R5); record what serves (the old units' states, the index and
   analysis files in use).
2. `next-release.sh switch`: stops and disables the host's Neo4j, then starts the graph
   container, then restarts Tomcat on it (FR-019's first half). The stack's services are not
   running yet, so it skips them (R5). The old site's Java services now read the new
   graph.
3. Swap the search index; restart Solr. Relink the analysis files; empty its results;
   restart Tomcat.
4. Start the stack's services but nginx; they start on the new graph. Their memory is only
   asked for once the old graph's is freed.
5. Stop and disable the old web server; start nginx on the public ports (FR-019's second
   half).
6. The server's own health checks; on failure, roll back by itself.

As built (T044), step 3's links move before step 2, with the checkout, which
`next-release.sh` is run through (so it is the release's copy, reading the release's
compose file); Tomcat's restart in step 2 then reads the new graph and analysis files at
once. FR-019 holds the order of the graph and the stack, and of the two web servers.

**Rollback** is the reverse, from the record: stop nginx and the stack's services; start
the old web server; `next-release.sh rollback`, which stops the container before it starts
the host's Neo4j, and, the stack's services being stopped, restarts none of them; the
previous index and analysis files; restart Tomcat and Solr. If the host's Neo4j does not
come up, the rollback stops it before anything else is tried, and says so: never two
graphs.

**Readers** see the edge's cached pages, or an error, from step 2 until step 5 ends; SC-003
bounds it, measured in a rehearsal on dev's host before the day (with stand-in units for
the old web server and graph, named in dev's settings). One step is not rehearsed there:
dev's nginx sits behind the front door, so nginx taking the public ports from the old web
server (step 5) follows the procedure spec 032's guide §8 used on the release server.

**Later releases** switch only the tag, graph, index and analysis files (no old units).

## R8. Smoke tests

A typed script, `tools/release-check/smoke.ts`, run by Jenkins from the commit's checkout
against the server's origin under the site's name (R9): the home page and a pathway page
answer 200 with the site; the content service's version is the release; a detail page; a
search finds results; the analysis service analyses the UniProt, microarray and interactor
examples, each finding identifiers; the database agreement (R2); `/download/current/` and
`/download/<release>/` give the same bytes for one file (R2). Under a minute; any failure
fails the stage. `tools/release-check` is a directory `tools/load.spec.ts` loads, so the
script, which does its work when run, joins its `RUN_ON_LOAD` list.

## R9. Past the edge

**How.** The release server reaches dev and production on 443 directly, by a
security-group rule admitting its address in addition to the edge's (a setup task, OQ3):
readers still come through the edge, and beta, on dev's host, is not affected. Every check
maps the site's name to the origin's address: Playwright by `E2E_SITE_ADDRESS` (both its
browser and its own requests, `e2e/support/site-address.ts`); the smoke script by the same
setting; k6 by its `hosts` option. Name, SNI, certificate and virtual host stay a reader's.
Without the rule, the direct connection times out, and the checks say so.

**Is the origin's certificate a Cloudflare origin certificate?** Ask the origin, under the
site's name, from the release server:

```sh
openssl s_client -connect <origin address>:443 -servername <site name> </dev/null 2>/dev/null |
  openssl x509 -noout -issuer -subject -enddate
```

An issuer of `O = CloudFlare, Inc., OU = CloudFlare Origin CA, CN = CloudFlare Origin
Certificate` is an origin certificate: trusted only by the edge, so a client checking it
fails. `curl --resolve <site name>:443:<origin address> https://<site name>/` without
`--insecure` fails the same way. What the repository already shows: on dev's host, beta's
own name has a publicly trusted certificate, and dev's name an origin certificate
(`deploy/nginx/dev.conf`); production's new nginx presents a publicly trusted one
(`production.conf`). What dev's own nginx will present, and the old production's, is
OQ4. Where it is an origin certificate, the checks skip certificate validation:
`E2E_SITE_ADDRESS` already does for Playwright; the smoke script and k6
(`insecureSkipTLSVerify`) are set the same way, only when the address is given, so a check
against the public name never skips it. A setup task records the answer for each target.

**A blocked run** fails saying so (`e2e/support/release-guard.ts`); the smoke script and
the load test check for the edge's block page the same way, reusing
`tools/release-check/edge-block.ts`.

## R10. The load test (k6)

_Deferred (user, 8 Dec): not for this release; the edge (Cloudflare) caches almost
everything. Kept to learn what to improve later (spec.md User Story 4). Until it is taken
up, `#check-load-test` is a **gap** and off the manual list, and nobody runs a load test
before a release._

**Where.** `tools/load-test/`: the k6 scenarios in `tools/load-test/k6/`, TypeScript run by
k6 directly (k6 runs TypeScript since 0.57) and type-checked with k6's types, reached
only by k6, never imported under Node; the baseline comparison, `compare.ts`, run under
Node at the directory's top, so `tools/load.spec.ts` loads it (the directory joins its
`SERVICES`). k6 runs from its published image on the release server (OQ5) at a pinned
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
`package.json` pins (`tools/workflows.spec.ts` already pins it for CI). From the site's own
server the whole suite took 2.7 minutes against its origin (`release-verification.yml`
records it); from the release server it is expected to be close, and the first run
measures it. The external-link test runs as a Playwright invocation of its own, under
`catchError`, so it can mark the stage unstable but never fail the run; the rest of the
suite runs in a first invocation, which gates. The HTML reports and `external-link-report/`
are kept with the run.

The release checks read the release's announcement from the checkout, so the commit must
contain it; `check` warns when the newest announcement is for another release.

## R12. Jenkins

A declarative pipeline, `deploy/release/Jenkinsfile`, loaded from this repository's `main`
(a pipeline job reading the script from source control, no credentials needed for a public
repository); the `COMMIT` parameter decides what is deployed, never which pipeline runs
(R4). Parameters: `RELEASE`, `COMMIT`, `ACTION` (`release`, `stage-production`,
`rollback-dev`, `rollback-production`, `cleanup-dev`, `cleanup-production`),
`NEW_BASELINE` (with the load test, deferred: R10). Everything else is a Jenkins credential or a global setting, by id: the
deploy key, each target's SSH address, origin address and site name, the S3 prefixes, the
approvers' group. `disableConcurrentBuilds()` and a lock per target
(FR-006). The approval is an `input` step with a timeout of 72 hours, open to the
approvers' group only, naming the release, the commit, and dev's results; it reminds the
approver that the release tag must be made (spec 032's workflow), and the pipeline then
checks the tag's digests equal the commit's (public registry, no credentials) before
switching production (FR-005).

`ACTION=stage-production` stages production days ahead, before release day and before the
release tag exists, without switching (R7).

A pipeline cannot be tested from this repository's CI; a spec reads the Jenkinsfile for
what must hold (stage order, the input before any production stage, no literal host or
key), and Jenkins' own linter checks it on the server (a [server] task).

## R13. Notifications and the release document

Notifications: none by mail (OQ9). The pipeline sends no mail at the end, on failure, or
to the old subscribers' list; a run's result, logs and reports are on its Jenkins page,
and the approval waits there for a person. The replacement text for the release document's
section is drafted outside this repository (D10) and handed to the owner.

## Open questions for the release server

Only the release server's operator can answer these. The answers stay on the server and in
the operator's notes; tasks marked [server] or [owner] record that they are answered, not
the answers.

- **OQ1.** How does Jenkins on the release server write to the release's place in S3, and
  can dev and production read it (instance role, policy, and whether the AWS command line
  is installed there)?
  _Answered. Dev and production can now read it: done (T031)._
- **OQ2.** Which earlier release steps already archive the search index, the analysis data
  file, the experiments file and the release's files folder, under which step names and
  in what form (one archive, or loose files)?
  _Answered; see R3._
- **OQ3.** Can a security-group rule admit port 443 on dev and production from the release
  server's address only, and is SSH from the release server to both already allowed?
  _Answered: SSH is already allowed; 443 needs the rule (T032)._
- **OQ4.** Which certificate does each origin present under its site's name: dev's, and
  production's (old stack now, new stack after the switch)? (The command is in R9.)
  _Answered: dev's origin presents an origin certificate, so its checks skip validation as
  R9 plans; production's presents a publicly trusted one, so its checks validate it._
- **OQ5.** Can Jenkins there run containers (Playwright's image, k6's image), and with what
  memory and disk for its workspace?
  _Answered._
- **OQ6.** On production: the unit names of Tomcat, Solr, Neo4j and the web server, Solr's
  version and core layout, and whether they match the release server's.
  _Answered: the same units, Solr version and core layout as the release server._
- **OQ7.** The deploy account on dev and production: its name, who installs the deploy
  script and its sudo line, and where the state folder goes.
  _Answered; the deploy account's name and the state folder's place are in the operator's
  notes, and a person with root on the server installs the script and its sudo line, as
  `deploy/release/README.md` says._
- **OQ8.** Free disk and memory on dev's host and on production at staging time, and the
  memory the java-library and pdf-export builds take there.
  _Answered for disk and memory; see R6. The builds' memory is measured with T017._
- **OQ9.** Is the old subscribers' list still used, and who receives the pipeline's mail?
  _Answered: the pipeline sends no mail, and the old list is no longer mailed (R1 rows 21
  and 22, R12, R13)._
- **OQ10.** Does anything on production still read the old Icons folder from the server's
  disk?
  _Answered: only the old web server reads it, and it retires at production's first
  switch (R7)._
- **OQ11.** Which Jenkins plugins are installed (pipeline, credentials binding, SSH agent,
  lockable resources, mail)?
  _Answered: all five are installed._
- **OQ12.** Where is the release's public download folder published from, and when, so the
  pipeline's check runs after it?
  _Answered; see R3._
