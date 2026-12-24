# Implementation Plan: Run your own Reactome

**Branch**: `spec041/run-your-own` | **Date**: 2026-12-23 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/041-run-your-own-reactome/spec.md`

## Summary

Each release from 100 publishes a **bundle**: a manifest in the release's folder on the download site, the data files the services read from disk beside it, and every image the stack needs, tagged `Release<NN>` in the public registry. A public compose file and a small script choose a release, check every file and image against the manifest, and start the stack. The site gets a `selfhost` profile that reads every release file from its own origin and turns every optional part off, and nginx gets a `selfhost` configuration that serves the release's files from the local folder. Reactome's servers move onto the same route: the deploy step stages from the public manifest, and each server adds only its own settings. Licences are checked and recorded before the first bundle is published, and the licensed FoamTree build is checked absent from everything published.

Most of the parts exist. The internal manifest of spec 035 already lists the four files a server fetches (search index, analysis data, experiments file, release files) with sizes and checksums (research R1); the images workflow already tags nine images per release (R2); the graph is already published per release as an image (R3). What is missing is making those public, publishing the services that are not yet images (R4), and a configuration that needs nothing of Reactome's (R5, R6).

## Technical Context

**Language/Version**: TypeScript on Node 24 for tools and services in this repository (`tools/`, spec 013); bash for the public start script (it must run where Node is not installed, R7) and for the deploy scripts, as today; Dockerfiles for the new images; Java (pinned source, spec 010) for the images built from Reactome's Java services.
**Primary Dependencies**: Docker Compose 2.24 or later (the servers' overrides already need it); the public container registry (`public.ecr.aws/reactome`); the download site; the search server's official image at a pinned version (R4).
**Storage**: the download site (public read), per release: `<NN>/selfhost/manifest.json` and the bundle files beside it (data-model.md); on a self-hosting machine, one folder per release holding the files and the compose project's settings.
**Testing**: vitest specs beside each script and configuration (as `deploy/**/*.spec.ts` do today); Playwright end-to-end against a stack started from a bundle (the release suite, `e2e/release/`); the release checks (spec 035); a hermetic run with the outside network blocked (SC-002, SC-003).
**Target Platform**: 64-bit x86 Linux hosts and macOS with a container runtime (FR-028); ARM is open (spec FR-028's marker, R10).
**Project Type**: deployment and release tooling for an existing web application and its services.
**Performance Goals**: a start from downloaded files healthy within 15 minutes on the guide's stated machine (SC-001); the script's checks proportional to the download, run once per file.
**Constraints**: public repository (no hosts but public ones, no server paths, credentials or internal process, FR-020); release tags never move (FR-005); nothing changes for production mid-release (FR-018); one of our pull requests open at a time.
**Scale/Scope**: about 13 images; four bundle files per release (search index, analysis data, experiments, release files) plus the manifest and licence record; the stack's memory is not yet measured as a whole: today's container limits and heaps add up to about 26.5 GiB before the search server (R8), an upper bound that a self-hosting default can lower, by measurement.

## Constitution Check

_GATE: Must pass before Phase 0 research. Re-check after Phase 1 design._

- **I. Verify the instrument.** The script's checksum check is itself tested by changing one byte of a file and seeing it refuse (SC-004); the hermetic check's "no outside request" is measured by a network that blocks and logs, not by the absence of errors.
- **II. Measure in the thing.** Sizes, memory and start time are measured from a clean install (FR-025, SC-007), never summed from parts; "starts from the bundle" is proven by starting from it on a machine with nothing else.
- **III. Seen failing first.** Every task's check is seen failing before its change: a manifest with a wrong checksum, an image without its tag, a page that requests another host.
- **IV. Stable identifiers.** Unchanged: the self-hosted site resolves and shows stable ids as Reactome's does.
- **V. Comments carry the failure.** The compose file and script are read by outsiders; their comments say why (what fails without a line), and every figure in them is measured.
- **Public repository.** FR-020; `deploy/release-server/public.spec.ts`'s check of what is public extends to the new folders.
- **Specs first; one PR per task.** This spec; each task is one pull request, naming its repository when it is not this one.

No violations.

## Project Structure

### Documentation (this feature)

```text
specs/041-run-your-own-reactome/
├── spec.md
├── plan.md               # this file
├── research.md           # R1–R10
├── data-model.md         # the manifest, bundle files, images, pairs, optional parts, licence record
├── quickstart.md         # running a release from its bundle, and proving it
├── contracts/
│   ├── manifest.md       # the public manifest's format
│   ├── start-script.md   # the script's commands, settings and exit codes
│   └── optional-parts.md # each optional part: what it needs, how it is turned on
├── checklists/requirements.md
└── tasks.md
```

### Source Code (repository root)

```text
deploy/selfhost/
├── compose.yml              # the public compose file: images by release tag, no build:, nothing of a server's
├── reactome.sh              # the start script (contracts/start-script.md)
├── reactome.spec.ts         # the script against a stand-in download site and registry
├── compose.spec.ts          # every image the file names is published and tagged; nothing binds beyond loopback
├── README.md                # the guide's source for operators (the site's guide links it)
└── optional/                # one override per optional part (contracts/optional-parts.md)
deploy/search/               # the search server's image: the official image at a pinned version, the core's configuration
deploy/experiment-digester/  # its image, from pinned source (spec 010's rule)
deploy/graphdb/              # the read-only wrapper published per release (today built on the host)
deploy/nginx/selfhost.conf   # NGINX_ENV=selfhost: release files from the local folder, no outside upstream
deploy/release/              # stage from the public manifest (spec 035's deploy script)
tools/release-check/
├── bundle-manifest.ts       # write and validate the public manifest (beside spec 035's manifest.ts)
├── bundle.ts                # the release check: published bundle = what the release server checked
└── licences.ts              # the licence record's checks: every source and component listed
projects/website-angular/src/config/environments.ts   # the `selfhost` profile (a runtime profile)
projects/website-angular/content/…/self-hosting.mdx   # the guide (FR-029)
projects/website-angular/src/app/download-data/download-data.data.ts   # links the guide
.github/workflows/publish-images.yml, tag-release.yml # the new images, and their release tags
documentation/licences/      # the licence record's source (FR-021)
e2e/release/selfhost.spec.ts # the release suite against a stack started from a bundle, hermetic
```

Other repositories: `reactome/pdf-export` (publishes its image per release), the analysis service per spec 040 (its image and data file's format check), and the experiment digester's source repository if its image is built there.

**Structure Decision**: the public parts live together under `deploy/selfhost/`, so an outsider reads one folder; what servers add stays in their overrides (spec 032's contract), layered on the public compose file rather than beside it. Tools that write or check manifests sit beside spec 035's in `tools/release-check/`.

## Phases

1. **Foundations** (R1–R3): the public manifest's format and its writer and validator; the bundle files' place on the download site; the licence record's format.
2. **Images** (R4): the search server, the analysis service (spec 040's choice), the experiment digester, the library service, the PDF service and the graph's read-only wrapper published and tagged per release.
3. **Self-hosting** (R5–R7): the `selfhost` site profile and nginx configuration; the public compose file; the start script; the hermetic end-to-end run.
4. **Publication** (R1): the release publishes the bundle; the release checks cover it.
5. **Our own servers** (R9): staging from the public manifest; beta and the release server first, production at a release.
6. **Licensing, sizes and the guide** (R8, R11): the record checked, the FoamTree check, the measured figures, the guide.

## Complexity Tracking

| Addition                                          | Why needed                                                                                      | Simpler alternative rejected because                                                                                                       |
| ------------------------------------------------- | ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| A second, public manifest beside spec 035's       | The internal one names private keys and a target; outsiders need public paths and image digests | Making the internal one public would publish the private layout; the deploy step moves to the public one (R9) and the internal one retires |
| A `selfhost` nginx configuration and site profile | Every existing configuration names Reactome's hosts, outside services or the download site      | Settings on an existing profile would let a server's profile drift into what outsiders run, or the reverse                                 |
| Six more published images                         | The stack cannot start without them on a machine that is not Reactome's                         | Asking outsiders to build them would need Reactome's build environment and pins, and nobody would test what they built                     |
