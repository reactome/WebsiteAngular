# Contract: the public manifest

Published at `<NN>/selfhost/manifest-<version>.json` in the release's folder on the download
site, with `<NN>/selfhost/manifest.json` pointing at the latest version and
`selfhost/releases.json` listing the releases with a bundle. Written by the release; read by
the start script and, from a base their settings name, by the deploy step on Reactome's
servers. Field rules are in [data-model.md](../data-model.md).

```json
{
  "schema": 1,
  "release": 100,
  "version": 1,
  "files": [
    {
      "name": "compose",
      "path": "compose.yml",
      "bytes": 123,
      "sha256": "<64 hex>",
      "unpack": false,
      "readBy": ["script"]
    },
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
      "digest": "sha256:<64 hex>",
      "configId": "sha256:<64 hex>",
      "required": true
    }
  ],
  "pairs": [
    {
      "file": "analysis-data",
      "image": "analysis",
      "fileSha256": "<64 hex>",
      "imageDigest": "sha256:<64 hex>"
    }
  ],
  "needs": { "downloadBytes": 123, "diskBytes": 123, "memoryBytes": 123 },
  "licences": { "path": "licences.json", "sha256": "<64 hex>" }
}
```

- `images` lists every image the compose files name, required and optional; the script
  pulls the required ones and the optional ones turned on.
- File names are examples; the names a release uses are whatever its `path` fields say. On
  the Node analysis route, `analysis-flat` replaces `analysis-data`.
- The manifest is the whole list (FR-003): a file or image not in it is never fetched.
- A manifest version never changes once published (FR-007). A correction writes
  `manifest-<version+1>.json` with new file names for what changed, and moves the pointer and
  the index; the earlier version's files stay until the guide says they are withdrawn.
- The JSON is written in one canonical form (keys in this order, two-space indentation, a
  final newline), so its SHA-256 is stable, can be recorded in the start script's table
  (contracts/start-script.md) and quoted in the guide or a paper.
- The same format is what Reactome's servers stage from before the announcement, read from
  the bundle's assembly place instead of the download site (research R9).
