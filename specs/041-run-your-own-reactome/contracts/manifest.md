# Contract: the public manifest

Published at `<NN>/selfhost/manifest.json` in the release's folder on the download site
(`https://download.reactome.org/<NN>/selfhost/manifest.json`). Written by the release; read by
the start script and by the deploy step on Reactome's servers. Field rules are in
[data-model.md](../data-model.md).

```json
{
  "schema": 1,
  "release": 100,
  "version": 1,
  "files": [
    {
      "name": "search-index",
      "path": "search-index.tar.gz",
      "bytes": 123,
      "sha256": "<64 hex>",
      "unpack": true,
      "readBy": ["search"]
    },
    {
      "name": "analysis-data",
      "path": "analysis.bin",
      "bytes": 123,
      "sha256": "<64 hex>",
      "unpack": false,
      "readBy": ["analysis"]
    },
    {
      "name": "analysis-experiments",
      "path": "experiments.bin",
      "bytes": 123,
      "sha256": "<64 hex>",
      "unpack": false,
      "readBy": ["experiment-digester"]
    },
    {
      "name": "release-files",
      "path": "release-files.tar.gz",
      "bytes": 123,
      "sha256": "<64 hex>",
      "unpack": true,
      "readBy": ["nginx-selfhost", "content-node", "render", "pdf-export"]
    }
  ],
  "images": [
    {
      "name": "content-node",
      "repository": "public.ecr.aws/reactome/content-node",
      "tag": "Release100",
      "digest": "sha256:<64 hex>"
    }
  ],
  "pairs": [
    { "file": "analysis-data", "image": "analysis", "format": "<the data file's format version>" }
  ],
  "needs": { "downloadBytes": 123, "diskBytes": 123, "memoryBytes": 123 },
  "licences": { "path": "licences.json", "sha256": "<64 hex>" },
  "compose": { "path": "deploy/selfhost/compose.yml", "ref": "Release100", "sha256": "<64 hex>" }
}
```

- `images` lists every image the compose file names, required and optional; the script
  pulls the required ones and the optional ones turned on.
- File names are examples; the names a release uses are whatever its `path` fields say.
- The manifest is the whole list (FR-003): a file or image not in it is never fetched.
- Once published it never changes (FR-007). A correction writes `manifest-<version>.json`
  with new file names for what changed, and `manifest.json` is replaced by a copy of it;
  the earlier version's file stays.
- The JSON is written in one canonical form (keys in this order, two-space indentation, a
  final newline), so its SHA-256 is stable and can be quoted in the guide or a paper.
