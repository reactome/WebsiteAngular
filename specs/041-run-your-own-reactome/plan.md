# Implementation Plan: Run your own Reactome

**Branch**: `spec041/run-your-own` | **Date**: 2026-12-23 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/041-run-your-own-reactome/spec.md`

## Summary

Each release from 100 publishes a **bundle**: a manifest in the release's folder on the download site, the data files and compose files beside it, and every image the stack needs, tagged `Release<NN>` in the public registry. A small script checks the manifest against the copy of its checksum kept in this repository, checks every file and image against the manifest, and starts the stack. The site gets a `selfhost` profile that reads every release file from its own origin and works as reactome.org does otherwise (normal mode: the outside requests reactome.org's pages make are allowed), with the parts that need keys or accounts, and the uploads by address, off; nginx gets a `selfhost` configuration that serves the release's files from the local folder. Reactome's servers stage from the same files, in the same manifest format, with the same checks, reading from the bundle's assembly place before the announcement and from the download site after. Licences are checked and recorded before the first bundle is published, and the licensed FoamTree build is checked absent from everything published.

Most of the parts exist. The internal manifest of spec 035 already lists the four files a server fetches (search index, analysis data, experiments file, release files) with sizes and checksums (research R1); the images workflow already tags nine images per release (R2); the graph is already published per release as an image (R3). What is missing is making those public, publishing the services that are not yet images (R4), keeping release data off Reactome's servers while the rest of the site works as reactome.org does (R5), and a configuration that needs nothing of Reactome's (R6, R7).

## Technical Context

**Language/Version**: TypeScript on Node 24 for tools and services in this repository (`tools/`, spec 013); bash for the public start script (it must run where Node is not installed, R7) and for the deploy scripts, as today; Dockerfiles for the new images; Java (pinned source, spec 010) for the images built from Reactome's Java services.
**Primary Dependencies**: Docker Compose 2.24 or later; the public container registry (`public.ecr.aws/reactome`); the download site; the search server's official image at a pinned version (R4).
**Storage**: the download site (public read), per release: `<NN>/selfhost/manifest.json` (a pointer to the latest version), its versions, and the bundle files beside them; a root `selfhost/releases.json` index; on a self-hosting machine, one folder per release holding the files and the compose project's settings.
**Testing**: vitest specs beside each script and configuration (as `deploy/**/*.spec.ts` do today); Playwright end-to-end against a stack started from a bundle (the release suite, `e2e/release/`), with `e2e/support/backend.ts`'s foreign-host inventory as the check; the release checks (spec 035); a run with the outside network blocked (SC-002).
**Target Platform**: 64-bit x86 Linux hosts with a container runtime (FR-031); ARM and macOS are open (FR-031's marker, R10).
**Project Type**: deployment and release tooling for an existing web application and its services.
**Performance Goals**: a start from downloaded files healthy within 15 minutes on the guide's stated machine (SC-001); the script's checks proportional to the download, run once per file.
**Constraints**: public repository (no hosts but public ones, no server paths, credentials or internal process, FR-022); release tags never move (FR-005); nothing changes for production mid-release (FR-020); the report's human check never fails open (FR-019); one of our pull requests open at a time.
**Scale/Scope**: twelve images in the self-hosted stack (research R4); four data files per release plus the compose files, the manifest and the licence record; the stack's memory is not yet measured as a whole: today's container limits and heaps add up to about 26.5 GiB before the search server (R8), an upper bound that a self-hosting default can lower, by measurement.

## Constitution Check

_GATE: Must pass before Phase 0 research. Re-check after Phase 1 design._

- **I. Verify the instrument.** The script's checksum check is itself tested by changing one byte of a file and seeing it refuse (SC-004); the hermetic check uses the suite's existing foreign-host mechanism and inventory, and is first seen failing against beta, which reads release files from the download site (R5).
- **II. Measure in the thing.** Sizes, memory and start time are measured from a clean install (FR-027, SC-007), never summed from parts; "starts from the bundle" is proven by starting from it on a machine with nothing else.
- **III. Seen failing first.** Every task's check is seen failing before its change: a manifest with a wrong checksum, an image without its tag, a page that requests another host, a production configuration that starts without the human check's secret.
- **IV. Stable identifiers.** Unchanged: the self-hosted site resolves and shows stable ids as Reactome's does.
- **V. Comments carry the failure.** The compose files and script are read by outsiders; their comments say why (what fails without a line), and every figure in them is measured.
- **Public repository.** FR-022; `deploy/release-server/public.spec.ts` scans this spec and the new folders (T002).
- **Specs first; one PR per task.** This spec; each task is one pull request, naming its repository when it is not this one.

No violations.

## Project Structure

### Documentation (this feature)

```text
specs/041-run-your-own-reactome/
├── spec.md
├── plan.md               # this file
├── research.md           # R1–R12
├── data-model.md         # the manifest, bundle files, images, pairs, optional parts, licence record
├── quickstart.md         # running a release from its bundle, and proving it
├── contracts/
│   ├── manifest.md       # the public manifest's format, the pointer and the index
│   ├── start-script.md   # the script's commands, settings, trust and exit codes
│   └── optional-parts.md # each optional part: what it needs, the parts it needs, how it is turned on
├── checklists/requirements.md
└── tasks.md
```

### Source Code (repository root)

```text
deploy/selfhost/
├── compose.yml              # the public compose file: bridge network, images by release tag, no build:, nothing of a server's
├── reactome.sh              # the start script, with the table of published manifests' SHA-256 (contracts/start-script.md)
├── reactome.spec.ts         # the script against a stand-in download site and registry
├── compose.spec.ts          # every image the file names is published and tagged; only nginx publishes a port
├── optional/                # one override per optional part (contracts/optional-parts.md)
├── optional.spec.ts         # each part alone, and its declared needs
└── README.md                # the guide's source for operators (the site's guide links it)
deploy/search/               # the search server's image: the official image at a pinned version, the core's configuration
deploy/experiment-digester/  # its image, from pinned source (spec 010's rule)
deploy/graphdb/              # the read-only wrapper published per release (today built on the host)
deploy/nginx/selfhost.conf   # NGINX_ENV=selfhost: release files local first, no outside upstream
deploy/release/              # stage from a public-format manifest at a configurable base (spec 035's deploy script)
tools/release-check/
├── bundle-manifest.ts       # write and validate the public manifest, pointer and index (beside spec 035's manifest.ts)
├── bundle.ts                # the release check: published bundle = what was staged and checked
├── foamtree-check.ts        # no licensed FoamTree in any image or file
└── licences.ts              # the licence record's checks
projects/website-angular/src/config/environments.ts   # the `selfhost` profile (a runtime profile)
projects/website-angular/content/…/self-hosting.mdx   # the guide (FR-032)
projects/website-angular/src/app/download-data/download-data.data.ts   # links the guide
.github/workflows/publish-images.yml, tag-release.yml # the new images, and their release tags
documentation/licences/      # the licence record's source (FR-023)
documentation/declared-differences.md                 # the self-hosted 503s (FR-033)
e2e/release/selfhost.spec.ts # the release suite against a stack started from a bundle; nothing of the release from Reactome's servers
```

Other repositories: `reactome/pdf-export` (publishes its image per release); the analysis service per spec 040 (this repository's `deploy/analysis/` for the Java image on `v100`, or its Node service), with the pair check in its entrypoint; the experiment digester's source repository if its image is built there.

**Structure Decision**: the public parts live together under `deploy/selfhost/`, so an outsider reads one folder; what servers add stays in their overrides (spec 032's contract), layered on the public compose file rather than beside it, and limited to resources, volumes and settings. Tools that write or check manifests sit beside spec 035's in `tools/release-check/`.

## The analysis route (spec 040's choice)

|                         | Java route                                                                                                                                           | Node route                                                                                          |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| Image                   | spec 040 T005a's Java image (`deploy/analysis/`)                                                                                                     | the Node service's image                                                                            |
| Data file in the bundle | `analysis.bin`                                                                                                                                       | the flat file only (written from `analysis.bin` at release time)                                    |
| Pair check              | the image's entrypoint compares the file's SHA-256 with the pair the release recorded for that image's digest; the script checks the same pair first | the service's own format, release and checksum check (spec 040 FR-021), and the script's pair check |
| Experiments file        | read by whichever service T003 finds (the analysis service or the experiment digester)                                                               | spec 040 decides; T008 records it                                                                   |
| Licence                 | analysis-report (AGPL-3.0) and fireworks-exporter (GPL-3.0) are in the image: source offer (R11)                                                     | the Node service's own licence                                                                      |

## Phases

1. **Foundations** (R1–R3): the public manifest's format and its writer and validator; the licence record's format; the FoamTree check; this spec under the public-repository scan.
2. **Images** (R4): the search server, the analysis service (spec 040's choice), the experiment digester, the library service, the PDF service and the graph's read-only wrapper published and tagged per release.
3. **Self-hosting** (R5–R7): the `selfhost` site profile and nginx configuration; the human check that never fails open; the bridge-network compose file; the start script; the hermetic end-to-end run.
4. **Publication** (R1, R7): the permission to publish into the download folder; the release publishes the bundle; the release checks cover it.
5. **Our own servers** (R9): staging from the public format at a configurable base; beta and the release server first, before release day; production at a release.
6. **Licensing, sizes, support and the guide** (R8, R11, R12): the record checked, the measured figures, the components' support status, the guide.
7. **Parked: offline mode** (R5): no outside requests at all; fonts from the image, embeds off, structures by their future design. Not needed for the first bundle.

## Complexity Tracking

| Addition                                          | Why needed                                                                                      | Simpler alternative rejected because                                                                                                                                |
| ------------------------------------------------- | ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A public manifest format beside spec 035's        | The internal one names private keys and a target; outsiders need public paths and image digests | Making the internal one public would publish the private layout; the servers move to the public format at a configurable base (R9), and the internal format retires |
| A `selfhost` nginx configuration and site profile | Every existing configuration names Reactome's hosts, outside services or the download site      | Settings on an existing profile would let a server's profile drift into what outsiders run, or the reverse                                                          |
| A bridge network in the public compose file       | Reactome's servers use host networking only because Tomcat, Solr and a graph were on the host   | Host networking on a lab's machine would bind every service on the host, colliding with whatever else runs there                                                    |
| Six more published images                         | The stack cannot start without them on a machine that is not Reactome's                         | Asking outsiders to build them would need Reactome's build environment and pins, and nobody would test what they built                                              |
| A second trust channel                            | A download site that served a changed manifest and changed files would pass every checksum      | Signing needs keys and tooling decisions; recording the checksum in the repository needs neither, and signing can follow                                            |
