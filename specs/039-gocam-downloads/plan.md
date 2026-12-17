# Implementation Plan: GO-CAM models downloadable from the site

**Branch**: `spec039/gocam-downloads` | **Date**: 2026-12-16 | **Spec**: [spec.md](spec.md)
**Input**: Feature specification from `specs/039-gocam-downloads/spec.md`

## Summary

The GO-CAM release step (reactome/release_gocam) keeps each model as its own file beside the archive it already makes, and adds an archive of the approved models. The site offers a pathway's model on the Pathway Browser's Download tab when the pathway is under an approved top-level pathway and its file exists, and links the approved archive from the Download Data page. The release checks cover the new files. Release 99's files are published by hand once (research R4).

## Technical Context

**Language/Version**: TypeScript (Angular 21) for the site; bash in a Jenkinsfile for the release step (pipelines run their tools in containers; bash glue only)
**Primary Dependencies**: none new
**Storage**: the download site (S3, public read): `<release>/gocam/R-HSA-<id>.ttl`, `<release>/gocam.zip`, `<release>/gocam-metabolism.zip`
**Testing**: vitest (unit), Playwright e2e with recorded fixtures (code suite), the release checks (spec 035)
**Target Platform**: the public site and its release pipeline
**Project Type**: web application plus a release step in another repository
**Performance Goals**: the Download tab's other formats appear no later than today (SC-004): the GO-CAM check runs beside them, never before
**Constraints**: public repositories (no hosts but public ones, no server paths or internal process); one request per Download tab view for the model's existence
**Scale/Scope**: about 1,739 models a release; the approved set (Metabolism) a few hundred

## Constitution Check

- **Tests seen failing first (III)**: every task's test is seen failing before its change.
- **Measure, don't infer**: the approved set and file layout are checked against release 99's published files (research R2, R3).
- **Public repository**: no hosts beyond public ones, server paths or credentials in either repository.
- **Specs first**: this spec; the release step's change is a task here, done as a PR in its own repository.

No violations.

## Project Structure

### Documentation (this feature)

```text
specs/039-gocam-downloads/
├── spec.md
├── plan.md
├── research.md
├── tasks.md
└── checklists/requirements.md
```

### Source Code

```text
projects/pathway-browser/src/app/details/tabs/download-tab/
├── gocam.ts                 # approved top-level pathways; whether a pathway's ancestry is approved; the model's address
├── gocam.spec.ts
├── download-tab.component.ts / .html   # the GO-CAM item, shown when approved and the file answers
projects/website-angular/src/app/download-data/
├── download-data.data.ts    # the GO-CAM section's entry
e2e/downloads.spec.ts        # the Download tab's GO-CAM option, approved and not
tools/release-check/build-outputs.ts   # (spec 035 T058) the GO-CAM folder and both archives in its list
reactome/release_gocam: Jenkinsfile (+ a small script beside it if the approved list needs one)
```

**Structure Decision**: the site's logic sits beside the Download tab, as a pure module with its own spec; the release step's change stays in its own repository.
