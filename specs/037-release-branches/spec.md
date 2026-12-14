# Feature Specification: Release branches and reproducible releases

**Feature Branch**: `spec/037-release-branches`

**Created**: 2026-12-12

**Status**: Draft, for after the December 2026 release. Nothing here is built before
that release, which is moved to production by hand with the deploy script (spec 035).

**Input**: Decisions of 2026-12-12 by the project owner:

- "Tag the images we are using … as release … so someone could spin up the exact same
  setup."
- Curators must be able to update content on production between releases, but what
  was first released stays marked as that release.
- Images not in the registry today (the Java library service, the PDF export service)
  are built once and pulled by every server, not rebuilt on each.
- "After this release … permanent dev and release branches where the curators could
  pull their branches into and then the dev and release servers would update …
  prod would run off of the main branch." Servers "get updated right away from
  changes to the branches."

## Context

Today `main` is the development trunk: beta is built from it, the release server
updates itself from it every night, and production runs a fixed release tag
(`Release<NN>` on the commit and on every published image, spec 032). Three things are
missing:

1. A release cannot be reproduced from what is published. Two of the stack's images are
   built on each server and never published, other repositories' images are not tagged
   for the release, and nothing lists the images, data and settings a release used.
2. There is no defined way to update production between releases. Curators' content
   changes land on `main` alongside developers' unfinished work, so production cannot
   simply follow `main`.
3. The release server updates once a night and dev only when a release is moved, so a
   curator waits a day or more to see a change on a shared server.

## User Scenarios & Testing _(mandatory)_

### User Story 1 - Every release can be run again exactly (Priority: P1)

Anyone, inside Reactome or not, can run a given release's website as it was served:
the same images, byte for byte, the same settings and the same data.

**Why this priority**: reproducibility is the reason for tagging at all, and it is
what lets a past release be investigated or restored.

**Independent Test**: for a tagged release, follow its release page's instructions on a
clean machine; every image is pulled by digest (none is built), the site starts, and its
database and analysis services name the release.

**Acceptance Scenarios**:

1. **Given** a release is tagged, **When** its GitHub release page is opened, **Then** it
   lists every image the stack runs with its digest, the commit, the compose file and
   settings example at that commit, the graph image, the release's download files
   folder and the chatbot's embeddings bundles, and has the same list attached as a file
   a script can read.
2. **Given** the release's images, **When** any server runs the release, **Then** it pulls
   every image, including the Java library and PDF export services, and builds none.
3. **Given** a release made of several repositories' images (the website's, the
   chatbot's, the exporters'), **When** the release is tagged, **Then** each of those
   images and each repository's commit carries the release's tag.
4. **Given** a release tag exists on any image or commit, **When** anyone tries to move
   it, **Then** the tagging refuses; tags are written once.

---

### User Story 2 - Production is updated between releases, and each update is marked (Priority: P1)

After a release, content fixes reach production as numbered updates of that release
(`Release<NN>.<n>`), each tagged and documented like the release itself, while
`Release<NN>` keeps naming what was first released.

**Why this priority**: curators correct content between releases; today there is no
defined path, and every production state should be reproducible (Story 1).

**Independent Test**: move an update to production with the move pipeline; production
then runs images tagged `Release<NN>.1`, the commit carries that tag, its release page
lists what changed since `Release<NN>`, and `Release<NN>` is unchanged.

**Acceptance Scenarios**:

1. **Given** production runs `Release<NN>`, **When** an update is moved, **Then** it is
   tagged `Release<NN>.1` (then `.2` and so on) on every image and on the commit, and a
   release page lists the changes since the previous production state.
2. **Given** an update fails its smoke tests on production, **When** it rolls back,
   **Then** production runs the previous tag again and no new tag is left pointing at
   the failed update.
3. **Given** an update, **When** it is moved, **Then** it goes through the same move
   pipeline as a release (spec 035): dev first, a person's play before production, smoke
   tests, snapshots.

---

### User Story 3 - Permanent dev and release branches (Priority: P2)

Curators and developers merge their work into a permanent `dev` branch. When `dev` is
in a good state, it is promoted to a permanent `release` branch, and from there to
`main`, which production runs.

**Why this priority**: it separates what is being tried (dev), what is being prepared
(release) and what is live (main), so production never receives unfinished work.

**Independent Test**: merge a content change into `dev`; it appears on the dev server.
Promote `dev` to `release`; the release server shows it, at the same commit. Promote
`release` to `main`; the move pipeline offers it to production, at the same commit.

**Acceptance Scenarios**:

1. **Given** a branch merged into `dev`, **When** CI has built it, **Then** the dev server
   serves it (Story 4).
2. **Given** `dev` at commit C, **When** it is promoted to `release`, **Then** `release`
   points at C itself, not at a new merge commit, so the images tested on dev are the
   images the release server runs.
3. **Given** a promotion that is not a fast-forward, **When** it is attempted, **Then** it
   is refused, with the commits that would be lost or added named.
4. **Given** a fix needed on production, **When** it is made, **Then** it enters through
   `dev` and is promoted like any other change; no branch receives a change the branch
   before it lacks.

---

### User Story 4 - The dev and release servers update themselves within minutes (Priority: P2)

When a branch moves, its server serves the new commit as soon as its images are
built, without anyone running anything.

**Why this priority**: curators see their changes on a shared server the same morning,
not after the nightly update or the next release.

**Independent Test**: push to `dev`; within a few minutes of CI publishing the commit's
images, the dev server serves that commit and its smoke tests pass.

**Acceptance Scenarios**:

1. **Given** CI has published every image for a new commit of the server's branch,
   **When** the server next checks (every one to two minutes), **Then** it pulls them,
   switches, runs the smoke tests and keeps the commit if they pass.
2. **Given** the smoke tests fail, **When** the server rolls back, **Then** it serves the
   previous commit again and does not try the failed commit again until a newer one
   arrives.
3. **Given** a commit that changes the deployment itself (compose files, nginx settings,
   the deploy scripts), **When** the server sees it, **Then** it does not update and says
   a person must move it, as the nightly update does today.
4. **Given** the release hold is set on the release server (spec 035), **When** the
   branch moves, **Then** the server does not update until the hold is cleared.
5. **Given** some but not all of a commit's images are published, **When** the server
   checks, **Then** it waits; it never runs a mix of commits.

---

### Edge Cases

- Two promotions in quick succession: the server takes the newest commit whose images
  are all published, skipping ones in between.
- A promotion while the release server's checks run: the release hold keeps the server
  on the tested commit; the record check of spec 035 is the safety net.
- A curator's change merged to `dev` that depends on a developer's change not yet
  ready: it waits on `dev` with it; promotion is all of `dev` or nothing.
- Dependabot and other automated pull requests target `dev`, not `main`.
- A release-day hotfix: it enters through `dev` and is promoted through `release` to
  `main` the same day; nothing is committed to `main` directly.
- An image from another repository (the chatbot) is updated between releases: its own
  repository's release step tags it `Release<NN>.<n>` with the website's update.

## Requirements _(mandatory)_

### Functional Requirements

- **FR-001**: Every image the stack runs MUST be built by CI and published to the
  registry, labelled with its commit, including the Java library service and the PDF
  export service; no server builds an image.
- **FR-002**: Tagging a release MUST tag every image of the release, in every
  repository that contributes one, and each such repository's commit, with
  `Release<NN>`; a tag MUST NOT be moved once written.
- **FR-003**: Each release and each update MUST have a GitHub release page in this
  repository listing the commit, every image by digest, the data the release uses (graph
  image, download files folder, embeddings bundles), and how to run it, with the same
  list attached as a machine-readable file. The page is generated from the release
  checks' result record (spec 035), not written by hand.
- **FR-004**: Updates of production between releases MUST be tagged `Release<NN>.<n>`,
  numbered in order, and go through the move pipeline of spec 035.
- **FR-005**: The repository MUST have permanent `dev` and `release` branches beside
  `main`, each protected as `main` is today; work is merged into `dev`.
- **FR-006**: Promotion from `dev` to `release`, and from `release` to `main`, MUST be a
  fast-forward to the same commit; anything else is refused.
- **FR-007**: CI MUST publish each image under its commit's tag and under the branch's
  name (`dev`, `release`, `main`) once every image of the commit is published, so a
  server never sees a mix.
- **FR-008**: The dev and release servers MUST check every one to two minutes whether
  their branch's images name a new commit, and if so update, smoke-test and roll back on
  failure, without a person; production MUST NOT update itself.
- **FR-009**: A server MUST NOT update itself to a commit that changes the deployment
  (compose files, nginx configuration, deploy scripts, settings examples); a person
  moves those.
- **FR-010**: The release server's self-update MUST honour the release hold of spec 035.
- **FR-011**: The servers pull updates; nothing outside a server connects to it to
  deploy, and no deploy credential for the servers is held by GitHub.

### Key Entities

- **Release tag**: `Release<NN>` or `Release<NN>.<n>`, written once, on images and
  commits.
- **Release page**: a GitHub release in this repository, one per tag.
- **Release manifest**: the machine-readable list attached to a release page: commit,
  images and digests, data locations, settings example.
- **Environment branch**: `dev`, `release` or `main`, each served by one server (dev,
  the release server, production).

## Success Criteria _(mandatory)_

### Measurable Outcomes

- **SC-001**: Any tagged release can be started on a clean machine from its release page
  alone, pulling every image and building none.
- **SC-002**: A change merged into `dev` is served by the dev server within 5 minutes of
  CI publishing its images.
- **SC-003**: Every state production has served since this spec is built has a tag and a
  release page.
- **SC-004**: No promotion ever creates a commit: the commit production runs is a commit
  that ran on the dev server and the release server.

## Assumptions

- The registry is the public one the stack's images already use (spec 032).
- The Java library service and the PDF export service may be published: the libraries
  the first uses are Apache-2.0 releases, and the PDF export repository is public and
  Apache-2.0. Publishing them is the decision these comments in the repository were
  waiting for (owner, 2026-12-12).
- The move pipeline and checks pipeline of spec 035's amendment of 2026-12-12 exist
  before this spec is built.
- CI's tests and builds take about 20–30 minutes; Story 4's "within minutes" is
  measured from the images being published.

## Open questions

- **OQ1.** Which repositories' images make up a release besides this one's: the
  chatbot's, the exporters'? Assumed: every image the website's stack or a release
  download depends on.
- **OQ2.** After this spec, does beta keep a role, or does the dev server take it?
  Assumed: beta stays for development builds of feature branches until decided.
- **OQ3.** Should `main` stay the default branch on GitHub (production), or should `dev`
  become the default so pull requests target it without thought? Assumed: `dev` is the
  default branch.
