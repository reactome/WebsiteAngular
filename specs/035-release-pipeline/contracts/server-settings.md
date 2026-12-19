# Contract: the deploy script's settings on a server

A settings file beside the installed deploy script, root-owned, mode 0600, kept on the
server. Names only here; values never enter this repository.

One `KEY=value` a line; `#` starts a comment line. The script reads it, never sources it,
and refuses (exit 1) a file another account can read or write, a key not below, a key
given twice, or a value with anything but letters, digits and `._:/@,=+-` (no space,
quote or `$`).

| Key                      | Meaning                                                                                    |
| ------------------------ | ------------------------------------------------------------------------------------------ |
| `TARGET`                 | `dev` or `production`; must equal the manifest's `target`                                  |
| `CHECKOUT`               | a link to the compose project's serving checkout, which the switch moves                   |
| `COMPOSE_PROJECT`        | its compose project name                                                                   |
| `REGISTRY`               | the published images' registry and path, as compose's `REGISTRY` (the manifest's check)    |
| `S3_PREFIX`              | the release's private place in S3: `s3://<bucket>/<release prefix>`, no trailing slash     |
| `RELEASES_DIR`           | where release-numbered folders are unpacked                                                |
| `SOLR_CORE_DIR`          | the search index folder Solr serves (a link the switch moves)                              |
| `ANALYSIS_DATA_LINK`     | the link the analysis service reads its data file through (the switch moves it)            |
| `EXPERIMENTS_LINK`       | the link it reads the experiments file through (the switch moves it)                       |
| `ANALYSIS_RESULTS_DIR`   | the analysis service's results folder, emptied at a switch                                 |
| `TOMCAT_UNIT`            | Tomcat's unit name                                                                         |
| `SOLR_UNIT`              | Solr's unit name                                                                           |
| `OLD_WEB_UNIT`           | the old web server's unit; set only until production's first switch                        |
| `HOST_GRAPH_UNIT`        | the host's graph database unit; set only until production's first switch                   |
| `STATE_DIR`              | the server record's folder                                                                 |
| `REPOSITORY`             | the public repository's `https://` address, from which `main` and the commit are fetched   |
| `CONTENT_NODE_ENV_FILE`  | content-node's credentials file, setting `SOLR_URL`; the serving `.env` must name it too   |
| `BETA_PROJECT`           | dev only: beta's compose project, whose graph readers dev's switch restarts                |
| `PREVIOUS_GRAPH_PROJECT` | dev's first release only: the project whose graph container served (beta's)                |
| `DISK_MARGIN`            | the factor on the computed need, from 1 up; default 1.2                                    |
| `BASE_NEED_BYTES`        | where no release is on the stack yet: what a release's images and graph took on dev's host |
| `SERVICE_OWNERS`         | `search=<u>:<g>,analysis=<u>:<g>,files=<u>:<g>`: each unpacked folder's owner              |

The compose project's own `.env` keeps spec 032's keys (deploy/release-server/README.md
§1, §9) and gains the ports (research R6); the deploy script edits only `IMAGE_TAG`,
`DIAGRAM_FILES_DIR`, `RELEASE_FILES_DIR` and, at the switch, `RELEASE_LIVE` (T084) in it, keeping a copy of the previous file
with the server record.
