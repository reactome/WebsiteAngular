# Data model: Run your own Reactome

## Release bundle

Everything needed to run one release. Published once, from release 100 (FR-030).

| Part            | Where                                                                                              |
| --------------- | -------------------------------------------------------------------------------------------------- |
| Manifest        | `<NN>/selfhost/manifest-<version>.json` on the download site; `manifest.json` points at the latest |
| Bundle files    | `<NN>/selfhost/` beside it, compose files included                                                 |
| Licence record  | `<NN>/selfhost/licences.json` and the licences' texts beside it                                    |
| Images          | `public.ecr.aws/reactome/<name>:Release<NN>`, and other repositories' images by digest             |
| Release index   | `selfhost/releases.json` at the download site's root                                               |
| Manifest record | the SHA-256 table in `deploy/selfhost/reactome.sh` on `main`                                       |

Nothing else in `<NN>/` is moved, renamed or removed (FR-001).

**States**: _assembled_ (in its assembly place; servers may stage from it; the release checks
pass on it) → _published_ (on the download site and registry at the announcement; the release
check compares it with what was staged; the index lists it; a pull request adds its checksum
to the manifest record) → _corrected_ (a new manifest version beside the old, FR-007) or
_withdrawn_ (the guide says so; files kept until the guide's stated date).

## Manifest

Contract: [contracts/manifest.md](contracts/manifest.md).

| Field      | Rule                                                                                                                                    |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `schema`   | integer, the format's version; a reader refuses one it does not know                                                                    |
| `release`  | the release number; equals the folder's                                                                                                 |
| `version`  | 1 for the first manifest of a release; a correction is 2, 3…; the file is `manifest-<version>.json`                                     |
| `files[]`  | `{ name, path, bytes, sha256, unpack, readBy }`; `name` from a fixed list; `path` relative to `<NN>/selfhost/`, no `..`, no leading `/` |
| `images[]` | `{ name, repository, tag, digest, configId, required }`; `tag` is `Release<NN>`; `digest` and `configId` are `sha256:` and 64 hex       |
| `pairs[]`  | `{ file, image, fileSha256, imageDigest }`: a file that only that image may read                                                        |
| `needs`    | `{ downloadBytes, diskBytes, memoryBytes }`, measured (FR-027)                                                                          |
| `licences` | the licence record's path and SHA-256                                                                                                   |

A reader refuses: an unknown or missing field; a duplicate `name`; a path leaving the folder;
an image whose tag is not the release's; a pair naming a file or image not listed, or whose
checksum or digest differs from the listed one.

## Pointer and index

- `<NN>/selfhost/manifest.json`: `{ "release", "latest": <version>, "sha256": <of that version's file> }`.
- `selfhost/releases.json`: `{ "releases": [ { "release", "latest", "sha256" } ] }`.

The only files that change after publication (FR-007). Both are hints: the script trusts a
manifest only by the manifest record.

## Bundle file

| `name`                 | Contents                                                                  | `unpack` | `readBy`                                |
| ---------------------- | ------------------------------------------------------------------------- | -------- | --------------------------------------- |
| `compose`              | `compose.yml`                                                             | no       | the script                              |
| `optional`             | `optional.tar.gz`, one override per optional part                         | yes      | the script                              |
| `search-index`         | the search server's core data for the release, `.tar.gz`                  | yes      | search                                  |
| `analysis-data`        | `analysis.bin`, whole (Java route only)                                   | no       | analysis                                |
| `analysis-flat`        | the Node analysis service's data file (Node route only)                   | no       | analysis                                |
| `analysis-experiments` | the experiments file, whole                                               | no       | the reader T003 finds                   |
| `release-files`        | `diagram/`, `ehld/`, `figures/`, `icons/` at the archive's top, `.tar.gz` | yes      | nginx, content-node, render, pdf-export |

An archive is refused whole if any member is absolute, contains `..`, is a link pointing out of
its folder, or is a device; ownership is never restored.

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

A file and the image that must read it, by the file's SHA-256 and the image's digest. At
least: `analysis-data` (or `analysis-flat`) with `analysis`; `search-index` with `search`.
The image's entrypoint checks its pair at start (FR-004) and the script before (FR-010); the
graph's wrapper is built on the release's graph, so its digest is the pair.

## Optional part

| Field          | Rule                                                                                 |
| -------------- | ------------------------------------------------------------------------------------ |
| `name`         | from contracts/optional-parts.md                                                     |
| `needs`        | the keys, accounts or outside services it needs                                      |
| `requires`     | the other optional parts it needs (`search-answer` and `contact` need `human-check`) |
| `settings`     | the settings that turn it on; absent, it is off and not offered                      |
| `instructions` | a section of the guide                                                               |

## Licence record

One entry per third-party data source and per image component:
`{ name, kind (data|software), where (bundle file or image), licence, source (URL of the terms), checked (date), redistributable (yes|no|conditions), sourceOffer (URL, when required), note }`.
A `no` keeps it out of the bundle (FR-024); the release checks fail on an entry without a
`checked` date or a bundle file or image with no entries.
