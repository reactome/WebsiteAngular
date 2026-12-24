# Contract: the start script

`deploy/selfhost/reactome.sh`, published in this repository and linked from the guide. It
needs bash, `curl`, `tar`, `sha256sum` (or `shasum -a 256`), `docker` with Compose 2.24 or
later, and nothing of Reactome's.

```text
reactome.sh list                       the releases with a published bundle
reactome.sh fetch <NN> [--from <dir>]  download (or copy from <dir>) and check every file and image
reactome.sh check <NN>                 check what is on disk against the manifest; change nothing
reactome.sh start <NN>                 check, then start; wait until every service is healthy
reactome.sh stop                       stop the running release; keep its files
reactome.sh status                     which release runs, its address, each service's health
reactome.sh remove <NN>                delete a release's files and images (asks first)
```

## Settings

From the environment or `<data>/settings.env`, never from the manifest:

| Setting             | Default                  | Meaning                                                 |
| ------------------- | ------------------------ | ------------------------------------------------------- |
| `REACTOME_DATA`     | `./reactome-data`        | the folder holding one folder per release               |
| `REACTOME_PORT`     | `8080`                   | the site's port on the host                             |
| `REACTOME_BIND`     | `127.0.0.1`              | the address it listens on; `0.0.0.0` to serve a network |
| `REACTOME_OPTIONAL` | empty                    | optional parts to turn on (contracts/optional-parts.md) |
| `REACTOME_DOWNLOAD` | the public download site | where manifests and files are read from                 |

The script generates the graph's password into `<data>/<NN>/secrets/` (mode 0600) the first
time a release starts, and never prints it.

## Exit codes

| Code | Meaning                                                         |
| ---- | --------------------------------------------------------------- |
| 0    | done                                                            |
| 1    | failed (a service did not become healthy; the message names it) |
| 2    | usage                                                           |
| 3    | no bundle for that release                                      |
| 4    | a file or image does not match the manifest (named)             |
| 5    | not enough disk or memory (needed and free stated)              |
| 6    | the download site or registry did not answer (named)            |
| 7    | the manifest was refused (unknown schema, field or path)        |

## Rules

- A file is downloaded to a temporary name and renamed only after its checksum passes.
- Images are pulled by digest and tagged locally with the release; a tag on the machine that
  names another digest is reported, never trusted.
- `start` runs `check` first, every time.
- Nothing is sent anywhere but the download site and the registry, and only by `list` and
  `fetch`.
