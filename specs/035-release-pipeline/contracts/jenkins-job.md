# Contract: the Jenkins job

A pipeline job on the release server's Jenkins, reading `deploy/release/Jenkinsfile` from
this public repository (research R12).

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

| Id                        | Kind            | Holds                                     |
| ------------------------- | --------------- | ----------------------------------------- |
| `release-deploy-key`      | SSH private key | the deploy key (no passphrase)            |
| `release-dev-ssh`         | secret text     | dev's SSH user and address                |
| `release-production-ssh`  | secret text     | production's SSH user and address         |
| `release-dev-site`        | secret text     | dev's site name and origin address        |
| `release-production-site` | secret text     | production's site name and origin address |
| `release-s3-prefix`       | secret text     | the release's private place in S3         |
| `release-subscribers`     | secret text     | the subscribers' list; empty: no mail     |
| `release-known-hosts`     | secret file     | the two servers' host keys                |

Host keys are checked (`StrictHostKeyChecking yes` against the known-hosts file), unlike
the old script.

## Stages (for `ACTION=release`)

1. **Check**: parameters; graph release at the commit; images at the commit in the
   registry; every file in S3 with its checksum; write both manifests.
2. **dev**: `check`, `stage`, `switch` (polled through `status`).
3. **dev checks**: smoke tests; release checks; external-link report (unstable at worst);
   load test.
4. **Approval**: `input`, 72-hour timeout, showing the release, the commit and dev's
   results.
5. **Release tag**: `Release<NN>` on every image, at the commit's digests.
6. **Production**: `check`, `stage` (skipped as done if staged ahead), `switch`.
7. **Production checks**: smoke tests (failure: `rollback`, automatically); release checks
   and brief load test (failure: an `input` asking to keep or roll back).
8. **Finish**: the subscribers' mail if set; the edge-cache purge and warming printed for a
   person; the run's mail.

No stage after 4 runs without the approval; the Jenkinsfile spec holds this.
