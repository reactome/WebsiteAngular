# Contract: the Jenkins job

_Amended 2026-12-12: two jobs, the release checks and the move; the move's stages, its two
pauses and its approvers change. The amendment's section at the end wins where the two
disagree; what it replaces is marked superseded below._

A pipeline job on the release server's Jenkins, reading `deploy/release/Jenkinsfile` from
this public repository's `main`, never from the `COMMIT` parameter (research R4, R12).

## Thin, by rule

Jenkins is the scheduler for now; GitHub Actions, GoCD or another may take its place. So the
Jenkinsfile holds only the job's parameters, its credentials by id, the stages and their
order, the approval (`input`) and what is archived. It sends no mail (research R13): a
run's result, logs and reports are on its Jenkins page, and the approval waits there. Every check and every
request to a server is a script in this repository with its own spec, which a stage runs
on one line: `deploy/release/check-release.sh` and `deploy/release/upload-files.sh`
(Check), `deploy/release/remote-step.sh`
(each step sent to a server, polling `status` for the long ones),
`deploy/release/release-checks.sh` (`tools/release-check/smoke.ts`, `npm run e2e:release`
and the external-link report, in Playwright's image), `deploy/release/check-release-tag.sh`
(the release tag, after the approval), `deploy/release/production-checks.sh` (what a
failed check on production does), `deploy/release/finish.sh` (what is left, printed), and the load test's script once the
load test is taken up (deferred, spec.md User Story 4). A stage
that needs more than a line of shell gets a script instead. The run's own folder,
`release-run`, is emptied as its Check stage begins, so nothing an earlier run left is
archived as this one's; whatever replaces Jenkins does the same. `deploy/release/Jenkinsfile.spec.ts`
holds the file to this, its parameters and credential ids to this contract, and its stages
to the order below; Jenkins' own declarative linter needs a Jenkins server, and is run
there (T030). No shared library is loaded: archiving is Jenkins' own `archiveArtifacts`.

## Parameters

| Parameter      | Default   | Rule                                                                                                                              |
| -------------- | --------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `RELEASE`      | none      | `^[1-9][0-9]{0,3}$`                                                                                                               |
| `COMMIT`       | none      | 40 lower-case hex characters, on `main`                                                                                           |
| `ACTION`       | `release` | see data-model.md                                                                                                                 |
| `NEW_BASELINE` | false     | replace the load baseline with this run's (a person's call); deferred with the load test (US4): not in the Jenkinsfile until then |

## Credentials and settings, by id

Values live in Jenkins only; the Jenkinsfile names ids.

| Id                        | Kind            | Holds                                                                                                                                                                        |
| ------------------------- | --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `release-deploy-key`      | SSH private key | the deploy key (no passphrase)                                                                                                                                               |
| `release-dev-ssh`         | secret text     | dev's SSH user and address                                                                                                                                                   |
| `release-production-ssh`  | secret text     | production's SSH user and address                                                                                                                                            |
| `release-dev-site`        | secret text     | dev's `<site name> <origin address>`                                                                                                                                         |
| `release-production-site` | secret text     | production's `<site name> <origin address>`                                                                                                                                  |
| `release-s3-prefix`       | secret text     | the release's private place in S3                                                                                                                                            |
| `release-load-prefix`     | secret text     | the load baselines' place in S3 (deferred with the load test, US4)                                                                                                           |
| `release-approvers`       | secret text     | the Jenkins group that may approve (_amended: user IDs, comma separated_)                                                                                                    |
| `release-known-hosts`     | secret file     | the two servers' host keys                                                                                                                                                   |
| `release-file-sources`    | secret text     | the four files' places on the release server, one `<name>=<absolute path>` per line: the search index folder, the analysis data and experiments files, the files folder (R3) |
| `release-registry`        | secret text     | where the published images are (`REGISTRY`, as the servers' settings name it), for `check-release.sh`, `check-release-tag.sh` and `upload-files.sh` (T053)                   |

Host keys are checked (`StrictHostKeyChecking yes` against the known-hosts file).

## Stages (for `ACTION=release`)

_Superseded 2026-12-12 by "The move job's stages" below; kept for the history._

1. **Check**, after the release's last step has published its download folder:
   parameters; the commit on `main`; graph release at the commit; images at the commit in
   the registry; the release's folder on the download site (`check-release.sh`); then the
   four files packed and uploaded to the release's `website` folder, each with its size
   and checksum, and both manifests written there (`upload-files.sh`, research R3).
2. **dev**: `check`, `stage`, `switch` (polled through `status`).
3. **dev checks**: smoke tests; release checks; external-link report (unstable at worst);
   load test (deferred, US4).
4. **Approval**: `input`, open to the approvers' group only, 72-hour timeout, showing the release, the commit and dev's
   results.
5. **Release tag**: checks (does not make) `Release<NN>` on every image, at the commit's
   digests, and the git tag on the commit.
6. **Production**: `check`, `stage` (skipped as done if staged ahead), `switch`.
7. **Production checks**: smoke tests (failure: `rollback`, automatically); release checks
   and brief load test, deferred with US4 (failure: an `input` asking to keep or roll back); the external-link
   report (unstable at worst).
8. **Finish**: the edge-cache purge and warming printed for a person. No mail: the run's
   page holds its result.

Stage 7's question, keep or roll back, is asked only when the release checks failed; it
is the approvers' (the same group, 72 hours), and unanswered the run ends with the release
serving. The smoke tests' rollback and the one answered are `production-checks.sh`'s: the
Jenkinsfile sends no rollback of its own.

## Stages for the other actions

Each top-level stage's `when` names the `ACTION` values it runs for, and nothing else.

| `ACTION`              | Runs                                              |
| --------------------- | ------------------------------------------------- |
| `release`             | stages 1 to 8 above                               |
| `stage-production`    | Check (stage 1), then `stage` alone to production |
| `rollback-dev`        | `rollback` alone to dev                           |
| `rollback-production` | `rollback` alone to production                    |
| `cleanup-dev`         | `cleanup` alone to dev                            |
| `cleanup-production`  | `cleanup` alone to production                     |

Each sends under its server's lock, and a run without Check empties `release-run` itself.
The Jenkinsfile spec holds each action to its row.

No stage after 4 runs without the approval: stages 5 to 8 are inside the Approval stage,
after its question; the Jenkinsfile spec holds this. The Check stage refuses an empty
approvers' group, which would open the question to anyone who can run the job.

## Amendment of 2026-12-12

Two jobs on the release server's Jenkins, both reading their file from `main`: the
**release checks** job (`deploy/release/checks.Jenkinsfile`, research R14) and the **move**
job (`deploy/release/Jenkinsfile`). Both stay thin by the rule above, and both run every
tool in a container (research R20).

### Both jobs

- `agent none` at the top; each stage that runs a step names `agent any`; a pause is a
  stage with no agent (research R15). `options { skipDefaultCheckout() }`; the first stage
  checks out and records the commit, and every later stage refuses unless the workspace is
  still at it. Each agent stage archives its own outputs.
- The first step is the disk check (`deploy/release/check-disk.sh`, research R22).
- Certificates are validated; each stage that checks a site names its `SITE_TRUST`
  (`public` or `cloudflare-origin`) as a literal (research R18).

### The release checks job

Parameter: `RELEASE`. Stages, in order:

1. **Disk and hold**: the disk check; the release hold set (`release-hold.sh set`).
2. **What the site serves**: the commit, the images' digests and labels, the local images'
   IDs and the release, read from the release server's site (research R23); refused unless
   the site reports `RELEASE`.
3. **Smoke**: `release-checks.sh smoke` (`TARGET=release-server`) against the release server's own site, its name at
   the loopback address, with host networking, `SITE_TRUST=public`.
4. **Suite**: `release-checks.sh suite`, every release check but the external-link report.
5. **External links**: that report alone, under `catchError` (unstable at worst).
6. **Build outputs**: `tools/release-check/build-outputs.ts` (research R17).
7. **Record**: the site read again; the record written (passed or failed), validated, put in
   S3 (`website-checks/`), and archived with the reports, in the stage's `post`, so a failed
   check still leaves a record.

A failed smoke, suite or build-output check fails the run, the record saying so.

### The move job's stages (for `ACTION=release`)

1. **Check**: the disk check; `check-release.sh` (as today; the approvers now a list of user
   IDs); the record (`check-record.sh`, contracts/checks-record.md); `upload-files.sh`.
2. **Stage**: `check` and `stage` to dev, then to production, each under its lock,
   unattended (production needs no release tag yet, research R24).
3. **First pause**: `input`, the approvers' user IDs only, `PAUSE_HOURS` (24); reminds the
   approver of the release tag.
4. **dev**: `switch`; `release-checks.sh smoke` (`TARGET=dev`, `SITE_TRUST=cloudflare-origin`); the middle
   set (`release-checks.sh middle`, with `TARGET` as for smoke) and its record. A failure ends the run.
5. **Second pause**: as the first, naming dev's results.
6. **Release tag**: `check-release-tag.sh`, as today.
7. **Snapshot before**: `snapshot.sh before` (research R19).
8. **production**: `check`, `stage` (done), `switch`; `production-checks.sh smoke`
   (`SITE_TRUST=public`), which rolls back on failure; the middle set and its record.
9. **Cleanup**: `check-middle.sh` then `cleanup` for production, then for dev.
10. **Snapshot after**: `snapshot.sh after`, then `snapshot.sh prune`.
11. **Finish**: `release-hold.sh clear`; `finish.sh` (the edge cache's purge and warming).

Gone: dev's and production's `suite` and `external-links` runs, and `keep or roll back`
(with `production-checks.sh decide`).

### The move job's other actions

| `ACTION`              | Runs                                                                                                 |
| --------------------- | ---------------------------------------------------------------------------------------------------- |
| `release`             | stages 1 to 11 above                                                                                 |
| `stage-production`    | Check, then `stage` alone to production                                                              |
| `middle-dev`          | the middle set on dev and its record (`COMMIT` must be what dev serves)                              |
| `middle-production`   | the middle set on production and its record                                                          |
| `rollback-dev`        | `rollback` alone to dev (anyone who can run the job)                                                 |
| `rollback-production` | `rollback` alone to production (anyone who can run the job)                                          |
| `cleanup-dev`         | `check-middle.sh`, then `cleanup` alone to dev                                                       |
| `cleanup-production`  | an approver's `input` (`PAUSE_HOURS`), `check-middle.sh`, `cleanup`, `snapshot.sh after` and `prune` |

### Credentials added or changed

| Id                           | Kind        | Holds                                                                                         |
| ---------------------------- | ----------- | --------------------------------------------------------------------------------------------- |
| `release-approvers`          | secret text | the user IDs that may answer a pause or production's cleanup question, comma separated        |
| `release-production-volumes` | secret text | production's volume IDs, one per line (snapshots)                                             |
| `release-site-project`       | secret text | the compose project of the release server's own site                                          |
| `release-server-site`        | secret text | the release server's own `<site name> <loopback address>`                                     |
| `release-hold-file`          | secret text | the release hold's absolute path on the release server                                        |
| `release-build-outputs`      | secret text | the release build's outputs the build-time checks read, one `<name>=<absolute path>` per line |

The approvers' gate is advisory until Jenkins' authorization is tightened (research R16).
