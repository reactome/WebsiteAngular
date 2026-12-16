# Research: GO-CAM models downloadable from the site

## R1 - What the release step publishes today

**Measured (release 99, 16 Dec 2026)**: `99/gocam.zip` (about 16 MB) holds `gocam/` and 1,739 files named `R-HSA-<id>.ttl`; nothing else. The step (release_gocam's Jenkinsfile, "Run GOCAM Generation") moves the generator's `reacto-out/*.ttl` into `<download>/<release>/gocam/`, zips the folder to `gocam.zip` and then deletes the folder. A single model's address answers 403 (absent). Glycolysis (R-HSA-70171) has a model; top-level Metabolism (R-HSA-1430728) and Apoptosis (R-HSA-109581) do not.

**Decision**: stop deleting the folder (FR-001), and add the approved archive after the existing zip (FR-002). The existing archive keeps its name.

## R2 - Which pathways are approved, and how each side knows

**Decision**: approval is per top-level pathway (project lead, 16 Dec). The site keeps the list as a constant beside the Download tab; the release step keeps the same list in its Jenkinsfile.

- **The site** already loads the open pathway's ancestry (the content service's `/data/event/<id>/ancestors`, one or more paths from a top-level pathway) for its breadcrumbs. A pathway is approved when any path starts at an approved top-level pathway (the edge case of several parents).
- **The release step** works from the release's download folder, not the graph: `ReactomePathwaysRelation.txt` (parent and child stable ids, one pair a line) is in the same folder, so the descendants of each approved top-level pathway are found with standard tools, with no database connection in the step.

**Alternatives considered**: a curated per-pathway list (rejected: curators approve whole branches; one line to change is enough); the site linking whatever the folder holds (rejected: the folder holds unapproved models too, FR-001).

## R3 - How the site learns a model exists

**Decision**: a HEAD request for `/download/current/gocam/R-HSA-<id>.ttl` (the site's own `/download/` address, which reaches the release's numbered folder) when the Download tab is shown for an approved pathway; the option appears on a 200 and stays hidden on anything else, including a network failure. It runs beside the other items and never delays them (SC-004).

**Alternatives considered**: an index file listing the models (rejected: one more file the release must publish and the site must keep in step; the HEAD answers the exact question); listing the folder (the download site does not allow listing).

## R4 - Release 99

**Decision**: the release server's session unpacks release 99's `gocam.zip` into `99/gocam/` and builds `99/gocam-metabolism.zip` from release 99's hierarchy, once, by hand (FR-008); the message is in the issue's thread with the project lead. From release 100 the step does it (FR-009).

## R5 - Release checks

**Decision**: the GO-CAM folder (by a sample of files: the approved archive's members must each answer) and both archives join the list of download files that spec 035 T058's build-output check holds as a constant, with the same 90%-of-previous rule; the first release with the folder is reported, not passed. If T058 is not built when this spec's site work is done, the GO-CAM entries are added to T058's description and land with it.
