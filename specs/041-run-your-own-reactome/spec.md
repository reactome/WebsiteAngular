# Feature Specification: Run your own Reactome

**Feature Branch**: `spec041/run-your-own`
**Created**: 2026-12-23
**Status**: Draft
**Input**: The project owner's request of 23 Dec 2026: anyone outside Reactome can download the container images and the data needed to run a Reactome release of their choosing, and start it. The data files the services need are published in the download site's folder for each release, beside what is already there, with a manifest that pins the files to the image versions they go with. Reactome's own deployments start the same way, so the route stays tested.

## Background

Today a Reactome release runs on Reactome's servers only. The site and the newer services are published as container images (`public.ecr.aws/reactome/<name>`), tagged with the commit they were built from and, on release day, with `Release<NN>` ([spec 032](../032-release-server/spec.md) T036). The graph database is published per release as an image and as a dump. But four things a running release needs are not public: the search index, the analysis data file (`analysis.bin`), the experiments file, and the slice of the release's files the services read from disk (diagram layouts, illustrations, figures, icons). Five services the site needs are not published as images (the search server, the analysis service, the experiment digester, the library service and the PDF service), nor is the graph's read-only wrapper. Reactome's servers take their files by a route only they can read ([spec 035](../035-release-pipeline/spec.md)). The site itself calls outside hosts on many pages (web fonts, the 3D structure viewer and its structure lookups, published spreadsheets, video and booking embeds; research R5); a self-hosted site does the same by default, as reactome.org does, and a mode with no outside requests is later work.

So a lab that wants to run release 99 next to its own data, keep a release fixed for a paper's reproducibility, or run Reactome without a network connection cannot. This spec makes a release something anyone can run, and makes Reactome's own servers run it with the same files, the same manifest format and the same checks, so a broken bundle is found by Reactome before anyone else.

Related specs: [032](../032-release-server/spec.md) (the release server and the published images), [035](../035-release-pipeline/spec.md) (the release pipeline, its manifest and checks), [010](../010-java-services/spec.md) (the Java services and their pins), [017](../017-graphdb-versioned-container/spec.md) (the graph as a versioned container), [018](../018-render-page-reuse/spec.md) (the render service), [033](../033-content-service-last/spec.md) (the last ContentService operations), [039](../039-gocam-downloads/spec.md) (release files on the download site), and spec 040, the analysis service, which is on the `v100` branch only (`specs/040-analysis-service`): it decides whether release 100's analysis service is Node or the fixed Java, and either way its data file must be paired with its image.

## User Scenarios & Testing _(mandatory)_

### User Story 1 - A researcher runs a release of their choosing (Priority: P1)

A researcher at a university lab wants release 100 on the lab's own Linux machine, to analyse unpublished data without sending it anywhere and to cite a fixed release. They download one small script from Reactome, check it against its published checksum, ask it for release 100, and it fetches that release's manifest, checks the manifest against the copy of its checksum Reactome keeps in its code repository, downloads and checks every file, pulls the images the manifest names, and starts the stack. They open the site on their machine and browse a pathway, search, run an analysis and download a pathway's SBML, all answered by their own machine.

**Why this priority**: it is the feature. Everything else serves it or keeps it working.

**Independent Test**: on a clean machine with only the container runtime and the script, run it for release 100 and open the local site: the home page, a pathway in the Pathway Browser (diagram and illustration), a search, an analysis of the site's example data, and a pathway's SBML, PDF and figure all answer, and the site names release 100. With the machine's outside network blocked after the download, the pathway, search, analysis and export checks still pass, and the parts that reach outside hosts degrade without breaking their pages.

**Acceptance Scenarios**:

1. **Given** a machine with the container runtime and enough disk and memory, **When** the script is run for a published release, **Then** it downloads that release's manifest, checks it against the repository's record of it, downloads every file and image, checks each against the manifest, starts the services and reports the local address once every service is healthy.
2. **Given** a file whose size or checksum does not match the manifest (a truncated download, a changed file), or a manifest that does not match the repository's record, **When** the script checks it, **Then** it refuses to start, names what failed, and keeps nothing it could not check.
3. **Given** a running release in its default configuration, **When** the researcher uses the site, **Then** every page, diagram, illustration, figure, search, analysis and export is answered from the local machine; the only outside requests are those reactome.org's own pages make (fonts, the 3D structure viewer and its lookups, embeds), and nothing of the release is fetched from Reactome's servers.
4. **Given** a release already downloaded, **When** the script is run again for it, **Then** it checks what it has, downloads only what is missing or wrong, and starts.
5. **Given** two releases downloaded, **When** the researcher switches from one to the other, **Then** the second runs with its own files and images only, and the first can be started again unchanged.
6. **Given** a release number that has no published bundle, **When** the script is asked for it, **Then** it says so and lists the releases that have one.
7. **Given** a machine with less free disk or memory than the manifest says the release needs, **When** the script starts, **Then** it says what is needed and what is free before downloading anything.

---

### User Story 2 - Every release publishes its bundle (Priority: P1)

When a release is made, its bundle is published with it: the files the services need, in the release's folder on the download site beside what is already there; the compose files that start them; the images, each tagged with the release; and the manifest, which lists every file with its size and checksum, every image with its exact version, and the pairs that must go together (the analysis data file and the analysis service that can read it).

**Why this priority**: Story 1 has nothing to run until a release publishes its bundle.

**Independent Test**: after release 100 is published, read its manifest from the download site; every file it names answers with that size and checksum, every image it names is in the public registry at that version, the manifest's checksum equals the repository's record, and the release checks pass on the bundle.

**Acceptance Scenarios**:

1. **Given** a release is published, **When** its folder on the download site is read, **Then** the manifest and every file it names are there, publicly readable, and each matches its size and checksum.
2. **Given** the manifest, **When** each image it names is pulled, **Then** it is the exact version named (by digest), tagged with the release, and that tag never moves afterwards.
3. **Given** the analysis data file and the analysis service named in a manifest, **When** the service starts with that file, **Then** it accepts it; **Given** a data file not paired with it, **Then** the service refuses to start and says why.
4. **Given** a bundle missing a file, holding a file that fails its checksum, or naming an image not in the registry, **When** the release checks run, **Then** they fail naming it, before the release is announced.
5. **Given** a release is published, **When** its folder is compared with the previous release's, **Then** nothing that was there before has been removed or renamed by this feature.

---

### User Story 3 - Reactome's own servers start the same way (Priority: P2)

Reactome's operators deploy a release to the release server, beta and production from the same files, in the same manifest format, with the same checks an outside user's script makes, adding only each server's own settings (certificates, keys, the optional parts it turns on). Before a release is announced, the release server and beta stage it from where the bundle is assembled; after, every server can stage it from the public download site. A bundle that would fail for an outside user fails on Reactome's servers first.

**Why this priority**: a route nobody at Reactome uses would break unnoticed. It comes after Stories 1 and 2 because it changes how production is deployed, which is done at a release, never mid-release.

**Independent Test**: stage release 100 on beta before its announcement from the bundle's assembly place, then confirm the files and images it runs have the manifest's checksums and digests, and that the manifest later published equals the one beta staged from.

**Acceptance Scenarios**:

1. **Given** a release's bundle, **When** an operator stages it on any server, **Then** the deploy step reads a manifest in the public format from the base its settings name (the public download site, or the bundle's assembly place before the announcement), checks every file and image against it as the script does, and serves the release from them.
2. **Given** a release staged before its announcement, **When** the bundle is published, **Then** a check confirms that the published manifest and files are byte for byte those staged and checked.
3. **Given** a server's settings (certificates, credentials, the licensed overview build, the optional parts it turns on), **When** it starts a release, **Then** those settings come from the server, never from the bundle, and nothing in the bundle (images, tags, digests, files) is changed to fit a server.
4. **Given** a release that fails to stage from its bundle, **When** the operator stages it, **Then** the stage stops before anything serving changes, as staging does today.
5. **Given** a Reactome server, **When** it starts, **Then** the analysis report's human check is on, and the server refuses to start without the check's secret.

---

### User Story 4 - Optional parts are off until the operator turns them on (Priority: P2)

A lab running its own Reactome gets a site that works as reactome.org does, with nothing that needs a key or an account. The parts that do are off by default: ReactomeGSA, the chatbot, the search page's AI answer, the analysis summary, the contact form, ORCID claiming, the human check and analytics. So is fetching an address a visitor submits on the server (the three uploads by address), which lets anyone make the server request any address. Each has instructions for turning it on with the operator's own settings.

**Why this priority**: a default that sends a self-hosted site's data or visitors' work to Reactome's own services, needs someone else's account, fails because a key is missing, or lets visitors make the server fetch any address, makes Story 1 neither private, reliable nor safe.

**Independent Test**: start a release with no settings beyond the script's defaults; no optional part is offered on any page, nothing fails to start for a missing key, nothing of the release is fetched from Reactome's servers, and an upload by address is refused. Then turn one on (the contact form, with the human check it needs) by following its instructions, and see it work.

**Acceptance Scenarios**:

1. **Given** the default settings, **When** the stack starts, **Then** every service starts without any key, credential or outside service, and no page offers an optional part.
2. **Given** an optional part turned on with its settings, and the parts it declares it needs, **When** the site is used, **Then** that part works and no other optional part changes.
3. **Given** an optional part turned on with a missing or wrong key, or without a part it needs, **When** the stack starts or the part is used, **Then** it says it is unavailable and why, and the rest of the site works.
4. **Given** a page that links to Reactome's own site for something a local install does not have, **When** a visitor follows it, **Then** the link says it leaves the local site.
5. **Given** a self-hosted site listening beyond the machine's loopback, **When** the human check is not configured, **Then** the analysis report is not offered.

---

### User Story 5 - What is redistributed is allowed to be (Priority: P3)

Before anything is published, each third-party data source and software component in the bundle has its redistribution terms checked and recorded. The bundle includes the record and the licences, and nothing that may not be passed on: in particular, never the licensed FoamTree build, so a self-hosted site draws the pathway overview with the public build.

**Why this priority**: publishing what may not be redistributed is a legal fault that cannot be taken back. It is P3 only because it gates publication rather than adding a user-visible part: no bundle is published until it is done.

**Independent Test**: read the bundle's licence record: every data source in the graph, the search index, the analysis files and the release files, and every image's third-party components, has its terms, the source of those terms and the date checked. Search every published image and file for the licensed FoamTree build and find none.

**Acceptance Scenarios**:

1. **Given** a data source or component whose terms do not allow redistribution, **When** the bundle is assembled, **Then** it is left out (with the feature that needs it off by default and the reason recorded), or the release is held until the owner decides.
2. **Given** any published image or file, **When** it is searched for the licensed FoamTree build, **Then** none is found, and the release checks fail if one is.
3. **Given** a self-hosted site, **When** the pathway overview is drawn, **Then** it uses the public FoamTree build, as the licence agreement asks of local installations.
4. **Given** a component licensed so that its source must be offered with it, **When** its image is published, **Then** the bundle says where that source is.

---

### User Story 6 - Sizes, needs and cost are known before anyone downloads (Priority: P3)

A lab deciding whether to run its own Reactome can read, before downloading anything, how much it will download, how much disk and memory it needs, how long a start takes, and the support status of the components it would run. The owner can read what publishing each release's bundle costs Reactome to store and serve.

**Why this priority**: useful, and needed for Story 1's check of free disk and memory, but the numbers come from Stories 1 and 2 running.

**Independent Test**: the guide and the manifest state the download size, disk and memory needed; measure a clean install of release 100 and find each within 10% of the stated figure. The cost figures are in this spec's research, measured from release 100's bundle.

**Acceptance Scenarios**:

1. **Given** a release's manifest, **When** it is read, **Then** it states the total download size, the disk needed once unpacked and the memory the stack needs.
2. **Given** the site's self-hosting guide, **When** a reader opens it, **Then** it states the same figures for the current release, the supported platforms, each component's support status and known vulnerabilities as recorded at the release, and how to choose a release.
3. **Given** a release's bundle published, **When** the owner reads this spec's research, **Then** it states the storage the bundle adds and the cost of serving one complete download, measured, with how they were measured.

### Edge Cases

- **A download is interrupted**: the script resumes or restarts that file; a partial file is never taken as complete.
- **The download site or registry is unreachable**: the script says which, and changes nothing already downloaded.
- **An older release with no bundle** (before 100): the script says it is not available; back-filling is optional and per release (Assumptions).
- **A release whose bundle is corrected** after publication (a wrong file found): a new manifest version is written beside the old, with new names for what changed; the pointer to the latest version moves; the repository's record gains the new version's checksum. The script, run again, sees the change; `--manifest-version` starts an earlier version while it is kept.
- **Two stacks on one machine** (two releases at once): supported only one at a time by default; running two needs different ports, which the guide explains.
- **The machine has no outside network at all** (air-gapped): the files and images are fetched on another machine and carried over; the script checks and starts from the copy, matching each image by its content, not only by its registry name. The pages work; fonts fall back to the browser's, and the 3D viewer and embeds say they cannot load, until the later offline mode.
- **A service's image and its data disagree** (an analysis file from another release, an index for another search version): the service refuses to start and says which; the script refuses before that, from the manifest.
- **An archive in the bundle holds a member with an absolute path, `..`, a link pointing out of its folder, or ownership to restore**: the script refuses it and unpacks nothing.
- **The licensed FoamTree build on a Reactome server**: it stays the server's own file, never in an image or the bundle; the server adds it from its own settings, as today. A self-hosted site answers its address with a 404 at once.
- **An outside service is down or unreachable** (PSICQUIC, literature, the structure services): the feature reports it unavailable (a 502 or 504 answer, never a 500), as on Reactome's servers.
- **An outside user runs an image tag that is not a release's** (`main`, a commit): not supported by the script; the guide says so.
- **A release's graph image is already on the machine**: the script checks its digest and does not pull it again.

## Requirements _(mandatory)_

### Functional Requirements

**The bundle**

- **FR-001**: From release 100, each release MUST publish, in its own folder on the download site, every data file its services read that is not already inside an image (the search index, the analysis data file the chosen analysis service reads, the experiments file, and the release files the services and the site read from disk: diagram layouts, illustrations and their summary, figures, icons), and the compose files that start the release. Nothing already in the folder is removed or renamed.
- **FR-002**: Each release MUST publish a manifest in its folder, listing every bundle file with its path, size and SHA-256, every image with its registry name, release tag, digest and content (configuration) identifier, the pairs of file and image that must be used together, and the download size, the disk needed once unpacked and the memory the stack needs.
- **FR-003**: The manifest MUST be enough to start the release: no other list, file or image is needed for the default configuration.
- **FR-004**: The analysis data file MUST be paired in the manifest with the analysis service image that can read it (by the image's digest and the file's SHA-256), and the service MUST refuse at start a data file that is not its pair.
- **FR-005**: Every image the public compose file names MUST be published to the public registry and tagged `Release<NN>` at the release; a release tag MUST never move once written.
- **FR-006**: The services that today run outside containers or are built only on Reactome's servers (the search server, the analysis service, the experiment digester, the library service, the PDF service, and the graph's read-only wrapper) MUST be published as images before the first release whose bundle names them, each from a pinned source version.
- **FR-007**: Once published, a release's bundle files and each manifest version MUST NOT change in place; a correction publishes a new manifest version and new file names, and keeps the old ones until the guide says they are withdrawn. Only the two pointer files change: the release's pointer to its latest manifest version, and the download site's index of releases with a bundle.

**Trust**

- **FR-008**: The SHA-256 of every published manifest version MUST also be recorded in this repository, which the script reads (as a second channel beside the download site), and the script MUST refuse a manifest that does not match that record. The script's own SHA-256 MUST be published beside it.

**Starting a release**

- **FR-009**: Reactome MUST publish a small script that, with the compose files from the bundle, chooses a release, downloads and verifies its files and images, and starts it. The script MUST run on 64-bit x86 Linux with only the container runtime and common command-line tools.
- **FR-010**: The script MUST check each file's size and SHA-256 and each image's digest and content identifier against the manifest before starting, MUST refuse archive members that are absolute, contain `..`, link outside their folder, or carry ownership, and MUST refuse to start on any mismatch, naming it.
- **FR-011**: The script MUST check free disk and memory against the manifest's figures before downloading, and say what is short.
- **FR-012**: The script MUST resume an interrupted download, skip files already present and correct, and be safe to run again.
- **FR-013**: The script MUST be able to start from files and images copied to the machine from elsewhere, with no network access.
- **FR-014**: A started release MUST answer the site, the Pathway Browser (diagrams, illustrations, overview), search, analysis (including tissue analysis once its experiment digester is published), the content service's operations and the exports (SBML, BioPAX, SBGN, PDF, figures) from the local machine alone.
- **FR-015**: In its default (normal) configuration, a self-hosted site MUST answer the release from the local machine: no release file, content, search, analysis or export is requested from Reactome's servers, by the server or by a visitor's browser. It MAY make the outside requests reactome.org's own pages make (fonts, the 3D structure viewer and its structure lookups, embeds, literature, PSICQUIC, the IDG pairwise service), and a link a visitor follows is the visitor's. A mode with no outside requests at all is later work (Out of scope).
- [NEEDS CLARIFICATION: Is a self-hosted install supported only on a lab's own network, or also facing the public internet? The answer sets the default exposure, whether the rate limits and automation blocks are enough on their own, and how prominently the guide warns about components past their support (FR-029).]

**Optional parts**

- **FR-016**: Every part that needs a key or an outside account MUST be off by default: ReactomeGSA, the chatbot and its handoff, the search page's AI answer, the analysis summary, the contact form, ORCID claiming, the human check and analytics. Fetching an address a visitor submits (the interactors' tuple and PSICQUIC uploads by URL, and the analysis service's identifiers by URL) MUST also be off by default, for the server's safety. A part that is off MUST NOT be offered on any page, and its operation MUST be refused.
- **FR-017**: Each optional part MUST have written instructions for turning it on with the operator's own settings and MUST declare the other parts it needs; turning one on MUST NOT turn on any other, and a part turned on without one it needs MUST be refused at start, naming it.
- **FR-018**: A service MUST start and answer without any optional part's settings; a missing or wrong key MUST make that part answer that it is unavailable (503), never stop a service from starting or answer 500. Where the answer differs from Reactome's servers', the difference is declared.
- **FR-019**: The analysis report's human check MUST be turned off only by an explicit setting, never because a secret or file is missing. Reactome's servers MUST assert it is on and MUST refuse to start without its secret. A self-hosted site listening beyond loopback MUST NOT offer the report unless the human check is configured.

**Reactome's own deployments**

- **FR-020**: The release server, beta and production MUST stage a release from a manifest in the public format, read from the base their settings name (the public download site, or before the announcement the place the bundle is assembled), with the same checks the script makes, adding only their own settings. A server's additions MAY change resources, volumes and settings, and MUST NOT change images, tags, digests or bundle files. Production moves to this at a release, never mid-release.
- **FR-021**: The release checks MUST confirm, before a release is announced, that the published bundle (when published) matches what was staged and checked, file by file and image by image, and that a clean start from the bundle alone serves the release (a smoke run with no server settings).
- **FR-022**: The public spec, guide and code MUST say only that the release publishes the bundle; nothing in this repository describes the internal release pipeline beyond what is already public, nor names hosts other than public ones, server paths or credentials.

**Licensing**

- **FR-023**: Before the first bundle is published, the redistribution terms of each third-party data source in the graph, the search index, the analysis files and the release files, and of each third-party component in each published image, MUST be checked and recorded with the source of the terms and the date checked. The record MUST be published in the bundle and kept in this repository.
- **FR-024**: Anything whose terms do not allow redistribution MUST be left out of the bundle, with the feature that needs it off by default and the reason recorded, or the release held until the owner decides.
- **FR-025**: The licensed FoamTree build MUST never be in any published image or file; a self-hosted site MUST draw the pathway overview with the public build and answer the licensed build's address with a 404. The release checks MUST fail if the licensed build is found in any published image or bundle file, or if a self-hosted site serves anything at that address.
- **FR-026**: Where a component's licence requires its source to be offered with it, the bundle MUST say where that source is.

**Sizes, cost and support**

- **FR-027**: The manifest and the self-hosting guide MUST state the download size, the disk needed and the memory needed, measured from a clean install of that release.
- **FR-028**: The storage each release's bundle adds to the download site, and the cost of serving one complete download, MUST be measured and stated in this spec's research, with how they were measured.
- **FR-029**: Each release's guide MUST record the support status and known vulnerabilities of each component as checked at the release (the graph database's version, the search server's, the Java runtime's among them).

**Releases covered and publication**

- **FR-030**: Release 100 MUST be the first release with a complete bundle. Bundles for earlier releases MAY be published later, each as its own decision.
- [NEEDS CLARIFICATION: The publication policy, in two parts. May a release's bundle be public on the download site before the release is announced (default: no; it is published at the announcement, and servers stage before then from its assembly place)? And how long are bundles kept: every release for good, or a fixed number of recent releases? The storage and serving cost of FR-028 grows with each kept release.]

**Platforms**

- **FR-031**: Images MUST run on 64-bit x86 Linux hosts; the guide MUST state the supported platforms and the container runtime versions.
- [NEEDS CLARIFICATION: Must the images also run natively on 64-bit ARM, and must macOS be supported (Intel Macs through a Linux virtual machine; Apple silicon Macs natively only with ARM images)? Today every image is built for x86 only; building both roughly doubles image build time and storage, and the graph and search images' ARM support must be checked.]

**Guide**

- **FR-032**: The site MUST have a self-hosting guide, linked from the Download Data page, that says what the bundle is, what it needs, how to check the script and run it, how to turn on each optional part, how to move between releases, corrections and withdrawals, the licence terms, and the components' support status.
- **FR-033**: Every difference between a self-hosted site's answers and Reactome's servers' (a 503 for a part that is off, among them) MUST be in the declared-differences register.

### Key Entities

- **Release bundle**: everything needed to run one release: the manifest, the data files and compose files in the release's folder, and the images the manifest names. Published once per release; never changed in place.
- **Manifest**: the bundle's list: each file (path, size, checksum, what reads it), each image (name, release tag, digest, content identifier), the pairs that must go together, the stack's needs (download size, disk, memory), the licence record's path, and a format version.
- **Manifest record**: the SHA-256 of each published manifest version, kept in this repository as a second channel.
- **Release index**: the download site's list of releases with a bundle and each one's latest manifest version.
- **Bundle file**: one file a service or the script reads: the search index, the analysis data, the experiments file, the release files archive, the compose files.
- **Image**: a published container image, tagged with the release and named by digest in the manifest.
- **Pair**: a file and the image that must read it (the analysis data file and the analysis service; the search index and the search server's version).
- **Optional part**: a feature that needs a key or an outside account, or that is unsafe by default (fetching a submitted address); off by default, with its settings, the parts it needs and its instructions.
- **Licence record**: for each third-party data source and component, its terms, where they were read and when, and whether it is in the bundle.

## Success Criteria _(mandatory)_

### Measurable Outcomes

- **SC-001**: A person who has never run Reactome starts release 100 on a clean machine with the guide and the script alone, with no help, and the start takes no more than the download time plus 15 minutes.
- **SC-002**: On a self-hosted release 100, the end-to-end checks Reactome runs against its own release (pages, Pathway Browser, search, analysis, exports) pass; with the machine's outside network blocked, the pathway, search, analysis and export checks still pass.
- **SC-003**: With default settings, a browser session over the home page, the content pages that embed or read outside content (community, documentation, contact, the release calendar), a pathway, an entity's detail page, the Molecules tab, a search and an analysis fetches nothing of the release (files, content, search, analysis) from Reactome's servers and makes no request to a host the measured inventory (research R5) does not list, and every upload by address is refused.
- **SC-004**: Every file and image in release 100's manifest matches its checksum or digest when fetched from the public download site and registry; a single changed byte in any file, or in the manifest, makes the script refuse to start.
- **SC-005**: Release 100's beta and production deployments run from its bundle, and their running files and images match its published manifest.
- **SC-006**: The licence record covers every third-party data source and component in release 100's bundle, and the licensed FoamTree build is found in none of its images or files.
- **SC-007**: The stated download size, disk and memory are each within 10% of a measured clean install of release 100.

## Assumptions

- **Release 100 is the first bundle.** It is the first release whose services can all be containerised (spec 040 decides its analysis service). Back-filling releases before 100 is optional and decided per release.
- **The download site hosts the bundle files**, as it hosts the release's other files today; the public container registry (`public.ecr.aws/reactome`) hosts the images. No new hosting service is added.
- **The graph needs no new file**: each release's graph is already published as an image and a dump; the bundle names the image by digest.
- **Interactors need no separate file at run time**: the static interactors the site shows are read from the graph (the content service queries the graph's interactions). The interactor files already in the release's folder are downloads for users, not service inputs. If measurement finds a service reading another interactors file, it joins the bundle under FR-001.
- **The search page's no-result report, the old widgets and the other legacy web applications** are not part of the bundle; a self-hosted site does not offer them. The old diagram widget's address that partners embed stays Reactome's.
- **The Expression tab's tables and the structure videos** are third-party or not per release; they join the bundle only if FR-023's check allows it, and are otherwise optional parts.
- **The custom interactor uploads and analysis results** a self-hosted site makes stay on that machine; nothing is sent to Reactome.
- **Trust** rests on two channels: the download site over HTTPS and this repository's record of each manifest's checksum. Signing images and manifests (with cosign, say) is later work, not this spec's.
- **Support is through the existing help channels**; no new support commitment is made by publishing the bundle.
- **One release runs at a time per machine by default**; two at once is possible with other ports, documented, not tested.

## Out of scope (later)

- **An offline mode** with no outside requests at all: fonts and the 3D viewer served from the site, the structure lookups and embeds off. Research R5's measured list of outside hosts is the inventory it would need; its tasks are parked in tasks.md.
- **The 3D structures' future**: Reactome may make and host the 3D structures itself, generated on its own servers. This spec does not fix how a self-hosted site shows structures (bundling the current viewer, or the outside lookups) beyond what reactome.org does at the release; the structures part follows that future design.
- **A desktop app**: a light offline analysis app becomes realistic once spec 040's analysis core runs in the browser; a full Reactome app would have to carry the graph database and the search server.
