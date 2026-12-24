# Research: Run your own Reactome

Facts below were read from this repository on 23 Dec 2026 (each with where), or are marked
as still to measure. One request was made to the download site, to list release 99's
folder: it answered 403 (the site does not allow listing), so what a release folder holds
is taken from the site's Download Data page and the specs that publish into it.

## R1 - What a running release reads from disk, and where it comes from today

**Measured (this repository).**

| What                                                                 | Read by                                                                            | Today                                                                                                                                                                                                                                                                        |
| -------------------------------------------------------------------- | ---------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The graph                                                            | content-node, the library service, the PDF service, the analysis builder           | A published image per release, `public.ecr.aws/reactome/graphdb:Release<NN>`, wrapped read-only on the host (`docker-compose.yml` `graphdb`, `deploy/graphdb/Dockerfile.readonly`); the release folder also has `reactome.graphdb.tgz` and `.dump` (`download-data.data.ts`) |
| The search index                                                     | content-node's search (Solr, `SOLR_URL`)                                           | Solr on the host (spec 032 D1); the index packed per release as `solr-index` in spec 035's manifest                                                                                                                                                                          |
| The analysis data file                                               | the analysis service                                                               | On the host, `analysis-data` in spec 035's manifest; built at release time by the analysis builder (spec 040 research R4)                                                                                                                                                    |
| The experiments file                                                 | the analysis service's tissue analysis, through the experiment digester            | On the host, `analysis-experiments` in spec 035's manifest; the same file since 2021 (spec 035 research R3)                                                                                                                                                                  |
| Diagram layouts                                                      | content-node (`DIAGRAM_FILES`, an event's SBGN), render (`RENDER_FILES`), the site | `diagram/` of the release folder; `release-files` in spec 035's manifest                                                                                                                                                                                                     |
| Illustrations and summary                                            | the PDF service (`ehld/svgsummary.txt`), render, the site                          | `ehld/`; in `release-files`                                                                                                                                                                                                                                                  |
| Figures                                                              | the site (figure service)                                                          | `figures/`; in `release-files`                                                                                                                                                                                                                                               |
| Icons                                                                | the site (`icon.service.ts`: `<download>/<NN>/icons/svg`)                          | the release folder's `icons/`; **not** in `release-files` today                                                                                                                                                                                                              |
| Expression tables                                                    | content-node's Expression tab (`EXPRESSION_FILES`, spec 024)                       | a snapshot of Expression Atlas written by `snapshot-expression.ts`, per host                                                                                                                                                                                                 |
| Structure videos                                                     | the site (`diagram.service.ts`: `<download>/structures/…`)                         | the download site's root, not per release                                                                                                                                                                                                                                    |
| Custom interactor store, PSICQUIC cache, ORCID log, analysis results | content-node, the analysis service                                                 | written by the running stack; never in a bundle                                                                                                                                                                                                                              |

**Decision.** The bundle's files are spec 035's four (`solr-index`, `analysis-data`,
`analysis-experiments`, `release-files`) with `icons/` added to `release-files`, plus the
Node analysis service's data file if spec 040 chooses it. The graph stays an image. The
expression tables and structure videos are optional parts unless R11's check allows them.

**Interactors.** The static interactors are read from the graph: `interactors-endpoints.ts`
queries the graph's `interactor` relations. The release folder's `interactors/` files are
downloads for users. So no interactors file is needed at run time; T003 confirms it against
the analysis service, whose data file is built with interactors (spec 040).

**Alternatives.** Publishing the whole release folder as one archive: the services need
about a tenth of it (spec 035 research R3), and the rest is on the download site already.

## R2 - Images and their release tags today

**Measured.** `.github/workflows/publish-images.yml` publishes nine images from `main` after
Tests pass: `site`, `content-node`, `render`, `analysis-gateway`, `mcp`, and `nginx-dev`,
`nginx-release`, `nginx-production`, `nginx-candidate`, each tagged with its commit and
`main`. `tag-release.yml` copies each, by digest, to `Release<NN>` on release day and tags
the commit; a tag already naming anything else is refused. `java-library` and `pdf-export`
are never published (`tools/workflows.spec.ts` refuses either): the first was kept off
registries pending a licence decision, the second is `reactome/pdf-export`'s decision. Every
image is built for x86 only (no platform is named in the build).

**Decision.** Keep the commit tag and the write-once `Release<NN>` tag. The manifest names
every image by digest as well as tag, so a moved or deleted tag is detected. New images join
both workflows' lists (R4). An image whose source is in another repository is tagged there
by the same rule and named in the manifest by digest.

## R3 - The graph

**Measured.** Release 99's graph is published as `public.ecr.aws/reactome/graphdb:Release99`;
the compose file wraps it read-only (`reactome/graphdb_readonly:Release99`, built on the host)
into a volume named for the release. The store is 2.5 GB, Neo4j 4.3 Community (spec 017
research); the data folder is 3.2 GB on the host (`next-release.sh`).

**Decision.** Publish the read-only wrapper per release (FR-006), so nothing is built on the
self-hosting machine. The wrapper's authentication rule (credentials from a file, refusing to
start without them) stays; the start script writes a generated password into a file of the
release's own (contracts/start-script.md).

## R4 - Services not yet published as images

| Service                          | Today                                                                            | Decision                                                                                                                           |
| -------------------------------- | -------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| Search server (Solr)             | on the host; version not recorded in this repository                             | The official image at the version the servers run (measured by T003), with the core's configuration baked in and the index mounted |
| Analysis service                 | Java in Tomcat on the host; its image is spec 010 T036 / spec 040 T005a (`v100`) | Whichever spec 040 chooses for release 100, published and tagged per release; its data file's format pinned to it (FR-004)         |
| Experiment digester              | a Java web application in Tomcat (spec 010 research R10)                         | An image from pinned source, by spec 010's rule; until it exists, tissue analysis is an optional part that is off                  |
| Library service (`java-library`) | built on each server, never published                                            | Published per release once its licence check passes (R11); built from the same Central releases `PINS.md` names                    |
| PDF service (`pdf-export`)       | built on each server from a pinned commit                                        | Published by `reactome/pdf-export`, tagged per release; this repository pins it by digest                                          |
| Graph read-only wrapper          | built on the host                                                                | R3                                                                                                                                 |

**Alternatives.** Leaving Tomcat as one image holding several web applications: it would
hold the analysis data twice (spec 010 research R3) and ship legacy applications nobody
should run.

## R5 - The site's configuration for a self-hosted release

**Measured.** Every runtime profile names `s3: 'https://download.reactome.org'`, and the
Pathway Browser fetches figures, icons and structure videos from it directly unless
`assetsFromHost` is set (`figure.service.ts`, `icon.service.ts`, `general.service.ts`,
`diagram.service.ts`). `IDG_SERVICE` is `https://idg.reactome.org/idgpairwise`, fetched from
the browser. The production profile names a Google Analytics property, the search answer,
the analysis summary and the chat handoff. `RUNTIME_PROFILES` is `release` and `production`.

**Decision.** A `selfhost` runtime profile: its own origin, `assetsFromHost`, release files
under `/download/current/`, no analytics, no answer, summary or handoff endpoints, no
ReactomeGSA, no DeltaSignal, the IDG panel hidden. Each optional part is turned on by a
runtime setting the site's server writes into the page, never by a rebuild (the image is
the same one Reactome runs). The structure videos are hidden unless turned on.

## R6 - nginx for a self-hosted release

**Measured.** Every configuration proxies `/download/` to the download site or redirects
there (`download-proxy.conf`, `release.conf`), proxies `/GSAServer/` to an outside host, sets
Cloudflare's real-address rules, and names a chatbot upstream.

**Decision.** `NGINX_ENV=selfhost`: plain HTTP on one loopback-or-chosen port (TLS is the
operator's, by an override), `/download/current/` served from the release's local
`release-files` folder, anything else under `/download/` redirected to the public download
site (a link the visitor chooses to follow), no `/GSAServer/`, no chat, no Cloudflare rules,
the rate limits and automation blocks kept (they need nothing outside). `routes.spec.ts` and
`test-config.sh` cover it as the other configurations.

## R7 - The start script

**Decision.** Bash, since an outsider may have no Node; it needs `curl`, `tar`, `sha256sum`
or `shasum -a 256`, `docker` with Compose 2.24+, and `df`/`free` or their macOS forms. It
validates the manifest with a stricter reader than `jq` alone (unknown fields refused, as
spec 035's validator does), downloads into `<data>/<NN>/` with resume, checks each file,
pulls each image by digest, writes the release's `.env` (paths, ports, the generated graph
password file), and runs `docker compose up -d`, then waits for each service's health.
Commands and exit codes: contracts/start-script.md.

**Alternatives.** A Node tool: one more thing to install. A published "installer" image
that runs compose: needs the Docker socket mounted into a container, which a lab's operator
should not be asked to grant.

## R8 - Sizes and memory known today

**Measured, in this repository.**

- The graph's store: 2.5 GB; its data folder 3.2 GB (spec 017 research; `next-release.sh`).
- The analysis data file: 153 MiB (spec 010 research R3) to about 168 MB at release 99
  (spec 040). The Java analysis service holds 2.60 GiB after an 11.4 s load and peaks at
  3.44 GiB (spec 040); its planned container limit is about 4 GiB (spec 010 research R3).
  Node's trial held 279 MiB with a 64 MiB flat file, human only (spec 040).
- Staging a whole release on dev took about 9.5 GB of disk: images, the graph's images and
  volume, the index, the analysis files and the files folder (spec 035 T017).
- The services' files (`diagram/`, `ehld/`, `figures/`) are about a tenth of the release's
  download folder (spec 035 research R3).
- Container limits in `docker-compose.yml`: content-node 10 GiB (its custom-interactor
  workers at their heaps), render 3 GiB, the PDF service 3 GiB, the library service
  1.5 GiB; the graph 3 GiB heap and 2 GiB page cache. With the analysis service's 4 GiB,
  about 26.5 GiB before the search server: an upper bound, not a measurement of use.

**Still to measure (T032):** each bundle file's size at release 100; the download in
all (files and compressed images); disk once unpacked; the stack's memory at rest and under
the release suite; the start time; a self-hosting default for content-node's limit.

**Cost (T033):** the storage each release's bundle adds and the transfer of one complete
download, measured from release 100's bundle and priced from the hosting provider's public
price list, written here with how it was measured. No account detail goes in.

## R9 - Reactome's servers on the same route

**Measured.** Servers stage a release from spec 035's internal manifest
(`tools/release-check/manifest.ts`, `deploy/release/deploy-release.sh`), whose four files
are R1's. The release server runs Solr and Tomcat on the host; production runs the stack at a
release tag with its own graph container (`deploy/release-server/README.md`).

**Decision.**

- The deploy step's `check` and `stage` read the public manifest from the release's folder
  on the download site and fetch the files from there, checking each as today. The internal
  manifest retires once every server stages from the public one.
- Each server's override layers on `deploy/selfhost/compose.yml`, adding only its settings
  (spec 032's override contract): certificates, credentials, its nginx image
  (`nginx-release`, `nginx-production`), the licensed overview build, its optional parts.
- The release server, which makes the files, runs them before publication; a release check
  compares the published bundle with them, file by file (FR-019).
- Order: beta (dev's slot) first, then the release server, then production at a release
  (release 100 if ready, else 101; the owner decides, T027).
- Moving the search server and the analysis service from the host into containers is part
  of this for each server; Tomcat is switched off where nothing is left in it (spec 010 Story 4).

## R10 - Defaults for the spec's open questions

The plan proceeds on these until the owner answers (spec FR-014, FR-027, FR-028 markers):

- **Exposure:** supported on a lab's own network; facing the internet is the operator's
  choice and responsibility. nginx's rate limits and automation blocks stay on by default.
  The analysis report PDF is made without the human check (it needs an outside service),
  within the gateway's existing limits.
- **Retention:** every release's bundle kept, as release folders are today, until T033's
  cost figures are read.
- **Platforms:** x86 only; ARM machines may run the images under emulation, unsupported.

## R11 - Licensing: what is known and what is to check

**Known (this repository).**

- The site's licence agreement (`content/about/license.mdx`): the data in the Reactome
  database and files derived from it are CC0; pathway illustrations, the icon library, art
  and branding are CC BY 4.0; software is Apache-2.0 except where a copyleft dependency
  requires otherwise, and except FoamTree.
- FoamTree: local installations must use the public (demo) build, which adds a logo, or get
  their own licence from Carrot Search. The licensed build is never in this repository or any
  image (`deploy/nginx/common/routes.conf`, `tools/render/foamtree.ts`); servers hold it in
  their own nginx folder.
- Aspose.Slides is excluded from every Java build (`deploy/java/PINS.md`).
- Some Java libraries Reactome uses are GPL-3.0 (spec 010 background); the graph runs on
  Neo4j 4.3 Community (spec 017).

**To check and record (T002, T030), each with its terms, where read and when:**

- data in the graph from third parties: reference databases whose names, identifiers or
  descriptions are stored (sequence, chemical, gene, ontology, literature, variant and
  disease, drug and ligand, and structure databases), and the IntAct interactions;
- the search index (derived from the graph, so the graph's terms);
- the analysis data and experiments files (the experiments file's tissue data comes from
  outside Reactome);
- the release files (Reactome's own illustrations and icons: CC BY 4.0);
- the expression tables (Expression Atlas) and structure videos, if they are to be bundled;
- each published image's third-party components: the base images, Chromium in the render
  and PDF images, Neo4j, the search server, the Java libraries (GPL-3.0 and LGPL ones need
  their source offered, FR-024), the public FoamTree build bundled by the site.
