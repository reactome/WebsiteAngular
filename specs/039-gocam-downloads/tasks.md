# Tasks: GO-CAM models downloadable from the site

**Input**: [spec.md](spec.md), [plan.md](plan.md), [research.md](research.md)

Each task is one pull request with an adversarial review, each check seen failing first, and this file ticked with the PR number in the same PR. `[server]` tasks are done on the release server by its session, not in a repository.

## Phase 1: Release 99 by hand

- [x] T001 [server] [US3] Unpack release 99's `gocam.zip` into `99/gocam/` on the download site (`text/turtle`, public read, as other release files); build `99/gocam-metabolism.zip` from the `.ttl` files of release 99's pathways under Metabolism (R-HSA-1430728), keeping the `gocam/` folder inside; check one model and the archive with anonymous HEAD requests; report the counts (research R4, FR-008). (done on the release server, 17 Dec 2026: 1,739 models in `99/gocam/`; `gocam-metabolism.zip` holds 291)

## Phase 2: Foundational

- [x] T002 [US1] `projects/pathway-browser/src/app/details/tabs/download-tab/gocam.ts` and `gocam.spec.ts`: the approved top-level pathways (now `['R-HSA-1430728']`, with why the list exists), `isApproved(ancestors)` (any path starting at an approved top-level pathway; human only), and the model's address under the site's download base. Seen failing: a pathway with only an unapproved top-level ancestor; one with two paths, one approved; an inferred (non-human) pathway. (#1449)

## Phase 3: User Story 3 - the release step publishes the files (P1)

- [x] T003 [US3] reactome/release_gocam `Jenkinsfile`: keep `<release>/gocam/` after zipping (stop deleting it); make `gocam-metabolism.zip` from the models whose pathways descend from the approved top-level pathways, read from the same folder's `ReactomePathwaysRelation.txt` (research R2), the list declared once at the top beside why; safe to run twice for a release (the approved archive rebuilt, not appended to). Checked by running the shell steps against a small fixture folder (three models, one approved branch), seen failing with the descendant step removed. (reactome/release_gocam#10)

## Phase 4: User Story 1 - the Pathway Browser's GO-CAM option (P1)

- [x] T004 [US1] `download-tab.component.ts`/`.html`: a "GO-CAM" pathway item (Turtle) shown only when `isApproved` and a HEAD for the model answers 200 (research R3); hidden on any other answer or failure; never delays the other items. `download-tab-formats.spec.ts` updated. e2e in `e2e/downloads.spec.ts` with recordings: Glycolysis (R-HSA-70171) offers it and its link is `/download/current/gocam/R-HSA-70171.ttl`; Apoptosis (R-HSA-109581) does not; an approved pathway whose HEAD answers 403 does not. Each seen failing. (#1449)

## Phase 5: User Story 2 - the Download Data page (P2)

- [x] T005 [US2] `projects/website-angular/src/app/download-data/download-data.data.ts` and the page: a GO-CAM section with one sentence on what a GO-CAM model is, a link to the Gene Ontology's GO-CAM documentation, and the current release's `gocam-metabolism.zip`; `gocam.zip` linked nowhere (a test refuses it). Link checks pass on the new links (FR-011). (#1449)

## Phase 6: User Story 4 - the release checks (P3)

- [ ] T006 [US4] The GO-CAM folder (each approved archive member answers) and both archives in spec 035 T058's list of download files, with the 90%-of-previous rule and the first-release report (research R5). If T058 is still open, amend its description to include them instead, and tick this task when T058 lands. (T058's description amended in #1454; this stays open until T058 lands.)

## Phase 7: Polish

- [x] T007 `RELEASE-TESTING.md`: an automatic row for the Download tab's GO-CAM option and the Download Data link; a person checks one downloaded model opens as Turtle. User Guide: the Download tab's formats list gains GO-CAM (`userguide/details-panel.mdx`), listed in the PR for the guide's author. The person's check became automatic: `e2e/release/download-files.spec.ts` fetches a model from the served release and checks it is Turtle and the pathway's model. The User Guide line came with #1449. (#1454)

## Dependencies

T001 before T004 and T005 can pass against release 99. T002 before T004. T003 before release 100's GO-CAM step. T006 with or after spec 035 T058.

## Implementation strategy

T001 (server) and T002 first; then T004 and T005 (the reader-visible part, on release 99's hand-published files); T003 before release 100; T006 and T007 last.
