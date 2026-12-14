# Data model: Reactome as an installable app

No data is stored. There are two static artefacts, both served as files:

- **The app description** (`public/manifest.webmanifest`): the fields in
  [contracts/manifest.md](contracts/manifest.md). It changes only when the
  site's name, colours or icons do.
- **The app icons** (`projects/website-angular/src/assets/app-icons/*.png`):
  rendered from `Reactome_Isotype_Positive.svg` by `tools/app-icons/generate.ts`
  (R4). Each is referenced by the description, except the iOS icon, which the
  page's head references.

Relationships: the page's head links to the description and the iOS icon; the
description links to the other icons. Every link is a file in the build (R3:
anything else would be answered with the site's page).
