# Contract: the start script

`deploy/selfhost/reactome.sh`, published in this repository and beside the bundles on the
download site (`selfhost/reactome.sh`), with its SHA-256 on the guide page and in
`selfhost/reactome.sh.sha256`. It needs bash, `curl`, `tar` (GNU), `sha256sum`, `docker` with
Compose 2.24 or later, and nothing of Reactome's. It runs on 64-bit x86 Linux (FR-009).

```text
reactome.sh list                       the releases with a published bundle (from selfhost/releases.json)
reactome.sh fetch <NN> [--from <dir>]  download (or copy from <dir>) and check every file and image
reactome.sh check <NN>                 check what is on disk against the manifest; change nothing
reactome.sh start <NN>                 check, then start; wait until every service is healthy
reactome.sh stop                       stop the running release; keep its files
reactome.sh status                     which release runs, its address, each service's health
reactome.sh remove <NN>                delete a release's files and images (asks first)

options:  --manifest-version <n>       an earlier manifest version of the release, while it is kept
          --manifest-sha256 <hex>      trust a manifest newer than this copy of the script records
```

## Settings

From the environment or `<data>/settings.env`, never from the manifest:

| Setting              | Default                  | Meaning                                                                                                               |
| -------------------- | ------------------------ | --------------------------------------------------------------------------------------------------------------------- |
| `REACTOME_DATA`      | `./reactome-data`        | the folder holding one folder per release                                                                             |
| `REACTOME_PORT`      | `8480`                   | the site's port on the host (not 8080, the analysis service's port on Reactome's servers and a common Tomcat default) |
| `REACTOME_BIND`      | `127.0.0.1`              | the address it listens on; `0.0.0.0` to serve a network                                                               |
| `REACTOME_OPTIONAL`  | empty                    | optional parts to turn on (contracts/optional-parts.md)                                                               |
| `REPORT_HUMAN_CHECK` | `on`                     | `off` makes analysis reports without the human check; refused unless `REACTOME_BIND` is loopback                      |
| `REACTOME_DOWNLOAD`  | the public download site | where manifests and files are read from                                                                               |

The script generates the graph's password into `<data>/<NN>/secrets/` (mode 0600) the first
time a release starts, and never prints it.

## Trust

- The script holds a table of every published manifest version's SHA-256 (release, version,
  checksum), added by a pull request after each publication. A manifest not in the table is
  refused unless `--manifest-sha256` names it (exit 7).
- The pointer file and the index are hints: they choose a version; the table decides trust.
- Images are pulled by digest; each image's configuration ID is checked against the
  manifest, and with `--from` images loaded from `docker save` archives are matched by
  configuration ID (`docker save` does not keep the registry digest). OCI layouts copied
  with `skopeo` keep the digest and are matched by it.
- Every archive is listed before it is unpacked; a member that is absolute, contains `..`,
  is a link pointing out of its folder, or is a device refuses the whole archive (exit 4).
  Ownership and permissions beyond the user's are never restored.

## Exit codes

| Code | Meaning                                                                                                        |
| ---- | -------------------------------------------------------------------------------------------------------------- |
| 0    | done                                                                                                           |
| 1    | failed (a service did not become healthy; the message names it)                                                |
| 2    | usage                                                                                                          |
| 3    | no bundle for that release                                                                                     |
| 4    | a file, archive or image does not match the manifest or is unsafe (named)                                      |
| 5    | not enough disk or memory (needed and free stated)                                                             |
| 6    | the download site or registry did not answer (named)                                                           |
| 7    | the manifest was refused (unknown schema, field or path; not in the table)                                     |
| 8    | the settings were refused (an optional part without one it requires; `REPORT_HUMAN_CHECK=off` beyond loopback) |

## Rules

- A file is downloaded to a temporary name and renamed only after its checksum passes.
- The compose files come from the bundle, checked like every other file; nothing is fetched
  from the code repository.
- `start` runs `check` first, every time.
- Nothing is sent anywhere but the download site and the registry, and only by `list` and
  `fetch`.
