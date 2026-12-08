# Contract: the release manifest

Written by the pipeline to `<release prefix>/<NN>/website/manifest-<target>.json` (research
R3); read by the deploy script's `check` and `stage`. Field rules are in
[data-model.md](../data-model.md).

```json
{
  "schema": 1,
  "release": 99,
  "target": "production",
  "commit": "0123456789abcdef0123456789abcdef01234567",
  "imageTag": "Release99",
  "files": [
    {
      "name": "solr-index",
      "key": "<release prefix>/99/<step>/<archive>",
      "bytes": 123,
      "sha256": "<64 hex>"
    },
    {
      "name": "analysis-data",
      "key": "<release prefix>/99/<step>/<file>",
      "bytes": 123,
      "sha256": "<64 hex>"
    },
    {
      "name": "analysis-experiments",
      "key": "<release prefix>/99/<step>/<file>",
      "bytes": 123,
      "sha256": "<64 hex>"
    },
    {
      "name": "release-files",
      "key": "<release prefix>/99/<step>/<archive>",
      "bytes": 123,
      "sha256": "<64 hex>"
    }
  ],
  "createdBy": "<Jenkins run number>"
}
```

- Every `name` appears exactly once; no other names.
- `key` starts with the release's own prefix, `<release prefix>/<release>/`; the server
  knows the prefix from its settings, never from the manifest.
- The server downloads each file, checks `bytes` and `sha256`, and only then unpacks it
  into the release-numbered folder its settings name.
- dev's manifest and production's differ only in `target` and `imageTag`.
- Production's `imageTag` may not exist yet when it is staged days ahead: `stage` pulls the
  commit's images (the same digests), and `switch` refuses until the tag is on every image
  and on the commit.
