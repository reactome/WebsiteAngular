# Feature Specification: GO-CAM models downloadable from the site

**Feature Branch**: `spec039/gocam-downloads`
**Created**: 2026-12-16
**Status**: Draft
**Input**: Issue #1427. Each release makes a GO-CAM model for most pathways, but publishes them only as one archive of every model, so no single pathway's model can be linked, and models curators have not approved are published alongside approved ones. Decisions by the project lead, 16 December 2026, recorded below.

## User Scenarios & Testing _(mandatory)_

### User Story 1 - Download a pathway's GO-CAM model from the Pathway Browser (Priority: P1)

A researcher viewing an approved pathway (for now, any pathway under Metabolism) in the Pathway Browser opens its Download tab and finds "GO-CAM" beside the other formats (SBML, SBGN, BioPAX, PDF). Choosing it downloads that pathway's model as a Turtle file from the current release.

**Why this priority**: it is what curators asked for: a pathway's model, one click from the pathway.

**Independent Test**: open Glycolysis (R-HSA-70171) on the test site, open the Download tab, choose GO-CAM, and receive `R-HSA-70171.ttl` from the current release; open Apoptosis (R-HSA-109581, outside Metabolism) and see no GO-CAM option.

**Acceptance Scenarios**:

1. **Given** a pathway under an approved top-level pathway that has a model this release, **When** the reader opens its Download tab, **Then** a GO-CAM option is shown, and choosing it downloads that pathway's model.
2. **Given** a pathway under an approved top-level pathway with no model this release (top-level Metabolism itself, for one), **When** the reader opens its Download tab, **Then** no GO-CAM option is shown.
3. **Given** a pathway outside every approved top-level pathway, even one with a model, **When** the reader opens its Download tab, **Then** no GO-CAM option is shown.
4. **Given** the download site cannot be reached, **When** the reader opens the Download tab, **Then** the other formats are still offered and the tab says nothing misleading about GO-CAM.

---

### User Story 2 - Download all approved GO-CAM models from the Download Data page (Priority: P2)

A researcher on the Download Data page finds a GO-CAM section that explains in a sentence what GO-CAM models are, links the Gene Ontology's description of them, and links one archive holding every approved model of the current release.

**Why this priority**: bulk users want the whole approved set in one file; it is a smaller change once the release publishes the archive.

**Independent Test**: on the Download Data page, follow the GO-CAM link and receive the current release's Metabolism archive, whose files are exactly the approved models.

**Acceptance Scenarios**:

1. **Given** the current release has published its approved-models archive, **When** the reader opens the Download Data page, **Then** a GO-CAM section links it, with a description and a link to the Gene Ontology's GO-CAM documentation.
2. **Given** the archive of every model (approved or not) also exists on the download site, **When** the reader reads the page, **Then** it is not linked anywhere on the site.

---

### User Story 3 - Each release publishes the single models and the approved archive (Priority: P1)

The release step that makes the GO-CAM models publishes, for each release, every model as its own file in a `gocam` folder beside the existing archive of all models, and an archive of the approved models only. Release 99's files are published once by hand; from release 100 the release step does it with no hand work.

**Why this priority**: Stories 1 and 2 link files that do not exist until this is done.

**Independent Test**: after a release's GO-CAM step, the download site has `<release>/gocam/R-HSA-<id>.ttl` for every model in `<release>/gocam.zip`, and `<release>/gocam-metabolism.zip` holding exactly the models of pathways under Metabolism.

**Acceptance Scenarios**:

1. **Given** the release step has run, **When** the download site is listed, **Then** every model in the all-models archive is also there as its own file, with identical contents.
2. **Given** the release step has run, **When** the approved archive is opened, **Then** it holds every model of a pathway under an approved top-level pathway, and no other.
3. **Given** the step runs again for the same release, **When** it finishes, **Then** the results are the same, with no duplicated or stale files.

---

### User Story 4 - The release checks confirm the GO-CAM files (Priority: P3)

Before a release moves to the public servers, the release checks confirm that the GO-CAM folder and both archives exist for the release and are not much smaller than the previous release's.

**Why this priority**: a failed or partial GO-CAM step should be caught by the checks, not by a reader.

**Independent Test**: run the build-output check against a release with an empty or missing GO-CAM folder, and against one with an archive under 90% of the previous release's size, and see each refused.

**Acceptance Scenarios**:

1. **Given** a release whose GO-CAM folder is missing or empty, **When** the release checks run, **Then** they fail naming it.
2. **Given** an archive smaller than 90% of the previous release's, **When** the release checks run, **Then** they fail naming it.
3. **Given** the first release that publishes the folder, with no previous release to compare against, **When** the checks run, **Then** they report it for a person to look at rather than pass or fail silently.

### Edge Cases

- A pathway in an approved branch has no model this release (the GO-CAM step skipped it): no option is shown; nothing breaks.
- A pathway is moved into or out of an approved branch between releases: what is offered follows the current release's hierarchy.
- A pathway is reached through more than one parent: it is approved if any of its top-level ancestors is approved.
- Another species' pathway (inferred): no GO-CAM option, since models are made for human pathways only.
- The site is a deployment without the download site (local development): the option is simply absent.
- Curators approve another branch: one change to the list of approved top-level pathways, and the release step's archive follows the same list.

## Requirements _(mandatory)_

### Functional Requirements

- **FR-001**: Each release MUST publish every GO-CAM model it makes as its own file at `<release>/gocam/R-HSA-<id>.ttl` on the download site, beside the all-models archive `<release>/gocam.zip`, with contents identical to the archive's.
- **FR-002**: Each release MUST publish `<release>/gocam-metabolism.zip`, holding the models of pathways under an approved top-level pathway (for now only Metabolism, R-HSA-1430728) and no others, in the same layout as `gocam.zip`.
- **FR-003**: The list of approved top-level pathways MUST be kept in one place per repository (the site's configuration; the release step's settings), with the reason it exists, so that approving a branch is a one-line change in each and the two agree.
- **FR-004**: The Pathway Browser's Download tab MUST offer "GO-CAM" for a human pathway when one of its top-level ancestors is approved and the current release has a model for it; it MUST NOT offer it otherwise.
- **FR-005**: The GO-CAM option MUST download the current release's model of that pathway through the site's own download address (`/download/current/gocam/R-HSA-<id>.ttl`), as the other release files are reached.
- **FR-006**: Whether a model exists MUST be learned from the download site at the time the tab is shown; a failure to learn it MUST hide the option, not show an error or a broken link, and MUST NOT delay the other formats.
- **FR-007**: The Download Data page MUST have a GO-CAM section with a one-sentence description, a link to the Gene Ontology's GO-CAM documentation, and a link to the current release's `gocam-metabolism.zip`; it MUST NOT link `gocam.zip`.
- **FR-008**: Release 99's single files and approved archive MUST be published once by hand on the release server, with the same names and layout as FR-001 and FR-002, before the site's links are released.
- **FR-009**: From release 100, the GO-CAM release step MUST publish FR-001 and FR-002 itself, keep the existing `gocam.zip`, and be safe to run twice for the same release.
- **FR-010**: The release checks MUST fail when the release's GO-CAM folder or either archive is missing or empty, or when an archive is under 90% of the previous release's size, and MUST report rather than silently pass the first release that has no previous one to compare.
- **FR-011**: The site's link checks MUST cover the new links (the Download Data page's archive and documentation links).
- **FR-012**: Nothing in this repository MAY name hosts other than public ones, server paths, credentials or internal process (the repository is public).

### Key Entities

- **GO-CAM model**: one pathway's model as a Turtle file, named by the pathway's stable identifier, made per release.
- **Approved top-level pathways**: the branches whose models curators have approved for publication on the site; now only Metabolism.
- **All-models archive** (`gocam.zip`): every model of a release; published, not linked.
- **Approved archive** (`gocam-metabolism.zip`): the models under approved branches; linked from the Download Data page.

## Success Criteria _(mandatory)_

### Measurable Outcomes

- **SC-001**: Every human pathway under Metabolism that has a model in release 99 offers it on its Download tab, and every such download returns the same bytes as the model in `gocam.zip`.
- **SC-002**: No pathway outside an approved branch offers a GO-CAM download (checked over every release-99 model's pathway).
- **SC-003**: The Download Data page's GO-CAM link returns an archive whose file list equals the approved models' list, with no others.
- **SC-004**: A pathway's Download tab shows its other formats no later than it did before this change, whether or not the download site answers.
- **SC-005**: Release 100's GO-CAM files are published with no hand work, and the release checks pass on them.

## Assumptions

- Models are made for human pathways only, as the GO-CAM step does today.
- "Under Metabolism" means a descendant of R-HSA-1430728 in the release's event hierarchy; the release step computes it from the release's own graph, and the site from the pathway's ancestry it already loads.
- The download site serves `.ttl` files with a suitable content type and public read, as it serves other release files.
- The existing all-models archive keeps its name and stays published, for anyone already using it.
- Approval is decided by curators per top-level branch; per-pathway approval is out of scope until they ask for it.
