# Implementation Plan: The release pipeline

**Branch**: `spec035/release-pipeline` | **Date**: 2026-12-08 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/035-release-pipeline/spec.md`

## Summary

A declarative Jenkins pipeline in this repository (`deploy/release/Jenkinsfile`) releases
the site: it checks the release's images and files, writes a manifest per target to the
release's place in S3, and drives each server through one forced-command deploy script
(`deploy/release/deploy-release.sh`) that accepts only `<release> <step>`: `check`,
`stage`, `switch`, `rollback`, `cleanup`, `status`. Servers pull their images and files
themselves. After dev's switch, the pipeline runs the smoke tests, the release checks and
the external-link report through the origin under the site's name, then the k6 load test;
it waits for a person's approval; checks the release tag; stages and switches production;
checks it the same way, with a brief load test; and rolls back on a failed smoke test.
dev moves beside beta on its host as a second compose project, which makes the services'
ports settings. Production's first switch also retires the old web server and the host's
graph database, in an order that never runs two graphs. The old script's every step is
decided in [research.md](research.md) R1, and the old manual checks in R2.

## Technical Context

**Language/Version**: Bash (the deploy script, beside `deploy/graphdb/next-release.sh`);
Groovy declarative pipeline (Jenkinsfile); TypeScript on Node 24 (smoke tests, checks);
TypeScript run by k6 (load test)

**Primary Dependencies**: Jenkins (pipeline, credentials, SSH agent, lockable resources,
mail: OQ11); OpenSSH forced commands; Docker Compose 2.24+; the AWS command line on the
servers (OQ1); Playwright's published image; k6's published image

**Storage**: S3, the release's private place, per-step folders (R3); each server's state
folder for its record of what served before (data-model.md)

**Testing**: vitest specs beside each script, as `next-release.spec.ts` does: the deploy
script's argument checks run against hostile inputs, and its steps against a fake `docker`,
`systemctl` and `aws` on `PATH`; a Jenkinsfile structure spec; the public check
(`deploy/release-server/public.spec.ts`) extended to this spec's files; `nginx -t` on the
new candidate configuration and the front-door example; rehearsals on dev ([server] tasks)

**Target Platform**: the release server's Jenkins; dev's host (shared with beta);
production

**Project Type**: deployment pipeline for an existing web application

**Performance Goals**: production's switch under 10 minutes (SC-003); load thresholds in
R10

**Constraints**: public repository (FR-025); production's memory cannot hold two graphs
(FR-019); dev's host has little free disk (R6); the deploy key's only power is the deploy
script (FR-014 to FR-016)

**Scale/Scope**: one Jenkinsfile, one deploy script and its spec, one smoke script, four k6
scenarios, compose and nginx port settings, a candidate nginx configuration, four release
checks, RELEASE-TESTING.md moves, setup and rehearsal tasks on the servers

## Constitution Check

| Principle                     | How this plan meets it                                                                                                                                                                                                                                                                                                                                        |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| I. Verify the instrument      | Every check runs through the origin under the site's own name, and fails as "blocked by the edge" when it meets the edge's page rather than misreading it (R9). The load test checks each answer is the site's. The origin certificate's kind is read from the origin, not assumed (R9).                                                                      |
| II. Measure in the thing      | Disk and memory are measured on each host before the first run (R6, R7); SC-003's switch time is measured in a rehearsal; the load thresholds are starting points tuned against measured runs (R10).                                                                                                                                                          |
| III. Prove a test fails       | The deploy script's spec is run against a script that accepts an extra word, and fails; the Jenkinsfile spec against one with production before the input; the public check against a planted host; each new release check against a site serving the previous release; the load test with a threshold below what dev achieves. Every task names its red run. |
| IV. Stable identifiers        | Not touched: no reader-facing address changes.                                                                                                                                                                                                                                                                                                                |
| V. Comments carry the failure | The deploy script's comments say what each refusal guards against (the shared key's reach, a dropped connection mid-switch, two graphs in memory).                                                                                                                                                                                                            |
| Public repository             | Hosts, addresses, paths, buckets, keys and people are Jenkins credentials, parameters or server settings; the public check is extended to this spec's files first (T001). The release document's text is drafted outside the repository (D10).                                                                                                                |

Gate: passes. No violation to justify.

## Project Structure

### Documentation (this feature)

```text
specs/035-release-pipeline/
├── spec.md
├── plan.md              # this file
├── research.md          # R1–R13, OQ1–OQ12
├── data-model.md
├── quickstart.md
├── contracts/
│   ├── deploy-command.md       # the forced command's grammar, steps, exit codes, output
│   ├── release-manifest.md     # the manifest the pipeline writes and the servers read
│   ├── jenkins-job.md          # parameters, credentials by id, stages
│   └── server-settings.md      # the deploy script's settings file on each server, keys only
├── checklists/requirements.md
└── tasks.md
```

### Source Code (repository root)

```text
deploy/release/
├── Jenkinsfile                 # the pipeline (R12)
├── Jenkinsfile.spec.ts         # its structure
├── deploy-release.sh           # the forced command's script (R4, R5)
├── deploy-release.spec.ts      # hostile arguments; steps against fakes
└── README.md                   # installing the key, the script and its sudo line; the job
deploy/graphdb/next-release.sh  # fill as its own step; project, ports, units, credentials as settings;
                                # restarts skip stopped services; rollback never runs two graphs (R5)
deploy/nginx/
├── candidate.conf              # dev: production's routing under dev's name, not indexed (R6)
├── dev.conf                    # dev's name's block for ReactomeGSA leaves (dev's site answers it)
├── site-local-examples/front-door/  # beta's nginx passing dev's name to dev's nginx
└── test-config.sh              # candidate, and the front-door example
docker-compose.yml              # every port a setting, today's value the default
.github/workflows/publish-images.yml, tag-release.yml, deploy/release-server/images.spec.ts
                                # the nginx-candidate image
tools/release-check/smoke.ts    # the smoke tests (R8), with its spec
tools/load-test/                # k6 scenarios, thresholds, baseline comparison (R10)
e2e/release/
├── database-agreement.spec.ts  # R2
├── new-doi.spec.ts             # R2
├── content-currency.spec.ts    # + Pathway Browser version, toc and doi release
└── diagram-coverage.spec.ts    # + one inferred pathway
RELEASE-TESTING.md              # four items leave the manual list; item 1 reworded
deploy/release-server/public.spec.ts   # scans this spec's files
```

**Structure Decision**: the pipeline and its deploy script are deployment files, under
`deploy/release/`, beside `deploy/release-server/` (spec 032's guide). The checks it runs
are TypeScript under `tools/` (CLAUDE.md: new code there is TypeScript) and `e2e/release/`.

## Order of work

1. **Guard rails first**: the public check covers this spec's files (T001).
2. **Groundwork on the stack, no behaviour change for beta**: ports as settings,
   `next-release.sh` settings and its fill step, the candidate nginx configuration, the
   front-door example.
3. **The deploy script** with its spec; installed on dev by the operator.
4. **The checks**: smoke tests, the four release checks, the k6 scenarios.
5. **The pipeline**: Jenkinsfile and its spec; the job, credentials and S3 access set up on
   the release server; the edge rule and certificates settled.
6. **dev**: second project up beside beta; a rehearsal release to dev; the load baseline.
7. **Production**: staged days ahead; a rehearsal of switch and rollback on dev's host
   under production's order; the release's switch; the manual list and the release
   document's text.

## Complexity Tracking

| Addition                                                             | Why needed                                                                       | Simpler alternative rejected because                                                                                                                        |
| -------------------------------------------------------------------- | -------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A second compose project on one host, with ports as settings         | D5: dev and beta share a host                                                    | One project for both would serve dev from beta's development build                                                                                          |
| A front-door proxy from beta's nginx to dev's                        | Only one nginx can hold 443                                                      | TLS passthrough moves beta's own listeners; one shared config misroutes dev (R6)                                                                            |
| An installed copy of the deploy script, checked against the commit's | The key has no passphrase; what it may ask for must change only through a person | Running the checkout's script would let any commit on `main` widen what the key may ask for; the commit's other code is bounded by `main`'s protection (R4) |
