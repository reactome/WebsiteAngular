# Data model: Run your own Reactome

## Release bundle

Everything needed to run one release. Published once, from release 100 (FR-027).

| Part           | Where                                                                                  |
| -------------- | -------------------------------------------------------------------------------------- |
| Manifest       | `<NN>/selfhost/manifest.json` on the download site                                     |
| Bundle files   | `<NN>/selfhost/` beside it                                                             |
| Licence record | `<NN>/selfhost/licences.json` and the licences' texts beside it                        |
| Images         | `public.ecr.aws/reactome/<name>:Release<NN>`, and other repositories' images by digest |

Nothing else in `<NN>/` is moved, renamed or removed (FR-001).

**States**: _assembled_ (on the release server, checked by the release checks) → _published_
(on the download site and registry; the release check compares it with what was assembled)
→ _corrected_ (a new manifest version beside the old, FR-007) or _withdrawn_ (the guide says
so; files kept until the guide's stated date).

## Manifest

Contract: [contracts/manifest.md](contracts/manifest.md).

| Field      | Rule                                                                                                                                        |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `schema`   | integer, the format's version; a reader refuses one it does not know                                                                        |
| `release`  | the release number; equals the folder's                                                                                                     |
| `version`  | 1 for the first manifest of a release; a correction is 2, 3…, in a new file `manifest-<version>.json`, and `manifest.json` names the latest |
| `files[]`  | `{ name, path, bytes, sha256, unpack, readBy }`; `name` from a fixed list; `path` relative to `<NN>/selfhost/`, no `..`, no leading `/`     |
| `images[]` | `{ name, repository, tag, digest }`; `tag` is `Release<NN>`; `digest` `sha256:` and 64 hex                                                  |
| `pairs[]`  | `{ file, image, format }`: a file that only that image can read, and the format version both state                                          |
| `needs`    | `{ downloadBytes, diskBytes, memoryBytes }`, measured (FR-025)                                                                              |
| `licences` | the licence record's path and SHA-256                                                                                                       |
| `compose`  | the public compose file's path (in this repository at the release's git tag) and SHA-256                                                    |

A reader refuses: an unknown or missing field; a duplicate `name`; a path leaving the folder;
an image whose tag is not the release's; a pair naming a file or image not listed.

## Bundle file

| `name`                 | Contents                                                                  | `unpack` | `readBy`                                |
| ---------------------- | ------------------------------------------------------------------------- | -------- | --------------------------------------- |
| `search-index`         | the search server's core data for the release, `.tar.gz`                  | yes      | search                                  |
| `analysis-data`        | `analysis.bin`, whole                                                     | no       | analysis                                |
| `analysis-flat`        | the Node analysis service's data file (only if spec 040 chooses Node)     | no       | analysis                                |
| `analysis-experiments` | the experiments file, whole                                               | no       | experiment-digester                     |
| `release-files`        | `diagram/`, `ehld/`, `figures/`, `icons/` at the archive's top, `.tar.gz` | yes      | nginx, content-node, render, pdf-export |

## Image

| `name`                | Source                                            | Required                 |
| --------------------- | ------------------------------------------------- | ------------------------ |
| `site`                | this repository                                   | yes                      |
| `content-node`        | this repository                                   | yes                      |
| `render`              | this repository                                   | yes                      |
| `analysis-gateway`    | this repository                                   | yes                      |
| `nginx-selfhost`      | this repository                                   | yes                      |
| `graphdb-readonly`    | this repository, on the release's `graphdb` image | yes                      |
| `search`              | this repository, on the official image            | yes                      |
| `analysis`            | spec 040's choice                                 | yes                      |
| `java-library`        | this repository                                   | yes                      |
| `pdf-export`          | `reactome/pdf-export`                             | yes                      |
| `experiment-digester` | pinned source (spec 010's rule)                   | optional until published |
| `mcp`                 | this repository                                   | optional                 |

## Pair

A file and the image that must read it. At least: `analysis-data` (or `analysis-flat`) with
`analysis`; `search-index` with `search`; `graphdb-readonly` built on the release's graph.
The service checks the pair at start (FR-004) and the script before (FR-009).

## Optional part

| Field          | Rule                                                            |
| -------------- | --------------------------------------------------------------- |
| `name`         | from contracts/optional-parts.md                                |
| `needs`        | the keys, accounts or outside services it needs                 |
| `settings`     | the settings that turn it on; absent, it is off and not offered |
| `instructions` | a section of the guide                                          |

## Licence record

One entry per third-party data source and per image component:
`{ name, kind (data|software), where (bundle file or image), licence, source (URL of the terms), checked (date), redistributable (yes|no|conditions), sourceOffer (URL, when required), note }`.
A `no` keeps it out of the bundle (FR-022); the release checks fail on an entry without a
`checked` date or a bundle file or image with no entries.
