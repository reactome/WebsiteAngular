# Contract: the result record and the middle record

Added by the amendment of 2026-12-12 (spec.md FR-028, FR-029, FR-031, FR-036; research
R17, R23). Written by `tools/release-check/record.ts` (`write`), checked by the same file
(`validate`), run in the release's content-node image at the commit (research R20). Node's
own modules only, as `manifest.ts` is.

## The result record

Written by every run of the release checks pipeline, passed or failed, to
`<release prefix>/<NN>/website-checks/record.json` (the latest run's), with a copy at
`<release prefix>/<NN>/website-checks/runs/<run number>/record.json`, and archived on the
run's page. The move pipeline reads `record.json` only: the latest run decides.

```json
{
  "schema": 1,
  "release": 99,
  "commit": "0123456789abcdef0123456789abcdef01234567",
  "checkedAt": "2026-12-20T10:00:00Z",
  "run": "<Jenkins run number>",
  "site": { "release": 99 },
  "images": [
    {
      "service": "content-node",
      "image": "content-node",
      "published": true,
      "digest": "sha256:<64 hex>",
      "revision": "0123456789abcdef0123456789abcdef01234567"
    },
    {
      "service": "java-library",
      "published": false,
      "imageId": "sha256:<64 hex>",
      "revision": null
    }
  ],
  "checks": [
    { "name": "smoke", "result": "passed" },
    { "name": "suite", "result": "passed" },
    { "name": "external-links", "result": "unstable" },
    { "name": "build-outputs", "result": "passed" }
  ],
  "figures": {
    "diagramFiles": 0,
    "downloads": { "<file name>": 0 },
    "bioModelsReferences": 0
  },
  "reports": [
    { "name": "suite", "key": "<release prefix>/99/website-checks/runs/<run>/suite.tar.gz" }
  ],
  "result": "passed"
}
```

- `release` is the run's `RELEASE`, and `site.release` the release the site's content
  service reported; they must be equal for `passed`.
- `commit` is the one commit every published image's revision label names; a record whose
  published images name two commits is `failed`.
- `images`: one entry per service the site runs. A published one has `image` (its name in the
  registry), `digest` (its registry digest) and `revision`; an unpublished one (java-library,
  pdf-export) has `imageId` and `revision` (`null` when the image has no label), and neither
  `image` nor `digest`. Each service once.
- `checks[].result` is `passed`, `failed` or, for `external-links` and for a build-time
  comparison with no previous figure only, `unstable`.
- `result` is `passed` only if no check is `failed` and the two readings of the site (before
  and after the checks) were the same; `unstable` never fails it.
- `figures` are what the next release's build-time checks compare with.
- `reports[].key` is under `<release prefix>/<NN>/website-checks/`.
- `validate` refuses an unknown or missing field, a second entry for a service, a key outside
  the release's prefix, and a `passed` that the checks or readings contradict.

## What the move pipeline's Check compares (FR-031)

Refused, saying to rerun the release checks pipeline, unless:

1. `record.json` exists and validates, and `result` is `passed`;
2. `release` is `RELEASE` and `commit` is `COMMIT`;
3. every image `COMMIT`'s compose file pulls from the registry is in `images`, published,
   with the `digest` the registry gives for it at `COMMIT` and `revision` equal to `COMMIT`
   (nginx's name takes `NGINX_ENV`: the record holds the form the release server's site runs;
   the other form is only required published at `COMMIT`, as `check-release.sh` requires
   today, both being built from the one commit);
4. java-library and pdf-export are in `images`, unpublished. Their IDs are not compared
   (research R23).

## The middle record

Written by the move pipeline after each middle set (and by `ACTION=middle-<target>`), to
`<release prefix>/<NN>/website-checks/middle-<target>.json`:

```json
{
  "schema": 1,
  "release": 99,
  "target": "production",
  "commit": "0123456789abcdef0123456789abcdef01234567",
  "checkedAt": "2026-12-21T10:00:00Z",
  "run": "<Jenkins run number>",
  "result": "passed"
}
```

Cleanup on `<target>` is refused unless this file exists, validates, says `passed`, and names
the release asked for and the commit that serves there (research R17, spec.md FR-036).
