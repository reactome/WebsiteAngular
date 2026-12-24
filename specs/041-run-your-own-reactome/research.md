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
| The experiments file                                                 | the analysis service, by spec 035 (`upload-files.sh`); see below                   | On the host, `analysis-experiments` in spec 035's manifest; the same file since 2021 (spec 035 research R3)                                                                                                                                                                  |
| Diagram layouts                                                      | content-node (`DIAGRAM_FILES`, an event's SBGN), render (`RENDER_FILES`), the site | `diagram/` of the release folder; `release-files` in spec 035's manifest                                                                                                                                                                                                     |
| Illustrations and summary                                            | the PDF service (`ehld/svgsummary.txt`), render, the site                          | `ehld/`; in `release-files`                                                                                                                                                                                                                                                  |
| Figures                                                              | the site (figure service)                                                          | `figures/`; in `release-files`                                                                                                                                                                                                                                               |
| Icons                                                                | the site (`icon.service.ts`: `<download>/<NN>/icons/svg`)                          | the release folder's `icons/`; **not** in `release-files` today                                                                                                                                                                                                              |
| Expression tables                                                    | content-node's Expression tab (`EXPRESSION_FILES`, spec 024)                       | a snapshot of Expression Atlas written by `snapshot-expression.ts`, per host                                                                                                                                                                                                 |
| Structure videos                                                     | the site (`diagram.service.ts`: `<download>/structures/…`)                         | the download site's root, not per release                                                                                                                                                                                                                                    |
| Custom interactor store, PSICQUIC cache, ORCID log, analysis results | content-node, the analysis service                                                 | written by the running stack; never in a bundle                                                                                                                                                                                                                              |

**Decision.** The bundle's files are spec 035's four (`solr-index`, `analysis-data`,
`analysis-experiments`, `release-files`) with `icons/` added to `release-files`, and the
compose files (R7). The analysis data file the bundle carries follows spec 040's choice:
`analysis.bin` on the Java route; on the Node route only the Node service's flat file, which
is written from `analysis.bin` at release time, so `analysis.bin` is then not needed to run
(it stays a download as today). The graph stays an image. The expression tables and
structure videos are optional parts unless R11's check allows them.

**Who reads the experiments file is not settled by this repository.** Spec 035 and
`upload-files.sh` say the analysis service reads it; the site asks the experiment digester
for the experiments (`tissue-experiment.service.ts`, `/ExperimentDigester/experiments/…`), a
separate web application in Tomcat (spec 010 research R10). T003 measures it; T008 and T011
put it in the right image. On the Node route, spec 040 decides whether the Node service or
the digester reads it.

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
the commit; a tag already naming anything else is refused. `tag-release.sh` also refuses a
commit whose compose file does not name `reactome/graphdb_readonly:Release<NN>`, which T007
and T012 move to the published wrapper. `java-library` and `pdf-export` are never published
(`tools/workflows.spec.ts` refuses either). The workflow's own reason for the first: it was
kept off registries while its graph library declared no licence; those libraries are now
Apache-2.0 releases, and publishing it is "a decision of its own". The second is
`reactome/pdf-export`'s decision. Every image is built for x86 only (no platform is named).

**Decision.** Keep the commit tag and the write-once `Release<NN>` tag. The manifest names
every image by tag, registry digest and configuration ID (R7), so a moved or deleted tag, or
an image re-pushed under the same name, is detected. New images join both workflows' lists
(R4). An image whose source is in another repository is tagged there by the same rule and
named in the manifest by digest.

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

| Service                          | Today                                                                            | Decision                                                                                                                                   |
| -------------------------------- | -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Search server (Solr)             | on the host; version not recorded in this repository                             | The official image at the version the servers run (measured by T003), with the core's configuration baked in and the index mounted         |
| Analysis service                 | Java in Tomcat on the host; its image is spec 010 T036 / spec 040 T005a (`v100`) | Whichever spec 040 chooses for release 100, published and tagged per release; its data file pinned to it (FR-004, R7)                      |
| Experiment digester              | a Java web application in Tomcat (spec 010 research R10)                         | An image from pinned source, by spec 010's rule; until it exists, tissue analysis is an optional part that is off                          |
| Library service (`java-library`) | built on each server, never published                                            | Published per release once the owner decides (R2) and its licence check passes (R11); built from the same Central releases `PINS.md` names |
| PDF service (`pdf-export`)       | built on each server from a pinned commit                                        | Published by `reactome/pdf-export`, tagged per release; this repository pins it by digest                                                  |
| Graph read-only wrapper          | built on the host                                                                | R3                                                                                                                                         |

So the self-hosted stack has twelve images: these six, and `site`, `content-node`, `render`,
`analysis-gateway`, `nginx-selfhost` and `mcp` (optional).

**Alternatives.** Leaving Tomcat as one image holding several web applications: it would
hold the analysis data twice (spec 010 research R3) and ship legacy applications nobody
should run.

## R5 - The outside hosts the site calls today

**Measured.** `e2e/support/backend.ts` holds the hosts the end-to-end suite saw the site
reach, from an audit run that logged every foreign host per test (at least 89 tests reached
Google Fonts, 89 jsDelivr, 49 the download site, 40 EBI). Its `ALLOWED` map, with its reasons:

| Host                                                                   | Why the site reaches it                                                                                                                  | Normal mode (default)                                                           | Offline mode (later)                  |
| ---------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- | ------------------------------------- |
| `fonts.googleapis.com`, `fonts.gstatic.com`                            | `src/index.html` and the diagram embed loader ask for Roboto, Roboto Mono and Material Symbols Rounded                                   | as reactome.org                                                                 | fonts served from the image           |
| `cdn.jsdelivr.net`                                                     | pdbe-molstar, the 3D viewer, loaded by `pdbe-molstar-loader.ts` on an entity's detail page and the Molecules tab                         | as reactome.org                                                                 | follows the structures' future design |
| `download.reactome.org`                                                | release files, images and links; the profiles' `s3` (`figure.service.ts`, `icon.service.ts`, `general.service.ts`, `diagram.service.ts`) | release files from the site's own `/download/current/` (T016); links stay links | the same                              |
| `www.ebi.ac.uk`, `alphafold.ebi.ac.uk`, `rest.uniprot.org`             | ChEBI structures and EBI pages; AlphaFold structure images; protein records the detail pages resolve                                     | as reactome.org                                                                 | follows the structures' future design |
| `docs.google.com`, `*-sheets.googleusercontent.com`, `ssl.gstatic.com` | published Sheets read as data by the release calendar, editorial calendar, collaboration and resources pages                             | as reactome.org                                                                 | off                                   |
| `dev.reactome.org`                                                     | a deployment's own asset host (`assetsHost`)                                                                                             | not named by the `selfhost` profile                                             | the same                              |

Its `BLOCKED` map: Google Tag Manager and Analytics (optional `analytics`, an account),
Cloudflare Turnstile (optional `human-check`, keys), YouTube and YouTube-nocookie (the tour
video and other embeds), HubSpot's meetings widget, and the sheet viewer's telemetry hosts
(as reactome.org in normal mode; off in offline mode). Beyond the suite: `IDG_SERVICE`
(`idg.reactome.org`); the server calls Europe PMC (`EUROPE_PMC_URL`) and PSICQUIC services
(as reactome.org in normal mode), and fetches any address a user submits to the three
uploads by address (the interactors' tuple URL and PSICQUIC URL uploads, and the analysis
service's `identifiers/url`): optional `fetch-by-url`, off in every mode.

**Decision (the owner, 23 Dec 2026).** The default is **normal mode**: outside requests are
allowed, so a self-hosted site works as reactome.org does. Off by default are only the parts
that need keys or outside accounts, and `fetch-by-url`, because a server that fetches
addresses visitors give it can be made to request anything its network reaches. A `selfhost`
runtime profile: its own origin, `assetsFromHost`, release files under `/download/current/`,
no analytics, no answer, summary or handoff endpoints, no ReactomeGSA, no DeltaSignal. The
optional parts are switched at run time by a setting the site's server writes into the page,
never by a rebuild.

**Offline mode** (no outside requests at all) is later and optional; this table is the
inventory it would need. Its tasks (fonts served from the image, the structures and embeds
off) are parked in tasks.md. The 3D structures are not locked in either way: Reactome may
generate and host the structures itself, and the structures part of offline mode follows that
design, not today's viewer and lookups.

**The check (T022)** uses the suite's own foreign-host mechanism: in normal mode, any host
not in this inventory fails, and so does any request for release data to Reactome's servers.

## R6 - nginx for a self-hosted release

**Measured.** Every configuration proxies `/download/` to the download site or redirects
there (`download-proxy.conf`, `release.conf`), proxies `/GSAServer/` to an outside host, sets
Cloudflare's real-address rules, and names a chatbot upstream. All but `local.conf` reach the
services on the host's loopback (host networking).

**Decision.** `NGINX_ENV=selfhost`: plain HTTP on one port (TLS is the operator's, by an
override); services reached by name on the compose project's bridge network; under
`/download/current/` a file the local release files hold is served from them, and any other
path there is redirected to the public download site's numbered folder (a link the visitor
chooses to follow); no `/GSAServer/`, no chat, no Cloudflare rules; `/reacfoam/foamtree-licensed.js`
answers 404 at once; the three uploads by address answer 403 unless `fetch-by-url` is on; the
rate limits and automation blocks kept (they need nothing outside). `routes.spec.ts` and
`test-config.sh` cover it as the other configurations.

## R7 - The compose files, the start script and trust

**Network.** content-node, the library service, the PDF service and the gateway run in the
host's network on Reactome's servers because the graph, Tomcat and Solr were on the host's
loopback. A self-hosted stack has all of them in containers, so `deploy/selfhost/compose.yml`
puts every service on a bridge network and addresses each by name: `NEO4J_URI`,
`SOLR_URL`, `SBML_SERVICE`, `PDF_SERVICE`, `ANALYSIS_SERVICE`, `RENDER_SERVICE` and the
gateway's upstreams take service-name defaults there. Only nginx publishes a port, on
`REACTOME_BIND:REACTOME_PORT`, default `127.0.0.1:8480` (8080 is the analysis service's port
on Reactome's servers and a common Tomcat default; 8480 is used by nothing in this
repository).

**The compose files are bundle files**, published in `<NN>/selfhost/` with their checksums in
the manifest; the script never fetches them from the code repository.

**The script.** Bash, since an outsider may have no Node; it needs `curl`, `tar`, `sha256sum`,
`docker` with Compose 2.24+, and `df`/`free`. It validates the manifest with a strict reader
(unknown fields refused, as spec 035's validator does), downloads into `<data>/<NN>/` with
resume, checks each file, lists every archive before unpacking and refuses absolute members,
`..`, links pointing out of the folder and stored ownership (extracting with ownership
dropped), pulls each image by digest and checks its configuration ID, writes the release's
`.env` (paths, port, the generated graph password file), and runs `docker compose up -d`,
then waits for each service's health.

**Air-gapped.** `docker save` and `docker load` keep an image's configuration ID but not
always its registry digest, so the manifest records both and `--from` matches loaded images
by configuration ID. The guide also documents carrying OCI layouts (copied with `skopeo`),
which keep the digest.

**Trust.** Two channels. The manifest comes from the download site over HTTPS. Its SHA-256 is
also committed to this repository, as a table in `reactome.sh` itself, in a pull request
merged after the bundle is published; the script refuses a manifest whose checksum it does
not hold (with `--manifest-sha256` for one newer than the copy of the script). It cannot be
committed at the `Release<NN>` tag itself: the manifest names the images built from that
commit, so it is written after the commit exists. The script's own SHA-256 is published on
the guide page and beside it on the download site. Signing (cosign) is later work.

**Corrections and the index.** `<NN>/selfhost/manifest.json` points at the latest version; a
root `selfhost/releases.json` on the download site lists the releases with a bundle and each
one's latest version, for `list`. These two are the only files that change after publication
(FR-007). `--manifest-version` starts an earlier version while it is kept.

**Alternatives.** A Node tool: one more thing to install. A published "installer" image that
runs compose: needs the Docker socket mounted into a container, which a lab's operator should
not be asked to grant.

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

**Still to measure (T034):** each bundle file's size at release 100; the download in all
(files and compressed images); disk once unpacked; the stack's memory at rest and under the
release suite; the start time; a self-hosting default for content-node's limit.

**Cost (T036):** the storage each release's bundle adds and the transfer of one complete
download, measured from release 100's bundle and priced from the hosting provider's public
price list, written here with how it was measured. No account detail goes in.

## R9 - Reactome's servers on the same files, format and checks

**Measured.** Servers stage a release from spec 035's internal manifest
(`tools/release-check/manifest.ts`, `deploy/release/deploy-release.sh`), whose four files
are R1's, read from a non-public place, days before the release is announced. The release
server runs Solr and Tomcat on the host; production runs the stack at a release tag with its
own graph container (`deploy/release-server/README.md`).

**Decision.** Share the format and the checks, not the location.

- The deploy step's `check` and `stage` read a manifest in the public format (validated by
  the same tool the release uses to write it, the same checks the script makes) from a base
  their settings name: the bundle's assembly place before the announcement, the public
  download site after. Staging before release day keeps working (T026, T027).
- When the bundle is published, the release checks compare the published manifest and files
  with those staged, byte for byte (FR-021).
- Spec 035's internal manifest _format_ retires once every server stages from the public
  format (T029); the assembly place stays.
- Each server's override layers on `deploy/selfhost/compose.yml` and may change only
  resources, volumes and settings: certificates, credentials, its nginx image
  (`nginx-release`, `nginx-production`), host networking where a service is still on the
  host, the licensed overview build, its optional parts. It may not change images, tags,
  digests or bundle files; a check holds that (T025).
- Order: beta (dev's slot) first, then the release server, then production at a release
  (release 100 if ready, else 101; the owner decides, T028).
- Moving the search server and the analysis service from the host into containers is part
  of this for each server; Tomcat is switched off where nothing is left in it (spec 010 Story 4).

## R10 - Defaults for the spec's open questions

The plan proceeds on these until the owner answers (the markers after spec FR-015, FR-030 and
FR-031):

- **Exposure:** supported on a lab's own network; facing the internet is the operator's
  choice and responsibility. nginx's rate limits and automation blocks stay on by default.
- **Publication policy:** the bundle is public at the release's announcement, not before;
  servers stage before then from the assembly place (R9). Every release's bundle is kept,
  as release folders are today, until T036's cost figures are read.
- **Platforms:** x86 Linux only. Intel Macs can run the images in Docker's Linux virtual
  machine and ARM machines under emulation; neither is supported or tested.

**Not a question, decided here (the coordinator's review of PR #1520): the report's human
check never fails open.** Today the gateway reads the site's settings file and, with no
identity secret in it, makes no report (FR-020 of spec 031). Self-hosted, the check needs
Turnstile, an outside service, so it is off by default. It is turned off only by an explicit
setting, `REPORT_HUMAN_CHECK=off`; a missing file or secret with the setting absent or `on`
keeps reports refused, as today. The servers' override sets it `on` and a test shows
production's configuration refuses to start without the secret. With `REACTOME_BIND` other
than loopback, the script refuses `off` and reports stay unavailable unless `human-check` is
configured.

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
- **The Java analysis service's image would distribute copyleft code**: analysis-report is
  AGPL-3.0 and fireworks-exporter GPL-3.0 (spec 010 research), and both are built into
  today's AnalysisService. Publishing that image (spec 040's Java route) is a change of basis
  from running it on Reactome's own servers: distribution brings the source-offer duty
  (FR-026).
- **`java-library` does not hold the GPL-3.0 interaction-scoring libraries**: its pom names
  graph-core, sbml-exporter-lib, biopax3-exporter-lib and Spring Boot, and its token
  converter Kryo, Objenesis, concurrent-trees, Jackson and commons-lang (`deploy/java-library/`).
  The IntAct scoring libraries in `PINS.md` are reference only: no image builds them, and
  node reimplements their behaviour (spec 033). Its third-party licences (the SBML and BioPAX
  libraries' dependencies among them) are still to check.
- The graph runs on Neo4j 4.3 Community (spec 017).

**To check and record (T002, T032), each with its terms, where read and when:**

- data in the graph from third parties: reference databases whose names, identifiers or
  descriptions are stored (sequence, chemical, gene, ontology, literature, variant and
  disease, drug and ligand, and structure databases), and the IntAct interactions;
- the search index (derived from the graph, so the graph's terms);
- the analysis data and experiments files (the experiments file's tissue data comes from
  outside Reactome);
- the release files (Reactome's own illustrations and icons: CC BY 4.0);
- the expression tables (Expression Atlas) and structure videos, if they are to be bundled;
- the fonts and pdbe-molstar, if offline mode serves them from the site image;
- each published image's third-party components: the base images, Chromium in the render
  and PDF images, Neo4j, the search server, the Java libraries, the public FoamTree build
  bundled by the site.

## R12 - Support status of the components

**Known.** The graph is Neo4j 4.3 (spec 017), an older line whose support status is to be
recorded with its date; the analysis service's Java builds target JDK 11 (`PINS.md`); the
search server's version is not recorded here (T003). **Decision:** each release records, per
component, its version, its vendor's support status and the known vulnerabilities at the
release (T035), in the guide; how strongly the guide warns depends on the exposure answer
(R10). Upgrading those components is not this spec's work.
