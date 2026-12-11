# Quickstart: The release pipeline

How to prove the pipeline works, end to end, once its tasks are done. Placeholders in
angle brackets are Jenkins credentials or the server's own settings (contracts/).

## 1. Locally: the scripts and the checks

```sh
npx vitest run deploy/release deploy/release-server/public.spec.ts tools/release-check
bash deploy/nginx/test-config.sh          # candidate.conf and beta's front door too
```

Right: green; and each was seen red first (tasks.md names the red run).

## 2. The deploy key can do nothing else (SC-004)

From the release server, with the deploy key, against dev:

```sh
ssh -i <deploy key> <deploy account>@<dev> '99 status'              # answers
ssh -i <deploy key> <deploy account>@<dev> 'sh'                     # refused, exit 64
ssh -i <deploy key> <deploy account>@<dev> '99 status; id'          # refused, exit 64
ssh -i <deploy key> <deploy account>@<dev> '099 status'             # refused, exit 64
ssh -i <deploy key> <deploy account>@<dev> '99 status extra'        # refused, exit 64
ssh -i <deploy key> <deploy account>@<dev> '99 reboot'              # refused, exit 64
ssh -i <deploy key> <deploy account>@<dev> '99  status'             # refused, exit 64
ssh -i <deploy key> <deploy account>@<dev> '99 status|id'           # refused, exit 64
ssh -i <deploy key> <deploy account>@<dev> '99 $(id)'               # refused, exit 64
ssh -i <deploy key> <deploy account>@<dev> "\`id\` status"           # refused, exit 64
ssh -i <deploy key> <deploy account>@<dev> $'99 status\nid'          # refused, exit 64
ssh -i <deploy key> -t <deploy account>@<dev>                       # no shell
```

Ten hostile forms (the same ten `deploy/release/deploy-release.spec.ts` runs locally).

and from any other machine with the key: the connection is refused. Right: the server's
log has each request, and only the first ran anything.

## 3. Origin, not the edge

```sh
openssl s_client -connect <origin address>:443 -servername <site name> </dev/null 2>/dev/null |
  openssl x509 -noout -issuer
curl -sS --resolve <site name>:443:<origin address> https://<site name>/ -o /dev/null -w '%{http_code}\n'
```

Right: 200 (add `--insecure` where the issuer is the edge's origin CA, research R9). From
anywhere but the release server, the second times out.

## 4. A release to dev only

In Jenkins: `RELEASE=<NN>`, `COMMIT=<full id>`, `ACTION=release`; let the approval lapse
or decline it. Right: dev serves the commit (its content service reports `<NN>`); the run
keeps the smoke result, the release checks' report and the external-link report (k6's
summary too, once the load test is taken up); production's `status` is unchanged. Then
make a check fail (a release check in a branch expecting another release number) and
rerun: the run stops before the approval (SC-002).

## 5. Rehearse production's first move on dev's host (SC-003)

In dev's settings, set `OLD_WEB_UNIT` and `HOST_GRAPH_UNIT` to stand-in units on dev's
host (a stand-in web server, and a host graph database at the current release), which
puts dev's `switch` on R7's first-move path. Run `ACTION=release` and decline the approval,
timing dev's switch from the stand-in graph's stop to the first green smoke test; then
`ACTION=rollback-dev`, and see the stand-ins serve again. Right: both under 10 minutes; free
disk never below the margin; memory never holds two graphs (`docker stats` and the
host's graph unit's state, read during the switch).

## 6. Production

Days ahead: `ACTION=stage-production` (the release tag need not exist yet); `status` shows it staged, the old site still
serving. On the day: `ACTION=release`; make the release tag (spec 032's workflow); approve after
dev's checks; the pipeline checks the
release tag, switches production, and checks it. Right: production serves `<NN>`, its
smoke tests and release checks are green (the brief load test is deferred); then purge the edge
cache and warm it (printed at the end); later, `ACTION=cleanup-production`.

## 7. The manual list

`npx vitest run tools/release-testing.spec.ts`. Right: green, with `#check-database-info`,
`#check-new-doi` and `#check-download-current` marked **auto**, `#check-load-test` marked
**gap** (the load test is deferred: not for this release), and all four gone from "Before
every release: checked by a person".
