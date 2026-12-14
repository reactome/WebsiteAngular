# Data model: accessibility, search and sharing, error pages

No database changes. Five things are kept, all in files or derived at serve
time.

## Checked page (`e2e/accessibility/pages.ts`)

| Field   | Meaning                                                  |
| ------- | -------------------------------------------------------- |
| `key`   | stable name, the known-problems list's first level       |
| `url`   | address with query                                       |
| `ready` | what must be visible before checking                     |
| `open`  | optional steps after loading (a tab, a step of the form) |

Checked in four views: `desktop-light`, `desktop-dark`, `phone-light`,
`phone-dark`. Contract: [contracts/accessibility-check.md](contracts/accessibility-check.md).

## Known problems (`e2e/accessibility/known-problems.json`)

`page key → view → axe rule id → count of elements`, plus optional `reasons`
(`page key → rule id → text`). Only falls; zero entries are removed.

## Head description (computed per request, never stored)

| Field         | Source                                                                                  |
| ------------- | --------------------------------------------------------------------------------------- |
| `title`       | the route's title, the content page's frontmatter `title`, or the object's display name |
| `description` | frontmatter `description`, else first paragraph; or the object's summation, plain text  |
| `image`       | default card, or the pathway's card (research R8)                                       |
| `canonical`   | the deployment's origin + current path with the stable id                               |
| `jsonLd`      | `DataCatalog` (home) or `Dataset` (pathway), contracts/head.md                          |
| `status`      | 200, or 404 for an address that is not a page                                           |

Objects' names and summations come from the content service, read once per
stable id and kept in memory for the life of the server (a release restarts it),
bounded in size. Contract: [contracts/head.md](contracts/head.md).

## Sitemap (computed once per server start, production profile only)

Content pages from the staged content index; events from the content service's
events hierarchy for each species covered. Split at 50,000 addresses per file.

## State message (`contracts/messages.md`)

| Field      | Meaning                                                                                                                        |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------ |
| situation  | not found, unavailable (502, 503, no answer), slow (504, timed out, still waiting), nothing matched, no identifiers recognised |
| words      | the heading and sentence for it                                                                                                |
| next steps | the links or buttons it offers                                                                                                 |
| role       | `status` (empty, still working) or `alert` (a failure)                                                                         |
