# Contract: the Jenkins job

A pipeline job on the release server's Jenkins, reading `deploy/release/Jenkinsfile` from
this public repository's `main`, never from the `COMMIT` parameter (research R4, R12).

## Thin, by rule

Jenkins is the scheduler for now; GitHub Actions, GoCD or another may take its place. So the
Jenkinsfile holds only the job's parameters, its credentials by id, the stages and their
order, the approval (`input`), what is archived and the run's mail. Every check and every
request to a server is a script in this repository with its own spec, which a stage runs
on one line: `deploy/release/check-release.sh` (Check), `deploy/release/remote-step.sh`
(each step sent to a server, polling `status` for the long ones),
`deploy/release/release-checks.sh` (`tools/release-check/smoke.ts`, `npm run e2e:release`
and the external-link report, in Playwright's image), and the load test's script. A stage
that needs more than a line of shell gets a script instead. `deploy/release/Jenkinsfile.spec.ts`
holds the file to this, its parameters and credential ids to this contract, and its stages
to the order below; Jenkins' own declarative linter needs a Jenkins server, and is run
there (T030). No shared library is loaded: archiving is Jenkins' own `archiveArtifacts`.

## Parameters

| Parameter      | Default   | Rule                                                        |
| -------------- | --------- | ----------------------------------------------------------- |
| `RELEASE`      | none      | `^[1-9][0-9]{0,3}$`                                         |
| `COMMIT`       | none      | 40 lower-case hex characters, on `main`                     |
| `ACTION`       | `release` | see data-model.md                                           |
| `NOTIFY`       | empty     | mail addresses                                              |
| `NEW_BASELINE` | false     | replace the load baseline with this run's (a person's call) |

## Credentials and settings, by id

Values live in Jenkins only; the Jenkinsfile names ids.

| Id                        | Kind            | Holds                                                                                                   |
| ------------------------- | --------------- | ------------------------------------------------------------------------------------------------------- |
| `release-deploy-key`      | SSH private key | the deploy key (no passphrase)                                                                          |
| `release-dev-ssh`         | secret text     | dev's SSH user and address                                                                              |
| `release-production-ssh`  | secret text     | production's SSH user and address                                                                       |
| `release-dev-site`        | secret text     | dev's `<site name> <origin address>`                                                                    |
| `release-production-site` | secret text     | production's `<site name> <origin address>`                                                             |
| `release-s3-prefix`       | secret text     | the release's private place in S3                                                                       |
| `release-subscribers`     | secret text     | the subscribers' list; empty: no mail                                                                   |
| `release-load-prefix`     | secret text     | the load baselines' place in S3                                                                         |
| `release-approvers`       | secret text     | the Jenkins group that may approve                                                                      |
| `release-known-hosts`     | secret file     | the two servers' host keys                                                                              |
| `release-files`           | secret text     | where the release's four files are in S3, one `<name>=<path under the release's folder>` per line (OQ2) |
| `release-registry`        | secret text     | where the published images are (`REGISTRY`, as the servers' settings name it)                           |

Host keys are checked (`StrictHostKeyChecking yes` against the known-hosts file).

## Stages (for `ACTION=release`)

1. **Check**: parameters; graph release at the commit; images at the commit in the
   registry; every file in S3 with its checksum; write both manifests.
2. **dev**: `check`, `stage`, `switch` (polled through `status`).
3. **dev checks**: smoke tests; release checks; external-link report (unstable at worst);
   load test.
4. **Approval**: `input`, open to the approvers' group only, 72-hour timeout, showing the release, the commit and dev's
   results.
5. **Release tag**: checks (does not make) `Release<NN>` on every image, at the commit's
   digests, and the git tag on the commit.
6. **Production**: `check`, `stage` (skipped as done if staged ahead), `switch`.
7. **Production checks**: smoke tests (failure: `rollback`, automatically); release checks
   and brief load test (failure: an `input` asking to keep or roll back); the external-link
   report (unstable at worst).
8. **Finish**: the subscribers' mail if set; the edge-cache purge and warming printed for a
   person; the run's mail. A failure at any stage mails `NOTIFY` too.

No stage after 4 runs without the approval; the Jenkinsfile spec holds this.
