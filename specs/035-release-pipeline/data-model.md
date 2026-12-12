# Data model: The release pipeline

No database. Five things are written and read across the pipeline and the servers.

## Release run (Jenkins)

One press of play.

| Field     | Rule                                                                                                                                               |
| --------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `RELEASE` | `^[1-9][0-9]{0,3}$`; equals the graph release `docker-compose.yml` names at `COMMIT`                                                               |
| `COMMIT`  | 40 lower-case hex characters, on `main`'s history                                                                                                  |
| `ACTION`  | one of `release`, `stage-production`, `rollback-dev`, `rollback-production`, `cleanup-dev`, `cleanup-production`                                   |
| artifacts | each step's log; the smoke tests' result; Playwright's HTML report; `external-link-report/`; k6's summary per target (deferred with the load test) |

States: `checking` → `dev` → `dev-checked` → `awaiting-approval` → (`not-approved` |
`production` → `production-checked` | `rolled-back`). Any failure before `production`
ends the run with production untouched (FR-004).

## Release manifest (S3, written by Jenkins, read by a server)

One per release and target: `<release prefix>/<NN>/website/manifest-<target>.json`.
Contract: [contracts/release-manifest.md](contracts/release-manifest.md).

| Field       | Rule                                                                                                                                                                |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `schema`    | `1`                                                                                                                                                                 |
| `release`   | the run's `RELEASE`                                                                                                                                                 |
| `target`    | `dev` or `production`                                                                                                                                               |
| `commit`    | the run's `COMMIT`                                                                                                                                                  |
| `imageTag`  | dev: the commit id; production: `Release<NN>`, which `stage` may find missing (it pulls the commit's images, the same digests) and `switch` requires (FR-005)       |
| `files[]`   | `{ name, key, bytes, sha256 }`; `name` from a fixed list (`solr-index`, `analysis-data`, `analysis-experiments`, `release-files`); `key` under the release's prefix |
| `createdBy` | the Jenkins run's number (no person's name)                                                                                                                         |

A server refuses a manifest with an unknown field, a missing one, a `release` other than
the one it was asked for, or a key outside the release's prefix.

## Deploy step (on a server)

`<release> <step>`, step in `check`, `stage`, `switch`, `rollback`, `cleanup`, `status`.
Contract: [contracts/deploy-command.md](contracts/deploy-command.md).

Order on one server: `check` → `stage` → `switch` → (`rollback` | `cleanup`). `status` at
any time. `switch` refuses without a finished `stage` for the same release; `cleanup`
refuses unless the release asked for is the one serving. The pipeline sends `cleanup`
only when a person starts it (`ACTION=cleanup-<target>`), once the release is accepted.

## Server record (on a server, in its state folder)

What served before the last switch, so `rollback` can restore it:

| Field                             | Meaning                                                                                                   |
| --------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `previous_release`                | the release served before                                                                                 |
| `previous_image_tag`              | its image tag                                                                                             |
| `previous_files`                  | its files folder, index folder, analysis data and experiments files                                       |
| `old_web_unit`, `host_graph_unit` | the old web server's and the host graph database's units, both active before the switch (first move only) |
| `step`, `state`, `log`            | the running or last step, `running`/`done`/`failed`, its log's name                                       |

Owned by root, mode 0600, in a folder no one else can write (as `next-release.sh`'s
state is).

## Load baseline (S3)

_Deferred with the load test (spec.md User Story 4)._

Per target, outside any release's folder: `<pipeline prefix>/load-baseline-<target>.json`:
the release and commit it was measured on, and for each scenario its request count,
error rate and 50th, 95th and 99th percentiles. Written by the first passing run, or
when a person asks for it to be replaced; never otherwise.
